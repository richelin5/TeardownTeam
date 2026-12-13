// Landing checks (PRD F4 L1-L7). Requires: npm run build && node scripts/preview-fixtures.mjs 4173
// Run: node tests/e2e/landing.mjs [baseUrl] [outDir]. Uses the pre-installed Playwright (never `playwright install`).
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
let pw;
try { pw = require("playwright"); } catch { pw = require(`${execSync("npm root -g").toString().trim()}/playwright`); }
const base = process.argv[2] ?? "http://127.0.0.1:4173";
const out = process.argv[3] ?? "docs/design/v2/landing";
mkdirSync(out, { recursive: true });
const b = await pw.chromium.launch();
const log = (m) => console.log("ok  " + m);

for (const [name, w, h] of [["desktop", 1280, 900], ["390", 390, 844]]) {
  const pg = await b.newPage({ viewport: { width: w, height: h } });
  await pg.goto(base + "/");
  await pg.waitForSelector(".intro");
  const text = await pg.locator(".intro").innerText();
  assert.match(text, /Who it's for/); assert.match(text, /students preparing for finance interviews/i);
  assert.equal(await pg.locator(".how li").count(), 3); log(`${name}: who it's for + exactly 3 steps`);
  assert.deepEqual(await pg.locator(".chips a[data-ticker]").evaluateAll((a) => a.map((x) => x.dataset.ticker)), ["AAPL", "KO", "MSFT"]);
  assert.equal(await pg.locator("a[data-compare]", { hasText: "Compare all three" }).count(), 1); log(`${name}: 3 example chips + Compare all three`);
  assert.match(text, /Free, no sign-in/); assert.match(text, /Not investment advice/); assert.match(text, /FRED \(St\. Louis Fed\), with their dates/);
  assert.doesNotMatch(text, /today's|from the Fed\b|Federal Reserve/i); assert.match(text, /Excel or CSV/); log(`${name}: honest copy`);
  assert.ok((await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0); log(`${name}: no horizontal scroll`);
  await pg.screenshot({ path: `${out}/landing-${name}.png`, fullPage: true });
  if (name === "desktop") {
    await pg.emulateMedia({ media: "print" });
    assert.equal(await pg.locator(".intro").isVisible(), false); log("print: landing hidden");
    await pg.emulateMedia({ media: "screen" });
  }
  // L2: one click, no reload, URL updates
  await pg.evaluate(() => { window.__noReload = true; });
  await pg.click(".chips a[data-ticker=KO]");
  await pg.waitForSelector("table.fin");
  assert.equal(new URL(pg.url()).search, "?ticker=KO");
  assert.equal(await pg.evaluate(() => window.__noReload), true); log(`${name}: chip loads profile, no reload, URL /?ticker=KO`);
  // brand link returns to landing from a profile
  await pg.click("a.brand");
  await pg.waitForSelector(".intro");
  assert.equal(new URL(pg.url()).pathname + new URL(pg.url()).search, "/");
  assert.equal(await pg.evaluate(() => window.__noReload), true); log(`${name}: brand link shows landing from a profile`);
  await pg.goBack(); await pg.waitForSelector("table.fin"); log(`${name}: back returns to profile`);
  await pg.close();
}
await b.close();
console.log("landing: all checks passed");
