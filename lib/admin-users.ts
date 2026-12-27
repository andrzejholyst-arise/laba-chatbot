import "server-only";
import type { User } from "@supabase/supabase-js";
import { z } from "zod";
import { getSupabase } from "./supabase";
import { warsawDay } from "./briefing-format";
import { lastDays } from "./admin-dashboard";
import { adminEmails, isBanned } from "./admin";
import { recordSecurityEvent } from "./usage";

// Dane i akcje dla /admin/users. Wywoływać WYŁĄCZNIE po adminGate.
// Konta czytamy z Supabase Auth (auth.admin.listUsers), liczniki z istniejących tabel.
// Z rozmów bierzemy tylko user_id — bez tytułów i treści.

const PAGE = 1000;
const MAX_ROWS = 50_000;
const MAX_USERS = 10_000;
// Rodzaje security_events liczone jako „zablokowane próby” (bez akcji administratora).
export const BLOCKED_KINDS = ["limit godzinowy", "limit dzienny", "brak dostępu", "odrzucone wejście", "odrzucony dokument", "zatrzymana odpowiedź"];
// Blokada w Supabase Auth na 100 lat (format z dokumentacji ban_duration); „none” zdejmuje blokadę.
const BAN_DURATION = "876000h";

export type AdminUserRow = {
  id: string; email: string | null; createdAt: string; lastSignInAt: string | null;
  conversations: number; tokens7d: number; tokensToday: number; blockedAttempts: number;
  banned: boolean; protected: boolean;
};

async function listAllUsers(): Promise<User[]> {
  const users: User[] = [];
  for (let page = 1; users.length < MAX_USERS; page++) {
    const { data, error } = await getSupabase().auth.admin.listUsers({ page, perPage: PAGE });
    if (error) throw new Error(`Nie udało się wczytać listy kont [${error.code ?? error.status ?? "?"}].`);
    users.push(...data.users);
    if (data.users.length < PAGE) break;
  }
  return users;
}

// Czyta wszystkie strony zapytania (po 1000 wierszy).
async function readPages<T>(table: string, page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>) {
  const rows: T[] = [];
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    const { data, error } = await page(offset, offset + PAGE - 1);
    if (error) throw new Error(`Nie udało się wczytać tabeli ${table} [${error.code ?? "?"}].`);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

export async function adminUsers(now = new Date()): Promise<{ users: AdminUserRow[]; from: string; today: string }> {
  const since7 = lastDays(now)[0].startUtc;
  const today = warsawDay(now);
  const [users, conversations, usage, events] = await Promise.all([
    listAllUsers(),
    readPages<{ user_id: string | null }>("conversations", (from, to) => getSupabase().from("conversations").select("user_id").order("id").range(from, to)),
    readPages<{ user_id: string; created_at: string; input_tokens: number | null; output_tokens: number | null }>("api_usage", (from, to) =>
      getSupabase().from("api_usage").select("user_id, created_at, input_tokens, output_tokens").gte("created_at", since7).order("id").range(from, to)),
    readPages<{ user_id: string | null }>("security_events", (from, to) =>
      getSupabase().from("security_events").select("user_id").gte("created_at", since7).in("kind", BLOCKED_KINDS).order("id").range(from, to)),
  ]);
  const count = new Map<string, number>();
  for (const row of conversations) if (row.user_id) count.set(row.user_id, (count.get(row.user_id) ?? 0) + 1);
  const week = new Map<string, number>(), day = new Map<string, number>();
  for (const row of usage) {
    const tokens = (row.input_tokens ?? 0) + (row.output_tokens ?? 0);
    week.set(row.user_id, (week.get(row.user_id) ?? 0) + tokens);
    if (new Date(row.created_at).toISOString() >= today.startUtc) day.set(row.user_id, (day.get(row.user_id) ?? 0) + tokens);
  }
  const blocked = new Map<string, number>();
  for (const row of events) if (row.user_id) blocked.set(row.user_id, (blocked.get(row.user_id) ?? 0) + 1);
  const admins = adminEmails();
  return {
    from: lastDays(now)[0].date, today: today.date,
    users: users.map(user => ({
      id: user.id, email: user.email ?? null, createdAt: user.created_at, lastSignInAt: user.last_sign_in_at ?? null,
      conversations: count.get(user.id) ?? 0, tokens7d: week.get(user.id) ?? 0, tokensToday: day.get(user.id) ?? 0,
      blockedAttempts: blocked.get(user.id) ?? 0, banned: isBanned(user, now.getTime()),
      protected: !!user.email && admins.includes(user.email.trim().toLowerCase()),
    })),
  };
}

export const banRequestSchema = z.strictObject({
  userId: z.uuid(),
  action: z.enum(["block", "unblock"]),
});

export class BanError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}

// Blokada albo odblokowanie konta. Identyfikator z przeglądarki sprawdzamy w Supabase Auth
// (konto musi istnieć), a ochronę liczymy z danych serwera, nie z tego, co przysłano.
export async function setUserBan(admin: User, userId: string, action: "block" | "unblock") {
  if (userId === admin.id) throw new BanError("Nie możesz zablokować własnego konta.", 400, "self");
  const db = getSupabase();
  const { data, error } = await db.auth.admin.getUserById(userId);
  if (error || !data?.user) throw new BanError("Nie znaleziono takiego konta.", 404, "not_found");
  const target = data.user;
  const email = target.email?.trim().toLowerCase() ?? "";
  if (action === "block" && email && adminEmails().includes(email)) throw new BanError("Nie można zablokować konta administratora z listy ADMIN_EMAILS.", 400, "protected");
  const updated = await db.auth.admin.updateUserById(userId, { ban_duration: action === "block" ? BAN_DURATION : "none" });
  if (updated.error) throw new BanError("Supabase nie zmienił stanu konta. Spróbuj ponownie.", 502, "auth_error");
  // Kto (w powodzie), kogo (user_id i user_email) i kiedy (created_at).
  await recordSecurityEvent({ id: target.id, email: target.email ?? null } as Pick<User, "id" | "email">,
    action === "block" ? "blokada konta" : "odblokowanie konta",
    `${action === "block" ? "zablokował" : "odblokował"}: ${admin.email ?? admin.id}`);
  return { banned: isBanned(updated.data.user) };
}
