/** Profile page: search → GET /api/teardown → render. Text-only DOM APIs; no metric math here. */
import type { FilingRef, Metric, Profile } from "../contracts/profile";
import { revenueChart, marginChart, NARROW, WIDE } from "./charts";
import { clear, el } from "./dom";
import { describeSource, fiscalYearEndText, formatLong, formatValue, macroDateText, safeUrl, statusText } from "./format";
import { normalizeTickerUi } from "./ticker";
import { describeFailure, edgarSearchUrl, type Failure } from "./errors";
import { BRIEF_EMPTY, buildBrief } from "../insights/brief";
import { buildComparison, COMPARE_ROWS, MIN_COMPARE, parseCompare, partitionResults } from "../insights/compare";
import { buildExport, exportFilename, profileCsv } from "../insights/csv";
import { buildXlsx } from "../insights/xlsx";
import "./styles.css";

/** n = footnote number (0 when the cell has no source and so gets no footnote); pl = print source letters. */
type Note = { id: number; n: number; rowLabel: string; colLabel: string; colIdx: number; derived: boolean; context: string; metric: Metric; pl: HTMLElement | null };

const app = document.getElementById("app")!;
const form = document.getElementById("search") as HTMLFormElement;
const input = document.getElementById("ticker") as HTMLInputElement;
const tip = document.getElementById("tip")!;
const status = document.getElementById("status")!;

const cells: Note[] = []; // every rendered number, for tooltips
const notes: Note[] = []; // only cells with >= 1 source, numbered 1..n
const byCellId = new Map<string, Note>();
let loadedTicker = "";

function link(url: string | undefined, text: string): HTMLElement {
  const safe = safeUrl(url);
  return safe ? el("a", { href: safe, rel: "noopener noreferrer", target: "_blank" }, text) : el("span", {}, text);
}

function register(rowLabel: string, colLabel: string, colIdx: number, metric: Metric, derived: boolean): Note {
  const note: Note = { id: cells.length + 1, n: 0, rowLabel, colLabel, colIdx, derived, context: colLabel ? `${rowLabel}, ${colLabel}` : rowLabel, metric, pl: null };
  cells.push(note);
  if (metric.sources.length > 0) {
    notes.push(note);
    note.n = notes.length;
  }
  byCellId.set(`m${note.id}`, note);
  return note;
}

/** A focusable number with a tooltip and (when it has a source) a footnote link into the sources panel. */
function numberCell(rowLabel: string, colLabel: string, colIdx: number, metric: Metric, derived = false): HTMLElement {
  const note = register(rowLabel, colLabel, colIdx, metric, derived);
  const missing = metric.status === "not-reported" || metric.status === "n.m.";
  const wrap = el(
    "span",
    { class: `num${missing ? " missing" : ""}`, tabindex: "0", "data-note": `m${note.id}`, "aria-describedby": "tip" },
    formatValue(metric),
  );
  if (metric.status === "computed") wrap.append(el("span", { class: "cmark", "aria-label": "computed" }, "c"));
  if (note.n) {
    wrap.append(el("a", { class: "fn", href: `#src-${note.n}`, tabindex: "-1", "aria-label": `source ${note.n}` }, String(note.n)));
    note.pl = el("span", { class: "pl", "aria-hidden": "true" });
    wrap.append(note.pl);
  }
  return wrap;
}

/** Text with any https://www.sec.gov/ URL turned into a safe link (text nodes only). */
function linkify(text: string): Node[] {
  const out: Node[] = [];
  let last = 0;
  for (const m of text.matchAll(/https:\/\/www\.sec\.gov\/[^\s)]*[^\s).,;]/g)) {
    out.push(document.createTextNode(text.slice(last, m.index)));
    out.push(link(m[0], m[0]));
    last = m.index! + m[0].length;
  }
  out.push(document.createTextNode(text.slice(last)));
  return out;
}

function tooltipContent(note: Note): Node[] {
  const m = note.metric;
  const missing = m.status === "not-reported" || m.status === "n.m.";
  const out: Node[] = [el("div", { class: "tip-title" }, note.context)];
  // Missing cells: one line, "status: note (with any SEC link)". Others: value and status.
  if (missing) out.push(el("div", {}, `${statusText(m)}${m.notes?.length ? ": " : ""}`, ...(m.notes ?? []).flatMap((n, i) => [i ? " " : "", ...linkify(n)])));
  else out.push(el("div", {}, `${formatLong(m)} · ${statusText(m)}`));
  if (m.formula) out.push(el("div", { class: "tip-formula" }, `Formula: ${m.formula}`));
  const list = el("ul", {});
  const unit = m.unit === "shares" ? "shares" : "USD";
  for (const s of m.sources) list.append(el("li", {}, missing ? link(s.url, describeSource(s, unit)) : describeSource(s, unit)));
  if (m.sources.length) out.push(list);
  if (!missing) for (const n of m.notes ?? []) out.push(el("div", { class: "tip-note" }, n));
  return out;
}

let activeTarget: HTMLElement | null = null;
function showTip(target: HTMLElement) {
  const note = byCellId.get(target.dataset.note ?? "");
  if (!note) return;
  activeTarget = target;
  clear(tip);
  tip.append(...tooltipContent(note));
  tip.hidden = false;
  const r = target.getBoundingClientRect();
  const tw = Math.min(380, window.innerWidth - 16);
  tip.style.maxWidth = `${tw}px`;
  const left = Math.max(8, Math.min(window.scrollX + r.left, window.scrollX + window.innerWidth - tw - 8));
  tip.style.left = `${left}px`;
  tip.style.top = `${window.scrollY + r.bottom + 6}px`;
}
const hideTip = () => {
  tip.hidden = true;
  activeTarget = null;
};

const numOf = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>("[data-note]");

// Touch taps are followed by compatibility mouseover/focus events (often landing on the header); ignore them.
let lastTouch = -Infinity;
const afterTouch = () => performance.now() - lastTouch < 700;

document.addEventListener("mouseover", (e) => {
  const t = numOf(e);
  if (afterTouch()) return;
  if (t) showTip(t);
  else if (!(e.target as HTMLElement).closest("#tip")) hideTip();
});
document.addEventListener("focusin", (e) => {
  const t = numOf(e);
  if (afterTouch() && !t) return;
  if (t) showTip(t);
  else hideTip();
});
// Touch: a tap on a number shows its tooltip; a tap anywhere else dismisses it.
document.addEventListener("pointerup", (e) => {
  if (e.pointerType !== "touch") return;
  lastTouch = performance.now();
  const t = numOf(e);
  if (t) showTip(t);
  else if (!(e.target as HTMLElement).closest("#tip")) hideTip();
});
function openSources(hash?: string) {
  const details = document.getElementById("sources-details") as HTMLDetailsElement | null;
  if (details) details.open = true;
  if (hash) location.hash = hash;
}
// Footnote links open the collapsed sources panel.
document.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("a.fn")) openSources();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    hideTip();
    return;
  }
  const t = e.target as HTMLElement;
  if (!t.matches?.(".num[data-note]")) return;
  if (e.key === "Enter") {
    // Enter opens the source: expand the panel and jump to this number's entry.
    const note = byCellId.get(t.dataset.note ?? "");
    if (note && note.n) {
      e.preventDefault();
      openSources(`#src-${note.n}`);
    }
  } else if (e.key === " ") {
    e.preventDefault();
    if (!tip.hidden && activeTarget === t) hideTip();
    else showTip(t);
  }
});

function filingLine(label: string, f: FilingRef | null): HTMLElement {
  if (!f) return el("span", { class: "filing" }, `${label}: not reported`);
  return el("span", { class: "filing" }, `${label}: `, link(f.url, `${f.form} for period ${f.reportDate}, filed ${f.filed}`), ` (accn ${f.accn})`);
}

function macroItem(m: Metric): HTMLElement {
  const date = macroDateText(m.sources[0]);
  return el("div", { class: "macro-item" }, el("span", { class: "macro-label" }, m.label), " ", numberCell(m.label, "", -1, m), " ", el("span", { class: "muted" }, date));
}

function table(p: Profile): HTMLElement {
  const t = p.table;
  const thead = el("thead", {}, el("tr", {}, el("th", { scope: "col", class: "rowhead" }, "Fiscal year"),
    ...t.years.map((y) => el("th", { scope: "col" }, y.label, y.weeks53 ? el("span", { class: "sub" }, "53 wks") : null))));
  const tbody = el("tbody", {});
  for (const r of t.rows) {
    const cls = r.kind === "value" ? (r.id === "ebitda" ? "row-value row-key" : "row-value") : "row-sub";
    tbody.append(
      el("tr", { class: cls },
        el("th", { scope: "row", class: "rowhead" }, r.label),
        ...r.cells.map((c, i) => el("td", {}, numberCell(r.label, t.years[i]!.label, i, c, r.kind !== "value")))),
    );
  }
  return el("div", { class: "table-block" },
    el("p", { class: "table-caption muted", id: "table-caption" }, `Five fiscal years from 10-K XBRL data. ${p.units}.`),
    el("div", { class: "table-wrap", role: "region", "aria-label": "Five-year financials", "aria-describedby": "table-caption" },
      el("table", { class: "fin" }, thead, tbody)),
    el("p", { class: "swipe-hint muted", "aria-hidden": "true" }, "Swipe for more years \u2192"));
}

const shortYear = (label: string) => label.split(" ")[0] ?? label;

/** "FY22–FY25" for a run of 3+ consecutive columns, otherwise a comma list. */
function yearRanges(idx: number[], labels: string[]): string {
  const sorted = [...new Set(idx)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    const a = shortYear(labels[sorted[i]!] ?? "");
    const b = shortYear(labels[sorted[j]!] ?? "");
    if (j - i >= 2) parts.push(`${a}\u2013${b}`);
    else for (let k = i; k <= j; k++) parts.push(shortYear(labels[sorted[k]!] ?? ""));
    i = j + 1;
  }
  return parts.join(", ");
}

type Group = { letter: string; head: string; url: string; rows: Map<string, number[]>; derivedRows: Map<string, number[]> };

/** Endnote wording drops the formula parenthetical: "EBITDA (computed: ...)" -> "EBITDA (computed)". */
const endnoteLabel = (l: string) => l.replace(/\(computed:[^)]*\)/, "(computed)");

/** Print only: one lettered endnote per filing (or FRED observation), listing the rows and years it supports. */
function endnotes(yearLabels: string[]): HTMLElement {
  const groups = new Map<string, Group>();
  for (const note of notes) {
    const letters: string[] = [];
    for (const s of note.metric.sources) {
      const key = s.kind === "sec" ? `sec:${s.accn}` : `fred:${s.seriesId}:${s.observationDate}`;
      let g = groups.get(key);
      if (!g) {
        const letter = letterFor(groups.size);
        const head = s.kind === "sec" ? `${s.form} filed ${s.filed}, accn ${s.accn}` : describeSource(s, "USD");
        g = { letter, head, url: s.url, rows: new Map(), derivedRows: new Map() };
        groups.set(key, g);
      }
      const target = note.derived ? g.derivedRows : g.rows;
      const label = endnoteLabel(note.rowLabel);
      const cols = target.get(label) ?? [];
      cols.push(note.colIdx);
      target.set(label, cols);
      if (!letters.includes(g.letter)) letters.push(g.letter);
    }
    if (note.pl) note.pl.textContent = letters.join(",");
  }
  const ul = el("ul", { class: "endnotes" });
  for (const g of groups.values()) {
    // Growth and margin rows are listed only when a filing supports nothing else (e.g. the prior-year base).
    const shown = g.rows.size ? g.rows : g.derivedRows;
    const what = [...shown].map(([row, idx]) => (idx[0] === -1 ? row : `${row} ${yearRanges(idx, yearLabels)}`)).join("; ");
    ul.append(el("li", {}, el("strong", {}, `[${g.letter}] `), `${g.head}, ${g.url}: ${what}`));
  }
  return el("div", { class: "endnotes-block" }, ul);
}

function letterFor(i: number): string {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  return i < 26 ? A[i]! : `${A[Math.floor(i / 26) - 1]}${A[i % 26]}`;
}

function sourcesPanel(yearLabels: string[]): HTMLElement {
  const ol = el("ol", { class: "sources" });
  for (const note of notes) {
    const m = note.metric;
    const li = el("li", { id: `src-${note.n}` }, el("strong", {}, note.context), `: ${formatLong(m)} \u00b7 ${statusText(m)}`);
    if (m.formula) li.append(el("div", {}, `Formula: ${m.formula}`));
    const unit = m.unit === "shares" ? "shares" : "USD";
    for (const s of m.sources) li.append(el("div", { class: "src" }, link(s.url, describeSource(s, unit))));
    for (const n of m.notes ?? []) li.append(el("div", { class: "muted" }, n));
    ol.append(li);
  }
  const noSource = cells.length - notes.length;
  return el("section", { class: "panel", "aria-labelledby": "sources-h" },
    el("h2", { id: "sources-h" }, "Sources & notes"),
    el("p", { class: "muted screen-only" }, `Every sourced number on this page, with the filing (form, filing date, accession number) and XBRL tag it comes from, or its FRED series and date. c = computed from the listed inputs.${noSource ? " Cells shown as not reported or n.m. without a source have no entry here; hover them for the reason." : ""}`),
    el("details", { id: "sources-details", class: "screen-only" }, el("summary", {}, `Show all ${notes.length} sources`), ol),
    endnotes(yearLabels));
}

let currentTable: Profile["table"] | null = null;
const phone = window.matchMedia("(max-width: 600px)");
/** Phones get a narrower viewBox so chart text renders at >= 11 px. */
function drawCharts() {
  const host = document.getElementById("charts");
  if (!host || !currentTable) return;
  const size = phone.matches ? NARROW : WIDE;
  clear(host);
  host.append(el("figure", {}, revenueChart(currentTable, size)), el("figure", {}, marginChart(currentTable, size)));
}
phone.addEventListener("change", drawCharts);

/**
 * Footnote link for a cell already rendered on the page (same Metric object), or nothing. It is a real link
 * (keyboard focusable, Enter follows it and opens the sources panel) and carries the cell's data-note, so
 * hover and focus show the same source tooltip as the table cell.
 */
function footnoteFor(m: Metric, label: string): HTMLElement | null {
  const note = notes.find((n) => n.metric === m);
  if (!note) return null;
  return el("a", { class: "fn", href: `#src-${note.n}`, "data-note": `m${note.id}`, "aria-describedby": "tip", "aria-label": `source ${note.n}: ${label}` }, String(note.n));
}

/** Interview Brief (PRD F1): each sentence is followed by its own "Based on" list of cited cells (B2). */
function briefSection(p: Profile): HTMLElement | null {
  const b = buildBrief(p);
  const head = el("h2", { id: "brief-h" }, "Interview Brief");
  if (b.allInsufficient) {
    return el("section", { class: "brief", "aria-labelledby": "brief-h" }, head, el("p", { class: "muted" }, BRIEF_EMPTY));
  }
  const list = el("ol", { class: "brief-list" });
  for (const item of b.items) {
    const body = el("div", { class: "brief-sentences" });
    for (const s of item.sentences) {
      const para = el("p", { class: `brief-s brief-s-${s.kind}${s.kind === "rule-note" ? " muted" : ""}` }, s.text);
      if (s.cites.length || s.derived.length) {
        const basis = el("span", { class: "brief-basis muted" }, " Based on: ");
        s.cites.forEach((x, i) => basis.append(i ? ", " : "", x.label, footnoteFor(x.metric, x.label) ?? ""));
        for (const d of s.derived) basis.append("; ", d.label);
        para.append(basis);
      }
      body.append(para);
    }
    list.append(el("li", { class: `brief-item brief-${item.kind} brief-${item.status}` }, el("strong", {}, item.title), body));
  }
  return el("section", { class: "brief", "aria-labelledby": "brief-h" },
    head,
    el("p", { class: "muted" }, `Three talking points, one risk and one rates angle for ${b.yearLabel}, written by fixed rules from the numbers on this page. Each sentence lists the cells it uses; figures marked computed state their formula. No AI writes this, so it can't invent a number. A starting point for your own view, not investment advice.`),
    list);
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function actions(p: Profile): HTMLElement {
  const xlsxBtn = el("button", { type: "button", class: "btn", "data-export": "xlsx" }, "Download Excel (.xlsx)");
  xlsxBtn.addEventListener("click", () =>
    download(new Blob([buildXlsx(buildExport(p)) as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), exportFilename(p.company.ticker, "xlsx", new Date())));
  const csvBtn = el("button", { type: "button", class: "btn btn-ghost", "data-export": "csv" }, "Download CSV");
  csvBtn.addEventListener("click", () => download(new Blob([profileCsv(p)], { type: "text/csv;charset=utf-8" }), exportFilename(p.company.ticker, "csv", new Date())));
  const cmp = el("a", { class: "btn btn-ghost", href: `/?compare=${p.company.ticker}`, "data-compare": p.company.ticker }, "Compare with others");
  return el("p", { class: "actions screen-only" }, xlsxBtn, csvBtn, cmp);
}

/** X6: SEC data loaded but FRED rates did not. Say so inline; the rest of the profile is unaffected. */
function ratesNotice(p: Profile): HTMLElement[] {
  if (p.macro.dgs10.status !== "not-reported" && p.macro.fedfunds.status !== "not-reported") return [];
  const retry = el("button", { type: "button", class: "btn btn-ghost retry" }, "Try again for rates");
  retry.addEventListener("click", () => void load(p.company.ticker));
  return [el("div", { class: "banner rates-notice screen-only", role: "status" }, "Rates are not reported right now: FRED (the St. Louis Fed's data service) didn't respond. The financials below are unaffected. ", retry)];
}

function render(p: Profile) {
  setLanding(false);
  notes.length = 0;
  cells.length = 0;
  byCellId.clear();
  loadedTicker = p.company.ticker;
  clear(app);
  const c = p.company;
  if (p.dataMode === "fixtures") {
    app.append(el("div", { class: "banner" }, "Fixture mode: data captured from SEC and FRED on 2026-11-27 (local preview, not live)."));
  }
  app.append(
    el("section", { class: "company" },
      el("h1", {}, `${c.name} (${c.ticker})`),
      el("p", { class: "facts" },
        el("span", {}, `CIK ${c.cik}`),
        el("span", {}, `Industry: SIC ${c.sic} · ${c.sicDescription}`),
        el("span", {}, `Fiscal year end: ${fiscalYearEndText(c.fiscalYearEnd, p.table.years[p.table.years.length - 1]?.end)}`),
        c.exchanges.length ? el("span", {}, c.exchanges.join(", ")) : null),
      el("p", { class: "filings" }, filingLine("Latest 10-K", p.filings.latest10K), filingLine("Latest 10-Q", p.filings.latest10Q))),
    el("section", { class: "macro", "aria-label": "Rates" }, macroItem(p.macro.dgs10), macroItem(p.macro.fedfunds), el("span", { class: "muted attribution" }, p.macro.attribution)),
    ...ratesNotice(p),
    actions(p),
  );
  if (p.warnings.length) app.append(el("ul", { class: "warnings" }, ...p.warnings.map((w) => el("li", {}, w))));
  app.append(
    table(p),
    el("p", { class: "legend muted" }, "c = computed \u00b7 hover, focus or tap any number for its source \u00b7 Enter opens the source"),
  );
  const brief = briefSection(p);
  if (brief) app.append(brief, el("p", { class: "print-only brief-print-note" }, "Interview Brief: see the web version."));
  app.append(
    el("section", { class: "charts", id: "charts" }),
    sourcesPanel(p.table.years.map((y) => y.label)),
  );
  currentTable = p.table;
  drawCharts();
  document.title = `${c.ticker}: ${c.name} | Company Teardown`;
}

function message(kind: "info" | "error", text: string, extra?: Node) {
  clear(app);
  app.append(el("div", { class: `msg ${kind}`, role: kind === "error" ? "alert" : "status" }, text, extra ?? ""));
}

const setLanding = (on: boolean) => document.body.classList.toggle("is-landing", on);

function intro() {
  clear(app);
  setLanding(true);
  document.title = "Company Teardown";
  const ex = (t: string, label: string) => el("a", { class: "chip", href: `/?ticker=${t}`, "data-ticker": t }, el("strong", {}, t), ` ${label}`);
  app.append(el("section", { class: "intro", "aria-labelledby": "intro-h" },
    el("p", { class: "eyebrow" }, "For finance-interview prep"),
    el("h1", { id: "intro-h" }, "Walk into the interview knowing the company."),
    el("p", { class: "lede" }, "Type a US-listed ticker and get a banker-style profile built from the company's own SEC filings, with a source on every number."),
    el("p", { class: "chips" }, ex("AAPL", "Apple"), ex("KO", "Coca-Cola"), ex("MSFT", "Microsoft"),
      el("a", { class: "chip chip-alt", href: "/?compare=AAPL,KO,MSFT", "data-compare": "AAPL,KO,MSFT" }, "Compare all three")),
    el("div", { class: "who" },
      el("h2", {}, "Who it's for"),
      el("p", {}, "Students preparing for finance interviews (investment banking, equity research, corporate finance) who want to know a company well enough to discuss it."),
      el("div", { class: "walkaway" }, el("strong", {}, "You walk away with:"),
        el("ul", {}, el("li", {}, "Five fiscal years of financials, with the filing behind every number"), el("li", {}, "An Interview Brief of talking points"), el("li", {}, "Compare of 2\u20133 companies side by side"), el("li", {}, "Excel or CSV download that keeps the sources")))),
    el("h2", { class: "how-h" }, "How it works"),
    el("ol", { class: "how" },
      el("li", {}, el("strong", {}, "1. Pick a company. "), "Any US-listed company that files 10-Ks with the SEC. Foreign filers are not supported, and banks and insurers show \u201cn.m.\u201d for some measures."),
      el("li", {}, el("strong", {}, "2. Check the sources. "), "Hover, focus or tap any number to see the exact filing it came from. Computed figures say so and show their formula. The latest rates come from FRED (St. Louis Fed), with their dates."),
      el("li", {}, el("strong", {}, "3. Prepare. "), "Read the Interview Brief, compare companies, and download Excel or CSV to build your own comps.")),
    el("p", { class: "fine muted" }, "Free, no sign-in. No AI makes up the numbers: the Interview Brief is written by fixed rules from the sourced numbers. Not investment advice.")));
}

const isProfile = (b: unknown): b is Profile => typeof b === "object" && b !== null && "table" in b && "company" in b;

/** GET /api/teardown, returning the profile or a Failure (plain-language message plus next step; see errors.ts). */
async function fetchProfile(ticker: string): Promise<Profile | Failure> {
  if (!navigator.onLine) return describeFailure(ticker, { type: "network", online: false });
  let res: Response;
  try {
    res = await fetch(`/api/teardown?ticker=${encodeURIComponent(ticker)}`, { headers: { Accept: "application/json" } });
  } catch {
    return describeFailure(ticker, { type: "network", online: navigator.onLine });
  }
  let body: unknown = null;
  let json = true;
  try { body = await res.json(); } catch { json = false; }
  if (res.ok && json && isProfile(body)) return body;
  return describeFailure(ticker, { type: "http", status: res.status, json: json && !res.ok ? true : false, retryAfter: res.headers.get("retry-after") });
}

const exampleLinks = (): HTMLElement =>
  el("p", { class: "muted fail-chips" }, "Try one of these: ",
    ...["AAPL", "KO", "MSFT"].flatMap((t, i) => [i ? " " : "", el("a", { class: "chip", href: `/?ticker=${t}`, "data-ticker": t }, t)]));

/** Error message with its next step; role=alert, focusable so focus can move to it. */
function failureBox(f: Failure, o: { ticker: string; compare?: boolean; onRetry?: () => void; extra?: Node[] }): HTMLElement {
  const box = el("div", { class: "msg error", role: "alert", tabindex: "-1" },
    o.compare ? el("strong", {}, `${o.ticker}: `) : "", f.message, " ", el("span", { class: "next" }, o.compare ? f.nextCompare : f.next));
  const row = el("p", { class: "fail-actions" });
  if (f.retry && o.onRetry) {
    const b = el("button", { type: "button", class: "btn retry" }, "Try again");
    b.addEventListener("click", o.onRetry);
    row.append(b);
  }
  const edgar = f.edgar ? edgarSearchUrl(o.ticker) : null;
  if (edgar) row.append(el("a", { class: "btn btn-ghost", href: edgar, rel: "noopener noreferrer", target: "_blank" }, "Search EDGAR"));
  for (const n of o.extra ?? []) row.append(n);
  if (row.childNodes.length) box.append(row);
  if (f.suggest && !o.compare) box.append(exampleLinks());
  return box;
}

function compareForm(value: string): HTMLElement {
  const f = el("form", { class: "compare-form", role: "search" },
    el("label", { for: "cmp" }, "Tickers to compare (2 or 3, separated by commas)"),
    el("input", { id: "cmp", name: "compare", type: "text", value, autocomplete: "off", spellcheck: "false", placeholder: "AAPL, KO, MSFT", "aria-describedby": "cmp-hint" }),
    el("button", { type: "submit" }, "Compare"),
    el("span", { id: "cmp-hint", class: "muted cmp-hint" }, "To add a company, type its ticker after the others and press Enter."));
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = (f.querySelector("input") as HTMLInputElement).value;
    void compare(v, true);
  });
  return f;
}

function skeletonTable(cols: string[]): HTMLElement {
  const rows = COMPARE_ROWS.map(() => el("tr", {}, el("th", { scope: "row", class: "rowhead" }, el("span", { class: "skel" })), ...cols.map(() => el("td", {}, el("span", { class: "skel" })))));
  return el("div", { class: "table-wrap", "aria-hidden": "true" },
    el("table", { class: "fin" }, el("thead", {}, el("tr", {}, el("th", { class: "rowhead" }, "Latest fiscal year"), ...cols.map((c) => el("th", {}, c)))), el("tbody", {}, ...rows)));
}

/**
 * Compare: pure UI over /api/teardown. One request per ticker (max 3) in parallel; the API allows 30 requests per
 * minute per IP, so one compare costs at most 3 of them (CDN-cached profiles cost nothing upstream).
 */
async function compare(raw: string, push: boolean) {
  setLanding(false);
  const input = parseCompare(raw, normalizeTickerUi);
  const list = input.tickers;
  if (push) history.pushState(null, "", `/?compare=${list.join(",")}`);
  notes.length = 0;
  cells.length = 0;
  byCellId.clear();
  loadedTicker = "";
  clear(app);
  app.append(el("section", { class: "company" }, el("h1", {}, "Compare companies"), compareForm(list.join(", "))));
  if (input.ignored.length) app.append(el("ul", { class: "warnings cmp-ignored", role: "status" }, ...input.ignored.map((m) => el("li", {}, m))));
  if (list.length < MIN_COMPARE) {
    app.append(el("div", { class: "msg info", role: "status" },
      list.length === 1 ? `Enter two or three tickers. Only ${list[0]} is valid so far: add one or two more above, for example ` : "Enter two or three tickers separated by commas, for example ",
      el("a", { href: "/?compare=AAPL,KO,MSFT", "data-compare": "AAPL,KO,MSFT" }, "AAPL, KO, MSFT"), "."));
    (document.getElementById("cmp") as HTMLInputElement | null)?.focus();
    status.textContent = "Enter two or three tickers.";
    return;
  }
  const loading = el("div", { class: "msg info", role: "status" }, `Loading ${list.join(", ")}\u2026`);
  const skel = skeletonTable(list);
  app.append(loading, skel);
  status.textContent = loading.textContent ?? "";
  const results = await Promise.all(list.map(fetchProfile));
  loading.remove();
  skel.remove();
  const failures = new Map<string, Failure>();
  results.forEach((r, i) => { if (!isProfile(r)) failures.set(list[i]!, r); });
  const { ok, failed } = partitionResults(list, results.map((r) => (isProfile(r) ? r : r.message)));
  let firstBox: HTMLElement | null = null;
  for (const f of failed) {
    const fail = failures.get(f.ticker)!;
    const rest = list.filter((t) => t !== f.ticker);
    const remove = rest.length ? el("a", { class: "btn btn-ghost", href: `/?compare=${rest.join(",")}`, "data-compare": rest.join(",") }, `Remove ${f.ticker}`) : null;
    const box = failureBox(fail, { ticker: f.ticker, compare: true, onRetry: () => void compare(list.join(","), false), extra: remove ? [remove] : [] });
    if (ok.length >= MIN_COMPARE) box.insertBefore(document.createTextNode(" The other companies are still compared below."), box.querySelector(".next")!.nextSibling);
    firstBox ??= box;
    app.append(box);
  }
  firstBox?.focus();
  if (ok.length < MIN_COMPARE) {
    if (ok.length === 1) {
      app.append(el("div", { class: "msg info", role: "status" }, `Only ${ok[0]!.company.ticker} loaded, so there is nothing to compare. Fix the ticker above, or open `,
        el("a", { href: `/?ticker=${ok[0]!.company.ticker}`, "data-ticker": ok[0]!.company.ticker }, `the ${ok[0]!.company.ticker} profile`), "."));
    }
    status.textContent = failed.length ? `Could not compare: ${failed.map((f) => f.ticker).join(", ")} failed to load.` : "Could not compare.";
    return;
  }
  const c = buildComparison(ok);
  const thead = el("thead", {}, el("tr", {}, el("th", { scope: "col", class: "rowhead" }, "Latest fiscal year"),
    ...c.columns.map((col) => el("th", { scope: "col" }, el("a", { href: `/?ticker=${col.ticker}`, "data-ticker": col.ticker }, col.ticker), el("span", { class: "sub yl" }, col.yearLabel || "year unavailable")))));
  const tbody = el("tbody", {});
  for (const r of c.rows) {
    const derived = r.id.includes("margin") || r.id.includes("growth");
    tbody.append(el("tr", { class: derived ? "row-sub" : "row-value" },
      el("th", { scope: "row", class: "rowhead" }, r.label),
      ...r.cells.map((m, i) => el("td", {}, numberCell(r.label, `${c.columns[i]!.ticker} ${c.columns[i]!.yearLabel}`.trim(), i, m, derived)))));
  }
  const colWarnings = c.columns.flatMap((col) => col.warnings.map((w) => `${col.ticker}: ${w}`));
  app.append(
    el("p", { class: "muted" }, ...c.columns.map((col, i) => `${i ? " \u00b7 " : ""}${col.ticker}: ${col.name}`)),
    ...(c.periodNote ? [el("p", { class: "banner period-note", role: "note" }, c.periodNote)] : []),
    el("div", { class: "table-block" },
      el("p", { class: "table-caption muted" }, "Each company's latest fiscal year from its 10-K XBRL data. $ in millions."),
      el("div", { class: "table-wrap", role: "region", "aria-label": "Comparison", tabindex: "0" }, el("table", { class: "fin" }, thead, tbody)),
      el("p", { class: "swipe-hint muted", "aria-hidden": "true" }, "Swipe to see every company \u2192")),
    ...(colWarnings.length ? [el("ul", { class: "warnings cmp-warnings", "aria-label": "Company notes" }, ...colWarnings.map((w) => el("li", {}, w)))] : []),
    el("p", { class: "legend muted" }, "c = computed \u00b7 hover, focus or tap any number for its source \u00b7 click a ticker for its full profile"),
    sourcesPanel(c.columns.map((x) => x.ticker)),
  );
  document.title = `Compare ${ok.map((p) => p.company.ticker).join(", ")} | Company Teardown`;
  status.textContent = `Loaded comparison of ${ok.map((p) => p.company.ticker).join(", ")}.${c.periodNote ? " Fiscal years are not aligned." : ""}`;
}

async function load(ticker: string) {
  setLanding(false);
  status.textContent = `Loading ${ticker}\u2026`;
  message("info", `Loading ${ticker}\u2026`);
  const r = await fetchProfile(ticker);
  if (!isProfile(r)) {
    clear(app);
    const box = failureBox(r, { ticker, onRetry: () => void load(ticker) });
    app.append(box);
    box.focus();
    status.textContent = `${r.message} ${r.next}`;
    return;
  }
  render(r);
  status.textContent = `Loaded ${r.company.name}.`;
}

/** Same normalization as the server, before fetch and before pushState. */
function lookup(raw: string, push: boolean) {
  const t = normalizeTickerUi(raw);
  if (!t) {
    const f = describeFailure(raw.trim(), { type: "http", status: 400, json: true });
    setLanding(false);
    clear(app);
    const box = failureBox(f, { ticker: "" });
    app.append(box);
    box.focus();
    status.textContent = f.message;
    return;
  }
  input.value = t;
  if (push) history.pushState(null, "", `/?ticker=${encodeURIComponent(t)}`);
  void load(t);
}

// Example tickers under the search box: one click, no page reload (plain links still work without JS).
document.addEventListener("click", (e) => {
  const target = e.target as Element | null;
  const me = e as MouseEvent;
  if (me.metaKey || me.ctrlKey || me.shiftKey || me.button !== 0) return;
  if (target?.closest("a.brand")) {
    e.preventDefault();
    history.pushState(null, "", "/");
    loadedTicker = "";
    input.value = "";
    intro();
    status.textContent = "Company Teardown home.";
    window.scrollTo(0, 0);
    return;
  }
  const a = target?.closest("a[data-ticker]");
  if (a) {
    e.preventDefault();
    lookup(a.getAttribute("data-ticker") ?? "", true);
    window.scrollTo(0, 0);
    return;
  }
  const c = target?.closest("a[data-compare]");
  if (c) {
    e.preventDefault();
    void compare(c.getAttribute("data-compare") ?? "", true);
    window.scrollTo(0, 0);
  }
});

form.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!input.value.trim()) return;
  lookup(input.value, true);
});

function fromUrl() {
  const q = new URLSearchParams(location.search);
  const cmp = q.get("compare");
  if (cmp !== null) {
    if (!loadedTicker && document.querySelector("table.fin") && location.hash) return;
    void compare(cmp, false);
    return;
  }
  const t = q.get("ticker");
  if (t) {
    // A hash-only change (footnote jumps) fires popstate too; don't reload the profile for it.
    if (loadedTicker && normalizeTickerUi(t) === loadedTicker && document.querySelector("table.fin")) return;
    lookup(t, false);
  } else intro();
}
window.addEventListener("popstate", fromUrl);
fromUrl();
