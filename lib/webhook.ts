import "server-only";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { APICallError, generateText, Output } from "ai";
import { z } from "zod";
import { briefingModelId } from "./model";
import { BriefingFailure } from "./briefing-error";
import { claimWebhookEvent, finishWebhookEvent, releaseWebhookEvent } from "./briefing-store";
import { czasPL } from "./briefing-format";
import { webhookPrompt, type WebhookEvent } from "./webhook-events";

export { parseWebhookEvent, webhookEventSchema, type WebhookEvent } from "./webhook-events";
export const MAX_EVENT_BYTES = 50_000;

const reactionSchema = z.strictObject({
  co_sie_stalo: z.string(), pilnosc: z.enum(["niska", "średnia", "wysoka"]), uzasadnienie_pilnosci: z.string(), propozycja: z.string(),
});
const reactionOk = (r: z.infer<typeof reactionSchema>) =>
  [r.co_sie_stalo, r.uzasadnienie_pilnosci, r.propozycja].every(text => text.trim() && text.length <= 600);

// Przetwarza poprawne zdarzenie. Kolejność chroni przed podwójną pracą:
// 1) konfiguracja, 2) zajęcie event_id wpisem „w toku” (unikalny indeks: powtórka kończy się tutaj, bez modelu),
// 3) model z instrukcją właściwą dla typu, 4) uzupełnienie tego samego wpisu wynikiem.
// Gdy model zawiedzie, wpis dostaje status „błąd” (zdarzenie nie ginie). Gdy upłynie limit czasu, zajęcie jest
// zwalniane, żeby nadawca mógł wysłać zdarzenie ponownie.
export async function handleWebhookEvent(event: WebhookEvent, signal?: AbortSignal) {
  const missing: string[] = [];
  if (!process.env.OPENROUTER_API_KEY?.trim()) missing.push("OPENROUTER_API_KEY");
  if (!briefingModelId()) missing.push("OPENROUTER_BRIEFING_MODEL lub OPENROUTER_MODEL");
  if (!process.env.SUPABASE_URL?.trim()) missing.push("SUPABASE_URL");
  if (!process.env.SUPABASE_SECRET_KEY?.trim()) missing.push("SUPABASE_SECRET_KEY");
  if (missing.length) throw new BriefingFailure("missing_configuration", `Brak konfiguracji na serwerze: ustaw ${missing.join(", ")}.`, 503);

  const startedAt = new Date();
  const header = `ZDARZENIE (webhook) — typ: ${event.type}, id: ${event.event_id}`;
  const claim = await claimWebhookEvent(event.event_id, `${header}\n\nW toku: agent przygotowuje reakcję.`,
    { schemat: 3, czasUTC: startedAt.toISOString(), zdarzenie: event });
  if (claim.duplicate) {
    const godzina = czasPL(claim.existing.createdAt);
    return { powtorka: true as const, id: claim.existing.id, status: claim.existing.status, wyzwalacz: "webhook" as const, godzina,
      godzinaUTC: claim.existing.createdAt, skrot: `powtórka · ${event.event_id} · wpis nr ${claim.existing.id}`,
      komunikat: `To powtórka: zdarzenie ${event.event_id} przyjęto już ${godzina} (wpis nr ${claim.existing.id}, status: ${claim.existing.status}). Nie wywołano modelu i nie utworzono nowego wpisu.`,
      reakcja: null };
  }

  const prompt = webhookPrompt(event, startedAt);
  const abort = AbortSignal.any([AbortSignal.timeout(55_000), ...(signal ? [signal] : [])]);
  const model = briefingModelId()!;
  const openrouter = createOpenRouter({ apiKey: process.env.OPENROUTER_API_KEY!.trim() });
  let reaction: z.infer<typeof reactionSchema> | null = null, problem = "";
  try {
    for (let attempt = 0; attempt < 2 && !reaction; attempt++) {
      const result = await generateText({
        model: openrouter(model, { structuredOutputs: { strict: true }, provider: { require_parameters: true }, reasoning: { effort: "low" } }),
        output: Output.object({ name: "reakcja_na_zdarzenie", schema: reactionSchema }),
        instructions: prompt.instructions,
        messages: [{ role: "user", content: prompt.content }],
        abortSignal: abort, maxRetries: 0,
      });
      const parsed = result.finishReason === "stop" ? reactionSchema.safeParse(result.output) : null;
      if (parsed?.success && reactionOk(parsed.data)) reaction = parsed.data; else problem = "model nie przygotował reakcji w wymaganym formacie";
    }
  } catch (error) {
    if (abort.aborted) {
      await releaseWebhookEvent(claim.id);
      throw new BriefingFailure("timeout", "Upłynął limit czasu przygotowania reakcji. Nic nie zapisano; zdarzenie można wysłać ponownie.", 408);
    }
    const code = APICallError.isInstance(error) ? error.statusCode : undefined;
    problem = `model nie odpowiedział${code ? ` (kod ${code})` : ""}`;
  }

  const content = reaction
    ? [header, "", `Co się stało: ${reaction.co_sie_stalo.trim()}`, `Pilność: ${reaction.pilnosc} — ${reaction.uzasadnienie_pilnosci.trim()}`, `Propozycja: ${reaction.propozycja.trim()}`, "",
       "To notatka dla człowieka; agent niczego nie wysłał."].join("\n")
    : [header, "", `BŁĄD: ${problem}. Zdarzenie zapisano bez reakcji (pełna treść w danych źródłowych).`].join("\n");
  const status = reaction ? "ok" as const : "błąd" as const;
  await finishWebhookEvent(claim.id, { content, status,
    sources: { schemat: 3, czasUTC: startedAt.toISOString(), zdarzenie: event, fakty: prompt.facts, reakcja: reaction, model: reaction ? model : null } });
  const godzina = czasPL(claim.createdAt);
  return { powtorka: false as const, id: claim.id, status, wyzwalacz: "webhook" as const, godzina, godzinaUTC: claim.createdAt,
    skrot: `webhook · ${status} · ${godzina}`, reakcja: reaction };
}
