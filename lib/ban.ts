// Konto zablokowane w Supabase Auth: banned_until w przyszłości. Bez zależności,
// żeby mogły z tego korzystać proxy.ts, lib/auth.ts i panel administratora.
export function isBanned(user: { banned_until?: string | null } | null | undefined, now = Date.now()) {
  const until = user?.banned_until ? Date.parse(user.banned_until) : NaN;
  return Number.isFinite(until) && until > now;
}
