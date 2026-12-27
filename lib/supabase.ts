import "server-only";
import { createClient } from "@supabase/supabase-js";

// Połączenie z kluczem secret (omija RLS). Świadome wyjątki (AGENTS.md): tabela briefings
// (automat cron/webhook bez zalogowanej osoby) oraz api_usage i security_events (rejestr użycia,
// limity, zdarzenia bezpieczeństwa i panel /admin/*). Panel czyta też z conversations wyłącznie
// user_id i created_at (liczniki) oraz konta z Auth Admin API. Treści rozmów, wiadomości, profili
// ani bazy wiedzy nie czytamy tym połączeniem; te dane idą przez userDb (sesja + RLS).
// Wywołuj dopiero po sprawdzeniu sekretu automatu, zalogowanej osoby albo administratora.
export function getSupabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    throw new Error("Brak konfiguracji bazy: ustaw SUPABASE_URL i SUPABASE_SECRET_KEY na serwerze.");
  }
  return createClient(url, key, {
    db: { retry: false },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, {
      ...init, cache: "no-store",
      signal: AbortSignal.any([AbortSignal.timeout(10_000), ...(init?.signal ? [init.signal] : [])]),
    }) },
  });
}
