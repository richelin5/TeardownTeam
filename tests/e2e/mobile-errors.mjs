// F5 checks: mobile overflow (360/390), tap targets, table scroll cue, every error state, print page count.
// Requires: npm run build && node scripts/preview-fixtures.mjs 4173
// Run: node tests/e2e/mobile-errors.mjs [baseUrl] [outDir]. Uses the pre-installed Playwright (never `playwright install`).
import { createRequire } from "node:module";
import { execSync, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
let pw;
try { pw = require("playwright"); } catch { pw = require(`${execSync("npm root -g").toString().trim()}/playwright`); }
const base = process.argv[2] ?? "http://127.0.0.1:4173";
const out = process.argv[3] ?? "docs/design/v2/mobile-errors";
mkdirSync(out, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "f5-"));
const b = await pw.chromium.launch();
const ok = (m) => console.log("ok  " + m);
const overflow = (pg) => pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const json = (status, body, headers = {}) => ({ status, contentType: "application/json", headers, body: JSON.stringify(body) });
const API = "**/api/teardown*";
const LEAK = /\b[45]\d\d\b|upstream_error|not_found|bad_request|unsupported_filer|stack|User-Agent|FRED_API_KEY|\.mts|node_modules/;

async function tapSizes(pg, selector, label) {
  const bad = await pg.locator(selector).evaluateAll((els) => els.filter((e) => e.offsetParent !== null).map((e) => { const r = e.getBoundingClientRect(); return { t: (e.textContent || e.id || "").trim().slice(0, 20), h: Math.round(r.height), w: Math.round(r.width) }; }).filter((x) => x.h < 44));
  assert.deepEqual(bad, [], `${label} tap targets < 44 px tall`);
}

// ---------- 360 and 390: no horizontal page scroll, tap targets, scroll cue
for (const w of [360, 390]) {
  const pg = await b.newPage({ viewport: { width: w, height: 844 } });
  const pages = [["landing", "/"], ["AAPL", "/?ticker=AAPL"], ["MSFT", "/?ticker=MSFT"], ["KO", "/?ticker=KO"], ["compare", "/?compare=AAPL,KO,MSFT"], ["resources", "/resources.html"]];
  for (const [name, path] of pages) {
    await pg.goto(base + path);
    await pg.waitForSelector(".intro, table.fin, h1");
    await pg.waitForTimeout(400);
    if (name !== "landing" && name !== "resources") { const d = pg.locator("details.panel, .panel details").first(); if (await d.count()) await d.evaluate((e) => { e.open = true; }); }
    assert.ok((await overflow(pg)) <= 0, `${name} overflows at ${w}`);
    if (w === 390 || name === "compare") await pg.screenshot({ path: `${out}/${name}-${w}.png`, fullPage: true });
  }
  ok(`${w}px: landing, AAPL, MSFT, KO, compare, resources have no horizontal page scroll`);
  await pg.goto(base + "/?ticker=AAPL"); await pg.waitForSelector("table.fin");
  await tapSizes(pg, ".search input, .search button, .examples a, .actions .btn, .site-header nav a", "profile");
  assert.ok((await pg.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".brief p, .brief-basis") ?? document.body).fontSize))) >= 14, "brief text >= 14 px");
  ok(`${w}px: profile search, example links, export and compare buttons are >= 44 px tall; brief text >= 14 px`);
  await pg.goto(base + "/?compare=AAPL,KO,MSFT"); await pg.waitForSelector("table.fin:not([aria-hidden])");
  await tapSizes(pg, ".compare-form input, .compare-form button", "compare");
  const cue = await pg.evaluate(() => { const t = document.querySelector(".table-wrap[aria-label=Comparison]"); const h = t.parentElement.querySelector(".swipe-hint"); return { scrolls: t.scrollWidth > t.clientWidth, hint: getComputedStyle(h).display !== "none", bg: getComputedStyle(t).backgroundImage !== "none" }; });
  assert.deepEqual(cue, { scrolls: true, hint: true, bg: true });
  ok(`${w}px: compare table scrolls inside its container with a swipe hint and edge fade`);
  await pg.close();
}

// ---------- error states (page.route mocks)
const pg = await b.newPage({ viewport: { width: 390, height: 844 } });
async function lookup(t) {
  await pg.goto(base + "/");
  await pg.fill("#ticker", t);
  await pg.press("#ticker", "Enter");
}
async function expectError(name, { text, next, retry, chips = false, edgar = false }) {
  const box = pg.locator(".msg.error").first();
  await box.waitFor();
  const body = await box.innerText();
  assert.match(body, text, `${name} text`);
  assert.match(body, next, `${name} next step`);
  assert.doesNotMatch(body, LEAK, `${name} leaks`);
  assert.equal(await box.getAttribute("role"), "alert");
  assert.equal(await pg.evaluate(() => document.activeElement?.classList.contains("msg")), true, `${name}: focus moved to the message`);
  assert.equal(await box.locator("button.retry").count(), retry ? 1 : 0, `${name} retry button`);
  assert.equal(await pg.locator(".fail-chips").count() > 0, chips, `${name} chips`);
  assert.equal(await box.locator("a[href^='https://www.sec.gov/cgi-bin/browse-edgar']").count() > 0, edgar, `${name} EDGAR link`);
  if (retry) await tapSizes(pg, ".msg.error button.retry", name);
  assert.ok((await overflow(pg)) <= 0, `${name} overflows`);
  await pg.screenshot({ path: `${out}/error-${name}.png`, fullPage: true });
  ok(`error state: ${name}`);
}
// X1 bad ticker (client-side shape check; no request is made)
await lookup("$$$"); await expectError("bad-ticker", { text: /doesn't look like a ticker/, next: /Fix the ticker/, retry: false, chips: true });
// X2 404
await pg.route(API, (r) => r.fulfill(json(404, { error: { code: "not_found", message: "internal detail" } })));
await lookup("ZZZZ"); await expectError("not-found", { text: /couldn't find 'ZZZZ' among US SEC filers/, next: /spelling/, retry: false, chips: true, edgar: true });
// X3 422
await pg.unroute(API); await pg.route(API, (r) => r.fulfill(json(422, { error: { code: "unsupported_filer", message: "x" } })));
await lookup("SAP"); await expectError("unsupported", { text: /format we don't support yet/, next: /US company that files 10-Ks/, retry: false, chips: true, edgar: true });
// X5 rate limited (502 + Retry-After, and 429)
for (const [n, status, h] of [["rate-limited-502", 502, { "retry-after": "300" }], ["rate-limited-429", 429, {}]]) {
  await pg.unroute(API); await pg.route(API, (r) => r.fulfill(json(status, { error: { code: "upstream_error", message: "SEC or FRED is rate limiting us." } }, h)));
  await lookup("AAPL"); await expectError(n, { text: /Too many requests/, next: /about 5 minutes/, retry: true });
}
// X4 down, and X8 non-JSON
await pg.unroute(API); await pg.route(API, (r) => r.fulfill(json(503, { error: { code: "upstream_error", message: "x" } })));
await lookup("AAPL"); await expectError("service-down", { text: /isn't responding\. Nothing is wrong with your ticker/, next: /Try again in a minute/, retry: true });
await pg.unroute(API); await pg.route(API, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<html>CDN error</html>" }));
await lookup("AAPL"); await expectError("non-json", { text: /isn't responding/, next: /Try again/, retry: true });
// X7 offline / fetch failure
await pg.unroute(API); await pg.route(API, (r) => r.abort("internetdisconnected"));
await lookup("AAPL"); await expectError("network", { text: /couldn't reach the server/, next: /Check your connection/, retry: true });
await pg.context().setOffline(true);
await lookup("AAPL").catch(() => {}); // page.goto fails offline; use an already loaded page instead
await pg.context().setOffline(false);
await pg.unroute(API);
await pg.goto(base + "/"); await pg.evaluate(() => Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true }));
await pg.fill("#ticker", "AAPL"); await pg.press("#ticker", "Enter");
await expectError("offline", { text: /You look offline/, next: /Reconnect/, retry: true });
await pg.evaluate(() => Object.defineProperty(navigator, "onLine", { get: () => true, configurable: true }));
// Retry works: first call fails, second succeeds
let calls = 0;
await pg.route(API, (r) => (++calls === 1 ? r.fulfill(json(503, { error: { code: "upstream_error", message: "x" } })) : r.continue()));
await lookup("KO"); await pg.waitForSelector(".msg.error button.retry");
await pg.keyboard.press("Tab"); // keyboard reachable: focus box -> Try again button
assert.equal(await pg.evaluate(() => document.activeElement?.classList.contains("retry")), true);
await pg.keyboard.press("Enter"); await pg.waitForSelector("table.fin"); ok("Try again (keyboard) reloads the profile"); await pg.unroute(API);
// X6 FRED-only failure: profile renders, rates say so inline
await pg.route(API, async (r) => {
  const res = await r.fetch(); const body = await res.json();
  for (const k of ["dgs10", "fedfunds"]) Object.assign(body.macro[k], { value: null, status: "not-reported", sources: [] });
  await r.fulfill({ response: res, json: body });
});
await pg.goto(base + "/?ticker=AAPL"); await pg.waitForSelector(".rates-notice");
assert.match(await pg.locator(".rates-notice").innerText(), /FRED .* didn't respond\. The financials below are unaffected/);
assert.ok((await pg.locator("table.fin").count()) > 0); assert.ok((await overflow(pg)) <= 0);
await pg.screenshot({ path: `${out}/error-fred-only.png`, fullPage: true }); ok("error state: FRED-only (profile renders, inline rates notice)");
await pg.unroute(API);

// ---------- compare: next step matches the cause per ticker, others still compare
await pg.route(API, async (r) => {
  const t = new URL(r.request().url()).searchParams.get("ticker");
  if (t === "SAP") return r.fulfill(json(422, { error: { code: "unsupported_filer", message: "x" } }));
  if (t === "ZZZZ") return r.fulfill(json(404, { error: { code: "not_found", message: "x" } }));
  if (t === "MSFT") return r.fulfill(json(502, { error: { code: "upstream_error", message: "x" } }));
  return r.continue();
});
await pg.goto(base + "/?compare=AAPL,SAP,KO"); await pg.waitForSelector(".cmp-fail, .msg.error"); await pg.waitForSelector("table.fin:not([aria-hidden])");
let t = await pg.locator(".msg.error").first().innerText();
assert.match(t, /SAP: .*Remove it or replace it with a US 10-K filer/); assert.doesNotMatch(t, /spelling|Try again/);
assert.equal(await pg.locator(".msg.error a[data-compare='AAPL,KO']").count(), 1);
assert.equal(await pg.evaluate(() => document.activeElement?.classList.contains("msg")), true);
assert.ok((await overflow(pg)) <= 0); await pg.screenshot({ path: `${out}/compare-422-partial.png`, fullPage: true }); ok("compare: 422 for one ticker -> remove/replace, others still compare");
await pg.goto(base + "/?compare=AAPL,MSFT,KO"); await pg.waitForSelector(".msg.error"); await pg.waitForSelector("table.fin:not([aria-hidden])");
t = await pg.locator(".msg.error").first().innerText();
assert.match(t, /MSFT: .*Try again in a minute/); assert.doesNotMatch(t, /spelling/);
assert.equal(await pg.locator(".msg.error button.retry").count(), 1);
await pg.screenshot({ path: `${out}/compare-502-partial.png`, fullPage: true }); ok("compare: 502 for one ticker -> retry, not 'check the spelling'");
await pg.goto(base + "/?compare=ZZZZ,SAP"); await pg.waitForSelector(".msg.error");
assert.equal(await pg.locator("table.fin:not([aria-hidden])").count(), 0); ok("compare: fewer than 2 succeed -> errors only, no table");
await pg.unroute(API); await pg.close();

// ---------- print: one landscape Letter page for AAPL, MSFT, KO
const pp = await b.newPage({ viewport: { width: 1280, height: 900 } });
for (const t of ["AAPL", "MSFT", "KO"]) {
  await pp.goto(`${base}/?ticker=${t}`); await pp.waitForSelector("table.fin"); await pp.waitForSelector(".brief");
  await pp.emulateMedia({ media: "print" });
  assert.equal(await pp.locator(".brief").isVisible(), false, "brief hidden in print");
  assert.match(await pp.locator(".brief-print-note").innerText(), /Interview Brief: see the web version/);
  const f = join(tmp, `${t}.pdf`);
  await pp.pdf({ path: f, preferCSSPageSize: true });
  const info = execFileSync("pdfinfo", [f], { encoding: "utf8" });
  const pages = Number(/Pages:\s+(\d+)/.exec(info)[1]);
  console.log(`    ${t}: ${/Pages:.*/.exec(info)[0]}; ${/Page size:.*/.exec(info)[0]}`);
  assert.equal(pages, 1, `${t} prints on ${pages} pages`);
  await pp.emulateMedia({ media: "screen" });
}
ok("print: AAPL, MSFT, KO each fit one landscape Letter page (brief replaced by one line)");
await b.close();
console.log("mobile-errors: all checks passed");
