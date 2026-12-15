import { verifiedUser } from "../../../lib/auth";
import { sameOrigin } from "../../../lib/request-origin";
import { getAgentStepLimit } from "../../../lib/agent-config";
import { AGENT_TOOL_LIMIT, AGENT_TOOL_TIMEOUT_MS } from "../../../lib/tool-catalog";
import { TaskBudget } from "../../../lib/task-budget";
import { chatModelId } from "../../../lib/model";
import { findMission, missionInputProblems, missionRequestSchema, missionValuesSchema } from "../../../lib/missions";
import { userDb } from "../../../lib/user-db";
import { saveMissionRun } from "../../../lib/mission-runs";
import { missionError, runMission } from "../../../lib/mission-run";
import { startUsage, UsageError, usageErrorResponse, type UsageRecord } from "../../../lib/usage";

// Najdłuższa misja ma 150 s; zapas hostingu służy tylko domknięciu odpowiedzi.
export const maxDuration = 155;

export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  const fail = (code: string, message: string, status: number) => Response.json({ error: { code, message } }, { status, headers });
  // Pierwsza operacja: sesja. Bez niej nie czytamy body ani nie wywołujemy modelu.
  const user = await verifiedUser(request);
  if (!user) return fail("unauthorized", "Sesja wygasła. Zaloguj się ponownie.", 401);
  if (!sameOrigin(request)) return fail("forbidden", "Niedozwolone źródło żądania.", 403);
  let body;
  try { body = missionRequestSchema.safeParse(await request.json()); } catch { return fail("invalid_request", "Nieprawidłowy format żądania.", 400); }
  if (!body.success) return fail("invalid_request", "Nieprawidłowe żądanie misji.", 400);
  const mission = findMission(body.data.mission);
  if (!mission) return fail("unknown_mission", "Nie ma takiej misji.", 404);
  const values = missionValuesSchema(mission).safeParse(body.data.values);
  if (!values.success) return fail("invalid_request", "Dane są za długie: sprawdź limity znaków w polach.", 400);
  // Puste, za krótkie lub nie na temat: nie wołamy modelu, tylko prosimy o uzupełnienie.
  const needsInput = missionInputProblems(mission, values.data);
  if (needsInput.length) return Response.json({ mission: mission.id, executedAt: new Date().toISOString(), noResults: false, needsInput, sections: [], sources: [] }, { headers });
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const model = chatModelId();
  if (!apiKey || !model) return fail("missing_configuration", "Brak konfiguracji: ustaw OPENROUTER_API_KEY i OPENROUTER_MODEL na serwerze.", 503);

  let usage: UsageRecord;
  try { usage = await startUsage(user, "/api/misje"); }
  catch (error) {
    if (error instanceof UsageError) return usageErrorResponse(error, headers);
    return fail("usage_unavailable", "Nie udało się sprawdzić limitu użycia. Spróbuj ponownie za chwilę.", 503);
  }
  const budget = new TaskBudget(request.signal, { steps: getAgentStepLimit(), tools: AGENT_TOOL_LIMIT, taskMs: (mission.timeLimitSeconds ?? 60) * 1000, toolMs: AGENT_TOOL_TIMEOUT_MS });
  try {
    const result = await budget.waitFor(runMission({ mission, values: values.data, apiKey, model, budget, meter: usage.meter }));
    // Zapis tylko dla misji z włączonym saveRuns i tylko gotowych wyników. Błąd zapisu nie psuje wyniku na ekranie.
    if (mission.saveRuns && !result.noResults && !result.needsInput) {
      try {
        const saved = await saveMissionRun(await userDb(request), { mission: mission.id, input: values.data, result });
        if (!saved.ok) console.error(`[misje] zapis wykonania nieudany [${saved.code}] ${saved.message.slice(0, 200)}`);
        return Response.json({ ...result, saved: saved.ok, ...(saved.ok ? {} : { saveError: `Nie udało się zapisać wyniku w historii (kod ${saved.code}).` }) }, { headers });
      } catch {
        return Response.json({ ...result, saved: false, saveError: "Nie udało się zapisać wyniku w historii." }, { headers });
      }
    }
    return Response.json(result, { headers });
  } catch (error) {
    const failure = missionError(error, budget);
    // Diagnostyka tylko w logu serwera (bez klucza i treści zapytań); do przeglądarki idzie stały komunikat.
    const info = error as { name?: string; statusCode?: number; message?: string };
    console.error(`[misje] ${failure.code} | ${info?.name} | status=${info?.statusCode ?? "-"} | ${String(info?.message).slice(0, 300)} | budget=${budget.reason ?? "-"}`);
    return fail(failure.code, failure.message, failure.status);
  } finally { budget.dispose(); await usage.finish(); }
}
