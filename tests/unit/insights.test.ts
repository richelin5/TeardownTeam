import { describe, expect, it } from "vitest";
import type { Profile } from "../../src/contracts/profile";
import { buildBrief } from "../../src/insights/brief";
import { buildComparison, parseCompareList } from "../../src/insights/compare";
import { csvField, profileCsv } from "../../src/insights/csv";
import { normalizeTickerUi } from "../../src/ui/ticker";
import { formatLong, formatValue } from "../../src/ui/format";
import { profile, row } from "../helpers";

const tickers = ["AAPL", "KO", "MSFT"] as const;

describe("interview brief", () => {
  for (const t of tickers) {
    it(`${t}: 3 talking points, 1 risk, 1 rates angle, every cited cell sourced`, async () => {
      const p = await profile(t);
      const b = buildBrief(p);
      expect(b.items.map((i) => i.kind)).toEqual(["point", "point", "point", "risk", "rates"]);
      expect(b.items.every((i) => i.status === "ok")).toBe(true);
      for (const item of b.items) {
        expect(item.sentences.some((s) => s.cites.length > 0)).toBe(true);
        for (const s of item.sentences) for (const { metric } of s.cites) expect(metric.sources.length).toBeGreaterThan(0);
      }
    });
  }

  it("quotes the exact displayed values, never new numbers", async () => {
    const p = await profile("AAPL");
    const b = buildBrief(p);
    const rev = row(p, "revenue").cells.at(-1)!;
    const om = row(p, "operating_margin").cells.at(-1)!;
    expect(b.items[0]!.text).toContain(formatLong(rev));
    expect(b.items[1]!.text).toContain(formatValue(om));
    // Each cited object is the profile's own metric (same provenance).
    const all = new Set(p.table.rows.flatMap((r) => r.cells).concat([p.macro.dgs10, p.macro.fedfunds]));
    for (const item of b.items) for (const s of item.sentences) for (const { metric } of s.cites) expect(all.has(metric)).toBe(true);
  });

  it("says the data is insufficient instead of guessing when every input is missing", async () => {
    const p = structuredClone(await profile("KO")) as Profile;
    for (const r of p.table.rows) for (const c of r.cells) { c.value = null; c.status = "not-reported"; }
    for (const m of [p.macro.dgs10, p.macro.fedfunds]) { m.value = null; m.status = "not-reported"; }
    const b = buildBrief(p);
    expect(b.allInsufficient).toBe(true);
    expect(b.items).toHaveLength(5);
    for (const item of b.items) {
      expect(item.text).toMatch(/^Not enough reported data for this item: /);
      expect(item.sentences.flatMap((s) => s.cites)).toEqual([]);
    }
  });
});

describe("compare", () => {
  it("lines up the latest fiscal year of each company", async () => {
    const ps = await Promise.all(tickers.map(profile));
    const c = buildComparison(ps);
    expect(c.columns.map((x) => x.ticker)).toEqual(["AAPL", "KO", "MSFT"]);
    const rev = c.rows.find((r) => r.id === "revenue")!;
    expect(rev.cells[0]).toBe(row(ps[0]!, "revenue").cells.at(-1));
    expect(rev.cells[2]).toBe(row(ps[2]!, "revenue").cells.at(-1));
  });
  it("parses 2-3 unique tickers", () => {
    expect(parseCompareList("aapl, KO msft,ko nvda", normalizeTickerUi)).toEqual(["AAPL", "KO", "MSFT"]);
    expect(parseCompareList(" , ", normalizeTickerUi)).toEqual([]);
  });
});

describe("csv export", () => {
  it("defuses formulas and quotes commas", () => {
    expect(csvField("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvField("-5")).toBe("-5");
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField(null)).toBe("");
  });
  it("has the table and one source line per sourced number", async () => {
    const p = await profile("AAPL");
    const csv = profileCsv(p);
    const lines = csv.trim().split("\r\n");
    expect(lines[3]).toContain("Metric,Unit,");
    expect(csv).toContain("https://www.sec.gov/");
    expect(csv).toContain("https://fred.stlouisfed.org/series/DGS10");
    const sourced = p.table.rows.flatMap((r) => r.cells).reduce((n, m) => n + Math.max(1, m.sources.length), 0);
    const srcStart = lines.indexOf("Sources");
    expect(lines.length - srcStart - 2).toBe(sourced + 2);
  });
});
