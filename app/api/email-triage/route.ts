import { verifiedUser } from "../../../lib/auth";
import { sameOrigin } from "../../../lib/request-origin";
import { TaskBudget } from "../../../lib/task-budget";
import { chatModelId } from "../../../lib/model";
import { MAX_EMAILS, MAX_EMAIL_CHARS, splitEmails, triageRequestSchema, type TriageItem } from "../../../lib/email-triage";
import { triageEmail, triageError } from "../../../lib/triage-mail";
import { startUsage, UsageError, usageErrorResponse, type UsageRecord } from "../../../lib/usage";

export const maxDuration = 65;
const CONCURRENCY = 5;

export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  const fail = (code: string, message: string, status: number) => Response.json({ error: { code, message } }, { status, headers });
  // Pierwsza operacja: sesja. Bez niej nie czytamy body ani nie wywołujemy modelu.
  const user = await verifiedUser(request);
  if (!user) return fail("unauthorized", "Sesja wygasła. Zaloguj się ponownie.", 401);
  if (!sameOrigin(request)) return fail("forbidden", "Niedozwolone źródło żądania.", 403);
  let text: string;
  try {
    const parsed = triageRequestSchema.safeParse(await request.json());
    if (!parsed.success) return fail("invalid_request", "Wklej tekst maili (maksymalnie 60 000 znaków).", 400);
    text = parsed.data.text;
  } catch { return fail("invalid_request", "Nieprawidłowy format żądania.", 400); }
  const emails = splitEmails(text);
  if (!emails.length) return fail("empty", "Wklej przynajmniej jeden mail. Maile oddziel linią z samymi trzema myślnikami (---).", 400);
  if (emails.length > MAX_EMAILS) return fail("too_many", `Wklejono ${emails.length} maili. Najwyżej ${MAX_EMAILS} naraz.`, 400);
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const model = chatModelId();
  if (!apiKey || !model) return fail("missing_configuration", "Brak konfiguracji: ustaw OPENROUTER_API_KEY i OPENROUTER_MODEL na serwerze.", 503);

  let usage: UsageRecord;
  try { usage = await startUsage(user, "/api/email-triage"); }
  catch (error) {
    if (error instanceof UsageError) return usageErrorResponse(error, headers);
    return fail("usage_unavailable", "Nie udało się sprawdzić limitu użycia. Spróbuj ponownie za chwilę.", 503);
  }
  const budget = new TaskBudget(request.signal);
  const results: TriageItem[] = new Array(emails.length);
  let next = 0;
  // Każdy mail ma własne wywołanie modelu; błąd jednego nie psuje pozostałych.
  const worker = async () => {
    while (next < emails.length) {
      const index = next++;
      if (emails[index].length > MAX_EMAIL_CHARS) {
        results[index] = { index, ok: false, error: { code: "too_long", message: `Ten mail jest za długi (limit ${MAX_EMAIL_CHARS} znaków). Skróć go i spróbuj ponownie.` } };
        continue;
      }
      try {
        const result = await budget.waitFor(triageEmail({ request, email: emails[index], apiKey, model, signal: budget.signal, meter: usage.meter }));
        results[index] = { index, ok: true, result };
      } catch (error) {
        const failure = triageError(error, budget.signal.aborted);
        results[index] = { index, ok: false, error: { code: failure.code, message: budget.reason === "time_limit" ? "Upłynął limit 60 sekund. Spróbuj ponownie z mniejszą liczbą maili." : failure.message } };
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, emails.length) }, worker));
    return Response.json({ results }, { headers });
  } finally { budget.dispose(); await usage.finish(); }
}
