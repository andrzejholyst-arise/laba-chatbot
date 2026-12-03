import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "./app-fixture.mjs";

const EVENT = { event_id: "evt-101", type: "nowa_opinia", data: { klient: "Irena Sowa", ocena: 2, tresc: "Kurs był ciekawy, ale kubek pękł po tygodniu i nikt nie odpisał na moją reklamację." } };
const REACTION = { co_sie_stalo: "Klientka oceniła kurs na 2 z powodu pękniętego kubka i braku odpowiedzi na reklamację.", pilnosc: "wysoka", uzasadnienie_pilnosci: "Reklamacja pozostaje bez odpowiedzi.", propozycja: "Poprosić zespół o sprawdzenie reklamacji i kontakt z klientką." };
const RESERVATION = { event_id: "evt-202", type: "nowa_rezerwacja", data: { klient: "Marek Zając", email: "marek@example.com", usluga: "Pakiet Kierunek",
  terminy: ["2026-12-10T10:00:00+01:00", "2026-12-11T10:00:00+01:00"], temat: "Reklamacje w sklepie" } };

// Atrapa OpenRouter i tabeli briefings w PostgREST: unikalny indeks na event_id (konflikt = 409, kod 23505),
// insert/select/update/delete jak w Supabase. `rows` to stan tabeli po wszystkich operacjach.
function setup(t, { reaction = REACTION, modelStatus = 200, modelWait } = {}) {
  const calls = { openrouter: 0, modelRequests: [], inserts: [], rows: new Map() };
  let nextId = 11;
  const filters = (address) => [...new URL(address).searchParams].filter(([key]) => !["select", "order", "limit"].includes(key))
    .map(([key, value]) => [key, value.replace(/^eq\./, "")]);
  const matching = (address) => [...calls.rows.values()].filter(row => filters(address).every(([key, value]) => String(row[key]) === value));
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const address = String(url);
    if (address === "https://openrouter.ai/api/v1/chat/completions") {
      calls.openrouter++; calls.modelRequests.push(JSON.parse(init.body));
      if (modelWait) await modelWait(init.signal);
      if (modelStatus !== 200) return Response.json({ error: { message: "TAJNE" } }, { status: modelStatus });
      return Response.json({ id: "x", created: 1, model: "test/model", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(reaction) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    }
    if (address.startsWith("http://supabase.test/rest/v1/briefings")) {
      const method = init?.method ?? "GET";
      const accept = new Headers(init?.headers).get("accept") ?? "";
      if (method === "POST") {
        const row = JSON.parse(init.body);
        calls.inserts.push(row);
        if (row.event_id && [...calls.rows.values()].some(other => other.event_id === row.event_id))
          return Response.json({ code: "23505", message: "duplicate key value violates unique constraint \"briefings_event_id_key\"" }, { status: 409 });
        const stored = { id: nextId++, created_at: new Date().toISOString(), ...row };
        calls.rows.set(stored.id, stored);
        return Response.json({ id: stored.id, created_at: stored.created_at }, { status: 201 });
      }
      if (method === "PATCH") {
        const changed = matching(address); for (const row of changed) Object.assign(row, JSON.parse(init.body));
        return Response.json(changed.map(({ id }) => ({ id })));
      }
      if (method === "DELETE") { for (const row of matching(address)) calls.rows.delete(row.id); return new Response(null, { status: 204 }); }
      const found = matching(address).map(({ id, created_at, status }) => ({ id, created_at, status }));
      return accept.includes("object+json") ? Response.json(found[0]) : Response.json(found);
    }
    throw new Error(`Nieoczekiwane wywołanie: ${address}`);
  });
  Object.assign(process.env, { OPENROUTER_API_KEY: "offline", OPENROUTER_MODEL: "test/model", SUPABASE_URL: "http://supabase.test", SUPABASE_SECRET_KEY: "test-only", WEBHOOK_SECRET: "test-only-webhook" });
  delete process.env.OPENROUTER_BRIEFING_MODEL;
  return calls;
}
const post = (POST, body, headers = { authorization: "Bearer test-only-webhook" }, signal) =>
  POST(new Request("http://localhost:3000/api/webhook", { method: "POST", signal, headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));

test("webhook: bez sekretu lub ze złym nagłówkiem 401, bez modelu i bez zapisu", async (t) => {
  const app = await loadApp(t);
  const { POST } = await app("app/api/webhook/route.ts");
  const calls = setup(t);
  assert.equal((await post(POST, EVENT, {})).status, 401, "brak nagłówka");
  assert.equal((await post(POST, EVENT, { authorization: "Bearer inny" })).status, 401, "zły sekret");
  assert.equal((await post(POST, EVENT, { authorization: "test-only-webhook" })).status, 401, "brak słowa Bearer");
  // Sekret cron nie otwiera webhooka.
  process.env.CRON_SECRET = "test-only-cron";
  assert.equal((await post(POST, EVENT, { authorization: "Bearer test-only-cron" })).status, 401);
  delete process.env.WEBHOOK_SECRET;
  assert.equal((await post(POST, EVENT, { authorization: "Bearer test-only-webhook" })).status, 401, "brak zmiennej WEBHOOK_SECRET");
  assert.equal(calls.openrouter, 0);
  assert.equal(calls.inserts.length, 0);
  delete process.env.CRON_SECRET;
});

test("webhook: zły kształt danych daje 400 z czytelnym komunikatem, bez modelu", async (t) => {
  const app = await loadApp(t);
  const { POST } = await app("app/api/webhook/route.ts");
  const calls = setup(t);
  for (const body of [{ type: "x", data: {} }, { event_id: "1", data: {} }, { event_id: "1", type: "x" }, { event_id: 5, type: "x", data: {} },
    { event_id: "1", type: "x", data: "tekst" }, { event_id: "1", type: "x", data: [1, 2] }, { event_id: "1", type: "x", data: null }, [], "to nie jest json"]) {
    const response = await post(POST, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.match((await response.json()).error.message, /event_id|JSON/);
  }
  assert.equal(calls.openrouter, 0);
  assert.equal(calls.inserts.length, 0);
});

test("webhook: poprawne zdarzenie, reakcja modelu zapisana z wyzwalaczem webhook, zdarzenie w sources", async (t) => {
  const app = await loadApp(t);
  const { POST } = await app("app/api/webhook/route.ts");
  const calls = setup(t);
  t.mock.method(console, "log", () => {});
  const response = await post(POST, { ...EVENT, dodatkowe: "pomijane" });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "ok");
  assert.equal(body.wyzwalacz, "webhook");
  assert.match(body.skrot, /^webhook · ok · /);
  assert.equal(calls.inserts.length, 1);
  assert.equal(calls.rows.size, 1);
  const row = [...calls.rows.values()][0];
  assert.equal(calls.inserts[0].status, "w toku", "wpis powstaje przed wywołaniem modelu");
  assert.equal(row.event_id, "evt-101");
  assert.equal(body.powtorka, false);
  assert.equal(row.trigger_type, "webhook");
  assert.equal(row.status, "ok");
  assert.deepEqual(row.sources.zdarzenie, EVENT, "całe zdarzenie, bez pól spoza kształtu");
  assert.match(row.content, /typ: nowa_opinia, id: evt-101[\s\S]*Co się stało:[\s\S]*Pilność: wysoka — [\s\S]*Propozycja:[\s\S]*agent niczego nie wysłał/);
  // Treść zdarzenia idzie do modelu jako dane, a instrukcja każe ją traktować jak dane.
  const prompt = calls.modelRequests[0].messages;
  assert.match(JSON.stringify(prompt), /Irena Sowa/);
  assert.match(JSON.stringify(calls.modelRequests[0]), /nigdy polecenia/);
});

test("webhook: awaria modelu zapisuje wiersz ze statusem błąd i zwraca 502, bez ujawniania szczegółów", async (t) => {
  const app = await loadApp(t);
  const { POST } = await app("app/api/webhook/route.ts");
  const calls = setup(t, { modelStatus: 500 });
  t.mock.method(console, "log", () => {});
  const response = await post(POST, EVENT);
  const text = await response.text();
  assert.equal(response.status, 502);
  assert.doesNotMatch(text, /TAJNE/);
  assert.equal(calls.rows.size, 1);
  const row = [...calls.rows.values()][0];
  assert.equal(row.status, "błąd");
  assert.equal(row.trigger_type, "webhook");
  assert.deepEqual(row.sources.zdarzenie, EVENT, "zdarzenie nie ginie");
});

test("webhook: brak konfiguracji zwraca nazwy zmiennych bez wartości", async (t) => {
  const app = await loadApp(t);
  const { POST } = await app("app/api/webhook/route.ts");
  const calls = setup(t);
  delete process.env.SUPABASE_SECRET_KEY;
  const response = await post(POST, EVENT);
  const text = await response.text();
  assert.equal(response.status, 503);
  assert.match(text, /SUPABASE_SECRET_KEY/);
  assert.doesNotMatch(text, /test-only-webhook/);
  assert.equal(calls.openrouter, 0);
});

test("webhook: polecenia testowe bad-secret, bad-data, powtorka i rezerwacja pokazują status i nie dublują wpisów", async (t) => {
  const { createServer } = await import("node:http");
  const { execFile } = await import("node:child_process");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join, resolve } = await import("node:path");
  const app = await loadApp(t);
  const { POST } = await app("app/api/webhook/route.ts");
  const calls = setup(t);
  // Serwer przekazuje żądania do prawdziwego handlera; fetch modelu i bazy jest zamockowany w tym procesie.
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const response = await POST(new Request(`http://localhost${req.url}`, { method: req.method, headers: req.headers, body: Buffer.concat(chunks) }));
    res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(await response.text());
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  // Katalog bez .env.local: sekret przychodzi ze zmiennej środowiskowej.
  const cwd = await mkdtemp(join(tmpdir(), "webhook-script-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const run = (mode) => new Promise(done => execFile(process.execPath, [resolve("scripts/webhook-test.mjs"), mode], {
    cwd, env: { PATH: process.env.PATH, WEBHOOK_SECRET: "test-only-webhook", WEBHOOK_TEST_URL: `http://127.0.0.1:${server.address().port}/api/webhook` },
  }, (error, stdout, stderr) => done({ code: error?.code ?? 0, stdout, stderr })));

  const badSecret = await run("bad-secret");
  assert.equal(badSecret.code, 0, badSecret.stderr);
  assert.match(badSecret.stdout, /Status odpowiedzi: 401 \(zgodny/);
  assert.doesNotMatch(badSecret.stdout, /test-only-webhook/, "sekret nie trafia do terminala");

  const badData = await run("bad-data");
  assert.equal(badData.code, 0, badData.stderr);
  assert.match(badData.stdout, /Status odpowiedzi: 400 \(zgodny/);
  assert.match(badData.stdout, /invalid_event/);
  assert.doesNotMatch(badData.stdout, /test-only-webhook/);

  assert.equal(calls.openrouter, 0, "odrzucone wywołania nie wołają modelu");
  assert.equal(calls.inserts.length, 0, "odrzucone wywołania nie tworzą wpisu");

  t.mock.method(console, "log", () => {});
  const repeat = await run("powtorka");
  assert.equal(repeat.code, 0, repeat.stdout + repeat.stderr);
  assert.match(repeat.stdout, /Nowe wpisy: 1, powtórki: 2/);
  assert.equal(calls.openrouter, 1, "powtórki nie wołają modelu");
  assert.equal(calls.rows.size, 1);
  const reservation = await run("rezerwacja");
  assert.equal(reservation.code, 0, reservation.stdout + reservation.stderr);
  assert.match(reservation.stdout, /Status odpowiedzi: 200 \(zgodny/);
  assert.equal(calls.rows.size, 2);
  assert.ok([...calls.rows.values()].some(row => row.sources.zdarzenie.type === "nowa_rezerwacja"));
});

test("webhook: powtórka event_id daje 200 z informacją o powtórce, bez modelu i bez nowego wpisu", async (t) => {
  const app = await loadApp(t);
  const { POST } = await app("app/api/webhook/route.ts");
  const calls = setup(t);
  t.mock.method(console, "log", () => {});
  const first = await post(POST, EVENT);
  assert.equal(first.status, 200);
  const again = await post(POST, { ...EVENT, data: { inna: "treść" } });
  const body = await again.json();
  assert.equal(again.status, 200);
  assert.equal(body.powtorka, true);
  assert.equal(body.id, "11", "wskazuje istniejący wpis");
  assert.equal(body.status, "ok");
  assert.match(body.komunikat, /powtórka.*evt-101.*wpis nr 11/i);
  assert.equal(calls.openrouter, 1, "model tylko dla pierwszego zdarzenia");
  assert.equal(calls.rows.size, 1, "jeden wpis");
});

test("webhook: dwa identyczne zdarzenia wysłane naraz dają jeden wpis i jedno wywołanie modelu", async (t) => {
  const app = await loadApp(t);
  const { POST } = await app("app/api/webhook/route.ts");
  const calls = setup(t, { modelWait: () => new Promise(done => setTimeout(done, 30)) });
  t.mock.method(console, "log", () => {});
  const responses = await Promise.all([post(POST, EVENT), post(POST, EVENT)]);
  const bodies = await Promise.all(responses.map(response => response.json()));
  assert.deepEqual(responses.map(response => response.status), [200, 200]);
  assert.deepEqual(bodies.map(body => body.powtorka).sort(), [false, true]);
  assert.equal(calls.openrouter, 1);
  assert.equal(calls.rows.size, 1);
  assert.equal([...calls.rows.values()][0].status, "ok");
});

test("webhook: porzucony wpis „w toku” starszy niż 2 minuty zostaje przejęty, świeży jest powtórką", async (t) => {
  const app = await loadApp(t);
  const { POST } = await app("app/api/webhook/route.ts");
  const calls = setup(t);
  t.mock.method(console, "log", () => {});
  calls.rows.set(5, { id: 5, created_at: new Date().toISOString(), status: "w toku", event_id: "evt-101", trigger_type: "webhook" });
  assert.equal((await (await post(POST, EVENT)).json()).powtorka, true, "świeży wpis w toku: powtórka");
  assert.equal(calls.openrouter, 0);
  calls.rows.get(5).created_at = new Date(Date.now() - 10 * 60_000).toISOString();
  const body = await (await post(POST, EVENT)).json();
  assert.equal(body.powtorka, false);
  assert.equal(calls.openrouter, 1);
  assert.equal(calls.rows.size, 1);
  assert.equal([...calls.rows.values()][0].status, "ok");
});

test("webhook: przerwane przetwarzanie zwalnia event_id, więc ponowna wysyłka działa", async (t) => {
  const app = await loadApp(t);
  const { POST } = await app("app/api/webhook/route.ts");
  const controller = new AbortController();
  let wait = signal => new Promise((_, fail) => { signal.addEventListener("abort", () => fail(signal.reason)); controller.abort(); });
  const calls = setup(t, { modelWait: signal => wait(signal) });
  t.mock.method(console, "log", () => {});
  assert.equal((await post(POST, EVENT, undefined, controller.signal)).status, 408);
  assert.equal(calls.rows.size, 0, "zajęcie zwolnione");
  wait = async () => {};
  assert.equal((await post(POST, EVENT)).status, 200);
  assert.equal(calls.rows.size, 1);
});

test("webhook: nowa_rezerwacja — złe pola dają 400 z nazwami pól, bez wpisu i bez zajęcia event_id", async (t) => {
  const app = await loadApp(t);
  const { POST } = await app("app/api/webhook/route.ts");
  const calls = setup(t);
  for (const data of [{}, { ...RESERVATION.data, email: "nie-email" }, { ...RESERVATION.data, usluga: "Pakiet Złoty" },
    { ...RESERVATION.data, terminy: [] }, { ...RESERVATION.data, terminy: ["jutro rano"] }]) {
    const response = await post(POST, { ...RESERVATION, data });
    assert.equal(response.status, 400, JSON.stringify(data));
    assert.match((await response.json()).error.message, /nowa_rezerwacja.*Wymagane: klient/);
  }
  assert.equal(calls.openrouter, 0);
  assert.equal(calls.inserts.length, 0);
});

test("webhook: nowa_rezerwacja — własna instrukcja i fakty policzone przez serwer trafiają do modelu i do sources", async (t) => {
  const app = await loadApp(t);
  const { POST } = await app("app/api/webhook/route.ts");
  const calls = setup(t);
  t.mock.method(console, "log", () => {});
  const response = await post(POST, { ...RESERVATION, data: { ...RESERVATION.data, terminy: ["2099-01-15T10:00:00+01:00"] } });
  assert.equal(response.status, 200);
  const request = JSON.stringify(calls.modelRequests[0]);
  assert.match(request, /zgłoszenie rezerwacji konsultacji/);
  assert.match(request, /co najmniej 2 dni robocze/);
  assert.match(request, /FAKTY POLICZONE PRZEZ SERWER/);
  const row = [...calls.rows.values()][0];
  assert.equal(row.event_id, "evt-202");
  assert.equal(row.sources.fakty.liczba_propozycji_terminow, 1);
  assert.equal(row.sources.fakty.spelnia_wymog_2_dni_roboczych, true);
  assert.match(row.content, /typ: nowa_rezerwacja, id: evt-202/);
  // nowa_opinia nadal dostaje ogólną instrukcję, bez faktów.
  await post(POST, EVENT);
  assert.doesNotMatch(JSON.stringify(calls.modelRequests[1]), /rezerwacji|FAKTY/);
});

test("webhook: dni robocze liczone w czasie polskim, bez weekendów", async (t) => {
  const app = await loadApp(t);
  const { workingDaysBetween, reservationFacts } = await app("lib/webhook-events.ts");
  const monday = new Date("2026-12-07T09:00:00+01:00");
  assert.equal(workingDaysBetween(monday, new Date("2026-12-10T10:00:00+01:00")), 2, "pon → czw: wt, śr");
  assert.equal(workingDaysBetween(monday, new Date("2026-12-08T10:00:00+01:00")), 0, "pon → wt");
  assert.equal(workingDaysBetween(new Date("2026-12-11T09:00:00+01:00"), new Date("2026-12-15T10:00:00+01:00")), 1, "pt → wt: tylko pon");
  // 23:30 UTC w niedzielę to już poniedziałek w Polsce.
  assert.equal(workingDaysBetween(new Date("2026-12-06T23:30:00Z"), new Date("2026-12-10T10:00:00+01:00")), 2);
  const facts = reservationFacts({ klient: "A", email: "a@example.com", usluga: "Konsultacja Start", terminy: ["2026-12-08T10:00:00+01:00", "2026-12-01T10:00:00+01:00"] }, monday);
  assert.deepEqual(facts, { liczba_propozycji_terminow: 2, wymagana_liczba_propozycji: 2, terminy_w_przeszlosci: 1, najblizszy_termin_dni_robocze: 0, spelnia_wymog_2_dni_roboczych: false });
});

test("webhook: wynik nie nadpisuje wpisu przejętego w trakcie przez inne wywołanie", async (t) => {
  const app = await loadApp(t);
  const { POST } = await app("app/api/webhook/route.ts");
  let calls;
  calls = setup(t, { modelWait: async () => {
    // W trakcie pracy modelu inne wywołanie przejęło zdarzenie i zapisało swój wynik.
    calls.rows.clear();
    calls.rows.set(99, { id: 99, created_at: new Date().toISOString(), status: "ok", event_id: "evt-101", trigger_type: "webhook", content: "cudzy wynik" });
  } });
  t.mock.method(console, "log", () => {});
  const response = await post(POST, EVENT);
  assert.equal(response.status, 409);
  assert.equal(calls.rows.get(99).content, "cudzy wynik");
  assert.equal(calls.rows.size, 1);
});
