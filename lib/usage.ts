import "server-only";
import type { User } from "@supabase/supabase-js";
import { getSupabase } from "./supabase";
import { czasPL, warsawDay } from "./briefing-format";
import { isBanned } from "./ban";

// Rejestr użycia modelu (api_usage), limity i zdarzenia bezpieczeństwa (security_events).
// Obie tabele mają RLS bez polityk: zapis i odczyt tylko po stronie serwera kluczem secret
// (wyjątek opisany w AGENTS.md). Nie zapisujemy tu treści rozmów ani odrzuconych wiadomości.

export const HOURLY_CALL_LIMIT = 50;
export const DEFAULT_DAILY_TOKEN_LIMIT = 10_000;
const EVENT_THROTTLE_MS = 10 * 60 * 1000;
const PAGE = 1000;

export type SecurityEventKind =
  | "odrzucone wejście" | "odrzucony dokument" | "zatrzymana odpowiedź"
  | "limit godzinowy" | "limit dzienny" | "brak dostępu"
  | "blokada konta" | "odblokowanie konta";

export function dailyTokenLimit() {
  const value = process.env.DAILY_TOKEN_LIMIT?.trim();
  if (!value || !/^\d+$/.test(value)) return DEFAULT_DAILY_TOKEN_LIMIT;
  const limit = Number(value);
  return Number.isSafeInteger(limit) && limit > 0 ? limit : DEFAULT_DAILY_TOKEN_LIMIT;
}

const numberOf = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

// Sumuje tokeny podane przez AI SDK (pole usage). Niczego nie szacujemy:
// brak liczby od dostawcy oznacza 0.
export class UsageMeter {
  inputTokens = 0;
  outputTokens = 0;
  readonly models = new Set<string>();
  add(model: string | undefined, usage?: { inputTokens?: number; outputTokens?: number } | null) {
    if (model) this.models.add(model);
    this.inputTokens += numberOf(usage?.inputTokens);
    this.outputTokens += numberOf(usage?.outputTokens);
  }
  // Embeddingi: AI SDK zwraca usage.tokens (tokeny wejściowe).
  addEmbedding(model: string | undefined, usage?: { tokens?: number } | null) {
    if (model) this.models.add(model);
    this.inputTokens += numberOf(usage?.tokens);
  }
}

export class UsageError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}

type LimitResult =
  | { ok: true; tokensToday: number; callsLastHour: number }
  | { ok: false; kind: "limit godzinowy" | "limit dzienny"; message: string; reason: string };

async function sumTokensSince(userId: string, since: string) {
  const db = getSupabase();
  let total = 0;
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await db.from("api_usage").select("input_tokens, output_tokens")
      .eq("user_id", userId).gte("created_at", since).order("id").range(offset, offset + PAGE - 1);
    if (error) throw new Error(`api_usage [${error.code ?? "?"}]`);
    for (const row of data ?? []) total += numberOf(row.input_tokens) + numberOf(row.output_tokens);
    if (!data || data.length < PAGE) return total;
  }
}

// Jedna funkcja sprawdza oba limity przed wywołaniem modelu:
// - godzinowy: najwyżej 50 wywołań (wierszy api_usage) w ostatnich 60 minutach,
// - dzienny: suma tokenów od północy czasu polskiego poniżej DAILY_TOKEN_LIMIT.
// Limity są niezależne: przekroczenie któregokolwiek blokuje wywołanie.
export async function checkUsageLimits(user: User, now = new Date()): Promise<LimitResult> {
  const db = getSupabase();
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  const hourly = await db.from("api_usage").select("created_at").eq("user_id", user.id).gte("created_at", hourAgo)
    .order("created_at", { ascending: true }).limit(HOURLY_CALL_LIMIT);
  if (hourly.error) throw new Error(`api_usage [${hourly.error.code ?? "?"}]`);
  const calls = hourly.data ?? [];
  if (calls.length >= HOURLY_CALL_LIMIT) {
    const freeAt = new Date(Date.parse(calls[0].created_at) + 60 * 60 * 1000);
    return { ok: false, kind: "limit godzinowy", reason: `${HOURLY_CALL_LIMIT} wywołań w ciągu godziny`,
      message: `Wykorzystano limit ${HOURLY_CALL_LIMIT} wywołań modelu na godzinę. Kolejne wywołanie będzie możliwe ${czasPL(freeAt)}.` };
  }
  const day = warsawDay(now);
  const limit = dailyTokenLimit();
  const tokens = await sumTokensSince(user.id, day.startUtc);
  if (tokens >= limit) {
    return { ok: false, kind: "limit dzienny", reason: `${tokens} z ${limit} tokenów od północy`,
      message: `Dzienny limit ${limit.toLocaleString("pl-PL")} tokenów się skończył (zużyto ${tokens.toLocaleString("pl-PL")}). Limit odnowi się o północy czasu polskiego: ${czasPL(day.endUtc)}.` };
  }
  return { ok: true, tokensToday: tokens, callsLastHour: calls.length };
}

// Zapis zdarzenia bezpieczeństwa. Bez treści wiadomości: tylko rodzaj i krótki powód.
// Przekroczenia limitów zapisujemy najwyżej raz na 10 minut dla osoby i rodzaju limitu.
// Błąd zapisu nie zmienia decyzji (blokada i tak obowiązuje); trafia tylko do logu jako kod.
export async function recordSecurityEvent(user: Pick<User, "id" | "email"> | null, kind: SecurityEventKind, reason: string) {
  try {
    const db = getSupabase();
    if (user && (kind === "limit godzinowy" || kind === "limit dzienny")) {
      const since = new Date(Date.now() - EVENT_THROTTLE_MS).toISOString();
      const recent = await db.from("security_events").select("id").eq("user_id", user.id).eq("kind", kind).gte("created_at", since).limit(1);
      if (recent.error) throw recent.error;
      if (recent.data?.length) return;
    }
    const { error } = await db.from("security_events").insert({ user_id: user?.id ?? null, user_email: user?.email ?? null, kind, reason: reason.slice(0, 200) });
    if (error) throw error;
  } catch (error) {
    console.error(`[security] zapis zdarzenia nieudany [${(error as { code?: string })?.code ?? "?"}]`);
  }
}

export type UsageRecord = { meter: UsageMeter; finish: () => Promise<void> };

// Sprawdza limity przed wywołaniem modelu. Blokada: zdarzenie bezpieczeństwa i UsageError 429.
// Gdy limitu nie da się sprawdzić, odmawiamy (503) zamiast przepuszczać bez kontroli.
export async function guardUsage(user: User | null) {
  if (!user) throw new UsageError("Sesja wygasła. Zaloguj się ponownie.", 401, "unauthorized");
  // Druga linia obrony: konto zablokowane w panelu nie wywoła modelu, nawet gdyby ominęło lib/auth.ts.
  if (isBanned(user)) throw new UsageError("To konto jest zablokowane.", 403, "account_blocked");
  let limits: LimitResult;
  try { limits = await checkUsageLimits(user); }
  catch { throw new UsageError("Nie udało się sprawdzić limitu użycia. Spróbuj ponownie za chwilę.", 503, "usage_unavailable"); }
  if (!limits.ok) {
    await recordSecurityEvent(user, limits.kind, limits.reason);
    throw new UsageError(limits.message, 429, limits.kind === "limit dzienny" ? "daily_limit" : "hourly_limit");
  }
}

// Sprawdza limity i zakłada jeden wiersz api_usage dla tego wywołania modelu.
export async function startUsage(user: User, endpoint: string): Promise<UsageRecord> {
  await guardUsage(user);
  return openUsage(user, endpoint);
}

// Zakłada wiersz api_usage (po guardUsage). finish() uzupełnia go modelem i tokenami;
// można go wołać kilka razy (zapisuje bieżące sumy, kolejno).
export async function openUsage(user: User | null, endpoint: string): Promise<UsageRecord> {
  if (!user) throw new UsageError("Sesja wygasła. Zaloguj się ponownie.", 401, "unauthorized");
  const db = getSupabase();
  const { data, error } = await db.from("api_usage").insert({ user_id: user.id, user_email: user.email ?? null, endpoint })
    .select("id").single();
  if (error || !data) throw new UsageError("Nie udało się zapisać użycia modelu. Spróbuj ponownie za chwilę.", 503, "usage_unavailable");
  const id = data.id;
  const meter = new UsageMeter();
  let chain: Promise<void> = Promise.resolve();
  const finish = () => {
    chain = chain.then(async () => {
      const { error: updateError } = await getSupabase().from("api_usage").update({
        model: meter.models.size ? [...meter.models].join(", ").slice(0, 300) : null,
        input_tokens: meter.inputTokens, output_tokens: meter.outputTokens,
      }).eq("id", id);
      if (updateError) console.error(`[usage] uzupełnienie wiersza nieudane [${updateError.code ?? "?"}]`);
    }).catch(() => { console.error("[usage] uzupełnienie wiersza nieudane"); });
    return chain;
  };
  return { meter, finish };
}

export function usageErrorResponse(error: UsageError, headers: Record<string, string> = { "Cache-Control": "no-store" }) {
  return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status, headers });
}

// Administrator: zalogowana osoba z potwierdzonym e-mailem z listy ADMIN_EMAILS (po przecinku).
export function isAdmin(user: Pick<User, "email" | "email_confirmed_at"> | null) {
  const email = user?.email?.trim().toLowerCase();
  if (!email || !user?.email_confirmed_at) return false;
  const admins = (process.env.ADMIN_EMAILS ?? "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  return admins.includes(email);
}
