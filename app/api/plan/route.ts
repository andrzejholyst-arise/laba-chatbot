import { verifiedUser } from "../../../lib/auth";
import { sameOrigin } from "../../../lib/request-origin";
import { TaskBudget } from "../../../lib/task-budget";
import { chatModelId } from "../../../lib/model";
import { userDb } from "../../../lib/user-db";
import { triageError } from "../../../lib/triage-mail";
import { makeWeekPlan } from "../../../lib/week-plan-run";
import { planRequestSchema, planSettingsSchema, settingsFromNote, settingsToNote, SETTINGS_NOTE_PATTERN } from "../../../lib/week-plan";
import { startUsage, UsageError, usageErrorResponse, type UsageRecord } from "../../../lib/usage";

export const maxDuration = 65;
const headers = { "Cache-Control": "no-store" };
const fail = (code: string, message: string, status: number) => Response.json({ error: { code, message } }, { status, headers });

// Stałe terminy trzymamy w tabeli notes (RLS: tylko własne wiersze), przez klienta zalogowanej osoby.
async function settingsNote(request: Request) {
  const db = await userDb(request);
  const { data, error } = await db.from("notes").select("id, content").like("content", SETTINGS_NOTE_PATTERN)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return { db, note: data as { id: number; content: string } | null };
}

export async function GET(request: Request) {
  if (!await verifiedUser(request)) return fail("unauthorized", "Sesja wygasła. Zaloguj się ponownie.", 401);
  try {
    const { note } = await settingsNote(request);
    return Response.json({ ustawienia: settingsFromNote(note?.content) }, { headers });
  } catch { return fail("settings_unavailable", "Nie udało się wczytać zapisanych terminów.", 503); }
}

export async function PUT(request: Request) {
  if (!await verifiedUser(request)) return fail("unauthorized", "Sesja wygasła. Zaloguj się ponownie.", 401);
  if (!sameOrigin(request)) return fail("forbidden", "Niedozwolone źródło żądania.", 403);
  let parsed;
  try { parsed = planSettingsSchema.safeParse(await request.json()); }
  catch { return fail("invalid_request", "Nieprawidłowy format żądania.", 400); }
  if (!parsed.success) return fail("invalid_request", "Każde pole może mieć najwyżej 1500 znaków.", 400);
  try {
    const { db, note } = await settingsNote(request);
    const content = settingsToNote(parsed.data);
    const { error } = note ? await db.from("notes").update({ content }).eq("id", note.id) : await db.from("notes").insert({ content });
    if (error) throw error;
    return Response.json({ ustawienia: parsed.data }, { headers });
  } catch { return fail("settings_unavailable", "Nie udało się zapisać terminów. Spróbuj ponownie.", 503); }
}

export async function POST(request: Request) {
  // Pierwsza operacja: sesja. Bez niej nie czytamy body ani nie wywołujemy modelu.
  const user = await verifiedUser(request);
  if (!user) return fail("unauthorized", "Sesja wygasła. Zaloguj się ponownie.", 401);
  if (!sameOrigin(request)) return fail("forbidden", "Niedozwolone źródło żądania.", 403);
  let input;
  try {
    const parsed = planRequestSchema.safeParse(await request.json());
    if (!parsed.success) return fail("invalid_request", "Wpisz listę zadań (najwyżej 6000 znaków). Pozostałe pola mają limit 1500 znaków.", 400);
    input = parsed.data;
  } catch { return fail("invalid_request", "Nieprawidłowy format żądania.", 400); }
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const model = chatModelId();
  if (!apiKey || !model) return fail("missing_configuration", "Brak konfiguracji: ustaw OPENROUTER_API_KEY i OPENROUTER_MODEL na serwerze.", 503);

  let usage: UsageRecord;
  try { usage = await startUsage(user, "/api/plan"); }
  catch (error) {
    if (error instanceof UsageError) return usageErrorResponse(error, headers);
    return fail("usage_unavailable", "Nie udało się sprawdzić limitu użycia. Spróbuj ponownie za chwilę.", 503);
  }
  const budget = new TaskBudget(request.signal);
  try {
    const plan = await budget.waitFor(makeWeekPlan({ ...input, apiKey, model, signal: budget.signal, meter: usage.meter }));
    return Response.json({ plan }, { headers });
  } catch (error) {
    const failure = triageError(error, budget.signal.aborted);
    const message = budget.reason === "time_limit" ? "Upłynął limit 60 sekund. Spróbuj ponownie z krótszą listą."
      : failure.code === "invalid_output" ? "Model nie zwrócił poprawnego planu. Spróbuj ponownie." : failure.message;
    return fail(failure.code, message, 502);
  } finally { budget.dispose(); await usage.finish(); }
}
