import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "./app-fixture.mjs";

test("Adres aplikacji: domyślnie agent.holyst.pl, NEXT_PUBLIC_SITE_URL ma pierwszeństwo", async (t) => {
  const load = await loadApp(t);
  const { siteUrl } = await load("lib/site-url.ts");
  const before = process.env.NEXT_PUBLIC_SITE_URL;
  t.after(() => { if (before === undefined) delete process.env.NEXT_PUBLIC_SITE_URL; else process.env.NEXT_PUBLIC_SITE_URL = before; });
  const cases = [
    [undefined, "https://agent.holyst.pl/"],
    ["", "https://agent.holyst.pl/"],
    ["https://agent.holyst.pl", "https://agent.holyst.pl/"],
    ["https://agent.holyst.pl/strona?x=1", "https://agent.holyst.pl/"],
    ["http://localhost:3000", "http://localhost:3000/"],
    ["http://agent.holyst.pl", "https://agent.holyst.pl/"],
    ["javascript:alert(1)", "https://agent.holyst.pl/"],
    ["nie-adres", "https://agent.holyst.pl/"],
  ];
  for (const [value, expected] of cases) {
    if (value === undefined) delete process.env.NEXT_PUBLIC_SITE_URL; else process.env.NEXT_PUBLIC_SITE_URL = value;
    assert.equal(siteUrl().href, expected, String(value));
  }
});
