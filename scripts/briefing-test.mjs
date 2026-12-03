// npm run briefing:test: wywołuje /api/cron/morning na lokalnym serwerze (http://localhost:3000).
// npm run briefing:prod: to samo, ale pod adresem APP_URL z .env.local (aplikacja na Vercel).
// Sekret jest wczytywany z .env.local wbudowanym mechanizmem Node i nigdy nie jest wypisywany.
const production = process.argv[2] === "prod";

try { process.loadEnvFile(".env.local"); }
catch { console.error("Nie mogę wczytać pliku .env.local. Uruchom polecenie w katalogu projektu."); process.exit(1); }
const secret = process.env.CRON_SECRET?.trim();
if (!secret) { console.error("W .env.local brakuje zmiennej CRON_SECRET."); process.exit(1); }

let base = "http://localhost:3000";
if (production) {
  const appUrl = process.env.APP_URL?.trim();
  if (!appUrl) { console.error("W .env.local brakuje zmiennej APP_URL. Dopisz linię APP_URL=https://adres-twojej-aplikacji.vercel.app"); process.exit(1); }
  let url;
  try { url = new URL(appUrl); } catch { console.error("APP_URL nie jest poprawnym adresem. Wpisz go w całości, np. https://adres-twojej-aplikacji.vercel.app"); process.exit(1); }
  // Sekret idzie w nagłówku, więc poza localhostem wymagamy https.
  if (url.protocol !== "https:" && url.hostname !== "localhost") { console.error("APP_URL musi zaczynać się od https://, żeby sekret nie szedł otwartym tekstem."); process.exit(1); }
  base = url.origin;
}
const address = `${base}/api/cron/morning`;
console.log(`Wywołuję ${address}`);

let response;
try {
  response = await fetch(address, { headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(75_000) });
} catch (error) {
  console.error(error?.name === "TimeoutError"
    ? "Serwer nie odpowiedział w 75 sekund."
    : production ? `Aplikacja nie odpowiada pod adresem ${base}. Sprawdź APP_URL i czy wdrożenie działa.` : "Serwer nie odpowiada na http://localhost:3000. Uruchom go poleceniem npm run dev i spróbuj ponownie.");
  process.exit(1);
}
const text = await response.text();
let body = null;
try { body = JSON.parse(text); } catch { /* odpowiedź nie jest JSON-em */ }
console.log(`Status odpowiedzi: ${response.status}`);
if (response.ok && body?.utworzony === false) {
  console.log(body.komunikat);
} else if (response.ok && body?.content) {
  console.log(`Briefing nr ${body.id}: ${body.skrot} (UTC: ${body.godzinaUTC})\n\n${body.content}`);
} else {
  console.log(`Błąd: ${body?.error?.message ?? text.slice(0, 300)}`);
  if (body?.id) console.log(`Zapisano wiersz nr ${body.id}: ${body.skrot}\n\n${body.content ?? ""}`);
  process.exit(1);
}
