import "server-only";
import { getSupabase } from "./supabase";
import { BriefingFailure } from "./briefing-error";
import type { BriefingStatus } from "./briefing-format";

export type BriefingTrigger = "ręcznie" | "cron" | "webhook";

// Wyjątek od zasady „dane przez klienta zalogowanej osoby”: tabela briefings jest wspólna
// i zapisywana przez automat bez sesji, więc używa klucza secret (RLS włączony bez polityk).
export type ExistingBriefing = { id: string; createdAt: string; status: string };

// Czy na dzisiejszą polską dobę jest już briefing z wyzwalaczem „cron” (poza wierszem ze statusem „błąd”,
// który nie jest briefingiem i pozwala ponowić)? Zapytanie o dobę [startUtc, endUtc).
export async function findCronBriefing(range: { startUtc: string; endUtc: string }): Promise<ExistingBriefing | null> {
  const { data, error } = await getSupabase().from("briefings").select("id, created_at, status")
    .eq("trigger_type", "cron").neq("status", "błąd").gte("created_at", range.startUtc).lt("created_at", range.endUtc)
    .order("created_at", { ascending: true }).limit(1);
  if (error) {
    console.error(`[briefing] odczyt nieudany [${error.code ?? "?"}] ${String(error.message).slice(0, 200)}`);
    throw new BriefingFailure("read_failed", `Nie udało się sprawdzić, czy dzisiejszy briefing już istnieje [${error.code ?? "?"}]. Sprawdź tabelę briefings i SUPABASE_SECRET_KEY.`, 503);
  }
  const row = data?.[0];
  return row ? { id: String(row.id), createdAt: new Date(row.created_at).toISOString(), status: String(row.status) } : null;
}

export type StoredBriefing = { id: string; createdAt: string; content: string; status: string; trigger: string };

// Najnowsze briefingi dla strony /briefings (wspólne dla wszystkich zalogowanych). Wywołuj dopiero po
// sprawdzeniu zalogowanej osoby: połączenie kluczem secret omija RLS.
export async function listBriefings(limit = 20): Promise<StoredBriefing[]> {
  const { data, error } = await getSupabase().from("briefings").select("id, created_at, content, status, trigger_type")
    .order("created_at", { ascending: false }).limit(limit);
  if (error) {
    console.error(`[briefing] lista nieudana [${error.code ?? "?"}] ${String(error.message).slice(0, 200)}`);
    throw new BriefingFailure("read_failed", `Nie udało się wczytać briefingów [${error.code ?? "?"}]. Sprawdź tabelę briefings i SUPABASE_SECRET_KEY.`, 503);
  }
  return (data ?? []).map(row => ({ id: String(row.id), createdAt: new Date(row.created_at).toISOString(), content: String(row.content), status: String(row.status), trigger: String(row.trigger_type) }));
}

export async function saveBriefing(briefing: { content: string; status: BriefingStatus; trigger: BriefingTrigger; sources: unknown }) {
  const { data, error } = await getSupabase().from("briefings")
    .insert({ content: briefing.content, status: briefing.status, trigger_type: briefing.trigger, sources: briefing.sources })
    .select("id, created_at").single();
  // Unikalny indeks (jeśli kiedyś powstanie) odrzuci drugi briefing cron z tego samego dnia.
  if (error?.code === "23505") return { duplicate: true as const };
  if (error || !data) {
    console.error(`[briefing] zapis nieudany [${error?.code ?? "?"}] ${String(error?.message).slice(0, 200)}`);
    throw new BriefingFailure("save_failed", `Nie udało się zapisać briefingu w tabeli briefings [${error?.code ?? "?"}]. Sprawdź, czy tabela istnieje i czy klucz SUPABASE_SECRET_KEY jest poprawny.`, 503);
  }
  // created_at zwracamy zawsze jako UTC (ISO, końcówka Z).
  return { duplicate: false as const, id: String(data.id), createdAt: new Date(data.created_at).toISOString() };
}

// ── Zdarzenia webhooka: jedno event_id = jeden wpis ──
// Kolumna event_id ma unikalny indeks (baza.sql). Wpis „w toku” powstaje PRZED wywołaniem modelu, więc z dwóch
// identycznych zdarzeń wysłanych naraz tylko jedno przechodzi; drugie dostaje błąd 23505 i jest powtórką.
export const PROCESSING_STATUS = "w toku";
// Wpis „w toku” starszy niż to (limit pracy funkcji to 65 s) oznacza przerwane przetwarzanie: zdarzenie można przejąć.
const STALE_CLAIM_MS = 120_000;

export type WebhookClaim =
  | { duplicate: false; id: string; createdAt: string }
  | { duplicate: true; existing: ExistingBriefing };

function readFailure(error: { code?: string; message?: string }, what: string): never {
  console.error(`[webhook] ${what} nieudany [${error.code ?? "?"}] ${String(error.message).slice(0, 200)}`);
  throw new BriefingFailure("save_failed", `Nie udało się zapisać zdarzenia w tabeli briefings [${error.code ?? "?"}]. Sprawdź kolumnę event_id (baza.sql) i SUPABASE_SECRET_KEY.`, 503);
}

export async function claimWebhookEvent(eventId: string, content: string, sources: unknown): Promise<WebhookClaim> {
  const db = getSupabase();
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await db.from("briefings")
      .insert({ content, status: PROCESSING_STATUS, trigger_type: "webhook", event_id: eventId, sources })
      .select("id, created_at").single();
    if (!error && data) return { duplicate: false, id: String(data.id), createdAt: new Date(data.created_at).toISOString() };
    if (error?.code !== "23505") readFailure(error ?? {}, "zajęcie zdarzenia");

    const found = await db.from("briefings").select("id, created_at, status").eq("event_id", eventId).maybeSingle();
    if (found.error) readFailure(found.error, "odczyt powtórki");
    // Wiersz mógł zniknąć między insertem a odczytem (zwolnione zajęcie): próbujemy jeszcze raz.
    if (!found.data) continue;
    const existing = { id: String(found.data.id), createdAt: new Date(found.data.created_at).toISOString(), status: String(found.data.status) };
    const stale = existing.status === PROCESSING_STATUS && Date.now() - Date.parse(existing.createdAt) > STALE_CLAIM_MS;
    if (!stale || attempt > 0) return { duplicate: true, existing };
    // Przerwane przetwarzanie: usuwamy tylko ten wiersz i tylko gdy wciąż jest „w toku”, potem jedno ponowne zajęcie.
    // Gdy dwa żądania przejmują naraz, unikalny indeks i tak przepuści jedno.
    const removed = await db.from("briefings").delete().eq("id", existing.id).eq("status", PROCESSING_STATUS);
    if (removed.error) readFailure(removed.error, "przejęcie zdarzenia");
  }
  throw new BriefingFailure("save_failed", "Nie udało się zapisać zdarzenia w tabeli briefings (konflikt event_id). Spróbuj ponownie.", 503);
}

export async function finishWebhookEvent(id: string, briefing: { content: string; status: BriefingStatus; sources: unknown }) {
  // Tylko własny wpis, który wciąż jest „w toku”: jeśli ktoś go przejął (porzucone zajęcie), nie nadpisujemy cudzego wyniku.
  const { data, error } = await getSupabase().from("briefings")
    .update({ content: briefing.content, status: briefing.status, sources: briefing.sources })
    .eq("id", id).eq("status", PROCESSING_STATUS).select("id");
  if (error) readFailure(error, "zapis reakcji");
  if (!data?.length) throw new BriefingFailure("claim_lost", "Zdarzenie przejęło inne wywołanie po przekroczeniu limitu czasu; ten wynik nie został zapisany.", 409);
}

// Zwalnia zajęcie, gdy nic nie przygotowano (np. limit czasu): nadawca może wysłać zdarzenie ponownie.
export async function releaseWebhookEvent(id: string) {
  const { error } = await getSupabase().from("briefings").delete().eq("id", id).eq("status", PROCESSING_STATUS);
  if (error) console.error(`[webhook] zwolnienie zdarzenia nieudane [${error.code ?? "?"}]`);
}
