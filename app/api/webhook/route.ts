import { hasAutomationSecret } from "../../../lib/automation-auth";
import { BriefingFailure } from "../../../lib/briefing-error";
import { handleWebhookEvent, MAX_EVENT_BYTES, parseWebhookEvent } from "../../../lib/webhook";

// Czas pracy jak w innych endpointach z modelem (60 s pracy + zapas na zamknięcie odpowiedzi).
export const maxDuration = 65;

// Endpoint dla automatu: zamiast sesji sprawdza sekret z nagłówka Authorization (WEBHOOK_SECRET).
export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  const fail = (code: string, message: string, status: number) => Response.json({ error: { code, message } }, { status, headers });
  // Pierwsza operacja: sekret. Bez zmiennej lub przy złym nagłówku nie czytamy body i nie wołamy modelu.
  if (!hasAutomationSecret(request, "WEBHOOK_SECRET")) return fail("unauthorized", "Brak dostępu.", 401);

  let raw: string;
  try { raw = await request.text(); } catch { return fail("invalid_request", "Nie udało się odczytać treści żądania.", 400); }
  if (new TextEncoder().encode(raw).byteLength > MAX_EVENT_BYTES) return fail("too_large", `Zdarzenie jest zbyt duże (limit ${MAX_EVENT_BYTES / 1000} KB).`, 413);
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return fail("invalid_json", "Treść żądania nie jest poprawnym JSON-em.", 400); }
  // Walidacja przed zajęciem event_id: zdarzenie z błędnymi danymi nie blokuje późniejszej, poprawnej wysyłki.
  const parsed = parseWebhookEvent(json);
  if (!parsed.ok) return fail("invalid_event", parsed.message, 400);

  try {
    const result = await handleWebhookEvent(parsed.event, request.signal);
    console.log(`[webhook] ${result.skrot} · nr ${result.id} · zdarzenie ${parsed.event.event_id}`);
    // Powtórka to 200: nadawca nie powinien ponawiać, a model nie był wywołany.
    if (result.powtorka) return Response.json(result, { headers });
    if (result.status === "błąd") return Response.json({ ...result, error: { code: "model_failed", message: "Model nie przygotował reakcji. Zdarzenie zapisano ze statusem „błąd”." } }, { status: 502, headers });
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof BriefingFailure) return fail(error.code, error.message, error.status);
    return fail("webhook_error", "Nie udało się przetworzyć zdarzenia.", 502);
  }
}
