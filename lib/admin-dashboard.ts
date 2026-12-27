import "server-only";
import type { User } from "@supabase/supabase-js";
import { getSupabase } from "./supabase";
import { adminGate } from "./admin";
import { warsawDay } from "./briefing-format";
import { estimateCost } from "./model-prices";

// Metryki dla /admin/dashboard z ostatnich 7 albo 30 dni (dni kalendarzowe czasu polskiego,
// z dzisiejszym). Jedyne wejście dla strony: adminDashboardFor() — najpierw osoba i ADMIN_EMAILS,
// dopiero potem odczyt kluczem secret. Z rozmów czytamy tylko created_at — bez tytułów i treści.

export const DAYS = 7;
export const PERIODS = [7, 30] as const;
export type Period = (typeof PERIODS)[number];
// Okres z adresu (?okres=30). Wszystko inne = 7 dni.
export function parsePeriod(value: string | string[] | undefined): Period {
  return value === "30" ? 30 : 7;
}
const PAGE = 1000;
const MAX_ROWS = 50_000;

export type DayPoint = { date: string; label: string; users: number; conversations: number; inputTokens: number; outputTokens: number; tokens: number; cost: number | null };
// Piąta metryka: osoby z największym szacowanym kosztem w okresie (z api_usage, bez Auth).
export type TopSpender = { userId: string; email: string | null; calls: number; inputTokens: number; outputTokens: number; cost: number | null; unpricedCalls: number };
export const TOP_SPENDERS = 5;
export type DashboardData = {
  period: Period; from: string; to: string; days: DayPoint[];
  totals: { users: number; conversations: number; inputTokens: number; outputTokens: number; tokens: number; cost: number | null; costPartial: boolean; calls: number; unpricedCalls: number };
  unpricedModels: string[]; truncated: boolean;
  // rankedBy "tokens": żadna osoba nie ma znanego kosztu (brak cen), więc kolejność według tokenów.
  topSpenders: TopSpender[]; rankedBy: "cost" | "tokens";
};

const label = new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", weekday: "short", day: "numeric", month: "numeric" });

export function lastDays(now = new Date(), count = DAYS) {
  const days: { date: string; startUtc: string; endUtc: string }[] = [];
  let day = warsawDay(now);
  for (let i = 0; i < count; i++) {
    days.unshift(day);
    day = warsawDay(new Date(Date.parse(day.startUtc) - 1));
  }
  return days;
}

async function readAll<T>(table: string, columns: string, since: string): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    const { data, error } = await getSupabase().from(table).select(columns).gte("created_at", since).order("id").range(offset, offset + PAGE - 1);
    if (error) throw new Error(`Nie udało się wczytać tabeli ${table} [${error.code ?? "?"}].`);
    rows.push(...(data as T[] ?? []));
    if (!data || data.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

type UsageRow = { created_at: string; user_id: string; user_email: string | null; model: string | null; input_tokens: number | null; output_tokens: number | null };

export async function dashboardData(now = new Date(), period: Period = 7): Promise<DashboardData> {
  const days = lastDays(now, period);
  const since = days[0].startUtc;
  const [usage, conversations] = await Promise.all([
    readAll<UsageRow>("api_usage", "created_at, user_id, user_email, model, input_tokens, output_tokens", since),
    readAll<{ created_at: string }>("conversations", "created_at", since),
  ]);
  const index = (iso: string) => days.findIndex(day => iso >= day.startUtc && iso < day.endUtc);
  // Każdy dzień od zera: dzień bez danych zostaje na wykresie jako 0.
  const points: DayPoint[] = days.map(day => ({ date: day.date, label: label.format(new Date(day.startUtc)), users: 0, conversations: 0, inputTokens: 0, outputTokens: 0, tokens: 0, cost: 0 }));
  const usersPerDay = days.map(() => new Set<string>());
  const allUsers = new Set<string>();
  const unpriced = new Set<string>();
  let pricedTokens = 0, allTokens = 0, allInput = 0, allOutput = 0, calls = 0, unpricedCalls = 0, pricedCost = 0;
  const spenders = new Map<string, TopSpender & { pricedCost: number }>();
  for (const row of usage.rows) {
    const i = index(new Date(row.created_at).toISOString());
    if (i < 0) continue;
    const input = row.input_tokens ?? 0, output = row.output_tokens ?? 0;
    usersPerDay[i].add(row.user_id); allUsers.add(row.user_id);
    calls++;
    points[i].inputTokens += input; points[i].outputTokens += output; points[i].tokens += input + output;
    allInput += input; allOutput += output; allTokens += input + output;
    const cost = estimateCost(row.model, input, output);
    const spender = spenders.get(row.user_id) ?? { userId: row.user_id, email: row.user_email, calls: 0, inputTokens: 0, outputTokens: 0, cost: null, unpricedCalls: 0, pricedCost: 0 };
    spender.email ??= row.user_email; spender.calls++; spender.inputTokens += input; spender.outputTokens += output;
    if (cost === null) spender.unpricedCalls++; else spender.pricedCost += cost;
    spenders.set(row.user_id, spender);
    if (cost === null) { unpricedCalls++; unpriced.add(row.model ?? "(brak nazwy modelu)"); points[i].cost = null; continue; }
    pricedTokens += input + output; pricedCost += cost;
    if (points[i].cost !== null) points[i].cost += cost;
  }
  for (const row of conversations.rows) {
    const i = index(new Date(row.created_at).toISOString());
    if (i >= 0) points[i].conversations++;
  }
  points.forEach((point, i) => { point.users = usersPerDay[i].size; });
  // Suma kosztu tylko z wierszy z ceną. Gdy żaden wiersz z tokenami nie ma ceny — brak danych.
  const cost = unpricedCalls > 0 && pricedTokens === 0 ? null : pricedCost;
  // Koszt osoby: suma wycenionych wywołań; „brak danych”, gdy żadne jej wywołanie nie ma ceny.
  const people: TopSpender[] = [...spenders.values()].map(({ pricedCost, ...spender }) => ({
    ...spender, cost: spender.unpricedCalls > 0 && spender.unpricedCalls === spender.calls && spender.inputTokens + spender.outputTokens > 0 ? null : pricedCost,
  }));
  const rankedBy = people.some(person => person.cost !== null && person.cost > 0) ? "cost" : "tokens";
  const tokensOf = (person: TopSpender) => person.inputTokens + person.outputTokens;
  people.sort((a, b) => rankedBy === "cost" ? (b.cost ?? -1) - (a.cost ?? -1) || tokensOf(b) - tokensOf(a) : tokensOf(b) - tokensOf(a));
  return {
    topSpenders: people.slice(0, TOP_SPENDERS), rankedBy,
    period, from: days[0].date, to: days[days.length - 1].date, days: points,
    totals: { users: allUsers.size, conversations: points.reduce((sum, point) => sum + point.conversations, 0), inputTokens: allInput, outputTokens: allOutput, tokens: allTokens,
      cost, costPartial: cost !== null && unpricedCalls > 0, calls, unpricedCalls },
    unpricedModels: [...unpriced].sort(), truncated: usage.truncated || conversations.truncated,
  };
}

export type AdminDashboard = { status: "login" } | { status: "denied" } | { status: "ok"; data: DashboardData | null; error: string };

// Kontrola dostępu przed jakimkolwiek odczytem: bez osoby — nic; konto spoza ADMIN_EMAILS —
// tylko zapis „brak dostępu”, bez czytania api_usage ani conversations.
export async function adminDashboardFor(user: User | null, period: Period, now = new Date()): Promise<AdminDashboard> {
  const gate = await adminGate(user, "/admin/dashboard");
  if (gate.status !== "ok") return gate;
  try { return { status: "ok", data: await dashboardData(now, period), error: "" }; }
  catch (cause) { return { status: "ok", data: null, error: cause instanceof Error ? cause.message : "Nie udało się wczytać danych." }; }
}
