import "server-only";
import { z } from "zod";
import type { createServerClient } from "@supabase/ssr";
import { storedMissionResultSchema, type MissionResponse } from "./missions";

// Klient zalogowanej osoby (klucz publishable + ciasteczka). Dostęp do wierszy pilnuje RLS,
// a kolumnę user_id wypełnia baza. Nie przyjmujemy user_id od przeglądarki ani od modelu.
type Db = ReturnType<typeof createServerClient>;
export const RECENT_RUNS = 5;

export type SavedRun = { id: string; createdAt: string; mission: string; input: Record<string, string>; result: MissionResponse };

// Kolumny input i result mogą być jsonb albo tekstem z JSON-em; obsługujemy oba warianty.
const asJson = (value: unknown) => { if (typeof value !== "string") return value; try { return JSON.parse(value); } catch { return null; } };
const rowSchema = z.object({ id: z.union([z.string(), z.number()]), created_at: z.string(), mission: z.string(), input: z.unknown(), result: z.unknown() });

export async function saveMissionRun(db: Db, run: { mission: string; input: Record<string, string>; result: MissionResponse }) {
  const { saved, saveError, ...stored } = run.result;
  void saved; void saveError;
  const { error } = await db.from("mission_runs").insert({ mission: run.mission, input: run.input, result: stored });
  return error ? { ok: false as const, code: error.code ?? "?", message: error.message } : { ok: true as const };
}

export async function listMissionRuns(db: Db, mission: string): Promise<SavedRun[]> {
  const { data, error } = await db.from("mission_runs").select("id, created_at, mission, input, result")
    .eq("mission", mission).order("created_at", { ascending: false }).limit(RECENT_RUNS);
  if (error) throw new Error(`[${error.code ?? "?"}] ${error.message}`);
  return ((data ?? []) as unknown[]).flatMap(row => {
    const parsed = rowSchema.safeParse(row);
    const result = parsed.success ? storedMissionResultSchema.safeParse(asJson(parsed.data.result)) : null;
    const input = parsed.success ? z.record(z.string(), z.string()).safeParse(asJson(parsed.data.input)) : null;
    // Wiersz o nieoczekiwanym kształcie pomijamy, zamiast wyświetlać nieprawidłowe dane.
    return parsed.success && result?.success && input?.success
      ? [{ id: String(parsed.data.id), createdAt: parsed.data.created_at, mission: parsed.data.mission, input: input.data, result: result.data }] : [];
  });
}
