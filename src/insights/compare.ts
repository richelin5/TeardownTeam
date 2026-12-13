/** Compare view (v2): the latest fiscal year of each company, side by side. Picks existing metrics; no math. */
import type { Metric, Profile, Row } from "../contracts/profile";
import { displayName } from "./brief";

export const COMPARE_ROWS: Row["id"][] = [
  "revenue",
  "revenue_growth",
  "operating_margin",
  "ebitda",
  "ebitda_margin",
  "net_margin",
  "cash",
  "total_debt",
];

export const MAX_COMPARE = 3;
export const MIN_COMPARE = 2;
/** Period ends further apart than this are called out (never aligned). */
export const ALIGN_DAYS = 31;

export type CompareColumn = {
  ticker: string;
  name: string;
  /** The company's own fiscal label, e.g. "FY26 (Sep-26)". Never relabeled to a common year. */
  yearLabel: string;
  /** ISO period end of that fiscal year, "" if none. */
  end: string;
  /** Profile warnings, verbatim (53-week year, computed D&A, multi-class...). */
  warnings: string[];
};
export type CompareRow = { id: Row["id"]; label: string; cells: Metric[] };

const MISSING = (id: string, label: string): Metric => ({ id, label, value: null, unit: "USD", status: "not-reported", sources: [] });

export function buildComparison(profiles: Profile[]): { columns: CompareColumn[]; rows: CompareRow[]; periodNote: string | null } {
  const columns: CompareColumn[] = profiles.map((p) => {
    const y = p.table.years[p.table.years.length - 1];
    return { ticker: p.company.ticker, name: displayName(p.company.name), yearLabel: y?.label ?? "", end: y?.end ?? "", warnings: [...p.warnings] };
  });
  const rows = COMPARE_ROWS.map((id) => {
    const label = profiles.map((p) => p.table.rows.find((r) => r.id === id)?.label).find(Boolean) ?? id;
    const cells = profiles.map((p) => {
      const r = p.table.rows.find((x) => x.id === id);
      return r?.cells[r.cells.length - 1] ?? MISSING(id, label);
    });
    return { id, label, cells };
  });
  return { columns, rows, periodNote: periodNote(columns) };
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayNum = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
/** "2026-09-26" -> "Sep-26" (no Date/locale formatting, deterministic). */
export function monthYear(iso: string): string {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(iso);
  return m ? `${MON[Number(m[2]) - 1] ?? m[2]}-${m[1]!.slice(2)}` : iso;
}

/** Visible note when any two period ends differ by more than 31 days; null when they line up. Not an alignment. */
export function periodNote(columns: Pick<CompareColumn, "ticker" | "end">[]): string | null {
  const dated = columns.filter((c) => c.end && !Number.isNaN(dayNum(c.end)));
  if (dated.length < 2) return null;
  const days = dated.map((c) => dayNum(c.end));
  const span = Math.max(...days) - Math.min(...days);
  if (span <= ALIGN_DAYS) return null;
  const months = Math.max(1, Math.round(span / 30.4375));
  const ends = dated.map((c) => `${c.ticker} ends ${monthYear(c.end)}`).join(", ");
  return `Fiscal years are not aligned: ${ends} (up to ${months} month${months === 1 ? "" : "s"} apart). Each column shows that company's own latest fiscal year; nothing is adjusted to a common period.`;
}

export type CompareInput = {
  /** Up to 3 unique, normalized tickers in input order. */
  tickers: string[];
  /** Plain-text messages about what was ignored and why. */
  ignored: string[];
};

const show = (s: string) => (s.length > 20 ? `${s.slice(0, 20)}\u2026` : s);

/** "aapl, KO msft,ko nvda" -> first 3 unique valid tickers, plus a message for everything dropped. */
export function parseCompare(raw: string, normalize: (t: string) => string | null): CompareInput {
  const unique: string[] = [];
  const counts = new Map<string, number>();
  const invalid: string[] = [];
  for (const part of raw.split(/[\s,]+/)) {
    if (!part) continue;
    const t = normalize(part);
    if (!t) { invalid.push(part); continue; }
    counts.set(t, (counts.get(t) ?? 0) + 1);
    if (!unique.includes(t)) unique.push(t);
  }
  const ignored: string[] = [];
  for (const bad of invalid) ignored.push(`"${show(bad)}" was ignored: not a valid ticker (letters, digits and hyphens, up to 10 characters).`);
  for (const [t, n] of counts) if (n > 1) ignored.push(`${t} was listed ${n === 2 ? "twice" : `${n} times`}; counted once.`);
  const tickers = unique.slice(0, MAX_COMPARE);
  const extra = unique.slice(MAX_COMPARE);
  if (extra.length) ignored.push(`Compared the first ${MAX_COMPARE}: ignored ${extra.join(", ")}.`);
  return { tickers, ignored };
}

export function parseCompareList(raw: string, normalize: (t: string) => string | null): string[] {
  return parseCompare(raw, normalize).tickers;
}

/** Splits per-ticker fetch results into profiles (input order kept) and failures; a failure never hides the others. */
export function partitionResults(tickers: string[], results: (Profile | string)[]): { ok: Profile[]; failed: { ticker: string; message: string }[] } {
  const ok: Profile[] = [];
  const failed: { ticker: string; message: string }[] = [];
  results.forEach((r, i) => (typeof r === "string" ? failed.push({ ticker: tickers[i] ?? "?", message: r }) : ok.push(r)));
  return { ok, failed };
}
