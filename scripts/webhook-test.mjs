// Polecenia testowe webhooka (serwer: npm run dev):
//   npm run webhook:test             zdarzenie nowa_opinia z sekretem z .env.local (oczekiwany status 200),
//   npm run webhook:test:rezerwacja  zdarzenie nowa_rezerwacja z 2 propozycjami terminów (oczekiwany status 200),
//   npm run webhook:test:powtorka    to samo zdarzenie 2 razy naraz i raz po chwili: ma powstać jeden wpis, reszta to powtórki,
//   npm run webhook:test:bad-secret  zdarzenie ze złym sekretem (oczekiwany status 401),
//   npm run webhook:test:bad-data    poprawny sekret, zdarzenie bez pola type (oczekiwany status 400).
// Odrzucone wywołania i powtórki nie tworzą wpisu w tabeli briefings i nie wywołują modelu.
// Każde uruchomienie ma nowe event_id, więc ponowne polecenie nie jest powtórką poprzedniego.
// Sekret jest wczytywany z .env.local wbudowanym mechanizmem Node i nigdy nie jest wypisywany.
import { randomBytes } from "node:crypto";

const mode = process.argv[2] ?? "ok";
const MODES = { ok: 200, rezerwacja: 200, powtorka: 200, "bad-secret": 401, "bad-data": 400 };
if (!(mode in MODES)) { console.error(`Nieznany tryb „${mode}”. Dostępne: ${Object.keys(MODES).join(", ")}.`); process.exit(1); }
const expected = MODES[mode];
const address = process.env.WEBHOOK_TEST_URL?.trim() || "http://localhost:3000/api/webhook";
const eventId = `evt-${new Date().toISOString().slice(0, 10)}-${randomBytes(4).toString("hex")}`;

// Najbliższy dzień roboczy co najmniej `days` dni od dziś, o 10:00 UTC (11:00 zimą w Polsce).
function workday(days) {
  const date = new Date(); date.setUTCDate(date.getUTCDate() + days); date.setUTCHours(10, 0, 0, 0);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString();
}
const opinion = { event_id: eventId, type: "nowa_opinia",
  data: { klient: "Irena Sowa", ocena: 2, tresc: "Konsultacja była ciekawa, ale podsumowanie PDF nie dotarło po 2 dniach roboczych i nikt nie odpisał na moją reklamację." } };
const reservation = { event_id: eventId, type: "nowa_rezerwacja",
  data: { klient: "Marek Zając", email: "marek.zajac@example.com", usluga: "Pakiet Kierunek", terminy: [workday(5), workday(7)], temat: "Odpowiedzi na reklamacje w sklepie internetowym" } };
const event = mode === "rezerwacja" ? reservation : opinion;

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

async function send() {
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
  return { status: response.status, ok: response.ok, json, text };
}

function show({ status, ok, json, text }, prefix = "") {
  const zgodny = status === expected;
  console.log(`${prefix}Status odpowiedzi: ${status} ${zgodny ? "(zgodny z oczekiwanym)" : `(OCZEKIWANO ${expected})`}`);
  if (json?.powtorka) console.log(`${prefix}${json.komunikat}`);
  else if (ok && json?.reakcja) {
    const r = json.reakcja;
    console.log(`${prefix}Zapisano wiersz nr ${json.id}: ${json.skrot}\n\nCo się stało: ${r.co_sie_stalo}\nPilność: ${r.pilnosc} — ${r.uzasadnienie_pilnosci}\nPropozycja: ${r.propozycja}`);
  } else {
    console.log(`${prefix}Odpowiedź: ${json?.error ? `[${json.error.code}] ${json.error.message}` : text.slice(0, 300)}`);
    if (json?.id) console.log(`${prefix}Zapisano wiersz nr ${json.id}: ${json.skrot}`);
    else if (!ok) console.log(`${prefix}Wywołanie odrzucone: bez wpisu w briefings i bez wywołania modelu.`);
  }
  return zgodny;
}

const opis = { ok: "zdarzenie nowa_opinia", rezerwacja: "zdarzenie nowa_rezerwacja", powtorka: "to samo zdarzenie 2 razy naraz, potem trzeci raz",
  "bad-secret": "zdarzenie ze ZŁYM sekretem", "bad-data": "zdarzenie BEZ pola type" }[mode];
console.log(`Wysyłam ${opis} (${body.event_id}) na ${address}; oczekiwany status: ${expected}`);

if (mode !== "powtorka") process.exit(show(await send()) ? 0 : 1);

// Powtórka: dwa identyczne zdarzenia równocześnie, potem trzecie. Oczekiwany dokładnie jeden nowy wpis.
const results = [...await Promise.all([send(), send()]), await send()];
let allOk = true;
results.forEach((result, index) => { console.log(`\n[${index + 1}/3${index < 2 ? ", równocześnie" : ", po chwili"}]`); allOk = show(result, "  ") && allOk; });
const created = results.filter(result => result.json && !result.json.powtorka && result.json.id);
const ids = new Set(results.map(result => result.json?.id).filter(Boolean));
console.log(`\nNowe wpisy: ${created.length}, powtórki: ${results.filter(result => result.json?.powtorka).length}, różne numery wpisów: ${ids.size}`);
const passed = allOk && created.length === 1 && ids.size === 1;
console.log(passed ? "Wynik: jeden wpis, pozostałe wywołania rozpoznane jako powtórki." : "Wynik: NIEZGODNY z oczekiwanym (miał powstać dokładnie jeden wpis).");
process.exit(passed ? 0 : 1);
