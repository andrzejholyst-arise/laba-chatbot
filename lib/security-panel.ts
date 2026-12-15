import "server-only";
import type { User } from "@supabase/supabase-js";
import { getSupabase } from "./supabase";
import { warsawDay } from "./briefing-format";
import { dailyTokenLimit, isAdmin, recordSecurityEvent } from "./usage";

// Odczyty dla /admin/security (klucz secret, omija RLS). Jedyne wejście dla strony to
// securityPanelFor(): najpierw osoba i ADMIN_EMAILS, dopiero potem odczyt danych.

export const WARNING_SHARE = 0.8;

export type SecurityEventRow = { id: string; createdAt: string; email: string | null; kind: string; reason: string };
export type LimitAlert = { userId: string; email: string | null; kinds: string[]; lastAt: string | null; tokensToday: number; percent: number };
export type TopUser = { userId: string; email: string | null; inputTokens: number; outputTokens: number; total: number; calls: number };

const PAGE = 1000;
const MAX_ROWS = 20_000;

function failed(what: string, code?: string): never {
  console.error(`[security] ${what} nieudany [${code ?? "?"}]`);
  throw new Error(`Nie udało się wczytać: ${what} [${code ?? "?"}]. Sprawdź tabele api_usage i security_events oraz SUPABASE_SECRET_KEY.`);
}

async function latestSecurityEvents(limit = 50): Promise<SecurityEventRow[]> {
  const { data, error } = await getSupabase().from("security_events").select("id, created_at, user_email, kind, reason")
    .order("created_at", { ascending: false }).limit(limit);
  if (error) failed("zdarzenia", error.code);
  return (data ?? []).map(row => ({ id: String(row.id), createdAt: new Date(row.created_at).toISOString(), email: row.user_email, kind: String(row.kind), reason: String(row.reason) }));
}

async function usageToday(startUtc: string) {
  const db = getSupabase();
  const totals = new Map<string, TopUser>();
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    const { data, error } = await db.from("api_usage").select("user_id, user_email, input_tokens, output_tokens")
      .gte("created_at", startUtc).order("id").range(offset, offset + PAGE - 1);
    if (error) failed("użycie", error.code);
    for (const row of data ?? []) {
      const entry = totals.get(row.user_id) ?? { userId: row.user_id, email: row.user_email, inputTokens: 0, outputTokens: 0, total: 0, calls: 0 };
      entry.inputTokens += row.input_tokens ?? 0; entry.outputTokens += row.output_tokens ?? 0;
      entry.total = entry.inputTokens + entry.outputTokens; entry.calls++;
      entry.email ??= row.user_email;
      totals.set(row.user_id, entry);
    }
    if (!data || data.length < PAGE) break;
  }
  return totals;
}

// Dzisiejszy stan (od północy czasu polskiego): top użytkowników według tokenów i alerty:
// zapisane dziś przekroczenie limitu, suma tokenów ≥ limitu dziennego albo ≥ 80% tego limitu.
async function todaySecurityOverview(top = 10, now = new Date()) {
  const day = warsawDay(now);
  const limit = dailyTokenLimit();
  const usage = await usageToday(day.startUtc);
  const { data, error } = await getSupabase().from("security_events").select("user_id, user_email, kind, created_at")
    .in("kind", ["limit godzinowy", "limit dzienny"]).gte("created_at", day.startUtc).order("created_at", { ascending: false }).limit(PAGE);
  if (error) failed("alerty", error.code);
  const alerts = new Map<string, LimitAlert>();
  for (const row of data ?? []) {
    const key = row.user_id ?? `email:${row.user_email}`;
    const tokensToday = usage.get(row.user_id)?.total ?? 0;
    const alert: LimitAlert = alerts.get(key) ?? { userId: key, email: row.user_email, kinds: [], lastAt: new Date(row.created_at).toISOString(), tokensToday, percent: Math.floor(tokensToday / limit * 100) };
    if (!alert.kinds.includes(row.kind)) alert.kinds.push(row.kind);
    alerts.set(key, alert);
  }
  for (const entry of usage.values()) {
    if (entry.total < limit * WARNING_SHARE) continue;
    const alert: LimitAlert = alerts.get(entry.userId) ?? { userId: entry.userId, email: entry.email, kinds: [], lastAt: null, tokensToday: entry.total, percent: Math.floor(entry.total / limit * 100) };
    const kind = entry.total >= limit ? "limit dzienny" : `${WARNING_SHARE * 100}% limitu dziennego`;
    if (!alert.kinds.includes(kind)) alert.kinds.push(kind);
    alerts.set(entry.userId, alert);
  }
  return {
    day: day.date, limit, startUtc: day.startUtc, endUtc: day.endUtc,
    msToReset: Math.max(0, Date.parse(day.endUtc) - now.getTime()),
    alerts: [...alerts.values()].sort((a, b) => b.tokensToday - a.tokensToday),
    topUsers: [...usage.values()].sort((a, b) => b.total - a.total).slice(0, top),
  };
}

export type SecurityPanel =
  | { status: "login" }
  | { status: "denied" }
  | { status: "ok"; events: SecurityEventRow[]; overview: Awaited<ReturnType<typeof todaySecurityOverview>> | null; error: string };

// Kontrola dostępu przed jakimkolwiek odczytem: bez osoby — nic; konto spoza ADMIN_EMAILS —
// tylko zapis zdarzenia „brak dostępu”, bez czytania api_usage ani security_events.
export async function securityPanelFor(user: User | null, now = new Date()): Promise<SecurityPanel> {
  if (!user) return { status: "login" };
  if (!isAdmin(user)) {
    await recordSecurityEvent(user, "brak dostępu", "próba wejścia na /admin/security bez uprawnień administratora");
    return { status: "denied" };
  }
  try {
    const [events, overview] = await Promise.all([latestSecurityEvents(50), todaySecurityOverview(10, now)]);
    return { status: "ok", events, overview, error: "" };
  } catch (cause) {
    return { status: "ok", events: [], overview: null, error: cause instanceof Error ? cause.message : "Nie udało się wczytać danych bezpieczeństwa." };
  }
}
