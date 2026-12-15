import { TaskBudget } from "../../../lib/task-budget";
import { z } from "zod";
import { verifiedUser } from "../../../lib/auth";
import { sameOrigin } from "../../../lib/request-origin";
import { ImageUploadError, readChatBody } from "../../../lib/chat-upload";
import { analysisRequestSchema } from "../../../lib/analysis";
import { analyzeMessage, analysisError } from "../../../lib/analyze-message";
import { chatResponse } from "../../../lib/agent-chat";
import { chatModelId } from "../../../lib/model";
import { startUsage, UsageError, usageErrorResponse } from "../../../lib/usage";

// Czas pracy wynosi 60 s; zapas hostingu służy tylko domknięciu streamu.
export const maxDuration = 65;
const requestSchema = z.discriminatedUnion("mode", [
  analysisRequestSchema.extend({ mode: z.literal("analyze") }),
  z.strictObject({
    mode: z.literal("chat"), messages: z.array(z.unknown()),
    responseFormat: z.enum(["text", "audio"]).optional(),
    id: z.string().optional(),
    conversationId: z.uuid().optional(),
    trigger: z.enum(["submit-message", "regenerate-message"]).optional(),
    messageId: z.string().optional(),
  }),
]);

export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  let budget: TaskBudget | undefined;
  const fail = (code: string, message: string, status: number) => { budget?.dispose(); return Response.json({ error: { code, message } }, { status, headers }); };
  // Pierwsza operacja: sesja. Bez niej nie czytamy body ani nie wywołujemy dostawcy.
  const user = await verifiedUser(request);
  if (!user) return fail("unauthorized", "Sesja wygasła. Zaloguj się ponownie.", 401);
  if (!sameOrigin(request)) return fail("forbidden", "Niedozwolone źródło żądania.", 403);
  budget = new TaskBudget(request.signal);
  let body;
  try {
    const parsed = requestSchema.safeParse(await budget.waitFor(readChatBody(request)));
    if (!parsed.success) return fail("invalid_request", "Nieprawidłowe dane. Wybierz mode: chat albo analyze i przekaż wiadomość w odpowiednim formacie.", 400);
    body = parsed.data;
  } catch (error) {
    if (budget.reason === "time_limit") return fail("task_timeout", "Upłynął limit 60 sekund na zadanie.", 408);
    return fail("invalid_request", error instanceof ImageUploadError ? error.message : "Nieprawidłowy format żądania.", error instanceof ImageUploadError ? error.status : 400);
  }
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const model = chatModelId();
  if (!apiKey || !model) return fail("missing_configuration", "Brak konfiguracji: ustaw OPENROUTER_API_KEY i OPENROUTER_MODEL na serwerze i uruchom ponownie aplikację lub wykonaj ponowne wdrożenie.", 503);
  if (body.mode === "chat") return chatResponse(request, body, apiKey, model, budget);

  const signal = budget.signal;
  let usage;
  try { usage = await budget.waitFor(startUsage(user, "/api/agent analyze")); }
  catch (error) {
    budget.dispose();
    if (error instanceof UsageError) return usageErrorResponse(error, headers);
    return fail("task_timeout", "Upłynął limit 60 sekund na zadanie.", 408);
  }
  try {
    const result = await budget.waitFor(analyzeMessage({ message: body.message, variant: body.variant, apiKey, model, signal, meter: usage.meter }));
    return Response.json(result, { headers });
  } catch (error) {
    const failure = analysisError(error, signal.aborted);
    return fail(failure.code, failure.message, failure.status);
  } finally { budget.dispose(); await usage.finish(); }
}
