import "server-only";
import { getSupabase } from "./supabase";
import { BriefingFailure } from "./briefing-error";
import type { BriefingStatus } from "./briefing-format";

export type BriefingTrigger = "ręcznie" | "cron" | "webhook";

// Wyjątek od zasady „dane przez klienta zalogowanej osoby”: tabela briefings jest wspólna
// i zapisywana przez automat bez sesji, więc używa klucza secret (RLS włączony bez polityk).
export async function saveBriefing(briefing: { content: string; status: BriefingStatus; trigger: BriefingTrigger; sources: unknown }) {
  const { data, error } = await getSupabase().from("briefings")
    .insert({ content: briefing.content, status: briefing.status, trigger_type: briefing.trigger, sources: briefing.sources })
    .select("id, created_at").single();
  if (error || !data) {
    console.error(`[briefing] zapis nieudany [${error?.code ?? "?"}] ${String(error?.message).slice(0, 200)}`);
    throw new BriefingFailure("save_failed", `Nie udało się zapisać briefingu w tabeli briefings [${error?.code ?? "?"}]. Sprawdź, czy tabela istnieje i czy klucz SUPABASE_SECRET_KEY jest poprawny.`, 503);
  }
  return { id: String(data.id), createdAt: String(data.created_at) };
}
