/**
 * Interview Brief (PRD F1, B1-B10; rules in docs/finance/brief-rules-v2.md).
 * Goldens come from the real-filing fixtures (same data as TEARDOWN_FIXTURES=1 / scripts/dump-profile.mjs).
 * Every brief built in this file also goes through checkBrief(), the property checks for B1-B3, B5 and B8.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Metric, Profile, Row, SecSource } from "../../src/contracts/profile";
import { isFinancialSic } from "../../src/data/resolver";
import { BRIEF_EMPTY, NOT_ENOUGH, THRESHOLDS, buildBrief, isFinancialSicBrief, type Brief, type BriefSentence } from "../../src/insights/brief";
import { formatLong, formatSourceValue, formatValue, safeUrl } from "../../src/ui/format";
import { profile, row } from "../helpers";

const clone = (p: Profile) => structuredClone(p) as Profile;

/** Keep only the given year columns (a "fewer years on the page" profile built from real cells). */
function keepYears(p: Profile, idx: number[]): Profile {
  const q = clone(p);
  q.table.years = idx.map((i) => q.table.years[i]!);
  for (const r of q.table.rows) r.cells = idx.map((i) => r.cells[i]!);
  return q;
}

function setRow(p: Profile, id: Row["id"], status: "not-reported" | "n.m.", only?: number) {
  row(p, id).cells.forEach((c, i) => {
    if (only !== undefined && i !== only) return;
    c.value = null;
    c.status = status;
    c.sources = [];
    c.notes = [status === "n.m." ? "n.m.: test" : "Not reported: test"];
  });
}

function setMacro(m: Metric) {
  m.value = null;
  m.status = "not-reported";
  m.sources = [];
}

// ---------------------------------------------------------------- property checks

const NUM = /(?<![A-Za-z0-9.,-])\$?\d[\d,]*(?:\.\d+)?(?:%|M| pp)?/g;
const NEGATIVE_WORDS = /\b(declined|down|fell|lower|contraction)\b/;
const CHARACTERIZE = /\b(grew|fell|rose|slipped|squeezed|up|down|flat|declined|expansion|contraction)\b/;
const THRESHOLD_TEXT = [`${THRESHOLDS.revenueDeclinePct.toFixed(1)}%`, `${THRESHOLDS.netIncomeDeclinePct.toFixed(1)}%`, `${THRESHOLDS.marginChangePp.toFixed(1)} pp`, `${THRESHOLDS.growthSlowdownPp.toFixed(1)} pp`, `${THRESHOLDS.debtRisePct}%`, `${THRESHOLDS.aboveTrendPp.toFixed(1)} pp`];

/** Numbers in a sentence after removing fiscal labels, FRED dates, tenors and the stated formulas. */
function numbersIn(s: BriefSentence, p: Profile): string[] {
  let t = s.text;
  for (const d of s.derived) t = t.split(`computed: ${d.formula}`).join("");
  for (const y of p.table.years) t = t.split(y.label).join("");
  t = t.replace(/FY\d{2} \([A-Z][a-z]{2}-\d{2}\)/g, "")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, "")
    .replace(/\b[A-Z][a-z]{2}-\d{4}\b/g, "")
    .replace(/\b\d+-(year|week)\b/gi, "");
  return t.match(NUM) ?? [];
}

const unparen = (s: string) => s.replace(/^\((.*)\)$/, "$1");

function recompute(d: BriefSentence["derived"][number]): number {
  if (d.kind === "less_component") return d.inputs[0]!.metric.value! - d.components![0]!.source.value;
  const [a, b] = d.inputs.map((x) => x.metric.value!) as [number, number];
  if (d.kind === "cagr") return (b / a) ** (1 / d.periods!) - 1;
  if (d.kind === "pp_change") return b - a;
  return b / a - 1;
}

/** B1-B3, B5, B8 and the citation contract, for any profile. */
function checkBrief(p: Profile, b: Brief) {
  expect(b.items.map((i) => i.kind)).toEqual(["point", "point", "point", "risk", "rates"]);
  for (const item of b.items) {
    expect(item.sentences.length).toBeGreaterThan(0);
    expect(item.text).toBe(item.sentences.map((s) => s.text).join(" "));
    if (item.status === "insufficient") {
      expect(item.sentences).toHaveLength(1);
      expect(item.text.startsWith(`${NOT_ENOUGH}: `)).toBe(true);
    }
    if (item.status === "ok") expect(item.sentences.some((s) => s.kind === "fact")).toBe(true);
    for (const s of item.sentences) {
      if (s.kind === "fact") expect(s.cites.length).toBeGreaterThan(0);
      else expect(s.cites).toEqual([]);
      // Every cited cell exists on the page (same object), is usable and has official sources.
      for (const c of s.cites) {
        if (c.yearIndex === null) {
          expect(["dgs10", "fedfunds"]).toContain(c.metricId);
          expect(p.macro[c.metricId as "dgs10" | "fedfunds"]).toBe(c.metric);
        } else {
          expect(row(p, c.metricId as Row["id"]).cells[c.yearIndex]).toBe(c.metric);
          expect(p.table.years[c.yearIndex]!.label).toBe(c.fiscalYear);
          expect(c.label).toContain(c.fiscalYear!);
        }
        expect(["reported", "computed"]).toContain(c.metric.status);
        expect(c.metric.value).not.toBeNull();
        expect(c.metric.sources.length).toBeGreaterThan(0);
        for (const src of c.metric.sources) expect(safeUrl(src.url)).not.toBeNull();
      }
      // Quoted inputs (finding 1): the cell's own SecSource object, cell cited, tag named, value shown as in the tooltip.
      for (const q of s.quotes) {
        expect(s.cites).toContain(q.citation);
        expect(q.citation.metric.sources).toContain(q.source);
        expect(s.text).toContain(`${q.source.taxonomy}:${q.source.tag}`);
        expect(q.display).toBe(formatSourceValue("USD", q.source.value));
        expect(s.text).toContain(q.display);
      }
      // Derived figures: inputs are cited, the formula is in the text, the value and display recompute.
      for (const d of s.derived) {
        for (const x of d.inputs) expect(s.cites).toContain(x);
        for (const q of d.components ?? []) {
          expect(s.cites).toContain(q.citation);
          expect(q.citation.metric.sources).toContain(q.source);
        }
        expect(s.text).toContain(d.display);
        expect(s.text).toContain(`(computed: ${d.formula})`);
        if (d.kind !== "less_component") expect(s.text).toContain(`${d.display} (computed: ${d.formula})`);
        expect(d.value).toBeCloseTo(recompute(d), 12);
        const disp = d.kind === "pp_change" ? `${Math.abs(d.value * 100).toFixed(1)} pp`
          : d.kind === "less_component" ? formatSourceValue("USD", d.value)
          : formatValue({ ...d.inputs[0]!.metric, unit: "ratio", value: d.value });
        expect(d.display).toBe(disp);
      }
      // B8: every number is the display string of a cited cell, a quoted input of a cited cell, or a derived figure.
      const allowed = new Set<string>();
      for (const c of s.cites) for (const f of [formatValue(c.metric), formatLong(c.metric)]) allowed.add(unparen(f));
      for (const q of s.quotes) allowed.add(q.display);
      for (const d of s.derived) allowed.add(unparen(d.display));
      if (s.kind === "rule-note") THRESHOLD_TEXT.forEach((x) => allowed.add(x));
      for (const n of numbersIn(s, p)) expect(allowed, `"${n}" in: ${s.text}`).toContain(n);
      // A negative cell quoted as a magnitude must sit next to a direction word.
      for (const c of s.cites) {
        if (c.metric.value! < 0 && c.metric.unit === "ratio" && !s.text.includes(formatValue(c.metric))) {
          expect(s.text).toMatch(NEGATIVE_WORDS);
        }
      }
      // Computed figures are never called reported (rule 4).
      if (s.kind === "fact" && s.cites.some((c) => c.metric.status === "computed")) expect(s.text).not.toMatch(/\breported\b/);
    }
  }
  expect(b.allInsufficient).toBe(b.items.every((i) => i.status === "insufficient"));
}

const sentences = (b: Brief) => b.items.flatMap((i) => i.sentences);
const outline = (b: Brief) => b.items.map((i) => ({ kind: i.kind, rule: i.rule, status: i.status, title: i.title, sentences: i.sentences.map((s) => s.text) }));

// ---------------------------------------------------------------- goldens (B1, B5, B8, B9)

const RATES_DEF = [
  "In a DCF, the 10-year Treasury yield is a common proxy for the risk-free rate in the discount rate (WACC); all else equal, a higher risk-free rate means a higher discount rate and a lower present value of the same cash flows.",
  "Fed funds is the overnight interbank rate at the center of Federal Reserve policy; yields on cash and money-market investments, and SOFR, the main benchmark for US floating-rate loans, generally move with it.",
];
const ORGANIC = "Reported revenue growth includes the effects of currency moves, acquisitions and divestitures; organic growth, which excludes them, is a non-GAAP figure that is not in XBRL.";
const CASH_EXCL = "The cash line excludes the short-term investments and marketable securities reported on other balance-sheet lines (amount in the cash footnote), so total debt minus this cash figure is not net debt and overstates it.";
const FRED = [
  "The 10-year Treasury yield was 4.91% as of 2026-11-24 (FRED DGS10).",
  "The effective federal funds rate averaged 3.88% in Oct-2026 (FRED FEDFUNDS, monthly average).",
];
const DEBT = "total debt (incl. finance leases; computed: sum of the tagged debt and finance lease lines)";
const CASH_NOTE = "the cash line excludes short-term investments and marketable securities, so the difference between the two is not net debt.";
const CAGR_F = "(computed: (ending revenue / beginning revenue)^(1/4) − 1)";

const GOLDEN: Record<"AAPL" | "MSFT" | "KO", ReturnType<typeof outline>> = {
  AAPL: [
    { kind: "point", rule: "P1", status: "ok", title: "Scale and growth", sentences: [
      "Revenue was $478,834M in FY26 (Sep-26), up 15.1% from FY25 (Sep-25).",
      `Revenue rose from $394,328M in FY22 (Sep-22) to $478,834M in FY26 (Sep-26), a 4-year CAGR of 5.0% ${CAGR_F}.`] },
    { kind: "point", rule: "P2", status: "ok", title: "Operating margin", sentences: [
      "Operating margin (operating income / revenue) was 33.0% in FY26 (Sep-26) versus 30.3% in FY22 (Sep-22), an expansion of 2.7 pp (computed: ending margin − beginning margin)."] },
    { kind: "point", rule: "P3", status: "ok", title: "EBITDA and net income", sentences: [
      "EBITDA (computed: operating income + D&A, unadjusted) was $171,486M in FY26 (Sep-26), a 35.8% EBITDA margin.",
      "Net income was $132,175M in FY26 (Sep-26), a 27.6% net margin."] },
    { kind: "risk", rule: "R6", status: "ok", title: "Risk to probe: growth above its multi-year trend", sentences: [
      `Revenue growth of 15.1% in FY26 (Sep-26) compares with a 4-year revenue CAGR from FY22 (Sep-22) to FY26 (Sep-26) of 5.0% ${CAGR_F}.`] },
    { kind: "rates", rule: "X1", status: "ok", title: "Rates angle", sentences: [
      ...FRED,
      `At FY26 (Sep-26) year-end, ${DEBT} was $81,567M and cash & cash equivalents were $36,305M.`,
      CASH_EXCL,
      ...RATES_DEF] },
  ],
  MSFT: [
    { kind: "point", rule: "P1", status: "ok", title: "Scale and growth", sentences: [
      "Revenue was $331,839M in FY26 (Jun-26), up 17.8% from FY25 (Jun-25).",
      `Revenue rose from $198,270M in FY22 (Jun-22) to $331,839M in FY26 (Jun-26), a 4-year CAGR of 13.7% ${CAGR_F}.`] },
    { kind: "point", rule: "P2", status: "ok", title: "Operating margin", sentences: [
      "Operating margin (operating income / revenue) was 46.8% in FY26 (Jun-26) versus 42.1% in FY22 (Jun-22), an expansion of 4.7 pp (computed: ending margin − beginning margin)."] },
    { kind: "point", rule: "P3", status: "ok", title: "EBITDA and net income", sentences: [
      "EBITDA (computed: operating income + D&A, unadjusted) was $194,237M in FY26 (Jun-26), a 58.5% EBITDA margin.",
      "D&A for FY26 (Jun-26) is itself computed (depreciation + amortization of intangibles) because the company does not tag a standard us-gaap D&A total; it does not tie to the cash-flow line 'Depreciation, amortization, and other', and EBITDA inherits the difference.",
      "Net income was $133,749M in FY26 (Jun-26), a 40.3% net margin."] },
    { kind: "risk", rule: "R5", status: "ok", title: "Risk to probe: rising debt (incl. finance leases)", sentences: [
      "Total debt (incl. finance leases; computed: sum of the tagged debt and finance lease lines) rose from $64,683M at FY22 (Jun-22) year-end to $106,888M at FY26 (Jun-26) year-end, an increase of 65.2% (computed: ending / beginning − 1).",
      "Both totals include finance lease liabilities, which the company presents outside its debt lines: $14,902M at FY22 (Jun-22) year-end and $66,594M at FY26 (Jun-26) year-end (us-gaap:FinanceLeaseLiability, in each total's sources).",
      "Excluding them, total debt fell from $49,781M to $40,294M (computed: total debt − finance lease liabilities)."] },
    { kind: "rates", rule: "X1", status: "ok", title: "Rates angle", sentences: [
      ...FRED,
      `At FY26 (Jun-26) year-end, ${DEBT} was $106,888M and cash & cash equivalents were $20,935M.`,
      CASH_EXCL,
      ...RATES_DEF] },
  ],
  KO: [
    { kind: "point", rule: "P1", status: "ok", title: "Scale and growth", sentences: [
      "Revenue was $47,941M in FY25 (Dec-25), up 1.9% from FY24 (Dec-24).",
      `Revenue rose from $38,655M in FY21 (Dec-21) to $47,941M in FY25 (Dec-25), a 4-year CAGR of 5.5% ${CAGR_F}.`] },
    { kind: "point", rule: "P2", status: "ok", title: "Operating margin", sentences: [
      "Operating margin (operating income / revenue) was 28.7% in FY25 (Dec-25) versus 26.7% in FY21 (Dec-21), an expansion of 2.0 pp (computed: ending margin − beginning margin)."] },
    { kind: "point", rule: "P3", status: "ok", title: "EBITDA and net income", sentences: [
      "EBITDA (computed: operating income + D&A, unadjusted) was $14,812M in FY25 (Dec-25), a 30.9% EBITDA margin.",
      "Net income was $13,107M in FY25 (Dec-25), a 27.3% net margin."] },
    { kind: "risk", rule: "R3", status: "ok", title: "Risk to probe: slowing growth", sentences: [
      "Revenue growth was lower than the year before in every year from FY22 (Dec-22) to FY25 (Dec-25): 17.1% in FY21 (Dec-21), 11.3% in FY22 (Dec-22), 6.4% in FY23 (Dec-23), 2.9% in FY24 (Dec-24) and 1.9% in FY25 (Dec-25).",
      ORGANIC] },
    { kind: "rates", rule: "X1", status: "ok", title: "Rates angle", sentences: [
      ...FRED,
      `At FY25 (Dec-25) year-end, ${DEBT} was $45,492M and cash & cash equivalents were $10,270M.`,
      CASH_EXCL,
      ...RATES_DEF] },
  ],
};

describe("brief goldens (real-filing fixtures)", () => {
  for (const t of ["AAPL", "MSFT", "KO"] as const) {
    it(`${t}: exact brief text, and every property holds`, async () => {
      const p = await profile(t);
      const b = buildBrief(p);
      expect(outline(b)).toEqual(GOLDEN[t]);
      expect(b.yearLabel).toBe(p.table.years.at(-1)!.label);
      expect(b.allInsufficient).toBe(false);
      checkBrief(p, b);
    });
  }

  it("cites each sentence's own cells (metric id + fiscal year), not the item's", async () => {
    const p = await profile("AAPL");
    const [s1, s2] = buildBrief(p).items[0]!.sentences;
    expect(s1!.cites.map((c) => [c.metricId, c.fiscalYear])).toEqual([["revenue", "FY26 (Sep-26)"], ["revenue_growth", "FY26 (Sep-26)"]]);
    expect(s2!.cites.map((c) => [c.metricId, c.fiscalYear])).toEqual([["revenue", "FY22 (Sep-22)"], ["revenue", "FY26 (Sep-26)"]]);
    expect(s2!.derived.map((d) => [d.id, d.display, d.periods])).toEqual([["revenue_cagr", "5.0%", 4]]);
    const rates = buildBrief(p).items[4]!.sentences;
    expect(rates[0]!.cites.map((c) => [c.metricId, c.fiscalYear, c.label])).toEqual([["dgs10", null, "10-Year Treasury yield, 2026-11-24"]]);
    expect(rates[1]!.cites.map((c) => [c.metricId, c.label])).toEqual([["fedfunds", "Fed funds rate (effective, monthly avg.), Oct-2026 average"]]);
  });

  it("MSFT: EBITDA and D&A are said to be computed, with formula and the cash-flow caveat (B5)", async () => {
    const p = await profile("MSFT");
    const p3 = buildBrief(p).items[2]!;
    const [e, da] = p3.sentences;
    expect(e!.text).toContain("EBITDA (computed: operating income + D&A, unadjusted)");
    expect(e!.cites[0]!.metric.status).toBe("computed");
    expect(da!.cites.map((c) => [c.metricId, c.metric.status])).toEqual([["da", "computed"]]);
    expect(da!.text).toContain("is itself computed (depreciation + amortization of intangibles)");
    expect(da!.text).toContain("does not tag a standard us-gaap D&A total");
    expect(da!.text).toContain("does not tie to the cash-flow line 'Depreciation, amortization, and other'");
    expect(p3.text).not.toMatch(/\breported\b/);
    // AAPL and KO report D&A, so no caveat.
    for (const t of ["AAPL", "KO"]) expect((buildBrief(await profile(t))).items[2]!.text).not.toContain("does not tie");
  });
});

// ---------------------------------------------------------------- determinism (B6)

describe("brief determinism", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("identical input gives byte-identical output, whatever the clock, randomness or row order", async () => {
    for (const t of ["AAPL", "MSFT", "KO"]) {
      const p = await profile(t);
      const a = JSON.stringify(buildBrief(p));
      vi.useFakeTimers();
      vi.setSystemTime(new Date("1999-01-01T03:00:00Z"));
      const random = vi.spyOn(Math, "random").mockImplementation(() => { throw new Error("Math.random called"); });
      const b = JSON.stringify(buildBrief(clone(p)));
      vi.setSystemTime(new Date("2031-07-15T23:59:59Z"));
      const shuffled = clone(p);
      shuffled.table.rows.reverse();
      shuffled.generatedAt = "2031-07-15T23:59:59Z";
      const c = JSON.stringify(buildBrief(shuffled));
      expect(random).not.toHaveBeenCalled();
      expect(b).toBe(a);
      expect(c).toBe(a);
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it("the module has no clock, randomness, network, environment or default-locale formatting", () => {
    const src = readFileSync("src/insights/brief.ts", "utf8");
    for (const bad of [/\bDate\b/, /Math\.random/, /\bfetch\s*\(/, /process\.env/, /toLocale/, /\bIntl\b/, /performance\./, /XMLHttpRequest/, /import\(/]) {
      expect(src).not.toMatch(bad);
    }
    // The only formatter it uses pins the locale.
    expect(readFileSync("src/ui/format.ts", "utf8")).toContain('Intl.NumberFormat("en-US"');
  });
});

// ---------------------------------------------------------------- language (B7, B9)

const BANNED = [
  /\bbuy\b/i, /\bsell\b/i, /\bhold\b/i, /\bundervalued\b/i, /\bovervalued\b/i, /\bwill\b/i, /\bexpect/i, /\bforecast/i,
  /should outperform/i, /\blikely to\b/i, /\bgoing to\b/i, /\btarget/i, /\brecommend/i, /\bshould\b/i, /\bpredict/i,
  /\bstrong\b/i, /\bweak\b/i, /\bimpressive\b/i, /\bhealthy\b/i, /\bdangerous\b/i, /\battractive\b/i, /\bsolid\b/i,
  /pricing power/i, /cost discipline/i, /premium valuation/i, /mostly help/i, /refinanc/i, /over-?leveraged/i, /squeez/i,
];

async function allBriefs(): Promise<Brief[]> {
  const out: Brief[] = [];
  for (const t of ["AAPL", "MSFT", "KO"]) {
    const p = await profile(t);
    out.push(buildBrief(p));
    // Synthetic variants exercise every risk rule and every fallback sentence.
    for (const idx of [[0, 1], [1, 2], [0, 1, 2], [3, 4], [4]]) out.push(buildBrief(keepYears(p, idx)));
    const d = clone(p);
    setMacro(d.macro.dgs10);
    setMacro(d.macro.fedfunds);
    out.push(buildBrief(d));
  }
  return out;
}

describe("brief language", () => {
  it("contains no banned word, recommendation or prediction (B7, B9)", async () => {
    for (const b of await allBriefs()) {
      for (const s of sentences(b)) for (const re of BANNED) expect(s.text, s.text).not.toMatch(re);
    }
  });

  it("definition sentences state no company fact and quote no number", async () => {
    for (const b of await allBriefs()) {
      for (const s of sentences(b).filter((x) => x.kind === "definition")) {
        expect(s.cites).toEqual([]);
        expect(s.text.replace(/\b10-year\b/g, "")).not.toMatch(/\d/);
        expect(s.text).not.toMatch(/\b(the company|its)\b/);
      }
    }
  });
});

// ---------------------------------------------------------------- not reported / n.m. (B3, B4, B10)

const INPUTS: Row["id"][] = ["revenue", "revenue_growth", "operating_margin", "ebitda", "ebitda_margin", "da", "net_income", "net_margin", "net_income_growth", "total_debt", "cash"];

describe("brief never characterizes a not-reported or n.m. cell (B3)", () => {
  for (const status of ["not-reported", "n.m."] as const) {
    for (const id of INPUTS) {
      it(`${id} = ${status} in every year: never cited, never characterized`, async () => {
        for (const t of ["AAPL", "MSFT", "KO"]) {
          const p = clone(await profile(t));
          setRow(p, id, status);
          const b = buildBrief(p);
          checkBrief(p, b);
          const label = row(p, id).label;
          for (const s of sentences(b)) {
            expect(s.cites.map((c) => c.metricId)).not.toContain(id);
            if (s.text.includes(label) && s.kind === "rule-note") expect(s.text).not.toMatch(CHARACTERIZE);
          }
        }
      });
    }
  }

  it("a missing latest-year input leaves its slot with the explicit notice and the metric name (B4)", async () => {
    const p = clone(await profile("AAPL"));
    setRow(p, "operating_margin", "not-reported", 4);
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[1]!.status).toBe("insufficient");
    expect(b.items[1]!.text).toBe("Not enough usable data for this item: needs Operating margin for FY26 (Sep-26), which is not reported.");
    const q = clone(await profile("AAPL"));
    setRow(q, "revenue", "n.m.", 4);
    expect(buildBrief(q).items[0]!.text).toBe("Not enough usable data for this item: needs Revenue for FY26 (Sep-26), which is n.m. (not meaningful).");
  });

  it("an n.m. growth drops only the growth clause, with no direction word", async () => {
    const p = clone(await profile("KO"));
    setRow(p, "revenue_growth", "n.m.", 4);
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[0]!.sentences[0]!.text).toBe("Revenue was $47,941M in FY25 (Dec-25).");
    // R3 and R6 need the latest growth; no other rule fires, so the risk slot says what is missing.
    expect(b.items[3]!.status).toBe("insufficient");
    expect(b.items[3]!.text).toContain("needs Revenue growth for FY25 (Dec-25), which is n.m. (not meaningful)");
  });

  it("financial institution (SIC 6021, EBITDA n.m.): the EBITDA slot gives the reason (B10)", async () => {
    const p = clone(await profile("KO"));
    p.company.sic = "6021";
    p.company.sicDescription = "National Commercial Banks";
    for (const id of ["ebitda", "ebitda_growth", "ebitda_margin"] as const) {
      for (const c of row(p, id).cells) {
        c.value = null;
        c.status = "n.m.";
        c.notes = ["n.m.: EBITDA is not meaningful for financial institutions."];
      }
    }
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[2]).toMatchObject({ kind: "point", rule: "P3", status: "insufficient" });
    expect(b.items[2]!.text).toBe("Not enough usable data for this item: EBITDA is not meaningful for financial institutions (n.m.).");
    expect(b.items[0]!.status).toBe("ok");
    expect(b.items[4]!.status).toBe("ok");
  });

  it("the brief's financial-SIC test matches the resolver's", () => {
    for (let s = 0; s <= 9999; s++) {
      const sic = String(s).padStart(4, "0");
      expect(isFinancialSicBrief(sic)).toBe(isFinancialSic(sic));
    }
  });
});

// ---------------------------------------------------------------- mocked edge cases

describe("brief edge cases", () => {
  it("53-week year: AAPL FY22-FY23 flags FY23 in the growth sentence and the decline risk (rule 4)", async () => {
    const p = keepYears(await profile("AAPL"), [0, 1]);
    const b = buildBrief(p);
    checkBrief(p, b);
    const clause = "; FY23 (Sep-23) is a 53-week year, so growth rates that include it are not like-for-like";
    expect(b.items[0]!.sentences.map((s) => s.text)).toEqual([`Revenue was $383,285M in FY23 (Sep-23), down 2.8% from FY22 (Sep-22)${clause}.`]);
    expect(b.items[3]).toMatchObject({ rule: "R1", title: "Risk to probe: revenue decline" });
    expect(b.items[3]!.sentences.map((s) => s.text)).toEqual([`Revenue declined 2.8% in FY23 (Sep-23) from FY22 (Sep-22)${clause}.`, ORGANIC]);
    // Two years: no CAGR, and P2 compares only the two columns shown.
    expect(b.items[1]!.text).toBe("Operating margin (operating income / revenue) was 29.8% in FY23 (Sep-23) versus 30.3% in FY22 (Sep-22), a contraction of 0.5 pp (computed: ending margin − beginning margin).");
  });

  it("53-week year in the column before: the growth of FY24 (Sep-24) carries the flag; the first column's note is read too", async () => {
    const p = keepYears(await profile("AAPL"), [1, 2]);
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[0]!.sentences[0]!.text).toContain("up 2.0% from FY23 (Sep-23); FY23 (Sep-23) is a 53-week year");
    const q = keepYears(await profile("AAPL"), [2]);
    expect(buildBrief(q).items[0]!.sentences[0]!.text).toBe(
      "Revenue was $391,035M in FY24 (Sep-24), up 2.0% from the prior fiscal year; FY23 (Sep-23) is a 53-week year, so growth rates that include it are not like-for-like.");
  });

  it("R2 margin contraction and R4 net income decline fire on real columns", async () => {
    // KO FY23 -> FY24: operating margin 24.7% -> 21.2%.
    const ko = keepYears(await profile("KO"), [2, 3]);
    const b = buildBrief(ko);
    checkBrief(ko, b);
    expect(b.items[3]!.text).toBe("Operating margin fell from 24.7% in FY23 (Dec-23) to 21.2% in FY24 (Dec-24), a contraction of 3.5 pp (computed: ending margin − beginning margin).");
    // AAPL FY23 -> FY24: revenue up 2.0%, margin up, net income down 3.4%.
    const aapl = keepYears(await profile("AAPL"), [1, 2]);
    const c = buildBrief(aapl);
    checkBrief(aapl, c);
    expect(c.items[3]).toMatchObject({ rule: "R4", title: "Risk to probe: net income decline" });
    expect(c.items[3]!.text).toBe("Net income declined 3.4% in FY24 (Sep-24) from FY23 (Sep-23); FY23 (Sep-23) is a 53-week year, so growth rates that include it are not like-for-like.");
  });

  it("R3 with two columns uses the short form (and outranks a net income dip); a sub-threshold margin move is 'lower by', not a contraction", async () => {
    const p = keepYears(await profile("MSFT"), [0, 1]);
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[1]!.text).toBe("Operating margin (operating income / revenue) was 41.8% in FY23 (Jun-23) versus 42.1% in FY22 (Jun-22), lower by 0.3 pp (computed: ending margin − beginning margin).");
    expect(b.items[3]!.sentences.map((s) => s.text)).toEqual(["Revenue growth slowed from 18.0% in FY22 (Jun-22) to 6.9% in FY23 (Jun-23).", ORGANIC]);
  });

  it("no rule fires: an explicit no-trigger note listing the thresholds, not an invented risk", async () => {
    const p = clone(await profile("AAPL"));
    // Synthetic: latest growth 8.0% (above FY25's 6.4%, within 5.0 pp of the 5.0% CAGR), so no rule fires.
    row(p, "revenue_growth").cells[4]!.value = 0.08;
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[3]).toMatchObject({ kind: "risk", rule: "R0", status: "no-trigger" });
    expect(b.items[3]!.text).toBe("No risk rule fired for FY26 (Sep-26): revenue did not decline by 1.0% or more, operating margin did not contract by 0.5 pp or more, revenue growth did not slow by 0.5 pp or more, net income did not decline by 1.0% or more, total debt did not rise 25% or more over the years shown, and revenue growth was not 5.0 pp or more above its CAGR.");
  });

  it("materiality floor: R1 and R4 fire only on a displayed decline of 1.0% or more (finding 7)", async () => {
    const ko = clone(await profile("KO"));
    row(ko, "revenue_growth").cells[4]!.value = -0.0094; // shown (0.9%)
    let b = buildBrief(ko);
    checkBrief(ko, b);
    expect(b.items[3]!.rule).not.toBe("R1");
    row(ko, "revenue_growth").cells[4]!.value = -0.0096; // shown (1.0%)
    b = buildBrief(ko);
    checkBrief(ko, b);
    expect(b.items[3]!.rule).toBe("R1");
    expect(b.items[3]!.sentences.map((s) => s.text)).toEqual(["Revenue declined 1.0% in FY25 (Dec-25) from FY24 (Dec-24).", ORGANIC]);
    // AAPL FY23 -> FY24 fires R4 on (3.4%); at (0.9%) it does not.
    const aapl = keepYears(await profile("AAPL"), [1, 2]);
    row(aapl, "net_income_growth").cells[1]!.value = -0.009;
    const c = buildBrief(aapl);
    checkBrief(aapl, c);
    expect(c.items[3]!.rule).not.toBe("R4");
  });

  it("the organic-growth definition appears exactly when R1 or R3 fires (finding 8)", async () => {
    for (const b of await allBriefs()) {
      const risk = b.items[3]!;
      expect(risk.sentences.some((s) => s.kind === "definition" && s.text === ORGANIC)).toBe(risk.rule === "R1" || risk.rule === "R3");
      for (const i of b.items) if (i !== risk) expect(i.text).not.toContain(ORGANIC);
    }
  });

  it("R5: the finance lease quote uses each total's own us-gaap:FinanceLeaseLiability source (finding 1)", async () => {
    const p = await profile("MSFT");
    const r5 = buildBrief(p).items[3]!;
    const [, quote, ex] = r5.sentences;
    const td = row(p, "total_debt").cells;
    const flOf = (m: Metric) => m.sources.find((x) => x.kind === "sec" && x.tag === "FinanceLeaseLiability");
    expect(quote!.quotes.map((q) => q.source)).toEqual([flOf(td[0]!), flOf(td[4]!)]);
    expect(quote!.quotes[0]!.source).toBe(flOf(td[0]!));
    expect(ex!.derived.map((d) => [d.id, d.kind, d.display, d.value])).toEqual([
      ["total_debt_ex_finance_leases", "less_component", "$49,781M", 49_781_000_000],
      ["total_debt_ex_finance_leases", "less_component", "$40,294M", 40_294_000_000],
    ]);
    // The ex-lease figures equal the borrowings sources of the same cells (MSFT: LongTermDebt only).
    const ltd = (m: Metric) => (m.sources.find((x) => x.kind === "sec" && x.tag === "LongTermDebt") as SecSource).value;
    expect(ex!.derived.map((d) => d.value)).toEqual([ltd(td[0]!), ltd(td[4]!)]);
  });

  it("R5: only one endpoint carries the finance lease source, so only that amount is quoted", async () => {
    const p = clone(await profile("MSFT"));
    const first = row(p, "total_debt").cells[0]!;
    first.sources = first.sources.filter((x) => !(x.kind === "sec" && x.tag === "FinanceLeaseLiability"));
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[3]!.title).toBe("Risk to probe: rising debt (incl. finance leases)");
    expect(b.items[3]!.sentences.slice(1).map((s) => s.text)).toEqual([
      "The FY26 (Jun-26) total includes finance lease liabilities, which the company presents outside its debt lines: $66,594M at FY26 (Jun-26) year-end (us-gaap:FinanceLeaseLiability, in that total's sources).",
    ]);
  });

  it("R5: no single finance lease source quotes no amount; no finance lease note adds nothing", async () => {
    const p = clone(await profile("MSFT"));
    for (const c of row(p, "total_debt").cells) c.sources = c.sources.filter((x) => !(x.kind === "sec" && x.tag === "FinanceLeaseLiability"));
    let b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[3]!.title).toBe("Risk to probe: rising debt");
    expect(b.items[3]!.sentences.slice(1).map((s) => s.text)).toEqual([
      "The FY26 (Jun-26) figure includes finance lease liabilities that the company presents outside its debt lines (see its source note).",
    ]);
    for (const c of row(p, "total_debt").cells) c.notes = (c.notes ?? []).filter((n) => !n.startsWith("Includes finance lease"));
    b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[3]!.sentences).toHaveLength(1);
  });

  it("debt vs cash: without an 'Excludes' cash note the single-sentence wording is kept (finding 2)", async () => {
    const p = clone(await profile("KO"));
    row(p, "cash").cells[4]!.notes = ["No short-term investments or current marketable securities tagged at this date; any shown on the balance sheet are excluded."];
    const b = buildBrief(p);
    checkBrief(p, b);
    const texts = b.items[4]!.sentences.map((s) => s.text);
    expect(texts).toContain(`At FY25 (Dec-25) year-end, ${DEBT} was $45,492M and cash & cash equivalents were $10,270M; ${CASH_NOTE}`);
    expect(texts).not.toContain(CASH_EXCL);
    // With the note, the caveat is its own sentence citing only the cash cell.
    const q = await profile("KO");
    const caveat = buildBrief(q).items[4]!.sentences.find((s) => s.text === CASH_EXCL)!;
    expect(caveat.cites.map((c) => [c.metricId, c.fiscalYear])).toEqual([["cash", "FY25 (Dec-25)"]]);
  });

  it("computed D&A without a known cash-flow line name uses the generic wording (finding 6)", async () => {
    const p = clone(await profile("MSFT"));
    row(p, "da").cells[4]!.notes = ["Computed: us-gaap Depreciation + AmortizationOfIntangibleAssets (values may be rounded). The company does not tag a us-gaap D&A total."];
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[2]!.sentences[1]!.text).toBe("D&A for FY26 (Jun-26) is itself computed (depreciation + amortization of intangibles) because the company does not tag a standard us-gaap D&A total; it does not tie to the cash-flow statement's D&A line, and EBITDA inherits the difference.");
  });

  it("growth that rounds to 0.0% is 'unchanged', never 'up 0.0%' or a decline", async () => {
    const p = clone(await profile("KO"));
    row(p, "revenue_growth").cells[4]!.value = -0.0004;
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[0]!.sentences[0]!.text).toBe("Revenue was $47,941M in FY25 (Dec-25), unchanged (0.0%) from FY24 (Dec-24).");
    expect(b.items[3]!.rule).not.toBe("R1");
  });

  it("one fiscal year only: no CAGR, no comparisons, the risk slot names what is missing", async () => {
    const p = keepYears(await profile("KO"), [4]);
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[0]!.sentences).toHaveLength(1);
    expect(b.items[1]!.text).toBe("Operating margin (operating income / revenue) was 28.7% in FY25 (Dec-25).");
    expect(b.items[3]!.status).toBe("insufficient");
    expect(b.items[3]!.text).toContain("needs Operating margin for an earlier fiscal year (none on this page)");
  });

  it("no fiscal years at all: four insufficient slots and a rates angle without balance-sheet figures", async () => {
    const p = keepYears(await profile("KO"), []);
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.yearLabel).toBe("");
    expect(b.items.slice(0, 4).every((i) => i.status === "insufficient")).toBe(true);
    expect(b.items[4]!.sentences.map((s) => s.text)).toContain("The balance-sheet comparison is omitted: no fiscal year on this page.");
  });

  it("missing DGS10: fed funds still quoted, DGS10 said to be unavailable, no discount-rate sentence", async () => {
    const p = clone(await profile("MSFT"));
    setMacro(p.macro.dgs10);
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[4]!.sentences.map((s) => s.text)).toEqual([
      "The 10-Year Treasury yield (FRED DGS10) is unavailable on this page.",
      FRED[1],
      `At FY26 (Jun-26) year-end, ${DEBT} was $106,888M and cash & cash equivalents were $20,935M.`,
      CASH_EXCL,
      RATES_DEF[1],
    ]);
  });

  it("missing FEDFUNDS: only the 10-year is quoted", async () => {
    const p = clone(await profile("KO"));
    setMacro(p.macro.fedfunds);
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[4]!.sentences.map((s) => s.text)).toEqual([
      FRED[0],
      "The Fed funds rate (effective, monthly avg.) (FRED FEDFUNDS) is unavailable on this page.",
      `At FY25 (Dec-25) year-end, ${DEBT} was $45,492M and cash & cash equivalents were $10,270M.`,
      CASH_EXCL,
      RATES_DEF[0],
    ]);
  });

  it("both FRED series missing: the rates slot is insufficient, the rest of the brief stands", async () => {
    const p = clone(await profile("AAPL"));
    setMacro(p.macro.dgs10);
    setMacro(p.macro.fedfunds);
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[4]).toMatchObject({ kind: "rates", status: "insufficient" });
    expect(b.items[4]!.text).toBe("Not enough usable data for this item: needs the 10-Year Treasury yield (FRED DGS10) and the Fed funds rate (effective, monthly avg.) (FRED FEDFUNDS), which are unavailable on this page.");
    expect(b.allInsufficient).toBe(false);
  });

  it("missing latest cash: the rates angle omits the balance-sheet sentence and says why", async () => {
    const p = clone(await profile("KO"));
    setRow(p, "cash", "not-reported", 4);
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[4]!.sentences.map((s) => s.text)).toContain("The balance-sheet comparison is omitted: Cash & cash equivalents for FY25 (Dec-25), which is not reported.");
  });

  it("a reported (single-fact) total debt is not called computed", async () => {
    const p = clone(await profile("KO"));
    const d = row(p, "total_debt").cells[4]!;
    d.status = "reported";
    d.sources = d.sources.slice(0, 1);
    delete d.formula;
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.items[4]!.text).toContain("At FY25 (Dec-25) year-end, total debt (incl. finance leases) was $45,492M");
  });

  it("all inputs missing: allInsufficient, and the UI text is shown once", async () => {
    const p = clone(await profile("KO"));
    for (const r of p.table.rows) for (const c of r.cells) { c.value = null; c.status = "not-reported"; c.sources = []; }
    setMacro(p.macro.dgs10);
    setMacro(p.macro.fedfunds);
    const b = buildBrief(p);
    checkBrief(p, b);
    expect(b.allInsufficient).toBe(true);
    expect(BRIEF_EMPTY).toBe("Not enough usable data for an Interview Brief on this company.");
  });
});
