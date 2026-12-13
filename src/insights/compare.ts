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

export type CompareColumn = { ticker: string; name: string; yearLabel: string };
export type CompareRow = { id: Row["id"]; label: string; cells: Metric[] };

const MISSING = (id: string, label: string): Metric => ({ id, label, value: null, unit: "USD", status: "not-reported", sources: [] });

export function buildComparison(profiles: Profile[]): { columns: CompareColumn[]; rows: CompareRow[] } {
  const columns = profiles.map((p) => ({
    ticker: p.company.ticker,
    name: displayName(p.company.name),
    yearLabel: p.table.years[p.table.years.length - 1]?.label ?? "",
  }));
  const rows = COMPARE_ROWS.map((id) => {
    const label = profiles.map((p) => p.table.rows.find((r) => r.id === id)?.label).find(Boolean) ?? id;
    const cells = profiles.map((p) => {
      const r = p.table.rows.find((x) => x.id === id);
      return r?.cells[r.cells.length - 1] ?? MISSING(id, label);
    });
    return { id, label, cells };
  });
  return { columns, rows };
}

/** "aapl, KO msft" -> ["AAPL","KO","MSFT"]; 2-3 unique tickers kept, in order. */
export function parseCompareList(raw: string, normalize: (t: string) => string | null): string[] {
  const out: string[] = [];
  for (const part of raw.split(/[\s,]+/)) {
    const t = normalize(part);
    if (t && !out.includes(t)) out.push(t);
    if (out.length === 3) break;
  }
  return out;
}
