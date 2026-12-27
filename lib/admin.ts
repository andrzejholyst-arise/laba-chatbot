import "server-only";
import type { User } from "@supabase/supabase-js";
import { isAdmin, recordSecurityEvent } from "./usage";

// Jedna bramka dla całego panelu (/admin/*) i jego akcji. Sprawdza osobę i ADMIN_EMAILS
// na serwerze, zanim cokolwiek zostanie odczytane kluczem secret.
export type AdminGate = { status: "login" } | { status: "denied" } | { status: "ok"; admin: User };

export async function adminGate(user: User | null, where: string): Promise<AdminGate> {
  if (!user) return { status: "login" };
  if (!isAdmin(user)) {
    await recordSecurityEvent(user, "brak dostępu", `próba wejścia na ${where} bez uprawnień administratora`.slice(0, 200));
    return { status: "denied" };
  }
  return { status: "ok", admin: user };
}

// Adresy z ADMIN_EMAILS (małe litery). Takich kont nie da się zablokować z panelu.
export function adminEmails() {
  return (process.env.ADMIN_EMAILS ?? "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
}

export { isBanned } from "./ban";
