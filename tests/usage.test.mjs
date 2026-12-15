import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "./app-fixture.mjs";

// Atrapa PostgREST dla tabel api_usage i security_events (klucz secret, bez RLS).
// Obsługuje filtry eq/gte/in, order, limit/offset, insert, update — tyle, ile używa lib/usage.ts.
function fakeSupabase(t, { usage = [], events = [] } = {}) {
  const tables = { api_usage: usage, security_events: events };
  let nextId = 1000;
  const calls = { openrouter: 0, log: [] };
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.hostname !== "supabase.test") { calls.openrouter++; return new Response("{}", { status: 500 }); }
    const table = tables[url.pathname.replace("/rest/v1/", "")];
    assert.ok(table, `nieznana tabela ${url.pathname}`);
    const method = init.method ?? "GET";
    calls.log.push(`${method} ${url.pathname.replace("/rest/v1/", "")}`);
    let rows = [...table];
    const filters = [...url.searchParams].filter(([key]) => !["select", "order", "limit", "offset", "columns"].includes(key));
    for (const [key, raw] of filters) {
      const [op, ...rest] = raw.split("."); const value = rest.join(".");
      if (op === "eq") rows = rows.filter(row => String(row[key]) === value);
      else if (op === "gte") rows = rows.filter(row => Date.parse(row[key]) >= Date.parse(value));
      else if (op === "in") { const list = value.slice(1, -1).split(",").map(v => v.replace(/^"|"$/g, "")); rows = rows.filter(row => list.includes(row[key])); }
      else throw new Error(`nieobsługiwany filtr ${key}=${raw}`);
    }
    const single = String(new Headers(init.headers).get("accept")).includes("vnd.pgrst.object");
    if (method === "POST") {
      const body = JSON.parse(init.body);
      const inserted = (Array.isArray(body) ? body : [body]).map(row => ({ id: nextId++, created_at: new Date().toISOString(), input_tokens: 0, output_tokens: 0, ...row }));
      table.push(...inserted);
      return Response.json(single ? inserted[0] : inserted, { status: 201 });
    }
    if (method === "PATCH") {
      const patch = JSON.parse(init.body);
      for (const row of rows) Object.assign(row, patch);
      return Response.json(rows, { status: 200 });
    }
    const order = url.searchParams.get("order");
    if (order) { const [column, direction] = order.split("."); rows.sort((a, b) => (a[column] > b[column] ? 1 : -1) * (direction === "desc" ? -1 : 1)); }
    const offset = Number(url.searchParams.get("offset") ?? 0), limit = url.searchParams.get("limit");
    rows = rows.slice(offset, limit ? offset + Number(limit) : undefined);
    return Response.json(single ? rows[0] ?? null : rows, { status: 200 });
  });
  return { tables, calls };
}

const user = { id: "11111111-1111-4111-8111-111111111111", email: "test@example.test" };
const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();

function env(t, values = {}) {
  const saved = { ...process.env };
  t.after(() => { process.env = saved; });
  Object.assign(process.env, { SUPABASE_URL: "http://supabase.test", SUPABASE_SECRET_KEY: "test-only" }, values);
  delete process.env.DAILY_TOKEN_LIMIT;
  Object.assign(process.env, values);
}

test("limit: zapis wiersza i uzupełnienie tokenami z usage", async (t) => {
  env(t);
  const app = await loadApp(t, { usage: true });
  const { startUsage } = await app("lib/usage.ts");
  const db = fakeSupabase(t);
  const record = await startUsage(user, "/api/agent chat");
  assert.equal(db.tables.api_usage.length, 1);
  record.meter.add("test/model", { inputTokens: 120, outputTokens: 30 });
  record.meter.add("test/model", { inputTokens: 80, outputTokens: undefined });
  record.meter.addEmbedding("test/embed", { tokens: 7 });
  await record.finish();
  assert.deepEqual({ ...db.tables.api_usage[0], id: 0, created_at: "" }, { id: 0, created_at: "", user_id: user.id, user_email: user.email, endpoint: "/api/agent chat", model: "test/model, test/embed", input_tokens: 207, output_tokens: 30 });
});

test("limit dzienny: blokada 429 z godziną odnowienia; zdarzenie najwyżej raz na 10 minut", async (t) => {
  env(t);
  const app = await loadApp(t, { usage: true });
  const { startUsage, UsageError } = await app("lib/usage.ts");
  const db = fakeSupabase(t, { usage: [{ id: 1, user_id: user.id, created_at: ago(70), input_tokens: 9000, output_tokens: 1000 }] });
  await assert.rejects(startUsage(user, "/api/misje"), error => {
    assert.ok(error instanceof UsageError);
    assert.equal(error.status, 429); assert.equal(error.code, "daily_limit");
    assert.match(error.message, /Dzienny limit 10\s000 tokenów się skończył/);
    assert.match(error.message, /odnowi się o północy czasu polskiego/);
    return true;
  });
  await assert.rejects(startUsage(user, "/api/misje"), { code: "daily_limit" });
  assert.equal(db.tables.api_usage.length, 1, "zablokowane wywołanie nie zakłada wiersza");
  assert.equal(db.tables.security_events.length, 1);
  assert.equal(db.tables.security_events[0].kind, "limit dzienny");
  assert.doesNotMatch(JSON.stringify(db.tables.security_events), /treść|wiadomość/);
});

test("limit dzienny: liczony od północy czasu polskiego i z progu DAILY_TOKEN_LIMIT", async (t) => {
  env(t, { DAILY_TOKEN_LIMIT: "500" });
  const app = await loadApp(t, { usage: true });
  const { checkUsageLimits, dailyTokenLimit } = await app("lib/usage.ts");
  assert.equal(dailyTokenLimit(), 500);
  // 15 grudnia, zima: północ w Warszawie to 14 grudnia 23:00 UTC.
  const now = new Date("2026-12-15T10:00:00Z");
  fakeSupabase(t, { usage: [
    { id: 1, user_id: user.id, created_at: "2026-12-14T22:59:00.000Z", input_tokens: 50_000, output_tokens: 0 },
    { id: 2, user_id: user.id, created_at: "2026-12-14T23:01:00.000Z", input_tokens: 300, output_tokens: 100 },
    { id: 3, user_id: "inna-osoba", created_at: "2026-12-15T09:00:00.000Z", input_tokens: 9_999, output_tokens: 0 },
  ] });
  const result = await checkUsageLimits(user, now);
  assert.equal(result.ok, true);
  assert.equal(result.tokensToday, 400);
});

test("limit godzinowy: 50 wywołań w godzinie blokuje niezależnie od tokenów", async (t) => {
  env(t);
  const app = await loadApp(t, { usage: true });
  const { startUsage } = await app("lib/usage.ts");
  const rows = Array.from({ length: 50 }, (_, index) => ({ id: index + 1, user_id: user.id, created_at: ago(59 - index), input_tokens: 0, output_tokens: 0 }));
  const db = fakeSupabase(t, { usage: rows });
  await assert.rejects(startUsage(user, "/api/agent chat"), { status: 429, code: "hourly_limit" });
  assert.equal(db.tables.security_events[0].kind, "limit godzinowy");
});

test("brak możliwości sprawdzenia limitu: odmowa 503, bez przepuszczania", async (t) => {
  env(t);
  delete process.env.SUPABASE_SECRET_KEY;
  const app = await loadApp(t, { usage: true });
  const { startUsage } = await app("lib/usage.ts");
  await assert.rejects(startUsage(user, "/api/agent chat"), { status: 503, code: "usage_unavailable" });
});

test("analiza po przekroczeniu limitu: 429 przed wywołaniem modelu", async (t) => {
  env(t, { OPENROUTER_API_KEY: "offline", OPENROUTER_MODEL: "test/model" });
  const app = await loadApp(t, { usage: true });
  const { createTestSession } = await app("lib/auth.ts");
  const { POST } = await app("app/api/agent/route.ts");
  const db = fakeSupabase(t, { usage: [{ id: 1, user_id: "user-x", created_at: ago(5), input_tokens: 20_000, output_tokens: 0 }] });
  const token = createTestSession();
  db.tables.api_usage[0].user_id = `user-${token}`;
  const response = await POST(new Request("http://localhost:3000/api/agent", {
    method: "POST", body: JSON.stringify({ mode: "analyze", message: "Dzień dobry" }),
    headers: { "Content-Type": "application/json", Cookie: `chat-session=${token}`, Origin: "http://localhost:3000", Host: "localhost:3000" },
  }));
  assert.equal(response.status, 429);
  assert.match((await response.json()).error.message, /Dzienny limit/);
  assert.equal(db.calls.openrouter, 0, "model nie został wywołany");
});

test("administrator: tylko potwierdzony e-mail z ADMIN_EMAILS", async (t) => {
  env(t, { ADMIN_EMAILS: " Admin@Example.test , druga@example.test" });
  const app = await loadApp(t, { usage: true });
  const { isAdmin } = await app("lib/usage.ts");
  assert.equal(isAdmin({ email: "admin@example.test", email_confirmed_at: "2026-01-01" }), true);
  assert.equal(isAdmin({ email: "admin@example.test", email_confirmed_at: undefined }), false);
  assert.equal(isAdmin({ email: "obcy@example.test", email_confirmed_at: "2026-01-01" }), false);
  assert.equal(isAdmin(null), false);
  delete process.env.ADMIN_EMAILS;
  assert.equal(isAdmin({ email: "admin@example.test", email_confirmed_at: "2026-01-01" }), false);
});

test("dzienny limit 10 000: wczorajsze zużycie się nie liczy, przy 10 000 kolejne wywołanie jest odrzucane", async (t) => {
  env(t); // bez DAILY_TOKEN_LIMIT, czyli domyślnie 10 000
  const app = await loadApp(t, { usage: true });
  const { checkUsageLimits, startUsage, dailyTokenLimit } = await app("lib/usage.ts");
  const { warsawDay } = await app("lib/briefing-format.ts");
  assert.equal(dailyTokenLimit(), 10_000);
  const today = warsawDay();
  const beforeMidnight = new Date(Date.parse(today.startUtc) - 60_000).toISOString(); // 23:59 wczoraj (czas polski)
  const afterMidnight = new Date(Date.parse(today.startUtc) + 60_000).toISOString();  // 00:01 dziś
  const db = fakeSupabase(t, { usage: [
    { id: 1, user_id: user.id, created_at: beforeMidnight, input_tokens: 40_000, output_tokens: 5_000 },
    { id: 2, user_id: user.id, created_at: afterMidnight, input_tokens: 6_000, output_tokens: 3_999 },
  ] });
  // Dziś 9 999 tokenów: wczorajsze 45 000 się nie liczy, więc wywołanie przechodzi.
  const before = await checkUsageLimits(user);
  assert.deepEqual({ ok: before.ok, tokensToday: before.tokensToday }, { ok: true, tokensToday: 9_999 });
  const record = await startUsage(user, "/api/agent chat");
  record.meter.add("test/model", { inputTokens: 0, outputTokens: 1 });
  await record.finish();
  // Teraz dokładnie 10 000: kolejne wywołanie jest odrzucane przed modelem.
  const after = await checkUsageLimits(user);
  assert.equal(after.ok, false); assert.equal(after.kind, "limit dzienny");
  await assert.rejects(startUsage(user, "/api/agent chat"), { status: 429, code: "daily_limit" });
  assert.equal(db.tables.api_usage.length, 3, "odrzucone wywołanie nie zakłada wiersza");
  assert.equal(db.calls.openrouter, 0, "test nie wywołuje modelu");
});

test("panel: niezalogowany i konto spoza ADMIN_EMAILS nie czytają danych panelu", async (t) => {
  env(t, { ADMIN_EMAILS: "admin@example.test" });
  const app = await loadApp(t, { usage: true });
  const { securityPanelFor } = await app("lib/security-panel.ts");
  const db = fakeSupabase(t, {
    usage: [{ id: 1, user_id: user.id, user_email: user.email, created_at: ago(5), input_tokens: 100, output_tokens: 0 }],
    events: [{ id: 1, user_id: user.id, user_email: user.email, kind: "limit dzienny", reason: "x", created_at: ago(5) }],
  });
  assert.deepEqual(await securityPanelFor(null), { status: "login" });
  assert.deepEqual(db.calls.log, [], "bez osoby: żadnego zapytania do bazy");
  const outsider = { id: "22222222-2222-4222-8222-222222222222", email: "obcy@example.test", email_confirmed_at: "2026-01-01" };
  assert.deepEqual(await securityPanelFor(outsider), { status: "denied" });
  assert.deepEqual(db.calls.log, ["POST security_events"], "obcy: tylko zapis „brak dostępu”, bez odczytu");
  assert.equal(db.tables.security_events.at(-1).kind, "brak dostępu");
  assert.equal(db.tables.security_events.at(-1).user_email, "obcy@example.test");
  // Niepotwierdzony e-mail z listy też nie ma dostępu.
  assert.equal((await securityPanelFor({ ...outsider, email: "admin@example.test", email_confirmed_at: undefined })).status, "denied");
  assert.ok(!db.calls.log.some(entry => entry.startsWith("GET")), "żaden odczyt danych panelu");
});

test("panel administratora: granice doby, czas do odnowienia i alert 80% limitu", async (t) => {
  env(t, { ADMIN_EMAILS: "admin@example.test" });
  const app = await loadApp(t, { usage: true });
  const { securityPanelFor } = await app("lib/security-panel.ts");
  const now = new Date("2026-12-15T10:00:00Z"); // 11:00 w Warszawie
  fakeSupabase(t, { usage: [
    { id: 1, user_id: "u-80", user_email: "osiemdziesiat@example.test", created_at: "2026-12-15T08:00:00.000Z", input_tokens: 7_000, output_tokens: 1_000 },
    { id: 2, user_id: "u-79", user_email: "mniej@example.test", created_at: "2026-12-15T08:00:00.000Z", input_tokens: 7_999, output_tokens: 0 },
    { id: 3, user_id: "u-100", user_email: "pelny@example.test", created_at: "2026-12-15T09:00:00.000Z", input_tokens: 10_000, output_tokens: 0 },
    { id: 4, user_id: "u-80", user_email: "osiemdziesiat@example.test", created_at: "2026-12-14T22:00:00.000Z", input_tokens: 50_000, output_tokens: 0 },
  ] });
  const panel = await securityPanelFor({ id: "admin", email: "admin@example.test", email_confirmed_at: "2026-01-01" }, now);
  assert.equal(panel.status, "ok"); assert.equal(panel.error, "");
  assert.equal(panel.overview.startUtc, "2026-12-14T23:00:00.000Z");
  assert.equal(panel.overview.endUtc, "2026-12-15T23:00:00.000Z");
  assert.equal(panel.overview.msToReset, 13 * 60 * 60 * 1000);
  const alerts = Object.fromEntries(panel.overview.alerts.map(alert => [alert.email, alert.kinds]));
  assert.deepEqual(alerts, { "pelny@example.test": ["limit dzienny"], "osiemdziesiat@example.test": ["80% limitu dziennego"] });
  assert.deepEqual(panel.overview.topUsers.map(entry => [entry.email, entry.total]), [["pelny@example.test", 10_000], ["osiemdziesiat@example.test", 8_000], ["mniej@example.test", 7_999]]);
});
