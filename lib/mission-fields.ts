// Czyste funkcje pól misji, używane przez serwer i przeglądarkę (bez instrukcji dla modelu).
export type ListRule = { min: number; max: number; itemMax: number };

// "a, b ,c" -> ["a","b","c"]; puste elementy pomijamy.
export function parseList(value: string) {
  return value.split(",").map(item => item.trim()).filter(Boolean);
}
export function listProblem(value: string, rule: ListRule): string | null {
  const items = parseList(value);
  if (items.length < rule.min || items.length > rule.max) return `Podaj od ${rule.min} do ${rule.max} pozycji oddzielonych przecinkami.`;
  if (items.some(item => item.length > rule.itemMax)) return `Każda pozycja może mieć najwyżej ${rule.itemMax} znaków.`;
  if (new Set(items.map(item => item.toLocaleLowerCase("pl"))).size !== items.length) return "Pozycje nie mogą się powtarzać.";
  return null;
}
