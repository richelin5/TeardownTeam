/**
 * Interview Brief (v2, PRD F1): three talking points, one risk and one rates angle, written by fixed rules
 * from the Profile the API already returned. Pure and deterministic: no clock, no randomness, no network,
 * no AI. Every rule and threshold is documented in docs/finance/brief-rules-v2.md.
 *
 * Contract per sentence (PRD B2, B8):
 * - "fact" sentences cite the exact cells they use (metric id + fiscal year); every number in the text is
 *   the page's display string of a cited cell (formatLong / formatValue, a negative ratio may be quoted as
 *   its magnitude after a direction word) or of a DerivedFigure whose formula is stated in the sentence.
 * - "definition" sentences state no fact about the company and quote no number.
 * - "rule-note" sentences say which data is missing or which rule thresholds were checked.
 * A cell that is "not reported" or "n.m." is never cited and never characterized (PRD B3).
 */
import type { FiscalYear, Metric, Profile, Row, SecSource } from "../contracts/profile";
import { formatLong, formatSourceValue, formatValue, monthYear } from "../ui/format";

export type Citation = {
  /** Row id ("revenue", ...) or macro id ("dgs10", "fedfunds"). */
  metricId: string;
  /** Fiscal label of the cited column, e.g. "FY26 (Sep-26)"; null for FRED series. */
  fiscalYear: string | null;
  /** Column index in table.years; null for FRED series. */
  yearIndex: number | null;
  /** Shown in the "Based on" list, e.g. "Revenue, FY26 (Sep-26)". */
  label: string;
  /** The profile's own Metric object (same provenance as the table cell). */
  metric: Metric;
};

/**
 * One input fact of a cited computed cell, quoted with its tag (finance-reviewer round 1, finding 1; orchestrator
 * ruling: allowed under B8 because the cell's tooltip lists it). `source` is the cell's own SecSource object.
 */
export type SourceQuote = {
  citation: Citation;
  source: SecSource;
  /** Exactly as in the text, formatSourceValue("USD", value), e.g. "$66,594M". */
  display: string;
};

/** A figure that is not on the page, computed from cited cells (or their quoted inputs) with the formula stated in the sentence. */
export type DerivedFigure = {
  id: "revenue_cagr" | "operating_margin_change" | "total_debt_change" | "total_debt_ex_finance_leases";
  /** less_component: inputs[0] cell value minus components[0] source value (full units). */
  kind: "cagr" | "pp_change" | "pct_change" | "less_component";
  label: string;
  /** Full precision: a fraction for cagr/pct_change, a fraction-point difference for pp_change, USD for less_component. */
  value: number;
  /** Exactly as it appears in the text, e.g. "5.0%", "2.7 pp", "$40,294M". */
  display: string;
  /** Exactly as it appears in the text after "computed: ". */
  formula: string;
  /** CAGR compounding periods (fiscal years between the two inputs). */
  periods?: number;
  /** [beginning, ending] for cagr/pp_change/pct_change; [cell] for less_component. */
  inputs: Citation[];
  /** less_component only: the quoted input subtracted from the cell. */
  components?: SourceQuote[];
};

export type BriefSentence = {
  kind: "fact" | "definition" | "rule-note";
  text: string;
  cites: Citation[];
  derived: DerivedFigure[];
  /** Input facts of cited cells quoted in the text (each with its tag named). */
  quotes: SourceQuote[];
};

export type BriefItem = {
  kind: "point" | "risk" | "rates";
  /** Rule id from docs/finance/brief-rules-v2.md, e.g. "P1", "R4", "R0", "X1". */
  rule: string;
  /** ok = rule produced facts; insufficient = data missing (PRD B4); no-trigger = no risk rule fired. */
  status: "ok" | "insufficient" | "no-trigger";
  title: string;
  sentences: BriefSentence[];
  /** All sentences joined with a space (convenience for tests and plain-text export). */
  text: string;
};

export type Brief = {
  /** Fiscal label of the latest column, e.g. "FY26 (Sep-26)"; "" when the table has no years. */
  yearLabel: string;
  /** Always 5 items: point, point, point, risk, rates (PRD B1). */
  items: BriefItem[];
  /** Every slot is insufficient: the UI shows BRIEF_EMPTY once instead of five notices (PRD B4). */
  allInsufficient: boolean;
};

export const NOT_ENOUGH = "Not enough usable data for this item";
export const BRIEF_EMPTY = "Not enough usable data for an Interview Brief on this company.";

/** Rule thresholds, in display units (pp = percentage points). Documented in brief-rules-v2.md. */
export const THRESHOLDS = {
  /** R1 materiality floor: displayed revenue decline (percent). */
  revenueDeclinePct: 1.0,
  /** R4 materiality floor: displayed net income decline (percent). */
  netIncomeDeclinePct: 1.0,
  /** P2 "expansion"/"contraction" wording and R2 trigger. */
  marginChangePp: 0.5,
  /** R3 trigger: latest revenue growth at least this much below the prior year's. */
  growthSlowdownPp: 0.5,
  /** R5 trigger: total debt up at least this much from the first to the latest year shown. */
  debtRisePct: 25,
  /** R6 trigger: latest revenue growth at least this much above the window CAGR. */
  aboveTrendPp: 5.0,
} as const;

/** Mirrors src/data/resolver.ts isFinancialSic (banks 6020-6029, insurers 63xx); a unit test keeps them equal. */
export const isFinancialSicBrief = (sic: string) => /^(602\d|63\d\d)$/.test(sic);

/** "COCA COLA CO" -> "Coca Cola Co"; mixed-case names ("Apple Inc.") are kept. */
export function displayName(n: string): string {
  if (n !== n.toUpperCase()) return n;
  return n.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase());
}

type Usable = Metric & { value: number };
const usable = (m: Metric | undefined): m is Usable =>
  !!m && m.value !== null && Number.isFinite(m.value) && (m.status === "reported" || m.status === "computed");

/** Same display rules as the page (formatValue), for a figure that is not a page cell. */
const ratioText = (v: number) => formatValue({ id: "x", label: "x", value: v, unit: "ratio", status: "computed", sources: [] });
const ppText = (v: number) => `${Math.abs(v * 100).toFixed(1)} pp`;
/** A ratio cell's magnitude in page format ("2.8%" for a cell shown as "(2.8%)"); used after a direction word. */
const mag = (m: Usable) => ratioText(Math.abs(m.value));
const roundsToZero = (m: Usable) => mag(m) === "0.0%";
/**
 * A fraction as the reader sees it, in percent or pp rounded to 1 decimal (sign kept). Thresholds compare
 * this value, so the wording never contradicts the number shown (e.g. "0.5 pp lower" is always a contraction).
 */
const shown = (v: number) => Math.sign(v) * Number((Math.abs(v) * 100).toFixed(1));

const DEBT_COMPUTED = "Total debt (incl. finance leases; computed: sum of the tagged debt and finance lease lines)";

type Ctx = {
  p: Profile;
  years: FiscalYear[];
  L: number;
  rows: Map<Row["id"], Row>;
};

const sentence = (text: string, cites: Citation[], derived: DerivedFigure[] = [], kind: BriefSentence["kind"] = "fact", quotes: SourceQuote[] = []): BriefSentence =>
  ({ kind, text, cites, derived, quotes });

const ORGANIC_DEF = "Reported revenue growth includes the effects of currency moves, acquisitions and divestitures; organic growth, which excludes them, is a non-GAAP figure that is not in XBRL.";

function item(kind: BriefItem["kind"], rule: string, status: BriefItem["status"], title: string, sentences: BriefSentence[]): BriefItem {
  return { kind, rule, status, title, sentences, text: sentences.map((s) => s.text).join(" ") };
}

function insufficient(kind: BriefItem["kind"], rule: string, title: string, needs: string[]): BriefItem {
  const uniq = [...new Set(needs)];
  return item(kind, rule, "insufficient", title, [sentence(`${NOT_ENOUGH}: ${uniq.join("; ")}.`, [], [], "rule-note")]);
}

function cell(c: Ctx, id: Row["id"], i: number): Metric | undefined {
  return i >= 0 && i <= c.L ? c.rows.get(id)?.cells[i] : undefined;
}

function rowLabel(c: Ctx, id: Row["id"]): string {
  return c.rows.get(id)?.label ?? id;
}

function cite(c: Ctx, id: Row["id"], i: number, m: Metric): Citation {
  const fy = c.years[i]!.label;
  return { metricId: id, fiscalYear: fy, yearIndex: i, label: `${rowLabel(c, id)}, ${fy}`, metric: m };
}

/** Why a needed cell can't be used, naming the metric and year (PRD B4). */
function missing(c: Ctx, id: Row["id"], i: number): string {
  const m = cell(c, id, i);
  const name = rowLabel(c, id);
  if (i < 0 || i > c.L || !m) return `needs ${name} for an earlier fiscal year (none on this page)`;
  const why = m.status === "n.m." ? "n.m. (not meaningful)" : "not reported";
  return `needs ${name} for ${c.years[i]!.label}, which is ${why}`;
}

/** Labels of 53-week fiscal years that a growth cell at column i touches (that year or the prior one). */
function weeks53For(c: Ctx, i: number): string[] {
  const out: string[] = [];
  for (const j of [i - 1, i]) if (j >= 0 && c.years[j]?.weeks53) out.push(c.years[j]!.label);
  if (i === 0) {
    // The prior year of column 0 is not on the page; the resolver's growth note names it.
    for (const id of ["revenue_growth", "net_income_growth"] as const) {
      for (const n of cell(c, id, 0)?.notes ?? []) {
        const m = /(FY\d{2} \([A-Z][a-z]{2}-\d{2}\)) is a 53-week year/.exec(n);
        if (m) out.push(m[1]!);
      }
    }
  }
  return out;
}

function weeks53Clause(labels: string[]): string {
  const u = [...new Set(labels)];
  if (!u.length) return "";
  return u.length === 1
    ? `; ${u[0]} is a 53-week year, so growth rates that include it are not like-for-like`
    : `; ${u.join(" and ")} are 53-week years, so growth rates that include them are not like-for-like`;
}

/** Fiscal years are consecutive (fy increments by 1), so a CAGR's period count is unambiguous. */
const consecutiveYears = (c: Ctx) => c.years.every((y, i) => i === 0 || y.fy === c.years[i - 1]!.fy + 1);

function revenueCagr(c: Ctx): DerivedFigure | null {
  if (c.L < 2 || !consecutiveYears(c)) return null;
  const r0 = cell(c, "revenue", 0);
  const rL = cell(c, "revenue", c.L);
  if (!usable(r0) || !usable(rL) || r0.value <= 0 || rL.value <= 0) return null;
  const periods = c.years[c.L]!.fy - c.years[0]!.fy;
  const value = (rL.value / r0.value) ** (1 / periods) - 1;
  return {
    id: "revenue_cagr",
    kind: "cagr",
    label: `${periods}-year revenue CAGR (computed)`,
    value,
    display: ratioText(value),
    formula: `(ending revenue / beginning revenue)^(1/${periods}) − 1`,
    periods,
    inputs: [cite(c, "revenue", 0, r0), cite(c, "revenue", c.L, rL)],
  };
}

function ppChange(c: Ctx, id: Row["id"], i0: number, a: Usable, i1: number, b: Usable): DerivedFigure {
  const value = b.value - a.value;
  return {
    id: "operating_margin_change",
    kind: "pp_change",
    label: `Change in ${rowLabel(c, id).toLowerCase()} (computed)`,
    value,
    display: ppText(value),
    formula: "ending margin − beginning margin",
    inputs: [cite(c, id, i0, a), cite(c, id, i1, b)],
  };
}

// ---------------------------------------------------------------- talking points

function p1Revenue(c: Ctx, cagr: DerivedFigure | null): BriefItem {
  const title = "Scale and growth";
  const rev = cell(c, "revenue", c.L);
  if (!usable(rev)) return insufficient("point", "P1", title, [missing(c, "revenue", c.L)]);
  const lab = c.years[c.L]!.label;
  const out: BriefSentence[] = [];
  const g = cell(c, "revenue_growth", c.L);
  const cites1 = [cite(c, "revenue", c.L, rev)];
  let t = `Revenue was ${formatLong(rev)} in ${lab}`;
  if (usable(g)) {
    const prior = c.L > 0 ? c.years[c.L - 1]!.label : "the prior fiscal year";
    t += roundsToZero(g) ? `, unchanged (${mag(g)}) from ${prior}` : `, ${g.value > 0 ? "up" : "down"} ${mag(g)} from ${prior}`;
    t += weeks53Clause(weeks53For(c, c.L));
    cites1.push(cite(c, "revenue_growth", c.L, g));
  }
  out.push(sentence(`${t}.`, cites1));
  if (cagr) {
    const [b, e] = cagr.inputs as [Citation, Citation];
    const dir = e.metric.value! > b.metric.value! ? "rose" : e.metric.value! < b.metric.value! ? "fell" : "was unchanged";
    const endpoints53 = [0, c.L].filter((i) => c.years[i]!.weeks53).map((i) => c.years[i]!.label);
    out.push(sentence(
      `Revenue ${dir} from ${formatLong(b.metric)} in ${b.fiscalYear} to ${formatLong(e.metric)} in ${e.fiscalYear}, a ${cagr.periods}-year CAGR of ${cagr.display} (computed: ${cagr.formula})${weeks53Clause(endpoints53)}.`,
      [b, e], [cagr]));
  }
  return item("point", "P1", "ok", title, out);
}

function p2Margin(c: Ctx): BriefItem {
  const title = "Operating margin";
  const om = cell(c, "operating_margin", c.L);
  if (!usable(om)) return insufficient("point", "P2", title, [missing(c, "operating_margin", c.L)]);
  const lab = c.years[c.L]!.label;
  const om0 = c.L > 0 ? cell(c, "operating_margin", 0) : undefined;
  let t = `Operating margin (operating income / revenue) was ${formatValue(om)} in ${lab}`;
  const cites = [cite(c, "operating_margin", c.L, om)];
  const derived: DerivedFigure[] = [];
  if (usable(om0)) {
    const d = ppChange(c, "operating_margin", 0, om0, c.L, om);
    const thr = THRESHOLDS.marginChangePp;
    const phrase = shown(d.value) >= thr ? `an expansion of ${d.display}`
      : shown(d.value) <= -thr ? `a contraction of ${d.display}`
      : d.display === "0.0 pp" ? `a change of ${d.display}`
      : `${d.value > 0 ? "higher" : "lower"} by ${d.display}`;
    t += ` versus ${formatValue(om0)} in ${c.years[0]!.label}, ${phrase} (computed: ${d.formula})`;
    cites.splice(0, 1, ...d.inputs);
    derived.push(d);
  }
  return item("point", "P2", "ok", title, [sentence(`${t}.`, cites, derived)]);
}

function p3Ebitda(c: Ctx): BriefItem {
  const title = "EBITDA and net income";
  const e = cell(c, "ebitda", c.L);
  if (isFinancialSicBrief(c.p.company.sic) && (!e || e.status === "n.m.")) {
    return insufficient("point", "P3", title, ["EBITDA is not meaningful for financial institutions (n.m.)"]);
  }
  if (!usable(e)) return insufficient("point", "P3", title, [missing(c, "ebitda", c.L)]);
  const lab = c.years[c.L]!.label;
  const out: BriefSentence[] = [];
  const em = cell(c, "ebitda_margin", c.L);
  let t = `EBITDA (computed: operating income + D&A, unadjusted) was ${formatLong(e)} in ${lab}`;
  const cites = [cite(c, "ebitda", c.L, e)];
  if (usable(em)) {
    t += `, a ${formatValue(em)} EBITDA margin`;
    cites.push(cite(c, "ebitda_margin", c.L, em));
  }
  out.push(sentence(`${t}.`, cites));
  const da = cell(c, "da", c.L);
  if (da && da.status === "computed") {
    // The resolver's note names the company's cash-flow line when it is known (MSFT); otherwise use a generic name.
    const line = (da.notes ?? []).map((n) => /cash-flow line '([^']+)'/.exec(n)?.[1]).find((x) => x);
    out.push(sentence(
      `D&A for ${lab} is itself computed (depreciation + amortization of intangibles) because the company does not tag a standard us-gaap D&A total; it does not tie to ${line ? `the cash-flow line '${line}'` : "the cash-flow statement's D&A line"}, and EBITDA inherits the difference.`,
      [cite(c, "da", c.L, da)]));
  }
  const ni = cell(c, "net_income", c.L);
  if (usable(ni)) {
    const nm = cell(c, "net_margin", c.L);
    const nc = [cite(c, "net_income", c.L, ni)];
    let n = `Net income was ${formatLong(ni)} in ${lab}`;
    if (usable(nm)) {
      n += `, a ${formatValue(nm)} net margin`;
      nc.push(cite(c, "net_margin", c.L, nm));
    }
    out.push(sentence(`${n}.`, nc));
  }
  return item("point", "P3", "ok", title, out);
}

// ---------------------------------------------------------------- risk

type RuleResult = { fired: BriefItem } | { fired: null; needs?: string[] };

function debtName(...ms: Metric[]): string {
  return ms.some((m) => m.status === "computed") ? DEBT_COMPUTED : "Total debt (incl. finance leases)";
}

function declineRule(c: Ctx, rule: string, id: "revenue_growth" | "net_income_growth", what: string, floorPct: number): RuleResult {
  const g = cell(c, id, c.L);
  if (!usable(g)) return { fired: null, needs: [missing(c, id, c.L)] };
  // Materiality floor on the displayed decline (finance-reviewer round 1, finding 7).
  if (shown(g.value) > -floorPct) return { fired: null };
  const prior = c.L > 0 ? c.years[c.L - 1]!.label : "the prior fiscal year";
  const t = `${what} declined ${mag(g)} in ${c.years[c.L]!.label} from ${prior}${weeks53Clause(weeks53For(c, c.L))}.`;
  const out = [sentence(t, [cite(c, id, c.L, g)])];
  if (id === "revenue_growth") out.push(sentence(ORGANIC_DEF, [], [], "definition"));
  return { fired: item("risk", rule, "ok", `Risk to probe: ${what.toLowerCase()} decline`, out) };
}

function r2MarginContraction(c: Ctx): RuleResult {
  const a = cell(c, "operating_margin", c.L - 1);
  const b = cell(c, "operating_margin", c.L);
  const needs = [...(usable(a) ? [] : [missing(c, "operating_margin", c.L - 1)]), ...(usable(b) ? [] : [missing(c, "operating_margin", c.L)])];
  if (!usable(a) || !usable(b)) return { fired: null, needs };
  const d = ppChange(c, "operating_margin", c.L - 1, a, c.L, b);
  if (shown(d.value) > -THRESHOLDS.marginChangePp) return { fired: null };
  const t = `Operating margin fell from ${formatValue(a)} in ${c.years[c.L - 1]!.label} to ${formatValue(b)} in ${c.years[c.L]!.label}, a contraction of ${d.display} (computed: ${d.formula}).`;
  return { fired: item("risk", "R2", "ok", "Risk to probe: margin contraction", [sentence(t, d.inputs, [d])]) };
}

function r3Slowdown(c: Ctx): RuleResult {
  const g = (i: number) => cell(c, "revenue_growth", i);
  const gL = g(c.L);
  const gP = g(c.L - 1);
  const needs = [...(usable(gP) ? [] : [missing(c, "revenue_growth", c.L - 1)]), ...(usable(gL) ? [] : [missing(c, "revenue_growth", c.L)])];
  if (!usable(gL) || !usable(gP)) return { fired: null, needs };
  if (shown(gL.value - gP.value) > -THRESHOLDS.growthSlowdownPp) return { fired: null };
  // Extend back over every consecutive year in which growth was lower than the year before.
  let s = c.L - 1;
  while (s > 0) {
    const prev = g(s - 1);
    const cur = g(s)!;
    if (!usable(prev) || !(cur.value! < prev.value)) break;
    s--;
  }
  const idx = Array.from({ length: c.L - s + 1 }, (_, k) => s + k);
  const cites = idx.map((i) => cite(c, "revenue_growth", i, g(i)!));
  const fmt = (i: number) => `${formatValue(g(i)!)} in ${c.years[i]!.label}`;
  const c53 = weeks53Clause(idx.flatMap((i) => weeks53For(c, i)));
  const t = idx.length === 2
    ? `Revenue growth slowed from ${fmt(s)} to ${fmt(c.L)}${c53}.`
    : `Revenue growth was lower than the year before in every year from ${c.years[s + 1]!.label} to ${c.years[c.L]!.label}: ${idx.slice(0, -1).map(fmt).join(", ")} and ${fmt(c.L)}${c53}.`;
  return { fired: item("risk", "R3", "ok", "Risk to probe: slowing growth", [sentence(t, cites), sentence(ORGANIC_DEF, [], [], "definition")]) };
}

function r5DebtRise(c: Ctx): RuleResult {
  const a = cell(c, "total_debt", 0);
  const b = cell(c, "total_debt", c.L);
  if (c.L < 1) return { fired: null, needs: [missing(c, "total_debt", -1)] };
  const needs = [...(usable(a) ? [] : [missing(c, "total_debt", 0)]), ...(usable(b) ? [] : [missing(c, "total_debt", c.L)])];
  if (!usable(a) || !usable(b)) return { fired: null, needs };
  if (a.value <= 0) return { fired: null };
  const value = b.value / a.value - 1;
  if (shown(value) < THRESHOLDS.debtRisePct) return { fired: null };
  const d: DerivedFigure = {
    id: "total_debt_change",
    kind: "pct_change",
    label: "Change in total debt (computed)",
    value,
    display: ratioText(value),
    formula: "ending / beginning − 1",
    inputs: [cite(c, "total_debt", 0, a), cite(c, "total_debt", c.L, b)],
  };
  const [ca, cb] = d.inputs as [Citation, Citation];
  const out = [sentence(
    `${debtName(a, b)} rose from ${formatLong(a)} at ${ca.fiscalYear} year-end to ${formatLong(b)} at ${cb.fiscalYear} year-end, an increase of ${d.display} (computed: ${d.formula}).`,
    d.inputs, [d])];
  // Finance-reviewer round 1, finding 1: say how much of each total is finance leases, and what borrowings did.
  const qa = financeLeaseQuote(ca);
  const qb = financeLeaseQuote(cb);
  const TAG = "us-gaap:FinanceLeaseLiability";
  if (qa && qb) {
    out.push(sentence(
      `Both totals include finance lease liabilities, which the company presents outside its debt lines: ${qa.display} at ${ca.fiscalYear} year-end and ${qb.display} at ${cb.fiscalYear} year-end (${TAG}, in each total's sources).`,
      [ca, cb], [], "fact", [qa, qb]));
    const ex = (q: SourceQuote): DerivedFigure => {
      const value = q.citation.metric.value! - q.source.value;
      return {
        id: "total_debt_ex_finance_leases", kind: "less_component", label: `Total debt excl. finance leases, ${q.citation.fiscalYear} (computed)`,
        value, display: formatSourceValue("USD", value), formula: "total debt − finance lease liabilities", inputs: [q.citation], components: [q],
      };
    };
    const xa = ex(qa);
    const xb = ex(qb);
    const t = xa.display === xb.display
      ? `Excluding them, total debt was ${xa.display} at both year-ends (computed: ${xa.formula}).`
      : `Excluding them, total debt ${xb.value < xa.value ? "fell" : "rose"} from ${xa.display} to ${xb.display} (computed: ${xa.formula}).`;
    out.push(sentence(t, [ca, cb], [xa, xb], "fact", [qa, qb]));
  } else if (qa || qb) {
    const q = (qa ?? qb)!;
    out.push(sentence(
      `The ${q.citation.fiscalYear} total includes finance lease liabilities, which the company presents outside its debt lines: ${q.display} at ${q.citation.fiscalYear} year-end (${TAG}, in that total's sources).`,
      [q.citation], [], "fact", [q]));
  } else if ((b.notes ?? []).some((n) => n.startsWith(FL_ADDED))) {
    out.push(sentence(`The ${cb.fiscalYear} figure includes finance lease liabilities that the company presents outside its debt lines (see its source note).`, [cb]));
  }
  return { fired: item("risk", "R5", "ok", qa || qb ? "Risk to probe: rising debt (incl. finance leases)" : "Risk to probe: rising debt", out) };
}

/** Mirrors resolver FL_ADDED_NOTE: finance leases added to total debt from outside the debt lines. */
const FL_ADDED = "Includes finance lease liabilities reported outside the debt lines";

/** The single us-gaap:FinanceLeaseLiability source the resolver added to a total-debt cell, if any. */
function financeLeaseQuote(ct: Citation): SourceQuote | null {
  const m = ct.metric;
  if (!(m.notes ?? []).some((n) => n.startsWith(FL_ADDED))) return null;
  const fl = m.sources.filter((x): x is SecSource => x.kind === "sec" && x.taxonomy === "us-gaap" && x.tag === "FinanceLeaseLiability");
  if (fl.length !== 1 || !Number.isFinite(fl[0]!.value)) return null;
  return { citation: ct, source: fl[0]!, display: formatSourceValue("USD", fl[0]!.value) };
}

function r6AboveTrend(c: Ctx, cagr: DerivedFigure | null): RuleResult {
  const g = cell(c, "revenue_growth", c.L);
  if (!usable(g) || !cagr) {
    const needs = usable(g) ? [] : [missing(c, "revenue_growth", c.L)];
    if (!cagr) needs.push("needs positive revenue for the first and latest fiscal years, with at least three consecutive fiscal years on the page, for a CAGR");
    return { fired: null, needs };
  }
  // Not like-for-like growth is not compared with the trend.
  if (weeks53For(c, c.L).length || c.years[0]!.weeks53) return { fired: null };
  if (shown(g.value - cagr.value) < THRESHOLDS.aboveTrendPp) return { fired: null };
  const [b, e] = cagr.inputs as [Citation, Citation];
  const lab = c.years[c.L]!.label;
  return {
    fired: item("risk", "R6", "ok", "Risk to probe: growth above its multi-year trend", [
      sentence(
        `Revenue growth of ${formatValue(g)} in ${lab} compares with a ${cagr.periods}-year revenue CAGR from ${b.fiscalYear} to ${e.fiscalYear} of ${cagr.display} (computed: ${cagr.formula}).`,
        [cite(c, "revenue_growth", c.L, g), b, e], [cagr]),
    ]),
  };
}

function risk(c: Ctx, cagr: DerivedFigure | null): BriefItem {
  const title = "Risk to probe";
  if (c.L < 0) return insufficient("risk", "R", title, ["needs at least one fiscal year of reported data"]);
  const rules: (() => RuleResult)[] = [
    () => declineRule(c, "R1", "revenue_growth", "Revenue", THRESHOLDS.revenueDeclinePct),
    () => r2MarginContraction(c),
    () => r3Slowdown(c),
    () => declineRule(c, "R4", "net_income_growth", "Net income", THRESHOLDS.netIncomeDeclinePct),
    () => r5DebtRise(c),
    () => r6AboveTrend(c, cagr),
  ];
  const needs: string[] = [];
  for (const r of rules) {
    const res = r();
    if (res.fired) return res.fired;
    if (res.needs) needs.push(...res.needs);
  }
  if (needs.length) return insufficient("risk", "R", title, needs);
  const T = THRESHOLDS;
  return item("risk", "R0", "no-trigger", title, [sentence(
    `No risk rule fired for ${c.years[c.L]!.label}: revenue did not decline by ${T.revenueDeclinePct.toFixed(1)}% or more, operating margin did not contract by ${T.marginChangePp.toFixed(1)} pp or more, revenue growth did not slow by ${T.growthSlowdownPp.toFixed(1)} pp or more, net income did not decline by ${T.netIncomeDeclinePct.toFixed(1)}% or more, total debt did not rise ${T.debtRisePct}% or more over the years shown, and revenue growth was not ${T.aboveTrendPp.toFixed(1)} pp or more above its CAGR.`,
    [], [], "rule-note")]);
}

// ---------------------------------------------------------------- rates angle

function rates(c: Ctx): BriefItem {
  const title = "Rates angle";
  const t10 = c.p.macro.dgs10;
  const ff = c.p.macro.fedfunds;
  const date = (m: Metric) => {
    const s = m.sources.find((x) => x.kind === "fred");
    return s && s.kind === "fred" ? s.observationDate : "";
  };
  const macroCite = (id: "dgs10" | "fedfunds", m: Metric, when: string): Citation =>
    ({ metricId: id, fiscalYear: null, yearIndex: null, label: `${m.label}, ${when}`, metric: m });
  const ok10 = usable(t10) && date(t10) !== "";
  const okFF = usable(ff) && date(ff) !== "";
  if (!ok10 && !okFF) {
    return insufficient("rates", "X1", title, [`needs the ${t10.label} (FRED DGS10) and the ${ff.label} (FRED FEDFUNDS), which are unavailable on this page`]);
  }
  const out: BriefSentence[] = [];
  if (ok10) {
    const d = date(t10);
    out.push(sentence(`The 10-year Treasury yield was ${formatValue(t10)} as of ${d} (FRED DGS10).`, [macroCite("dgs10", t10, d)]));
  } else {
    out.push(sentence(`The ${t10.label} (FRED DGS10) is unavailable on this page.`, [], [], "rule-note"));
  }
  if (okFF) {
    const mon = monthYear(date(ff));
    out.push(sentence(`The effective federal funds rate averaged ${formatValue(ff)} in ${mon} (FRED FEDFUNDS, monthly average).`, [macroCite("fedfunds", ff, `${mon} average`)]));
  } else {
    out.push(sentence(`The ${ff.label} (FRED FEDFUNDS) is unavailable on this page.`, [], [], "rule-note"));
  }
  const debt = cell(c, "total_debt", c.L);
  const cash = cell(c, "cash", c.L);
  if (usable(debt) && usable(cash)) {
    // No over-/under-leverage judgment: the page's cash line excludes short-term investments (brief-rules-v2, X1).
    const name = debtName(debt);
    const levels = `At ${c.years[c.L]!.label} year-end, ${name.charAt(0).toLowerCase()}${name.slice(1)} was ${formatLong(debt)} and cash & cash equivalents were ${formatLong(cash)}`;
    const cites = [cite(c, "total_debt", c.L, debt), cite(c, "cash", c.L, cash)];
    if ((cash.notes ?? []).some((n) => n.startsWith("Excludes "))) {
      // Finance-reviewer round 1, finding 2: levels, then the caveat citing the cash cell whose note quantifies the exclusion.
      out.push(sentence(`${levels}.`, cites));
      out.push(sentence(
        "The cash line excludes the short-term investments and marketable securities reported on other balance-sheet lines (amount in the cash footnote), so total debt minus this cash figure is not net debt and overstates it.",
        [cites[1]!]));
    } else {
      out.push(sentence(`${levels}; the cash line excludes short-term investments and marketable securities, so the difference between the two is not net debt.`, cites));
    }
  } else {
    const needs = c.L < 0 ? ["no fiscal year on this page"] : [
      ...(usable(debt) ? [] : [missing(c, "total_debt", c.L).replace(/^needs /, "")]),
      ...(usable(cash) ? [] : [missing(c, "cash", c.L).replace(/^needs /, "")]),
    ];
    out.push(sentence(`The balance-sheet comparison is omitted: ${needs.join("; ")}.`, [], [], "rule-note"));
  }
  if (ok10) {
    out.push(sentence("In a DCF, the 10-year Treasury yield is a common proxy for the risk-free rate in the discount rate (WACC); all else equal, a higher risk-free rate means a higher discount rate and a lower present value of the same cash flows.", [], [], "definition"));
  }
  if (okFF) {
    out.push(sentence("Fed funds is the overnight interbank rate at the center of Federal Reserve policy; yields on cash and money-market investments, and SOFR, the main benchmark for US floating-rate loans, generally move with it.", [], [], "definition"));
  }
  return item("rates", "X1", "ok", title, out);
}

// ---------------------------------------------------------------- entry point

/** Pure: identical Profile in, byte-identical Brief out (PRD B6). */
export function buildBrief(p: Profile): Brief {
  const years = p.table.years;
  const c: Ctx = { p, years, L: years.length - 1, rows: new Map(p.table.rows.map((r) => [r.id, r])) };
  let items: BriefItem[];
  if (c.L < 0) {
    const none = ["needs at least one fiscal year of reported data"];
    items = [
      insufficient("point", "P1", "Scale and growth", none),
      insufficient("point", "P2", "Operating margin", none),
      insufficient("point", "P3", "EBITDA and net income", none),
      insufficient("risk", "R", "Risk to probe", none),
      rates(c),
    ];
  } else {
    const cagr = revenueCagr(c);
    items = [p1Revenue(c, cagr), p2Margin(c), p3Ebitda(c), risk(c, cagr), rates(c)];
  }
  return { yearLabel: years[c.L]?.label ?? "", items, allInsufficient: items.every((i) => i.status === "insufficient") };
}
