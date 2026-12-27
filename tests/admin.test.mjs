import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "./app-fixture.mjs";

// Atrapa Supabase: PostgREST (api_usage, conversations, security_events) i Auth Admin API.
function fakeSupabase(t, { usage = [], conversations = [], events = [], users = [] } = {}) {
  const tables = { api_usage: usage, conversations, security_events: events };
  const log = [];
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    assert.equal(url.hostname, "supabase.test", `nieoczekiwane połączenie: ${url}`);
    log.push(`${method} ${url.pathname}`);
    if (url.pathname.startsWith("/auth/v1/admin/users")) {
      const id = url.pathname.split("/")[5];
      if (!id) return Response.json({ users, aud: "authenticated" });
      const found = users.find(user => user.id === id);
      if (!found) return Response.json({ code: 404, msg: "User not found" }, { status: 404 });
      if (method === "PUT") {
        const body = JSON.parse(init.body);
        found.banned_until = body.ban_duration === "none" ? null : new Date(Date.now() + 3_600_000).toISOString();
      }
      return Response.json(found);
    }
    const table = tables[url.pathname.replace("/rest/v1/", "")];
    assert.ok(table, `nieznana tabela ${url.pathname}`);
    if (method === "POST") { const row = { id: table.length + 1, created_at: new Date().toISOString(), ...JSON.parse(init.body) }; table.push(row); return Response.json([row], { status: 201 }); }
    let rows = [...table];
    for (const [key, raw] of url.searchParams) {
      if (["select", "order", "limit", "offset"].includes(key)) continue;
      const [op, ...rest] = raw.split("."); const value = rest.join(".");
      if (op === "gte") rows = rows.filter(row => Date.parse(row[key]) >= Date.parse(value));
      else if (op === "eq") rows = rows.filter(row => String(row[key]) === value);
      else if (op === "in") { const list = value.slice(1, -1).split(",").map(v => v.replace(/^"|"$/g, "")); rows = rows.filter(row => list.includes(row[key])); }
    }
    const offset = Number(url.searchParams.get("offset") ?? 0), limit = url.searchParams.get("limit");
    return Response.json(rows.slice(offset, limit ? offset + Number(limit) : undefined));
  });
  return { tables, log };
}

const ADMIN = "test@example.test";
const target = { id: "22222222-2222-4222-8222-222222222222", email: "anna@example.test", created_at: "2026-12-01T10:00:00Z", last_sign_in_at: null, banned_until: null };
const otherAdmin = { id: "33333333-3333-4333-8333-333333333333", email: "Szef@Example.test", created_at: "2026-12-01T10:00:00Z", banned_until: null };

function env(t, values = {}) {
  const saved = { ...process.env };
  t.after(() => { process.env = saved; });
  Object.assign(process.env, { SUPABASE_URL: "http://supabase.test", SUPABASE_SECRET_KEY: "test-only", ADMIN_EMAILS: `${ADMIN}, szef@example.test`, NODE_ENV: "test" }, values);
}

test("Panel administratora: dostęp, blokada kont i liczby", async t => {
  const app = await loadApp(t, { usage: true });
  const { POST } = await app("app/api/admin/users/route.ts");
  const { createTestSession } = await app("lib/auth.ts");
  const { adminGate } = await app("lib/admin.ts");
  const { dashboardData, adminDashboardFor, parsePeriod } = await app("lib/admin-dashboard.ts");
  const { MODEL_PRICES } = await app("lib/model-prices.ts");
  const cookie = `chat-session=${createTestSession()}`;
  const request = (body, { origin = "http://localhost", auth = true } = {}) => new Request("http://localhost/api/admin/users", {
    method: "POST", headers: { "Content-Type": "application/json", Host: "localhost", Origin: origin, ...(auth ? { Cookie: cookie } : {}) }, body: JSON.stringify(body),
  });

  await t.test("Konto spoza ADMIN_EMAILS: 403, zapis „brak dostępu” i żadnego odczytu danych", async t => {
    env(t, { ADMIN_EMAILS: "ktos-inny@example.test" });
    const fake = fakeSupabase(t, { users: [target] });
    const response = await POST(request({ userId: target.id, action: "block" }));
    assert.equal(response.status, 403);
    assert.deepEqual(fake.log, ["POST /rest/v1/security_events"], "tylko zapis zdarzenia, bez Auth Admin i bez odczytów");
    assert.equal(fake.tables.security_events[0].kind, "brak dostępu");
    assert.equal(target.banned_until, null);
    const gate = await adminGate({ id: "x", email: "anna@example.test", email_confirmed_at: "2026-01-01" }, "/admin/users");
    assert.equal(gate.status, "denied");
    assert.equal((await adminGate(null, "/admin/users")).status, "login");
  });

  await t.test("Bez sesji 401, obce źródło 403, zły identyfikator 400 — bez zmian w Auth", async t => {
    env(t);
    const fake = fakeSupabase(t, { users: [target] });
    assert.equal((await POST(request({ userId: target.id, action: "block" }, { auth: false }))).status, 401);
    assert.equal((await POST(request({ userId: target.id, action: "block" }, { origin: "https://evil.test" }))).status, 403);
    assert.equal((await POST(request({ userId: "nie-uuid", action: "block" }))).status, 400);
    assert.equal((await POST(request({ userId: target.id, action: "delete" }))).status, 400);
    assert.equal((await POST(request({ userId: target.id, action: "block", extra: 1 }))).status, 400);
    assert.equal(fake.log.filter(line => line.startsWith("PUT")).length, 0);
  });

  await t.test("Nie da się zablokować siebie ani innego administratora; nieznane konto 404", async t => {
    env(t);
    const self = { id: "44444444-4444-4444-8444-444444444444" };
    const fake = fakeSupabase(t, { users: [otherAdmin, target] });
    // Atrapa logowania nadaje id "user-<token>", więc „siebie” sprawdzamy na funkcji z prawdziwym id.
    const { setUserBan } = await app("lib/admin-users.ts");
    await assert.rejects(setUserBan({ id: self.id, email: ADMIN }, self.id, "block"), { code: "self" });
    const protectedResponse = await POST(request({ userId: otherAdmin.id, action: "block" }));
    assert.equal(protectedResponse.status, 400);
    assert.equal((await protectedResponse.json()).error.code, "protected");
    assert.equal((await POST(request({ userId: "55555555-5555-4555-8555-555555555555", action: "block" }))).status, 404);
    assert.equal(fake.log.filter(line => line.startsWith("PUT")).length, 0);
    assert.equal(otherAdmin.banned_until, null);
  });

  await t.test("Blokada i odblokowanie: ban w Supabase Auth i wpis kto, kogo, kiedy", async t => {
    env(t);
    const fake = fakeSupabase(t, { users: [target] });
    const blocked = await POST(request({ userId: target.id, action: "block" }));
    assert.equal(blocked.status, 200);
    assert.deepEqual(await blocked.json(), { banned: true });
    assert.ok(Date.parse(target.banned_until) > Date.now());
    const [event] = fake.tables.security_events;
    assert.equal(event.kind, "blokada konta");
    assert.equal(event.user_id, target.id);
    assert.equal(event.user_email, target.email);
    assert.match(event.reason, new RegExp(ADMIN));
    assert.ok(event.created_at);
    const unblocked = await POST(request({ userId: target.id, action: "unblock" }));
    assert.deepEqual(await unblocked.json(), { banned: false });
    assert.equal(fake.tables.security_events[1].kind, "odblokowanie konta");
  });

  await t.test("Liczby: 7 dni, dzień bez danych = 0, koszt bez ceny = brak danych", async t => {
    env(t);
    const now = new Date("2026-12-27T12:00:00Z");
    fakeSupabase(t, {
      usage: [
        { id: 1, created_at: "2026-12-27T08:00:00Z", user_id: "a", user_email: "a@example.test", model: "nieznany/model", input_tokens: 100, output_tokens: 50 },
        { id: 2, created_at: "2026-12-27T09:00:00Z", user_id: "b", model: "nieznany/model", input_tokens: 10, output_tokens: 5 },
        { id: 3, created_at: "2026-12-23T09:00:00Z", user_id: "a", model: "nieznany/model", input_tokens: 1, output_tokens: 1 },
        { id: 4, created_at: "2026-12-10T09:00:00Z", user_id: "c", model: "nieznany/model", input_tokens: 999, output_tokens: 999 },
      ],
      conversations: [{ id: 1, created_at: "2026-12-26T10:00:00Z" }, { id: 2, created_at: "2026-12-26T11:00:00Z" }],
    });
    const data = await dashboardData(now);
    assert.equal(data.days.length, 7);
    assert.equal(data.from, "2026-12-21");
    assert.equal(data.to, "2026-12-27");
    assert.deepEqual(data.days.map(day => day.tokens), [0, 0, 2, 0, 0, 0, 165]);
    assert.deepEqual(data.days.map(day => day.inputTokens), [0, 0, 1, 0, 0, 0, 110]);
    assert.deepEqual(data.days.map(day => day.outputTokens), [0, 0, 1, 0, 0, 0, 55]);
    assert.equal(data.totals.inputTokens, 111);
    assert.equal(data.totals.outputTokens, 56);
    assert.deepEqual(data.days.map(day => day.conversations), [0, 0, 0, 0, 0, 2, 0]);
    assert.equal(data.totals.users, 2);
    assert.equal(data.totals.tokens, 167);
    assert.equal(data.totals.cost, null, "bez ceny modelu: brak danych, nie zero");
    assert.deepEqual(data.unpricedModels, ["nieznany/model"]);
    assert.equal(data.totals.unpricedCalls, 3);
    assert.equal(data.totals.calls, 3);
    assert.equal(data.days[0].cost, 0, "dzień bez użycia kosztuje 0");
    assert.equal(data.rankedBy, "tokens", "bez cen: kolejność według tokenów");
    assert.deepEqual(data.topSpenders.map(p => [p.userId, p.cost, p.inputTokens + p.outputTokens]), [["a", null, 152], ["b", null, 15]]);
  });

  await t.test("30 dni i częściowo znany koszt: liczba wywołań bez ceny", async t => {
    env(t);
    MODEL_PRICES["znany/model"] = { input: 1, output: 2 };
    t.after(() => { delete MODEL_PRICES["znany/model"]; });
    fakeSupabase(t, { usage: [
      { id: 1, created_at: "2026-12-27T08:00:00Z", user_id: "a", model: "znany/model", input_tokens: 1_000_000, output_tokens: 500_000 },
      { id: 2, created_at: "2026-12-26T08:00:00Z", user_id: "a", model: "nieznany/model", input_tokens: 10, output_tokens: 10 },
      { id: 3, created_at: "2026-12-10T08:00:00Z", user_id: "c", model: "znany/model", input_tokens: 0, output_tokens: 0 },
    ] });
    const data = await dashboardData(new Date("2026-12-27T12:00:00Z"), 30);
    assert.equal(data.days.length, 30);
    assert.equal(data.from, "2026-11-28");
    assert.equal(data.totals.users, 2, "wiersz sprzed 17 dni wchodzi do 30 dni");
    assert.equal(data.totals.cost, 2, "1 mln × 1 USD + 0,5 mln × 2 USD");
    assert.equal(data.totals.costPartial, true);
    assert.equal(data.totals.unpricedCalls, 1);
    assert.equal(data.totals.calls, 3);
    assert.equal(data.days.at(-2).cost, null, "dzień z wywołaniem bez ceny: brak danych");
    assert.equal(data.rankedBy, "cost");
    assert.deepEqual(data.topSpenders.map(p => [p.userId, p.cost, p.unpricedCalls, p.calls]), [["a", 2, 1, 2], ["c", 0, 0, 1]]);
    assert.equal(parsePeriod("30"), 30);
    for (const bad of ["7", "31", "", undefined, ["30"], "30; drop"]) assert.equal(parsePeriod(bad), 7);
  });

  await t.test("Dane panelu: bez logowania i spoza ADMIN_EMAILS — zero odczytów", async t => {
    env(t, { ADMIN_EMAILS: "ktos-inny@example.test" });
    const fake = fakeSupabase(t, { usage: [{ id: 1, created_at: new Date().toISOString(), user_id: "a", model: "m", input_tokens: 5, output_tokens: 5 }] });
    assert.deepEqual(await adminDashboardFor(null, 30), { status: "login" });
    assert.deepEqual(fake.log, [], "osoba niezalogowana: żadnego połączenia z bazą");
    const denied = await adminDashboardFor({ id: "x", email: "anna@example.test", email_confirmed_at: "2026-01-01" }, 30);
    assert.deepEqual(denied, { status: "denied" });
    assert.deepEqual(fake.log, ["POST /rest/v1/security_events"], "tylko zapis „brak dostępu”, bez odczytu api_usage i conversations");
    const unconfirmed = await adminDashboardFor({ id: "y", email: "ktos-inny@example.test", email_confirmed_at: null }, 7);
    assert.equal(unconfirmed.status, "denied", "adres z listy bez potwierdzonego e-maila nie wystarcza");
    assert.ok(!fake.log.some(line => line.includes("api_usage") || line.includes("conversations")));
  });
});
