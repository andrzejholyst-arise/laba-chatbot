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
