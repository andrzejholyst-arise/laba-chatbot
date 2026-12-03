// Polecenia testowe webhooka (serwer: npm run dev):
//   npm run webhook:test             poprawne zdarzenie z sekretem z .env.local (oczekiwany status 200),
//   npm run webhook:test:bad-secret  to samo zdarzenie ze złym sekretem (oczekiwany status 401),
//   npm run webhook:test:bad-data    poprawny sekret, zdarzenie bez pola type (oczekiwany status 400).
// Odrzucone wywołania nie tworzą wpisu w tabeli briefings i nie wywołują modelu.
// Sekret jest wczytywany z .env.local wbudowanym mechanizmem Node i nigdy nie jest wypisywany.
import { randomBytes } from "node:crypto";

const mode = process.argv[2] ?? "ok";
const MODES = { ok: 200, "bad-secret": 401, "bad-data": 400 };
if (!(mode in MODES)) { console.error(`Nieznany tryb „${mode}”. Dostępne: ${Object.keys(MODES).join(", ")}.`); process.exit(1); }
const expected = MODES[mode];
const address = process.env.WEBHOOK_TEST_URL?.trim() || "http://localhost:3000/api/webhook";
const event = {
  event_id: "evt-101", type: "nowa_opinia",
  data: { klient: "Irena Sowa", ocena: 2, tresc: "Kurs był ciekawy, ale kubek pękł po tygodniu i nikt nie odpisał na moją reklamację." },
};

let secret;
if (mode === "bad-secret") {
  // Losowa wartość, której na pewno nie ma w konfiguracji; .env.local nie jest potrzebny.
  secret = `zly-sekret-${randomBytes(8).toString("hex")}`;
} else {
  try { process.loadEnvFile(".env.local"); } catch { /* zmienna może być ustawiona w środowisku */ }
  secret = process.env.WEBHOOK_SECRET?.trim();
  if (!secret) { console.error("Brak zmiennej WEBHOOK_SECRET (w .env.local lub w środowisku). Uruchom polecenie w katalogu projektu."); process.exit(1); }
}
const { type: _pominiete, ...withoutType } = event;
const body = mode === "bad-data" ? withoutType : event;

const opis = { ok: "poprawne zdarzenie", "bad-secret": "zdarzenie ze ZŁYM sekretem", "bad-data": "zdarzenie BEZ pola type" }[mode];
console.log(`Wysyłam ${opis} (${body.event_id}) na ${address}; oczekiwany status: ${expected}`);
let response;
try {
  response = await fetch(address, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(75_000) });
} catch (error) {
  console.error(error?.name === "TimeoutError" ? "Serwer nie odpowiedział w 75 sekund." : `Serwer nie odpowiada pod ${address}. Uruchom go poleceniem npm run dev i spróbuj ponownie.`);
  process.exit(1);
}
const text = await response.text();
let json = null;
try { json = JSON.parse(text); } catch { /* odpowiedź nie jest JSON-em */ }
const zgodny = response.status === expected;
console.log(`Status odpowiedzi: ${response.status} ${zgodny ? "(zgodny z oczekiwanym)" : `(OCZEKIWANO ${expected})`}`);

if (response.ok && json?.reakcja) {
  const r = json.reakcja;
  console.log(`Zapisano wiersz nr ${json.id}: ${json.skrot}\n\nCo się stało: ${r.co_sie_stalo}\nPilność: ${r.pilnosc} — ${r.uzasadnienie_pilnosci}\nPropozycja: ${r.propozycja}`);
} else {
  console.log(`Odpowiedź: ${json?.error ? `[${json.error.code}] ${json.error.message}` : text.slice(0, 300)}`);
  if (json?.id) console.log(`Zapisano wiersz nr ${json.id}: ${json.skrot}`);
  else if (!response.ok) console.log("Wywołanie odrzucone: bez wpisu w briefings i bez wywołania modelu.");
}
process.exit(zgodny ? 0 : 1);
