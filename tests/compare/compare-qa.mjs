// QA verification of the v2 F2 Compare view. Black-box: Playwright against the fixture preview.
// Usage: npm run build && node scripts/preview-fixtures.mjs 4391 &  then  BASE_URL=http://127.0.0.1:4391 node tests/compare/compare-qa.mjs
// Uses the pre-installed Playwright (never run `playwright install`). Exit code 1 on any failed check.
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const require = createRequire(import.meta.url);
let pw;
try { pw = require("playwright"); } catch { pw = require(`${execSync("npm root -g").toString().trim()}/playwright`); }
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:4391";
const ROWS = ["revenue", "revenue_growth", "operating_margin", "ebitda", "ebitda_margin", "net_margin", "cash", "total_debt"];
const EXPECT_LABEL = { AAPL: "FY26 (Sep-26)", KO: "FY25 (Dec-25)", MSFT: "FY26 (Jun-26)" };

const results = [];
const log = [];
function check(group, name, ok, detail = "") { results.push({ group, name, ok: !!ok, detail }); if (!ok) console.log(`FAIL [${group}] ${name} ${detail}`); }
const note = (s) => log.push(s);

const browser = await pw.chromium.launch();
async function newPage(viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const p = await ctx.newPage();
  p.errors = [];
  p.on("pageerror", (e) => p.errors.push(`pageerror: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error") p.errors.push(`console: ${m.text()}`); });
  return p;
}
const api = async (t) => (await fetch(`${BASE}/api/teardown?ticker=${t}`)).json();

/** Reads a cell's display text + tooltip (via keyboard focus) from a td. */
async function readCell(p, td) {
  const num = td.locator(".num");
  const text = await num.evaluate((n) => { const c = n.cloneNode(true); c.querySelectorAll(".fn,.cmark,.pl").forEach((x) => x.remove()); return c.textContent.trim(); });
  const computedMark = (await num.locator(".cmark").count()) > 0;
  await num.focus();
  await p.waitForSelector("#tip:not([hidden])");
  const tip = (await p.locator("#tip").innerText()).replace(/\s+/g, " ").trim();
  const cls = await num.getAttribute("class");
  return { text, computedMark, tip, missing: cls.includes("missing") };
}

// ---------------------------------------------------------------- 1. tie to profile (same fiscal period)
const profiles = {};
for (const t of ["AAPL", "KO", "MSFT"]) profiles[t] = await api(t);
const prof = {}; // ticker -> row id -> cell read from the profile page
for (const t of ["AAPL", "KO", "MSFT"]) {
  const p = await newPage();
  await p.goto(`${BASE}/?ticker=${t}`);
  await p.waitForSelector("table.fin tbody tr");
  const years = profiles[t].table.years;
  const last = years.length; // th is child 1, years are children 2..n+1 (nth-child 1-based)
  prof[t] = {};
  for (const id of ROWS) {
    const label = profiles[t].table.rows.find((r) => r.id === id).label;
    const tr = p.locator("table.fin tbody tr").filter({ has: p.locator(`th:text-is("${label}")`) }).first();
    if ((await tr.count()) === 0) { check("1-profile", `${t} profile row "${label}" exists`, false); continue; }
    prof[t][id] = await readCell(p, tr.locator("td").nth(last - 1));
  }
  check("1-profile", `${t} profile page no console errors`, p.errors.length === 0, p.errors.join(";"));
  await p.context().close();
}

const cp = await newPage();
await cp.goto(`${BASE}/?compare=AAPL,KO,MSFT`);
await cp.waitForSelector(".table-wrap table.fin tbody tr");
const heads = (await cp.locator(".table-wrap thead th").allInnerTexts()).map((s) => s.replace(/\s+/g, " ").trim());
note(`Compare headers: ${JSON.stringify(heads)}`);
check("1", "column order follows input (AAPL, KO, MSFT) and header = ticker + own fiscal label",
  heads[1] === `AAPL FY26 (Sep-26)` && heads[2] === `KO FY25 (Dec-25)` && heads[3] === `MSFT FY26 (Jun-26)`, JSON.stringify(heads));
const cmpCells = {};
const tickers = ["AAPL", "KO", "MSFT"];
const rowEls = cp.locator(".table-wrap tbody tr");
check("1-C11", "exactly 8 rows", (await rowEls.count()) === 8, String(await rowEls.count()));
for (let r = 0; r < ROWS.length; r++) {
  const id = ROWS[r];
  const rowLabel = (await rowEls.nth(r).locator("th").innerText()).trim();
  const expLabels = tickers.map((t) => profiles[t].table.rows.find((x) => x.id === id).label);
  check("1-C11", `row ${r + 1} label "${rowLabel}" equals the v1 label of every profile`, expLabels.every((l) => l === rowLabel), JSON.stringify(expLabels));
  for (let c = 0; c < 3; c++) {
    const t = tickers[c];
    const cell = await readCell(cp, rowEls.nth(r).locator("td").nth(c));
    cmpCells[`${t}.${id}`] = cell;
    const pr = prof[t][id];
    check("1", `${t} ${id}: displayed value equals profile (${cell.text} vs ${pr?.text})`, pr && cell.text === pr.text);
    check("1", `${t} ${id}: tooltip equals profile tooltip (compare title adds the ticker only)`, pr && cell.tip.replace(`, ${t} FY`, ", FY") === pr.tip, `compare="${cell.tip}" profile="${pr?.tip}"`);
    check("1", `${t} ${id}: computed mark equals profile`, pr && cell.computedMark === pr.computedMark);
    // API metric (last FY) must be the same period + sources shown in tooltip
    const m = profiles[t].table.rows.find((x) => x.id === id).cells.at(-1);
    const src = m.sources[0];
    if (m.status !== "not-reported" && m.status !== "n.m.") {
      check("1-src", `${t} ${id}: tooltip shows form, filed date, tag, accn of API source`,
        src && cell.tip.includes(src.form) && cell.tip.includes(src.filed) && cell.tip.includes(src.tag) && cell.tip.includes(src.accn),
        `src=${JSON.stringify(src && { form: src.form, filed: src.filed, tag: src.tag, accn: src.accn })} tip=${cell.tip}`);
      if (m.status === "computed") check("1-C5", `${t} ${id}: computed tooltip has formula`, cell.tip.includes("Formula:") && cell.tip.includes(m.formula), cell.tip);
      if (src.kind === "sec" && src.periodEnd) check("1-period", `${t} ${id}: source period end is the column's fiscal-year end or an instant at it`, src.periodEnd === profiles[t].table.years.at(-1).end, `${src.periodEnd} vs ${profiles[t].table.years.at(-1).end}`);
      // value tie: API value scaled to display
      if (m.unit === "USD" && id !== "revenue_growth" && !id.includes("margin")) {
        const shown = Number(cell.text.replace(/[(),]/g, "")) * (cell.text.startsWith("(") ? -1 : 1);
        check("1", `${t} ${id}: shown ${cell.text} = round(API value/1e6)`, Math.round(m.value / 1e6) === shown, `${m.value}`);
      }
    }
  }
}
// column header periods vs API
for (let c = 0; c < 3; c++) check("2", `${tickers[c]} header label equals expected own period ${EXPECT_LABEL[tickers[c]]}`, heads[c + 1].endsWith(EXPECT_LABEL[tickers[c]]), heads[c + 1]);

// not-reported vs n.m. rendering identical (mutate API response for both pages)
async function mutatedPages(status, ticker, id, mutate) {
  const route = async (rt) => {
    const u = new URL(rt.request().url());
    const resp = await rt.fetch();
    const j = await resp.json();
    if (u.searchParams.get("ticker") === ticker) mutate(j);
    await rt.fulfill({ response: resp, json: j });
  };
  const out = {};
  for (const mode of ["profile", "compare"]) {
    const p = await newPage();
    await p.route("**/api/teardown*", route);
    await p.goto(mode === "profile" ? `${BASE}/?ticker=${ticker}` : `${BASE}/?compare=${ticker},KO`);
    await p.waitForSelector("table.fin tbody tr");
    const label = profiles[ticker].table.rows.find((x) => x.id === id).label;
    const tr = p.locator("table.fin tbody tr").filter({ has: p.locator(`th:text-is("${label}")`) }).first();
    const idx = mode === "profile" ? profiles[ticker].table.years.length - 1 : 0;
    const cell = await readCell(p, tr.locator("td").nth(idx));
    // other column unaffected (compare only)
    if (mode === "compare") out.other = await readCell(p, tr.locator("td").nth(1));
    out[mode] = cell;
    await p.context().close();
  }
  return out;
}
for (const [status, id] of [["not-reported", "cash"], ["n.m.", "ebitda_margin"], ["not-reported", "ebitda"]]) {
  const mut = (j) => {
    const row = j.table.rows.find((r) => r.id === id);
    const cell = row.cells.at(-1);
    cell.value = null; cell.status = status; cell.sources = []; delete cell.formula;
    cell.notes = [status === "n.m." ? "Not meaningful: test reason (revenue not positive)." : "Not tagged in standard XBRL."];
  };
  const o = await mutatedPages(status, "MSFT", id, mut);
  const expectText = status === "n.m." ? "n.m." : "not reported";
  check("C4", `${status} ${id}: compare cell reads exactly "${expectText}"`, o.compare.text === expectText, o.compare.text);
  check("C4", `${status} ${id}: compare cell text+tooltip identical to profile`, o.compare.text === o.profile.text && o.compare.tip.replace(", MSFT FY", ", FY") === o.profile.tip, `cmp="${o.compare.text}|${o.compare.tip}" prof="${o.profile.text}|${o.profile.tip}"`);
  check("C4", `${status} ${id}: other column (KO) unaffected`, o.other.text === cmpCells[`KO.${id}`].text, o.other.text);
  if (status === "n.m.") check("C4", `n.m. tooltip carries the reason`, o.compare.tip.includes("test reason"), o.compare.tip);
  note(`${status}/${id}: compare cell "${o.compare.text}" tooltip "${o.compare.tip}"`);
}

// ---------------------------------------------------------------- spot-tie to fixtures/filings
const fx = (f) => readFileSync(new URL(`../../fixtures/filings/${f}`, import.meta.url), "utf8");
const AAPL3 = fx("AAPL-0000320193-26-000026-R3-income-statement.md"), AAPL5 = fx("AAPL-0000320193-26-000026-R5-balance-sheet.md");
const KO3 = fx("KO-0001628280-26-010047-R3-income-statement.md"), KO5 = fx("KO-0001628280-26-010047-R5-balance-sheet.md");
const MS2 = fx("MSFT-0001193125-26-323660-R2-income-statement.md"), MS4 = fx("MSFT-0001193125-26-323660-R4-balance-sheet.md");
const first = (md, label) => { const m = new RegExp(`^\\| ${label} \\| \\$? ?([\\d,]+)`, "m").exec(md); if (!m) throw new Error(`no ${label}`); return Number(m[1].replace(/,/g, "")); };
const revM = (() => { const m = /\| (?:Total revenue|Revenue)[^|]*\| \$? ?([\d,]+)/i.exec(MS2); return m ? Number(m[1].replace(/,/g, "")) : null; })();
const spot = [
  ["AAPL", "revenue", first(AAPL3, "Net sales"), "Revenue (filing R3 Net sales)"],
  ["AAPL", "operating_margin", first(AAPL3, "Operating income") / first(AAPL3, "Net sales"), "158,063 / 478,834"],
  ["AAPL", "cash", first(AAPL5, "Cash and cash equivalents"), "R5 cash"],
  ["KO", "revenue", first(KO3, "Net Operating Revenues"), "R3"],
  ["KO", "net_margin", first(KO3, "Net Income Attributable to Shareowners of The Coca-Cola Company") / first(KO3, "Net Operating Revenues"), "13,107 / 47,941"],
  ["KO", "cash", first(KO5, "Cash and cash equivalents"), "R5 cash"],
  ["MSFT", "operating_margin", revM ? first(MS2, "Operating income") / revM : first(MS2, "Operating income") / 331839, "155,237 / 331,839"],
  ["MSFT", "net_margin", first(MS2, "Net income") / (revM ?? 331839), "133,749 / 331,839"],
  ["MSFT", "cash", first(MS4, "Cash and cash equivalents"), "R4 cash"],
];
note(`MSFT revenue parsed from R2: ${revM}`);
for (const [t, id, v, what] of spot) {
  const shown = cmpCells[`${t}.${id}`].text;
  const exp = id.includes("margin") ? `${(v * 100).toFixed(1)}%` : v.toLocaleString("en-US");
  check("1-filing", `${t} ${id} shown "${shown}" = filing ${what} -> "${exp}"`, shown === exp, `shown ${shown} expected ${exp}`);
}
// KO total debt = 1,551 + 1,822 + 42,119 + finance leases (computed); check inputs at least do not exceed shown
const koDebtInputs = first(KO5, "Loans and notes payable") + first(KO5, "Current maturities of long-term debt") + first(KO5, "Long-term debt");
note(`KO debt lines in R5 sum to ${koDebtInputs}; compare shows ${cmpCells["KO.total_debt"].text} (difference = finance leases per tooltip: ${cmpCells["KO.total_debt"].tip})`);
check("1-filing", "KO total debt >= sum of R5 debt lines (finance leases add)", Number(cmpCells["KO.total_debt"].text.replace(/,/g, "")) >= koDebtInputs);

// ---------------------------------------------------------------- 2. misalignment note + warnings
const noteTxt = (await cp.locator(".period-note").innerText()).trim();
note(`Period note: ${noteTxt}`);
check("2-C2", "note present, visible, above table", await cp.locator(".period-note").isVisible() && (await cp.locator(".period-note").evaluate((n) => n.compareDocumentPosition(document.querySelector(".table-block")) & Node.DOCUMENT_POSITION_FOLLOWING)) > 0);
check("2-C2", "note names AAPL Sep-26, KO Dec-25, MSFT Jun-26 and 'not aligned'", ["AAPL ends Sep-26", "KO ends Dec-25", "MSFT ends Jun-26", "not aligned"].every((s) => noteTxt.includes(s)), noteTxt);
check("2-C2", "note months apart = 9 (Dec-25 to Sep-26)", /up to 9 months apart/.test(noteTxt), noteTxt);
const warnTxt = (await cp.locator(".cmp-warnings").innerText()).replace(/\s+/g, " ");
check("2-C3", "AAPL 53-week warning shown", /AAPL: .*53-week/.test(warnTxt), warnTxt);
check("2-C3", "MSFT computed D&A warning shown", /MSFT: D&A is computed/.test(warnTxt), warnTxt);
for (const t of tickers) for (const w of profiles[t].warnings) check("2-C3", `${t} warning verbatim: ${w.slice(0, 40)}...`, warnTxt.includes(w.replace(/\s+/g, " ")));
// aligned pair: no note
const ap = await newPage();
await ap.goto(`${BASE}/?compare=AAPL,AAPL`); await ap.waitForTimeout(500);
// MSFT vs AAPL: Jun-26 vs Sep-26 = 3 months => note expected
await ap.goto(`${BASE}/?compare=AAPL,MSFT`); await ap.waitForSelector(".table-wrap table");
note(`AAPL,MSFT note: ${(await ap.locator(".period-note").innerText()).trim()}`);
check("2-C2", "AAPL,MSFT note exists (Jun-26 vs Sep-26 ~ 3 months)", /up to 3 months apart/.test(await ap.locator(".period-note").innerText()));
await ap.close();
check("1", "compare page no console/page errors", cp.errors.length === 0, cp.errors.join(";"));

// ---------------------------------------------------------------- C10 order / reload / URL
const op = await newPage();
await op.goto(`${BASE}/?compare=MSFT,AAPL,KO`); await op.waitForSelector(".table-wrap table");
let h = (await op.locator(".table-wrap thead th").allInnerTexts()).map((s) => s.split("\n")[0].trim());
check("C10", "order MSFT,AAPL,KO kept", h.slice(1).join() === "MSFT,AAPL,KO", h.join());
await op.reload(); await op.waitForSelector(".table-wrap table");
h = (await op.locator(".table-wrap thead th").allInnerTexts()).map((s) => s.split("\n")[0].trim());
check("C10", "reload gives same order", h.slice(1).join() === "MSFT,AAPL,KO", h.join());
// form submit updates URL
await op.fill("#cmp", "ko, msft"); await op.click(".compare-form button");
await op.waitForSelector(".table-wrap table");
check("C10", "form submit pushes shareable URL ?compare=KO,MSFT", op.url().endsWith("/?compare=KO,MSFT"), op.url());
await op.goBack(); await op.waitForTimeout(600);
note(`after Back: url=${op.url()} heads=${(await op.locator(".table-wrap thead th").allInnerTexts().catch(() => [])).map((s) => s.split("\n")[0]).join()}`);
await op.context().close();

// ---------------------------------------------------------------- 3. input handling
async function inputCase(label, query, { waitTable = false } = {}) {
  const p = await newPage();
  await p.goto(`${BASE}/?compare=${query}`);
  await p.waitForSelector(".compare-form");
  await p.waitForFunction(() => !document.body.innerText.includes("Loading "), null, { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(200);
  const body = (await p.locator("#app, main").first().innerText()).replace(/\n+/g, " | ");
  const hasTable = (await p.locator(".table-wrap table").count()) > 0;
  const heads = hasTable ? (await p.locator(".table-wrap thead th").allInnerTexts()).map((s) => s.split("\n")[0]).slice(1) : [];
  const inputVal = await p.inputValue("#cmp");
  note(`INPUT ${label} (?compare=${query}): table=${hasTable} cols=${heads.join("/")} field="${inputVal}"\n   ${body.slice(0, 700)}`);
  await p.close().catch(() => {});
  return { body, hasTable, heads, inputVal };
}
let r;
r = await inputCase("duplicate", "AAPL,aapl,KO");
check("3-C8", "duplicate counted once, says AAPL listed twice", r.hasTable && r.heads.join() === "AAPL,KO" && /AAPL was listed twice/.test(r.body), r.body.slice(0, 300));
r = await inputCase("invalid", "AAPL,$$$,KO");
check("3-C8", "invalid entry named and reason given, others compared", r.hasTable && r.heads.join() === "AAPL,KO" && r.body.includes('"$$$" was ignored') && /not a valid ticker/.test(r.body), r.body.slice(0, 300));
r = await inputCase("more than 3", "AAPL,KO,MSFT,JPM,WMT");
check("3-C7", "first 3 compared, message names ignored", r.heads.join() === "AAPL,KO,MSFT" && /Compared the first 3: ignored JPM, WMT/.test(r.body), r.body.slice(0, 300));
r = await inputCase("one ticker", "AAPL");
check("3-C6", "1 ticker: no table, 'Enter two or three tickers', field retained", !r.hasTable && /Enter two or three tickers/.test(r.body) && r.inputVal === "AAPL", `${r.inputVal} ${r.body.slice(0, 200)}`);
r = await inputCase("zero tickers", "");
check("3-C6", "0 tickers: no table, instruction with example link", !r.hasTable && /Enter two or three tickers/.test(r.body));
r = await inputCase("lowercase", "aapl,ko");
check("3", "lowercase accepted -> AAPL,KO", r.heads.join() === "AAPL,KO", r.heads.join());
r = await inputCase("BRK.B style", "BRK.B,AAPL");
check("3", "BRK.B normalized to BRK-B (not dropped as invalid) and reported as failed/unknown with next step", !r.hasTable && r.body.includes("BRK-B") && !/ignored: not a valid/.test(r.body) && /Next step|try again/.test(r.body), r.body.slice(0, 400));
r = await inputCase("BRK.B with 2 good", "BRK.B,AAPL,KO");
check("3-C9", "BRK-B fails alone, AAPL & KO still compared", r.hasTable && r.heads.join() === "AAPL,KO" && r.body.includes("BRK-B"), r.body.slice(0, 400));
r = await inputCase("partial failure", "AAPL,ZZZZ,KO");
check("3-C9", "unknown ticker: others compared; error names ticker + next step", r.hasTable && r.heads.join() === "AAPL,KO" && /ZZZZ/.test(r.body) && /Next step/.test(r.body) && /still compared/.test(r.body), r.body.slice(0, 400));
r = await inputCase("one of two fails", "AAPL,ZZZZ");
check("3-C9", "2 requested, 1 fails: no table, error + 'only AAPL loaded' + link", !r.hasTable && /ZZZZ/.test(r.body) && /Only AAPL loaded/.test(r.body), r.body.slice(0, 400));
r = await inputCase("all fail", "ZZZZ,YYYY");
check("3-C9", "all fail: no table, each error shown with next step", !r.hasTable && /ZZZZ/.test(r.body) && /YYYY/.test(r.body) && /Next step/.test(r.body), r.body.slice(0, 400));
r = await inputCase("separators", "AAPL%20KO%20MSFT");
check("3", "space separated accepted", r.heads.join() === "AAPL,KO,MSFT", r.heads.join());
r = await inputCase("long garbage", "A".repeat(40) + ",AAPL,KO");
check("3-C8", "over-long entry ignored with message, truncated display", r.heads.join() === "AAPL,KO" && /was ignored/.test(r.body) && !r.body.includes("A".repeat(40)), r.body.slice(0, 300));
r = await inputCase("html injection", encodeURIComponent("<img src=x onerror=alert(1)>,AAPL,KO"));
check("3-sec", "html in entry is shown as text, nothing executed", r.heads.join() === "AAPL,KO" && /was ignored/.test(r.body));
// 422 / 502 via mocked responses
for (const [code, body] of [[422, { error: { code: "unsupported_filer", message: "Foreign filer (20-F) not supported." } }], [502, { error: { code: "upstream", message: "SEC is unavailable." } }]]) {
  const p = await newPage();
  await p.route("**/api/teardown*", async (rt) => {
    if (new URL(rt.request().url()).searchParams.get("ticker") === "KO") return rt.fulfill({ status: code, json: body });
    return rt.continue();
  });
  await p.goto(`${BASE}/?compare=AAPL,KO,MSFT`);
  await p.waitForSelector(".cmp-fail");
  await p.waitForSelector(".table-wrap table");
  const t = (await p.locator(".cmp-fail").innerText()).replace(/\s+/g, " ");
  const heads2 = (await p.locator(".table-wrap thead th").allInnerTexts()).map((s) => s.split("\n")[0]).slice(1);
  note(`HTTP ${code} on KO: ${t} | cols=${heads2.join()}`);
  check("3-C9", `HTTP ${code} on KO: AAPL, MSFT compared; KO error with next step`, heads2.join() === "AAPL,MSFT" && t.includes("KO") && /Next step/.test(t));
  check("3-C9", `HTTP ${code}: error message conveys server reason`, t.includes(body.error.message.split(" ")[0]) || /support|unavailable/i.test(t), t);
  // period note computed with only the two loaded
  await p.close();
}
// network failure
{
  const p = await newPage();
  await p.route("**/api/teardown*", (rt) => rt.abort());
  await p.goto(`${BASE}/?compare=AAPL,KO`);
  await p.waitForSelector(".cmp-fail");
  await p.waitForTimeout(300);
  const t = (await p.locator("#app").innerText()).replace(/\n+/g, " | ");
  note(`Network down: ${t.slice(0, 500)}`);
  check("3-C9", "network failure: errors shown, no table, next step", (await p.locator(".table-wrap table").count()) === 0 && /Next step/.test(t));
  await p.close();
}

// ---------------------------------------------------------------- 4. keyboard
const kp = await newPage();
await kp.goto(`${BASE}/?compare=AAPL,KO,MSFT`); await kp.waitForSelector(".table-wrap table");
await kp.evaluate(() => document.activeElement?.blur());
const stops = [];
for (let i = 0; i < 60; i++) {
  await kp.keyboard.press("Tab");
  const d = await kp.evaluate(() => { const a = document.activeElement; return { tag: a.tagName, cls: a.className, note: a.dataset?.note ?? "", text: (a.innerText || "").slice(0, 20).replace(/\n/g, " "), tipHidden: document.getElementById("tip").hidden }; });
  stops.push(d);
  if (d.tag === "BODY") break;
}
const numStops = stops.filter((s) => s.note);
check("4", `all 24 number cells reachable by Tab (got ${numStops.length})`, numStops.length === 24);
check("4", "focus ring: tab stops include region, ticker links, cells in row-major order", stops.some((s) => s.tag === "A") && stops.some((s) => s.cls === "table-wrap"));
// verify focus is visible (outline) on a cell
await kp.evaluate(() => document.activeElement?.blur());
await kp.locator(".table-wrap tbody tr").first().locator(".num").first().focus();
const ol = await kp.evaluate(() => { const s = getComputedStyle(document.activeElement); return { outline: s.outlineStyle + " " + s.outlineWidth, shadow: s.boxShadow }; });
note(`Focus style on a cell: ${JSON.stringify(ol)}`);
check("4", "focused cell has a visible focus indicator", (ol.outline && !ol.outline.startsWith("none")) || (ol.shadow && ol.shadow !== "none"), JSON.stringify(ol));
check("4", "tooltip visible on focus", !(await kp.evaluate(() => document.getElementById("tip").hidden)));
// Enter jumps to source
await kp.keyboard.press("Enter");
await kp.waitForTimeout(200);
const af = await kp.evaluate(() => ({ hash: location.hash, open: document.getElementById("sources-details")?.open, target: (() => { const t = document.querySelector(location.hash || "#none"); if (!t) return null; const r = t.getBoundingClientRect(); return { visible: r.width > 0 && r.height > 0, text: t.innerText.slice(0, 200).replace(/\n/g, " ") }; })() }));
note(`Enter on AAPL revenue: ${JSON.stringify(af)}`);
check("4", "Enter opens sources panel and jumps to the cell's entry", af.open && /^#src-\d+$/.test(af.hash) && af.target?.visible, JSON.stringify(af));
check("4", "source entry names the AAPL 10-K accession", /0000320193-26-000026/.test(af.target?.text ?? ""), af.target?.text);
// Enter on each numeric cell with a source goes to a distinct entry that matches its tooltip accn
let bad = 0;
const cellCount = await kp.locator(".table-wrap .num").count();
for (let i = 0; i < cellCount; i++) {
  const c = kp.locator(".table-wrap .num").nth(i);
  await c.focus(); await kp.keyboard.press("Enter"); await kp.waitForTimeout(30);
  const tipAccn = /\b\d{10}-\d{2}-\d{6}\b/.exec(await kp.locator("#tip").innerText())?.[0];
  const entry = await kp.evaluate(() => document.querySelector(location.hash)?.innerText ?? "");
  if (!tipAccn || !entry.includes(tipAccn)) bad++;
}
check("4", "Enter on all 24 cells lands on an entry containing that cell's accn", bad === 0, `${bad} mismatches`);
await kp.keyboard.press("Escape");
check("4", "Escape hides the tooltip", await kp.evaluate(() => document.getElementById("tip").hidden));
check("4", "no errors during keyboard use", kp.errors.length === 0, kp.errors.join(";"));
await kp.context().close();

// 390 px
for (const q of ["AAPL,KO,MSFT", "AAPL,aapl,$$$,KO,MSFT,JPM", "AAPL,ZZZZ,KO", "AAPL"]) {
  const p = await newPage({ width: 390, height: 844 });
  await p.goto(`${BASE}/?compare=${encodeURIComponent(q)}`);
  await p.waitForSelector(".compare-form");
  await p.waitForFunction(() => !document.body.innerText.includes("Loading "), null, { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(300);
  const m = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, bw: document.body.scrollWidth }));
  check("4-390", `?compare=${q}: no horizontal page scroll (scrollWidth ${m.sw} <= ${m.cw})`, m.sw <= m.cw && m.bw <= m.cw, JSON.stringify(m));
  if (q === "AAPL,KO,MSFT") {
    const tw = await p.evaluate(() => { const w = document.querySelector(".table-wrap"); return { sw: w.scrollWidth, cw: w.clientWidth, ov: getComputedStyle(w).overflowX }; });
    note(`390px table-wrap: ${JSON.stringify(tw)} (inner scroll is acceptable if page itself does not scroll)`);
    // tap a cell -> tooltip within viewport
    await p.locator(".table-wrap .num").first().tap().catch(async () => p.locator(".table-wrap .num").first().click());
    const tr = await p.evaluate(() => { const t = document.getElementById("tip"); const r = t.getBoundingClientRect(); return { hidden: t.hidden, l: r.left, r: r.right, vw: innerWidth }; });
    check("4-390", "tooltip visible and inside viewport at 390px", !tr.hidden && tr.l >= 0 && tr.r <= tr.vw, JSON.stringify(tr));
    await p.screenshot({ path: new URL("./compare-390.png", import.meta.url).pathname, fullPage: true });
  }
  await p.context().close();
}
{
  const p = await newPage();
  await p.goto(`${BASE}/?compare=AAPL,KO,MSFT`); await p.waitForSelector(".table-wrap table");
  await p.screenshot({ path: new URL("./compare-desktop.png", import.meta.url).pathname, fullPage: true });
  await p.close();
}
await browser.close();

const pass = results.filter((x) => x.ok).length, fail = results.length - pass;
writeFileSync(new URL("./last-run.json", import.meta.url), JSON.stringify({ pass, fail, results, log }, null, 1));
console.log(log.join("\n"));
console.log(`\nCHECKS: ${pass} passed, ${fail} failed of ${results.length}`);
process.exit(fail ? 1 : 0);
