// Stały, publiczny adres aplikacji: pełne adresy w podglądzie linku (metadataBase) i adres na końcu /rolka.
// NEXT_PUBLIC_SITE_URL (wstawiany przy buildzie) ma pierwszeństwo, np. lokalnie albo dla innego wdrożenia.
// Przekierowania logowania NIE korzystają z tego adresu: biorą adres z bieżącego żądania (lib/request-origin.ts).
export const PRODUCTION_SITE_URL = "https://agent.holyst.pl";

export function siteUrl(): URL {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (raw) {
    try {
      const url = new URL(raw);
      if (url.protocol === "https:" || url.hostname === "localhost") return new URL(url.origin);
    } catch { /* Niepoprawna wartość: zostaje adres produkcyjny. */ }
  }
  return new URL(PRODUCTION_SITE_URL);
}
