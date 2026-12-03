import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "./app-fixture.mjs";

const EVENT = { event_id: "evt-101", type: "nowa_opinia", data: { klient: "Irena Sowa", ocena: 2, tresc: "Kurs był ciekawy, ale kubek pękł po tygodniu i nikt nie odpisał na moją reklamację." } };
const REACTION = { co_sie_stalo: "Klientka oceniła kurs na 2 z powodu pękniętego kubka i braku odpowiedzi na reklamację.", pilnosc: "wysoka", uzasadnienie_pilnosci: "Reklamacja pozostaje bez odpowiedzi.", propozycja: "Poprosić zespół o sprawdzenie reklamacji i kontakt z klientką." };

function setup(t, { reaction = REACTION, modelStatus = 200 } = {}) {
  const calls = { openrouter: 0, modelRequests: [], inserts: [] };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const address = String(url);
    if (address === "https://openrouter.ai/api/v1/chat/completions") {
      calls.openrouter++; calls.modelRequests.push(JSON.parse(init.body));
      if (modelStatus !== 200) return Response.json({ error: { message: "TAJNE" } }, { status: modelStatus });
      return Response.json({ id: "x", created: 1, model: "test/model", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(reaction) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    }
    if (address.startsWith("http://supabase.test/rest/v1/briefings") && init?.method === "POST") {
      calls.inserts.push(JSON.parse(init.body));
      return Response.json({ id: 11, created_at: "2026-12-03T08:00:00Z" }, { status: 201 });
    }
    throw new Error(`Nieoczekiwane wywołanie: ${address}`);
  });
  Object.assign(process.env, { OPENROUTER_API_KEY: "offline", OPENROUTER_MODEL: "test/model", SUPABASE_URL: "http://supabase.test", SUPABASE_SECRET_KEY: "test-only", WEBHOOK_SECRET: "test-only-webhook" });
  delete process.env.OPENROUTER_BRIEFING_MODEL;
  return calls;
}
const post = (POST, body, headers = { authorization: "Bearer test-only-webhook" }) =>
  POST(new Request("http://localhost:3000/api/webhook", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));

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
  const row = calls.inserts[0];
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
  assert.equal(calls.inserts.length, 1);
  assert.equal(calls.inserts[0].status, "błąd");
  assert.equal(calls.inserts[0].trigger_type, "webhook");
  assert.deepEqual(calls.inserts[0].sources.zdarzenie, EVENT, "zdarzenie nie ginie");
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

test("webhook: polecenia testowe bad-secret i bad-data pokazują status, bez modelu i bez wpisu", async (t) => {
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
});
