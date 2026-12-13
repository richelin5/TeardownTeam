/**
 * Interview Brief (v2): three talking points, one risk and one rates angle, written by fixed rules
 * from metrics the API already returned. No AI, no new numbers: every figure quoted here is an
 * existing Metric (with its own sources), and each item lists the metrics it rests on.
 */
import type { Metric, Profile, Row } from "../contracts/profile";
import { formatLong, formatValue } from "../ui/format";

export type BriefItem = {
  kind: "point" | "risk" | "rates";
  title: string;
  text: string;
  /** The metrics this sentence quotes, so the UI can link each to its source footnote. */
  basis: { label: string; metric: Metric }[];
};

export type Brief = { items: BriefItem[]; yearLabel: string };

const usable = (m: Metric | undefined): m is Metric & { value: number } =>
  !!m && m.value !== null && (m.status === "reported" || m.status === "computed");

const short = (label: string) => label.split(" ")[0] ?? label;


/** "COCA COLA CO" -> "Coca Cola Co"; mixed-case names ("Apple Inc.") are kept. */
export function displayName(n: string): string {
  if (n !== n.toUpperCase()) return n;
  return n.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase());
}

export function buildBrief(p: Profile): Brief | null {
  const years = p.table.years;
  const L = years.length - 1;
  if (L < 0) return null;
  const rows = new Map<Row["id"], Row>(p.table.rows.map((r) => [r.id, r]));
  const at = (id: Row["id"], i: number) => rows.get(id)?.cells[i];
  const yl = (i: number) => short(years[i]!.label);
  const name = displayName(p.company.name);
  const items: BriefItem[] = [];

  // 1. Scale and growth.
  const rev = at("revenue", L);
  const revG = at("revenue_growth", L);
  const rev0 = L > 0 ? at("revenue", 0) : undefined;
  if (usable(rev)) {
    const basis = [{ label: `Revenue ${yl(L)}`, metric: rev }];
    let text = `${name} brought in ${formatLong(rev)} of revenue in ${yl(L)}`;
    if (usable(revG)) {
      text += `, ${revG.value >= 0 ? "up" : "down"} ${formatValue({ ...revG, value: Math.abs(revG.value) })} from the year before`;
      basis.push({ label: `Revenue growth ${yl(L)}`, metric: revG });
    }
    if (usable(rev0)) {
      text += `. Five years of filings show it ${rev.value >= rev0.value ? "growing from" : "shrinking from"} ${formatLong(rev0)} in ${yl(0)}`;
      basis.push({ label: `Revenue ${yl(0)}`, metric: rev0 });
    }
    items.push({ kind: "point", title: "Scale and growth", text: `${text}.`, basis });
  }

  // 2. Profitability trend.
  const om = at("operating_margin", L);
  const om0 = L > 0 ? at("operating_margin", 0) : undefined;
  if (usable(om)) {
    const basis = [{ label: `Operating margin ${yl(L)}`, metric: om }];
    let text = `It kept ${formatValue(om)} of each revenue dollar as operating income in ${yl(L)}`;
    if (usable(om0)) {
      const dir = om.value > om0.value ? "up from" : om.value < om0.value ? "down from" : "the same as";
      text += `, ${dir} ${formatValue(om0)} in ${yl(0)}`;
      basis.push({ label: `Operating margin ${yl(0)}`, metric: om0 });
    }
    text += om0 && usable(om0) && om.value < om0.value
      ? ". Ask what is squeezing margins: costs, pricing or mix."
      : ". That points to pricing power or cost discipline worth explaining.";
    items.push({ kind: "point", title: "Profitability", text, basis });
  }

  // 3. Cash earnings (EBITDA) and bottom line.
  const em = at("ebitda_margin", L);
  const ebitda = at("ebitda", L);
  const ni = at("net_income", L);
  if (usable(ebitda) && usable(em)) {
    const basis = [
      { label: `EBITDA ${yl(L)}`, metric: ebitda },
      { label: `EBITDA margin ${yl(L)}`, metric: em },
    ];
    let text = `EBITDA, computed as operating income plus D&A, was ${formatLong(ebitda)} in ${yl(L)}, a ${formatValue(em)} margin. Bankers use it as a rough proxy for cash earnings and as the base for EV/EBITDA multiples`;
    if (usable(ni)) {
      text += `; net income was ${formatLong(ni)}`;
      basis.push({ label: `Net income ${yl(L)}`, metric: ni });
    }
    items.push({ kind: "point", title: "Cash earnings", text: `${text}.`, basis });
  }

  // Risk: the first rule that fires.
  const revGPrev = L > 0 ? at("revenue_growth", L - 1) : undefined;
  const omPrev = L > 0 ? at("operating_margin", L - 1) : undefined;
  const debt = at("total_debt", L);
  const cash = at("cash", L);
  if (usable(revG) && revG.value < 0) {
    items.push({
      kind: "risk",
      title: "Risk: shrinking sales",
      text: `Revenue fell ${formatValue({ ...revG, value: Math.abs(revG.value) })} in ${yl(L)}. Be ready to say whether that is cyclical or a lasting loss of demand.`,
      basis: [{ label: `Revenue growth ${yl(L)}`, metric: revG }],
    });
  } else if (usable(om) && usable(omPrev) && om.value < omPrev.value) {
    items.push({
      kind: "risk",
      title: "Risk: margin pressure",
      text: `Operating margin slipped from ${formatValue(omPrev)} in ${yl(L - 1)} to ${formatValue(om)} in ${yl(L)}. If that continues, earnings grow slower than sales.`,
      basis: [
        { label: `Operating margin ${yl(L - 1)}`, metric: omPrev },
        { label: `Operating margin ${yl(L)}`, metric: om },
      ],
    });
  } else if (usable(revG) && usable(revGPrev) && revG.value < revGPrev.value) {
    items.push({
      kind: "risk",
      title: "Risk: slowing growth",
      text: `Revenue growth slowed from ${formatValue(revGPrev)} in ${yl(L - 1)} to ${formatValue(revG)} in ${yl(L)}. A slowing grower can lose the premium valuation it trades on.`,
      basis: [
        { label: `Revenue growth ${yl(L - 1)}`, metric: revGPrev },
        { label: `Revenue growth ${yl(L)}`, metric: revG },
      ],
    });
  } else if (usable(debt) && usable(cash) && debt.value > cash.value) {
    items.push({
      kind: "risk",
      title: "Risk: leverage",
      text: `It reports ${formatLong(debt)} of debt against ${formatLong(cash)} of cash and cash equivalents. That cash line excludes marketable securities, so check the balance sheet before calling it over-leveraged; the debt still has to be refinanced at future rates.`,
      basis: [
        { label: `Total debt ${yl(L)}`, metric: debt },
        { label: `Cash & equivalents ${yl(L)}`, metric: cash },
      ],
    });
  } else if (usable(revG)) {
    items.push({
      kind: "risk",
      title: "Risk: keeping it up",
      text: `Growth was ${formatValue(revG)} in ${yl(L)} with no slowdown yet. The question an interviewer will push on is what keeps it going.`,
      basis: [{ label: `Revenue growth ${yl(L)}`, metric: revG }],
    });
  }

  // Rates angle: FRED plus the balance sheet.
  const t10 = p.macro.dgs10;
  const ff = p.macro.fedfunds;
  if (usable(t10)) {
    const basis = [{ label: "10-year Treasury", metric: t10 }];
    let text = `The 10-year Treasury yield is ${formatValue(t10)}`;
    if (usable(ff)) {
      text += ` and the fed funds rate is ${formatValue(ff)}`;
      basis.push({ label: "Fed funds", metric: ff });
    }
    text += ". A higher 10-year raises the discount rate in a DCF, which lowers what future cash flows are worth today";
    if (usable(debt) && usable(cash)) {
      basis.push({ label: `Total debt ${yl(L)}`, metric: debt }, { label: `Cash & equivalents ${yl(L)}`, metric: cash });
      text += debt.value > cash.value
        ? `. With ${formatLong(debt)} of debt and ${formatLong(cash)} of cash and equivalents, higher rates also raise what it pays when that debt is refinanced`
        : `. With ${formatLong(cash)} of cash against ${formatLong(debt)} of debt, higher rates mostly help: it earns more on its cash`;
    }
    items.push({ kind: "rates", title: "Why now: rates", text: `${text}.`, basis });
  }

  return items.length ? { items, yearLabel: years[L]!.label } : null;
}

