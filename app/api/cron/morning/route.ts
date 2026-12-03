import { createHash, timingSafeEqual } from "node:crypto";
import { BriefingFailure, runMorningBriefing } from "../../../../lib/briefing";

// Czas pracy jak w innych endpointach z modelem (60 s pracy + zapas na zamknięcie odpowiedzi).
export const maxDuration = 65;

// Porównanie stałoczasowe; skróty SHA-256 mają równą długość.
function sameSecret(given: string | null, expected: string) {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return given !== null && timingSafeEqual(digest(given), digest(expected));
}

// Endpoint dla automatu (Vercel Cron): zamiast sesji sprawdza sekret z nagłówka Authorization.
// Odczyt nagłówka z request sprawia, że handler działa przy każdym wywołaniu (Cache Components
// nie prerenderuje GET, który czyta dane żądania), więc nie ma pamięci podręcznej.
export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  const secret = process.env.CRON_SECRET?.trim();
  // Pierwsza operacja: sekret. Bez zmiennej lub przy złym nagłówku nic się nie uruchamia.
  if (!secret || !sameSecret(request.headers.get("authorization"), `Bearer ${secret}`)) {
    return Response.json({ error: { code: "unauthorized", message: "Brak dostępu." } }, { status: 401, headers });
  }
  try {
    // Vercel Cron dodaje nagłówek x-vercel-cron-schedule; bez niego to wywołanie ręczne (np. npm run briefing:prod).
    // Nagłówek jest czytany dopiero po sprawdzeniu sekretu i służy tylko do opisu wyzwalacza.
    const trigger = request.headers.has("x-vercel-cron-schedule") ? "cron" : "ręcznie";
    const briefing = await runMorningBriefing({ trigger, signal: request.signal });
    // Status "błąd": wiersz z przyczyną jest zapisany, a odpowiedź 502 pozwala harmonogramowi odnotować porażkę.
    if (briefing.status === "błąd") return Response.json({ error: { code: "no_data", message: "Żadne źródło danych nie odpowiedziało. Zapisano briefing ze statusem „błąd”." }, id: briefing.id, status: briefing.status, content: briefing.content }, { status: 502, headers });
    return Response.json(briefing, { headers });
  } catch (error) {
    if (error instanceof BriefingFailure) return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status, headers });
    return Response.json({ error: { code: "briefing_error", message: "Nie udało się przygotować briefingu. Nic nie zapisano." } }, { status: 502, headers });
  }
}
