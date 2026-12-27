// Ceny modeli do SZACUNKU kosztów w panelu /admin/dashboard. Jedyne miejsce z cenami.
// Aplikacja nie zapisuje kosztu wywołań (api_usage ma tylko tokeny i nazwę modelu),
// więc koszt liczymy: tokeny × cena. To szacunek, nie faktura OpenRouter.
//
// Klucz: identyfikator modelu dokładnie tak, jak zapisuje go kolumna api_usage.model
// (np. "dostawca/nazwa-modelu"). Wartości: USD za 1 000 000 tokenów, z cennika OpenRouter.
// Model bez wpisu = koszt „brak danych” (nie zero). Panel wypisuje modele bez ceny.
//
// Przykład wpisu:
//   "dostawca/nazwa-modelu": { input: 0.5, output: 1.5 },
export const PRICE_CURRENCY = "USD";
export const MODEL_PRICES: Record<string, { input: number; output: number }> = {
  // Sprawdzone 2026-12-27 w publicznym cenniku OpenRouter (GET /api/v1/models i /api/v1/embeddings/models).
  // Model czatu. Rozumowanie (internal_reasoning) kosztuje tyle co wyjście; tokeny z pamięci
  // podręcznej są tańsze (0,0825), ale nie zapisujemy ich osobno, więc liczymy pełną cenę wejścia.
  "google/gemini-3.8-flash": { input: 0.825, output: 4.125 },
  // Embeddingi bazy wiedzy (lib/model.ts): tylko tokeny wejściowe.
  "openai/text-embedding-3-small": { input: 0.02, output: 0 },
  // Obrazy (.env.example). Uwaga: OpenRouter liczy wygenerowany obraz osobno (image_output 60 USD za 1 mln
  // tokenów obrazu); tu przyjmujemy cenę tekstowego wyjścia, więc koszt obrazów może być zaniżony.
  "google/gemini-3.1-flash-image-preview": { input: 0.5, output: 3 },
};

// Koszt jednego wiersza api_usage albo null, gdy nie da się go policzyć.
// Wiersz z kilkoma modelami (rozmowa z tytułem, obrazem itp.) nie ma podziału tokenów
// na modele, więc liczymy go tylko wtedy, gdy wszystkie mają tę samą cenę.
export function estimateCost(model: string | null, inputTokens: number, outputTokens: number): number | null {
  if (!inputTokens && !outputTokens) return 0;
  if (!model) return null;
  const prices = model.split(",").map(name => MODEL_PRICES[name.trim()]);
  if (prices.some(price => !price)) return null;
  const [first] = prices;
  if (prices.some(price => price.input !== first.input || price.output !== first.output)) return null;
  return (inputTokens * first.input + outputTokens * first.output) / 1_000_000;
}
