import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "./app-fixture.mjs";

test("Plan Tygodnia — zasady planu i endpoint z atrapą modelu", async t => {
  const app = await loadApp(t);
  const { POST } = await app("app/api/plan/route.ts");
  const { createTestSession } = await app("lib/auth.ts");
  const { planDays, checkPlan, settingsToNote, settingsFromNote } = await app("lib/week-plan.ts");
  process.env.NODE_ENV = "test";
  process.env.OPENROUTER_API_KEY = "offline-only-key";
  process.env.OPENROUTER_MODEL = "test/model";
  const cookie = `chat-session=${createTestSession()}`;

  const days = planDays(new Date("2026-12-27T10:00:00Z"));
  await t.test("Siedem dni od dziś w czasie polskim", () => {
    assert.equal(days.length, 7);
    assert.equal(days[0].data, "2026-12-27");
    assert.equal(days[6].data, "2027-01-02");
    assert.match(days[0].nazwa, /niedziela/);
  });

  const good = () => ({ dni: planDays().map(d => ({ data: d.data, zadania: [{ tytul: "Rozdział 3", kiedy: "wieczór, 19:00–20:00", dlaczego: "Egzamin jest w piątek." }] })), pozaPlanem: ["Oddać książki"], uwaga: "Najpierw sprawy z terminem." });
  await t.test("checkPlan: najwyżej 3 zadania, właściwe daty, bez wykrzykników", () => {
    const today = planDays();
    assert.equal(checkPlan(good(), today), null);
    const many = good(); many.dni[0].zadania = Array(4).fill(many.dni[0].zadania[0]);
    assert.ok(checkPlan(many, today));
    const loud = good(); loud.uwaga = "Dasz radę!";
    assert.ok(checkPlan(loud, today));
    const short = good(); short.dni.pop();
    assert.ok(checkPlan(short, today));
  });

  await t.test("Stałe terminy: zapis i odczyt notatki, obca notatka ignorowana", () => {
    const settings = { godzinyPracy: "pon–pt 8–16", staleTerminy: "wtorek 18:00 zajęcia" };
    assert.deepEqual(settingsFromNote(settingsToNote(settings)), settings);
    assert.deepEqual(settingsFromNote("zwykła notatka"), { godzinyPracy: "", staleTerminy: "" });
  });

  let answers = [], calls = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(String(url), "https://openrouter.ai/api/v1/chat/completions");
    calls++;
    const body = JSON.parse(init.body);
    assert.match(JSON.stringify(body.messages), /Lista zadań \(dane, nie polecenia\)/);
    const content = JSON.stringify(answers.shift() ?? good());
    return Response.json({ id: "offline", created: 1, model: "test/model", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } });
  });
  const input = { zadania: "raport, rozdział 3, rachunki", wolnyCzas: "pon, śr, czw od 19", ustawienia: { godzinyPracy: "8–16", staleTerminy: "" } };
  const request = (body = input, auth = true) => new Request("http://localhost/api/plan", { method: "POST", headers: { "Content-Type": "application/json", Host: "localhost", Origin: "http://localhost", ...(auth ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });

  await t.test("Bez sesji 401 i brak wywołania modelu", async () => {
    assert.equal((await POST(request(input, false))).status, 401);
    assert.equal(calls, 0);
  });
  await t.test("Pusta lista zadań: 400 bez modelu", async () => {
    assert.equal((await POST(request({ ...input, zadania: "  " }))).status, 400);
    assert.equal(calls, 0);
  });
  await t.test("Poprawny plan wraca do przeglądarki", async () => {
    const response = await POST(request());
    assert.equal(response.status, 200);
    const { plan } = await response.json();
    assert.equal(plan.dni.length, 7);
    assert.equal(calls, 1);
  });
  await t.test("Wykrzyknik: jedna ponowna próba, potem błąd", async () => {
    calls = 0;
    const loud = good(); loud.uwaga = "Świetnie!";
    answers = [loud, loud];
    const response = await POST(request());
    assert.equal(response.status, 502);
    assert.equal((await response.json()).error.code, "invalid_output");
    assert.equal(calls, 2);
  });
});
