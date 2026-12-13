/** CSV export (v2): the five-year table in $M plus one source line per number. Values are copied, never recomputed. */
import type { Metric, Profile } from "../contracts/profile";
import { describeSource, formatValue, statusText } from "../ui/format";

/** Quote a CSV field and defuse spreadsheet formulas (=, +, @, -, tab, CR at the start of text). */
export function csvField(v: string | number | null): string {
  if (v === null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  let s = v;
  if (/^[=+@\t\r-]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const line = (fields: (string | number | null)[]) => fields.map(csvField).join(",");

/** Number as shown on the page but without parentheses or commas, for spreadsheets. */
function cellNumber(m: Metric): number | string {
  if (m.value === null) return formatValue(m);
  switch (m.unit) {
    case "USD":
    case "shares":
      return Math.round(m.value / 1e5) / 10; // $M (or M shares), one decimal
    case "ratio":
      return Math.round(m.value * 1000) / 10; // percent, one decimal
    case "percent":
      return m.value;
  }
}

const unitHint = (m: Metric | undefined) =>
  !m ? "" : m.unit === "USD" ? "$M" : m.unit === "shares" ? "M shares" : "%";

export function profileCsv(p: Profile): string {
  const c = p.company;
  const years = p.table.years;
  const out: string[] = [];
  out.push(line([`${c.name} (${c.ticker})`, `CIK ${c.cik}`, `Generated ${p.generatedAt}`]));
  out.push(line(["Source: SEC EDGAR 10-K XBRL data and FRED. Computed rows are labeled. Not investment advice."]));
  out.push("");
  out.push(line(["Metric", "Unit", ...years.map((y) => y.label)]));
  for (const r of p.table.rows) out.push(line([r.label, unitHint(r.cells[0]), ...r.cells.map(cellNumber)]));
  out.push(line(["10-year Treasury (FRED DGS10)", "%", p.macro.dgs10.value]));
  out.push(line(["Fed funds (FRED FEDFUNDS)", "%", p.macro.fedfunds.value]));
  out.push("");
  out.push(line(["Sources"]));
  out.push(line(["Metric", "Year", "Value", "Status", "Formula", "Source", "URL"]));
  const add = (label: string, year: string, m: Metric) => {
    if (m.sources.length === 0) {
      out.push(line([label, year, formatValue(m), statusText(m), m.formula ?? "", (m.notes ?? []).join(" "), ""]));
      return;
    }
    for (const s of m.sources) {
      out.push(line([label, year, formatValue(m), statusText(m), m.formula ?? "", describeSource(s, m.unit === "shares" ? "shares" : "USD"), s.url]));
    }
  };
  for (const r of p.table.rows) r.cells.forEach((m, i) => add(r.label, years[i]?.label ?? "", m));
  add("10-year Treasury", "", p.macro.dgs10);
  add("Fed funds", "", p.macro.fedfunds);
  return out.join("\r\n") + "\r\n";
}
