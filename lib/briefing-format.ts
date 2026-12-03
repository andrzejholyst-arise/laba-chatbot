// Czyste funkcje briefingu (bez dostępu do sieci i bazy), osobno, żeby dało się je testować.
export type BriefingStatus = "ok" | "częściowy" | "błąd";

const WMO: Record<number, string> = {
  0: "bezchmurnie", 1: "przeważnie bezchmurnie", 2: "częściowe zachmurzenie", 3: "pochmurno", 45: "mgła", 48: "mgła osadzająca szron",
  51: "lekka mżawka", 53: "umiarkowana mżawka", 55: "gęsta mżawka", 56: "lekka marznąca mżawka", 57: "gęsta marznąca mżawka",
  61: "słaby deszcz", 63: "umiarkowany deszcz", 65: "silny deszcz", 66: "lekki marznący deszcz", 67: "silny marznący deszcz",
  71: "słaby śnieg", 73: "umiarkowany śnieg", 75: "silny śnieg", 77: "ziarna śniegu", 80: "słabe przelotne opady deszczu",
  81: "umiarkowane przelotne opady deszczu", 82: "silne przelotne opady deszczu", 85: "słabe przelotne opady śniegu",
  86: "silne przelotne opady śniegu", 95: "burza", 96: "burza z lekkim gradem", 99: "burza z silnym gradem",
};
export const opisPogody = (code: number) => WMO[code] ?? "brak opisu kodu pogody";

// Status: błąd = żadne źródło nie dało danych (model nie jest wywoływany); częściowy = czegoś brakuje; ok = komplet.
export function briefingStatus(input: { weather: boolean; rates: number; ratesTotal: number; news: "ok" | "empty" | "failed"; summary: boolean }): BriefingStatus {
  if (!input.weather && input.rates === 0 && input.news !== "ok") return "błąd";
  return input.weather && input.rates === input.ratesTotal && input.news === "ok" && input.summary ? "ok" : "częściowy";
}

const numbersIn = (text: string) => (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map(value => Number(value.replace(",", ".")));
// Model ma użyć wyłącznie liczb z pobranych danych: zwraca liczby z podsumowania, których nie ma w danych.
export function ungroundedNumbers(summary: string, facts: string) {
  const allowed = new Set(numbersIn(facts));
  return numbersIn(summary).filter(value => !allowed.has(value));
}

const warsawParts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const czasFormat = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw", timeZoneName: "short" });

// Czas polski (Europe/Warsaw) z dopiskiem strefy (CET zimą, CEST latem), np. "3 gru 2026, 18:35 CET".
// Zapis w bazie i w polach ISO zawsze pozostaje w UTC.
export const czasPL = (value: Date | string) => czasFormat.format(new Date(value));

// Przesunięcie Europe/Warsaw względem UTC w milisekundach dla danej chwili.
function warsawOffset(at: number) {
  const p = Object.fromEntries(warsawParts.formatToParts(new Date(at)).map(part => [part.type, part.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at;
}
// Granice polskiej doby (w UTC), do której należy chwila: [start, koniec).
export function warsawDay(now = new Date()) {
  const p = Object.fromEntries(warsawParts.formatToParts(now).map(part => [part.type, part.value]));
  const midnight = (day: number) => { // północ polska danego dnia jako chwila UTC
    const wall = Date.UTC(+p.year, +p.month - 1, day);
    let instant = wall - warsawOffset(wall);
    instant = wall - warsawOffset(instant);
    return new Date(instant);
  };
  return { date: `${p.year}-${p.month}-${p.day}`, startUtc: midnight(+p.day).toISOString(), endUtc: midnight(+p.day + 1).toISOString() };
}
