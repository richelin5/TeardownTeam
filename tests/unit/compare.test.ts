import { describe, expect, it } from "vitest";
import type { Profile } from "../../src/contracts/profile";
import { buildComparison, COMPARE_ROWS, parseCompare, partitionResults, periodNote } from "../../src/insights/compare";
import { normalizeTickerUi } from "../../src/ui/ticker";
import { formatValue } from "../../src/ui/format";
import { profile, row } from "../helpers";

const three = async () => Promise.all(["AAPL", "MSFT", "KO"].map(profile));
const withEnd = (p: Profile, end: string): Profile => {
  const years = p.table.years.map((y, i, a) => (i === a.length - 1 ? { ...y, end } : y));
  return { ...p, table: { ...p.table, years } };
};

describe("compare: fiscal periods", () => {
  it("each column shows its own fiscal label and the note names every month", async () => {
    const ps = await three();
    const c = buildComparison(ps);
    expect(c.columns.map((x) => x.yearLabel)).toEqual(ps.map((p) => p.table.years.at(-1)!.label));
    expect(new Set(c.columns.map((x) => x.yearLabel)).size).toBeGreaterThan(1);
    expect(c.periodNote).toMatch(/not aligned/);
    for (const col of c.columns) expect(c.periodNote).toContain(`${col.ticker} ends `);
    expect(c.periodNote).toMatch(/up to \d+ months? apart/);
  });
  it("no note when period ends are within 31 days, note when 32", async () => {
    const [a, k] = await Promise.all([profile("AAPL"), profile("KO")]);
    const e = a.table.years.at(-1)!.end;
    const plus = (d: number) => new Date(Date.parse(`${e}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
    expect(buildComparison([a, withEnd(k, plus(31))]).periodNote).toBeNull();
    expect(buildComparison([a, withEnd(k, plus(-32))]).periodNote).not.toBeNull();
  });
  it("formats months deterministically", () => {
    expect(periodNote([{ ticker: "A", end: "2026-09-26" }, { ticker: "B", end: "2026-06-30" }])).toContain("A ends Sep-26, B ends Jun-26 (up to 3 months apart)");
    expect(periodNote([{ ticker: "A", end: "" }, { ticker: "B", end: "2026-06-30" }])).toBeNull();
  });
});

describe("compare: values and warnings", () => {
  it("selects the same Metric objects as each profile's latest year, fixed row set", async () => {
    const ps = await three();
    const c = buildComparison(ps);
    expect(c.rows.map((r) => r.id)).toEqual(COMPARE_ROWS);
    for (const r of c.rows) r.cells.forEach((m, i) => expect(m).toBe(row(ps[i]!, r.id).cells.at(-1)));
  });
  it("carries profile warnings per column (MSFT computed D&A, AAPL 53-week)", async () => {
    const ps = await three();
    const c = buildComparison(ps);
    ps.forEach((p, i) => expect(c.columns[i]!.warnings).toEqual(p.warnings));
    expect(c.columns.flatMap((x) => x.warnings).length).toBeGreaterThan(0);
  });
  it("a missing row reads not reported and leaves other columns alone", async () => {
    const [a, k] = await Promise.all([profile("AAPL"), profile("KO")]);
    const stripped: Profile = { ...k, table: { ...k.table, rows: k.table.rows.filter((r) => r.id !== "total_debt") } };
    const c = buildComparison([a, stripped]);
    const debt = c.rows.find((r) => r.id === "total_debt")!;
    expect(formatValue(debt.cells[1]!)).toBe("not reported");
    expect(debt.cells[0]).toBe(row(a, "total_debt").cells.at(-1));
  });
});

describe("compare: input handling", () => {
  it("normalizes, dedupes and says so", () => {
    const r = parseCompare("AAPL, aapl, msft", normalizeTickerUi);
    expect(r.tickers).toEqual(["AAPL", "MSFT"]);
    expect(r.ignored).toEqual(["AAPL was listed twice; counted once."]);
  });
  it("reports invalid entries and the >3 cap", () => {
    const r = parseCompare("AAPL $$$ KO MSFT NVDA, TSLA", normalizeTickerUi);
    expect(r.tickers).toEqual(["AAPL", "KO", "MSFT"]);
    expect(r.ignored[0]).toContain('"$$$" was ignored');
    expect(r.ignored).toContain("Compared the first 3: ignored NVDA, TSLA.");
  });
  it("one valid or empty gives fewer than two tickers", () => {
    expect(parseCompare("AAPL,,", normalizeTickerUi).tickers).toEqual(["AAPL"]);
    expect(parseCompare("", normalizeTickerUi)).toEqual({ tickers: [], ignored: [] });
  });
});

describe("compare: partial failure", () => {
  it("keeps the others, in input order, and names the failed ticker", async () => {
    const [a, k] = await Promise.all([profile("AAPL"), profile("KO")]);
    const { ok, failed } = partitionResults(["AAPL", "ZZZZ", "KO"], [a, "Ticker not found.", k]);
    expect(ok.map((p) => p.company.ticker)).toEqual(["AAPL", "KO"]);
    expect(failed).toEqual([{ ticker: "ZZZZ", message: "Ticker not found." }]);
    expect(buildComparison(ok).columns.map((c) => c.ticker)).toEqual(["AAPL", "KO"]);
  });
});
