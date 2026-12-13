/**
 * Export model (v2 F3): the same three sheets feed both the .xlsx and the CSV.
 *   Financials: header, 5-year table ($M, one footnote-id column per year), macro strip, Interview Brief
 *   Sources:    one row per footnote id (S1...), plus input rows (S5.1...) for computed values
 *   Notes:      metric notes and profile warnings (N1...), referenced from Financials and Sources
 * Values are copied from the API Metrics, never recomputed; only display rounding (the same as the page).
 */
import type { Metric, Profile, Source } from "../contracts/profile";
import { buildBrief } from "./brief";
import { formatValue, safeUrl, statusText } from "../ui/format";
import { isFormulaLike, type Cell, type Sheet } from "./xlsx";

export const UNITS_LINE = "$ in millions, except per-share data; shares in millions";
const SOURCES_UNITS = "Full-precision values in full units (USD or shares); ratios as fractions (0.234 = 23.4%); FRED rates in percent.";

/** CSV field: strings that a spreadsheet could read as a formula get a leading ' ; numbers stay numeric. */
export function csvField(v: string | number | null): string {
  if (v === null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  const s = isFormulaLike(v) ? `'${v}` : v;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const unitHint = (m: Metric) => (m.unit === "USD" ? "$M" : m.unit === "shares" ? "M shares" : "%");
const unitFull = (u: Metric["unit"]) => (u === "ratio" ? "ratio (fraction)" : u === "percent" ? "percent" : u);
const bold = (t: string): Cell => ({ t, s: "bold" });
const head = (t: string): Cell => ({ t, s: "head" });
const muted = (t: string): Cell => ({ t, s: "muted" });
const wrap = (t: string): Cell => ({ t, s: "wrap" });

/** The display number (what the page shows, before parentheses/commas), as a typed cell. */
function displayCell(m: Metric): Cell {
  if (m.value === null) return formatValue(m); // "not reported" / "n.m."
  switch (m.unit) {
    case "USD":
    case "shares":
      return { n: Math.round(m.value / 1e6), f: "int" };
    case "ratio":
      return { n: Math.round(m.value * 1000) / 1000, f: "pct1" };
    case "percent":
      return { n: Number((m.value / 100).toPrecision(12)), f: "pct2" };
  }
}

const stripFile = (s: string) => s.replace(/[^A-Za-z0-9-]/g, "");

export function buildExport(p: Profile): Sheet[] {
  const c = p.company;
  const years = p.table.years;
  type Entry = { id: string; label: string; fy: string; fyEnd: string; m: Metric };
  const entries: Entry[] = [];
  const ids = new Map<Metric, string>();
  const reg = (label: string, fy: string, fyEnd: string, m: Metric): string => {
    const have = ids.get(m);
    if (have) return have;
    const id = `S${entries.length + 1}`;
    entries.push({ id, label, fy, fyEnd, m });
    ids.set(m, id);
    return id;
  };

  // Notes: one row per distinct text; applies-to lists every footnote id that carries it.
  const noteRows = new Map<string, { id: string; applies: string[]; label: string }>();
  const noteIdsFor = (m: Metric, sid: string, label: string): string[] =>
    (m.notes ?? []).map((t) => {
      let r = noteRows.get(t);
      if (!r) { r = { id: `N${noteRows.size + 1}`, applies: [], label }; noteRows.set(t, r); }
      if (!r.applies.includes(sid)) r.applies.push(sid);
      return r.id;
    });
  const warnRows = p.warnings.map((w, i) => ({ id: `W${i + 1}`, text: w }));

  // ---- Financials
  const F: Cell[][] = [];
  F.push([bold(`${c.name} (${c.ticker})`)]);
  F.push(["Ticker", c.ticker]);
  F.push(["CIK", c.cik]);
  F.push(["Generated", p.generatedAt]);
  F.push([UNITS_LINE]);
  F.push(["Source: SEC EDGAR 10-K XBRL data and FRED. Computed rows are labeled \"(computed)\" and their formulas are on the Sources sheet."]);
  F.push(["Every number has a footnote id (S1, S2...) that matches one row on the Sources sheet. Notes are on the Notes sheet."]);
  F.push(["Not investment advice."]);
  if (warnRows.length) F.push([`Profile warnings: ${warnRows.map((w) => w.id).join(", ")} (see Notes)`]);
  F.push([]);
  F.push([head("Metric"), head("Unit"), ...years.flatMap((y) => [head(y.label), head("Footnote")]), head("Note ids")]);
  for (const r of p.table.rows) {
    const noteIds: string[] = [];
    const cellsOut: Cell[] = [];
    r.cells.forEach((m, i) => {
      const sid = reg(r.label, years[i]?.label ?? "", years[i]?.end ?? "", m);
      for (const n of noteIdsFor(m, sid, r.label)) if (!noteIds.includes(n)) noteIds.push(n);
      cellsOut.push(displayCell(m), sid);
    });
    F.push([r.label, r.cells[0] ? unitHint(r.cells[0]) : "", ...cellsOut, noteIds.join(", ")]);
  }
  F.push([]);
  F.push([head("Macro (FRED)"), head("Unit"), head("Value"), head("Footnote"), head("As of"), head("Note ids")]);
  for (const [label, m] of [["10-year Treasury yield (FRED DGS10)", p.macro.dgs10], ["Fed funds rate (FRED FEDFUNDS)", p.macro.fedfunds]] as const) {
    const sid = reg(label, "", "", m);
    const s = m.sources[0];
    F.push([label, "%", displayCell(m), sid, s?.kind === "fred" ? s.observationDate : "", noteIdsFor(m, sid, label).join(", ")]);
  }
  F.push([]);
  const brief = buildBrief(p);
  F.push([head("Interview Brief (rules-based; each sentence lists its basis)"), head("Item"), head("Based on (footnote ids)")]);
  if (brief.allInsufficient) F.push([wrap("Not enough reported data for an Interview Brief on this company.")]);
  else
    for (const item of brief.items)
      item.sentences.forEach((sn, k) => {
        const basis: string[] = [];
        const add = (cit: { label: string; metric: Metric; fiscalYear: string | null; metricId: string }) => {
          const yi = years.findIndex((y) => y.label === cit.fiscalYear);
          const id = reg(cit.label, cit.fiscalYear ?? "", yi >= 0 ? years[yi]!.end : "", cit.metric);
          if (!basis.includes(id)) basis.push(id);
        };
        for (const cit of sn.cites) add(cit);
        for (const d of sn.derived) for (const cit of d.inputs) add(cit);
        F.push([wrap(sn.text), k === 0 ? `${item.kind} ${item.rule}` : "", basis.join(", ")]);
      });

  // ---- Sources
  const S: Cell[][] = [];
  S.push([bold(`Sources: ${c.name} (${c.ticker}), CIK ${c.cik}`)]);
  S.push([SOURCES_UNITS]);
  S.push(["One row per footnote id on the Financials sheet. Computed values list their formula and, on the rows below (S1.1, S1.2...), each input with its own filing."]);
  S.push([]);
  S.push(["Footnote", "Metric", "Fiscal year", "Value", "Unit", "Status", "Form", "Filed", "Period end / observation date", "XBRL tag / FRED series", "Accession", "URL", "Formula", "Note ids", "Notes"].map(head));
  const latest = safeUrl(p.filings.latest10K?.url);
  const srcCols = (s: Source): Cell[] =>
    s.kind === "fred"
      ? ["", "", s.observationDate, s.seriesId, "", safeUrl(s.url) ?? ""]
      : [s.form, s.filed, s.periodEnd, `${s.taxonomy}:${s.tag}`, s.accn, safeUrl(s.url) ?? ""];
  for (const e of entries) {
    const m = e.m;
    const nids = (m.notes ?? []).map((t) => noteRows.get(t)!.id).join(", ");
    const ntext = [...(m.notes ?? []), ...(m.value === null && latest ? [`Not available in XBRL; see the latest 10-K: ${latest}`] : [])].join(" | ");
    const value: Cell = m.value === null ? formatValue(m) : m.value;
    const inline = m.status === "reported" && m.sources.length === 1;
    const first: Cell[] = inline ? srcCols(m.sources[0]!) : ["", "", e.fyEnd, "", "", ""];
    S.push([e.id, e.label, e.fy, value, unitFull(m.unit), statusText(m), ...first, m.formula ?? "", nids, ntext]);
    if (!inline)
      m.sources.forEach((s, k) =>
        S.push([`${e.id}.${k + 1}`, `Input to ${e.label}`, e.fy, s.kind === "sec" ? s.value : "", s.kind === "sec" ? (m.unit === "shares" ? "shares" : "USD") : "", "Input fact", ...srcCols(s), "", "", ""]),
      );
  }

  // ---- Notes
  const N: Cell[][] = [];
  N.push([bold(`Notes: ${c.name} (${c.ticker})`)]);
  N.push([UNITS_LINE + ". Full-precision values are on the Sources sheet."]);
  N.push([]);
  N.push(["Note id", "Applies to (footnote ids)", "Metric", "Note"].map(head));
  for (const w of warnRows) N.push([w.id, "Profile", "", wrap(w.text)]);
  for (const [text, r] of noteRows) N.push([r.id, r.applies.join(", "), r.label, wrap(text)]);
  if (warnRows.length === 0 && noteRows.size === 0) N.push(["", "", "", "No notes."]);

  return [
    { name: "Financials", rows: F, widths: [46, 10, ...years.flatMap(() => [14, 10]), 16] },
    { name: "Sources", rows: S, widths: [10, 42, 14, 18, 16, 26, 8, 12, 16, 46, 22, 70, 44, 10, 80] },
    { name: "Notes", rows: N, widths: [9, 26, 36, 110] },
  ];
}

function csvCell(c: Cell): string | number | null {
  if (c === null) return null;
  if (typeof c === "string" || typeof c === "number") return c;
  if ("t" in c) return c.t;
  // Percent cells are stored in the CSV as a percent number (unit column says "%"), rounded as displayed.
  return c.f === "pct1" ? Math.round(c.n * 1000) / 10 : c.f === "pct2" ? Math.round(c.n * 10000) / 100 : c.n;
}

/** UTF-8 BOM + CRLF rows, three sections separated by a blank row. Same columns as the .xlsx sheets. */
export function profileCsv(p: Profile): string {
  const out: string[] = [];
  buildExport(p).forEach((sh, i) => {
    if (i) out.push("");
    out.push(csvField(`# ${sh.name}`));
    for (const r of sh.rows) out.push(r.map((c) => csvField(csvCell(c))).join(","));
  });
  return "﻿" + out.join("\r\n") + "\r\n";
}

export function exportFilename(ticker: string, ext: "xlsx" | "csv", now: Date): string {
  return `${stripFile(ticker) || "TICKER"}-teardown-${now.toISOString().slice(0, 10)}.${ext}`;
}
