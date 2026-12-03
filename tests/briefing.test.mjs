import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "./app-fixture.mjs";

const NOW = Date.parse("2026-12-03T08:00:00Z");
const item = (title, source, date, link = "https://news.google.com/rss/articles/abc") =>
  `<item><title><![CDATA[${title} - ${source}]]></title><link>${link}</link><pubDate>${date}</pubDate><source url="https://x.pl">${source}</source></item>`;

test("prasówka: trzy najnowsze z 7 dni, tytuł bez serwisu, tylko https", async (t) => {
  const app = await loadApp(t);
  const { parseNews } = await app("lib/news.ts");
  const xml = `<rss><channel>${[
    item("Starsza &amp; ciekawa", "Serwis A", "Tue, 01 Dec 2026 10:00:00 GMT", "https://news.google.com/rss/articles/1"),
    item("Najnowsza", "Serwis B", "Thu, 03 Dec 2026 06:00:00 GMT", "https://news.google.com/rss/articles/2"),
    item("Za stara", "Serwis C", "Mon, 23 Nov 2026 06:00:00 GMT", "https://news.google.com/rss/articles/3"),
    item("Zły link", "Serwis D", "Wed, 02 Dec 2026 06:00:00 GMT", "http://news.google.com/rss/articles/4"),
    item("Środkowa", "Serwis E", "Wed, 02 Dec 2026 12:00:00 GMT", "https://news.google.com/rss/articles/5"),
    item("Czwarta", "Serwis F", "Tue, 01 Dec 2026 08:00:00 GMT", "https://news.google.com/rss/articles/6"),
  ].join("")}</channel></rss>`;
  const items = parseNews(xml, NOW);
  assert.deepEqual(items.map(i => i.title), ["Najnowsza", "Środkowa", "Starsza & ciekawa"]);
  assert.equal(items[0].source, "Serwis B");
  assert.equal(items[0].link, "https://news.google.com/rss/articles/2");
  assert.deepEqual(parseNews("<rss></rss>", NOW), []);
});

test("prasówka: adres kanału koduje temat i okno 7 dni; błąd kanału to czytelna porażka", async (t) => {
  const app = await loadApp(t);
  const { prasowka } = await app("lib/news.ts");
  let requested;
  t.mock.method(globalThis, "fetch", async (url) => { requested = String(url); return new Response("nie rss", { status: 200 }); });
  const result = await prasowka("sztuczna inteligencja w małych firmach");
  assert.equal(requested, "https://news.google.com/rss/search?q=sztuczna%20inteligencja%20w%20ma%C5%82ych%20firmach%20when%3A7d&hl=pl&gl=PL&ceid=PL:pl");
  assert.equal(result.ok, false);
});

test("cron: bez sekretu lub ze złym nagłówkiem 401 i nic się nie uruchamia", async (t) => {
  const app = await loadApp(t);
  const { GET } = await app("app/api/cron/morning/route.ts");
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return new Response("{}"); });
  const call = headers => GET(new Request("http://localhost:3000/api/cron/morning", { headers }));
  delete process.env.CRON_SECRET;
  assert.equal((await call({ authorization: "Bearer cokolwiek" })).status, 401, "brak zmiennej CRON_SECRET");
  process.env.CRON_SECRET = "test-only-secret";
  assert.equal((await call({})).status, 401, "brak nagłówka");
  assert.equal((await call({ authorization: "Bearer inny" })).status, 401, "zły sekret");
  assert.equal((await call({ authorization: "test-only-secret" })).status, 401, "brak słowa Bearer");
  assert.equal(calls, 0, "żadne zewnętrzne wywołanie przy odmowie");
  delete process.env.CRON_SECRET;
});

test("cron: poprawny sekret, ale brak konfiguracji, zwraca nazwy zmiennych bez wartości", async (t) => {
  const app = await loadApp(t);
  const { GET } = await app("app/api/cron/morning/route.ts");
  process.env.CRON_SECRET = "test-only-secret";
  for (const name of ["OPENROUTER_API_KEY", "OPENROUTER_MODEL", "OPENROUTER_BRIEFING_MODEL", "SUPABASE_URL", "SUPABASE_SECRET_KEY"]) delete process.env[name];
  t.mock.method(globalThis, "fetch", async () => { throw new Error("nie powinno być wywołane"); });
  const response = await GET(new Request("http://localhost:3000/api/cron/morning", { headers: { authorization: "Bearer test-only-secret" } }));
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.match(body.error.message, /OPENROUTER_API_KEY/);
  assert.match(body.error.message, /SUPABASE_SECRET_KEY/);
  assert.doesNotMatch(JSON.stringify(body), /test-only-secret/);
  delete process.env.CRON_SECRET;
});

test("briefing: status i liczby spoza danych", async (t) => {
  const app = await loadApp(t);
  const { briefingStatus, ungroundedNumbers, opisPogody } = await app("lib/briefing-format.ts");
  assert.equal(briefingStatus({ weather: true, rates: 2, ratesTotal: 2, news: "ok", summary: true }), "ok");
  assert.equal(briefingStatus({ weather: false, rates: 2, ratesTotal: 2, news: "ok", summary: true }), "częściowy");
  assert.equal(briefingStatus({ weather: true, rates: 1, ratesTotal: 2, news: "ok", summary: true }), "częściowy");
  assert.equal(briefingStatus({ weather: true, rates: 2, ratesTotal: 2, news: "empty", summary: true }), "częściowy");
  assert.equal(briefingStatus({ weather: true, rates: 2, ratesTotal: 2, news: "ok", summary: false }), "częściowy");
  assert.equal(briefingStatus({ weather: false, rates: 0, ratesTotal: 2, news: "failed", summary: true }), "błąd");
  assert.equal(briefingStatus({ weather: false, rates: 0, ratesTotal: 2, news: "empty", summary: true }), "błąd");
  const facts = JSON.stringify({ dzien: "2026-12-03", kursEUR: 4.4418, temp: -4.7, tytul: "5 pytań" });
  assert.deepEqual(ungroundedNumbers("Kurs EUR to 4,4418 PLN, temperatura -4,7°C, dnia 3 grudnia 2026, 5 pytań.", facts), []);
  assert.deepEqual(ungroundedNumbers("Kurs wzrósł o 2% do 4,44.", facts), [2, 4.44]);
  assert.equal(opisPogody(51), "lekka mżawka");
});

// Atrapy wszystkich źródeł; zewnętrzne adresy nie są wywoływane naprawdę.
function mockWorld(t, { weather = true, nbp = true, news = true, summaryLines } = {}) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const calls = { openrouter: 0, inserts: [] };
  const rss = `<rss><channel>${["1", "2", "3"].map(n => item(`Wiadomość ${n}`, `Serwis ${n}`, new Date().toUTCString(), `https://news.google.com/rss/articles/${n}`)).join("")}</channel></rss>`;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const address = String(url);
    if (address.startsWith("https://geocoding-api.open-meteo.com")) return weather
      ? Response.json({ results: [{ name: "Nowa Ruda", latitude: 50.58, longitude: 16.5, country_code: "PL", admin1: "Województwo dolnośląskie", timezone: "Europe/Warsaw" }] }) : new Response("błąd", { status: 500 });
    if (address.startsWith("https://api.open-meteo.com")) return Response.json({ timezone: "Europe/Warsaw", daily_units: { temperature_2m_max: "°C", temperature_2m_min: "°C", precipitation_sum: "mm" },
      daily: { time: [today], temperature_2m_max: [1.9], temperature_2m_min: [-4.7], precipitation_sum: [0.3], weather_code: [51] } });
    if (address.startsWith("https://api.nbp.pl")) return nbp
      ? Response.json({ table: "A", code: address.includes("/EUR/") ? "EUR" : "USD", rates: [{ effectiveDate: "2026-12-02", mid: address.includes("/EUR/") ? 4.4418 : 4.1002 }] }) : new Response("błąd", { status: 500 });
    if (address.startsWith("https://news.google.com/rss/search")) return news ? new Response(rss) : new Response("błąd", { status: 500 });
    if (address === "https://openrouter.ai/api/v1/chat/completions") {
      calls.openrouter++;
      return Response.json({ id: "x", created: 1, model: "test/model", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify({ zdania: summaryLines }) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    }
    if (address.startsWith("http://supabase.test/rest/v1/briefings")) {
      calls.inserts.push(JSON.parse(init.body));
      return Response.json({ id: 1, created_at: "2026-12-03T08:00:00Z" }, { status: 201 });
    }
    throw new Error(`Nieoczekiwane wywołanie: ${address}`);
  });
  Object.assign(process.env, { OPENROUTER_API_KEY: "offline", OPENROUTER_MODEL: "test/model", SUPABASE_URL: "http://supabase.test", SUPABASE_SECRET_KEY: "test-only" });
  delete process.env.OPENROUTER_BRIEFING_MODEL;
  return calls;
}
const GOOD = ["Dziś w Warszawie jest od -4,7°C do 1,9°C.", "Kurs EUR to 4,4418 PLN z dnia 2026-12-02.", "Kurs USD to 4,1002 PLN z dnia 2026-12-02.", "Pierwsza wiadomość dotyczy sztucznej inteligencji.", "Dwie kolejne opisują jej użycie w firmach."];

test("briefing: komplet danych daje status ok, dane osobno od podsumowania", async (t) => {
  const app = await loadApp(t);
  const calls = mockWorld(t, { summaryLines: GOOD });
  const { runMorningBriefing } = await app("lib/briefing.ts");
  const result = await runMorningBriefing({ trigger: "cron" });
  assert.equal(result.status, "ok");
  assert.equal(calls.inserts[0].status, "ok");
  assert.equal(calls.inserts[0].trigger_type, "cron");
  assert.match(result.content, /PODSUMOWANIE[\s\S]*POGODA — Nowa Ruda\nLokalizacja: Nowa Ruda, Województwo dolnośląskie, PL; strefa czasowa Europe\/Warsaw[\s\S]*DANE ŹRÓDŁOWE[\s\S]*Kurs EUR — 4\.4418 PLN \(NBP, kurs z dnia 2026-12-02/);
  assert.match(result.content, /https:\/\/news\.google\.com\/rss\/articles\/1/);
  const stored = calls.inserts[0].sources;
  assert.equal(stored.dane.kursy.EUR.dzienDanych, "2026-12-02");
  assert.equal(stored.dane.kursy.EUR.zrodlo.startsWith("NBP"), true);
  assert.ok(stored.dane.pogoda.pobranoO && stored.dane.pogoda.dzienDanych);
  assert.equal(typeof stored.podsumowanie.tekst, "string");
});

test("briefing: jedno źródło nie odpowiada, status częściowy i jasny opis braku", async (t) => {
  const app = await loadApp(t);
  const calls = mockWorld(t, { weather: false, summaryLines: GOOD.slice(1) });
  const { runMorningBriefing } = await app("lib/briefing.ts");
  const result = await runMorningBriefing({ trigger: "cron" });
  assert.equal(result.status, "częściowy");
  assert.equal(calls.inserts[0].status, "częściowy");
  assert.match(result.content, /BRAKUJE[\s\S]*Pogoda dla miasta Nowa Ruda/);
  assert.equal(calls.inserts[0].sources.dane.pogoda.ok, false);
});

test("briefing: model dopowiada liczby spoza danych, więc brak podsumowania i status częściowy", async (t) => {
  const app = await loadApp(t);
  const calls = mockWorld(t, { summaryLines: [...GOOD.slice(0, 4), "Kurs wzrósł o 7 procent."] });
  const { runMorningBriefing } = await app("lib/briefing.ts");
  const result = await runMorningBriefing({ trigger: "cron" });
  assert.equal(calls.openrouter, 2, "druga próba, potem rezygnacja");
  assert.equal(result.status, "częściowy");
  assert.match(result.content, /Brak podsumowania/);
  assert.match(result.content, /liczb spoza pobranych danych/);
  assert.match(result.content, /Kurs EUR — 4\.4418/, "dane zostają mimo braku podsumowania");
});

test("briefing: żadne źródło nie odpowiada, wiersz ze statusem błąd i bez wywołania modelu", async (t) => {
  const app = await loadApp(t);
  const calls = mockWorld(t, { weather: false, nbp: false, news: false, summaryLines: GOOD });
  const { runMorningBriefing } = await app("lib/briefing.ts");
  const result = await runMorningBriefing({ trigger: "cron" });
  assert.equal(result.status, "błąd");
  assert.equal(calls.openrouter, 0, "model nie jest wywoływany");
  assert.equal(calls.inserts.length, 1);
  assert.equal(calls.inserts[0].status, "błąd");
  assert.match(calls.inserts[0].content, /żadne źródło danych nie odpowiedziało[\s\S]*Pogoda[\s\S]*Kurs EUR[\s\S]*Wiadomości/);
});

test("cron: nagłówek x-vercel-cron-schedule daje wyzwalacz cron, jego brak ręcznie", async (t) => {
  const app = await loadApp(t);
  const calls = mockWorld(t, { summaryLines: GOOD });
  const { GET } = await app("app/api/cron/morning/route.ts");
  process.env.CRON_SECRET = "test-only-secret";
  const call = extra => GET(new Request("http://localhost:3000/api/cron/morning", { headers: { authorization: "Bearer test-only-secret", ...extra } }));
  assert.equal((await call({ "x-vercel-cron-schedule": "0 5 * * *" })).status, 200);
  assert.equal((await call({})).status, 200);
  assert.deepEqual(calls.inserts.map(row => row.trigger_type), ["cron", "ręcznie"]);
  delete process.env.CRON_SECRET;
});
