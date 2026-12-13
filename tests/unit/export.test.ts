import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Profile } from "../../src/contracts/profile";
import { buildExport, csvField, exportFilename, profileCsv } from "../../src/insights/csv";
import { buildXlsx, isFormulaLike } from "../../src/insights/xlsx";
import { crc32 } from "../../src/insights/zip";
import { profile } from "../helpers";

type Cell = { ref: string; t: string | null; s: number; v: string | number | null };
type Read = { bad: string | null; parts: string[]; names: string[]; hasFormula: boolean; quotePrefixXfs: number[]; sheets: Record<string, { r: number; cells: Cell[] }[]> };

const dir = mkdtempSync(join(tmpdir(), "xlsx-test-"));
let seq = 0;
function readXlsx(p: Profile): Read {
  const f = join(dir, `t${seq++}.xlsx`);
  writeFileSync(f, buildXlsx(buildExport(p)));
  return JSON.parse(execFileSync("python3", ["-I", join(__dirname, "xlsx_reader.py"), f], { encoding: "utf8" })) as Read;
}
const values = (r: Read, sheet: string) => r.sheets[sheet]!.map((row) => row.cells.map((c) => c.v));

/** RFC 4180 reader, enough for our own output. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { row.push(f); f = ""; }
    else if (ch === "\r" && text[i + 1] === "\n") { row.push(f); rows.push(row); row = []; f = ""; i++; }
    else f += ch;
  }
  return rows;
}

describe("zip and crc", () => {
  it("crc32 matches the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
});

describe("xlsx structure (python zipfile + ElementTree as the independent reader)", () => {
  for (const t of ["AAPL", "MSFT", "KO"]) {
    it(`${t}: valid zip with correct CRCs, well-formed parts, three sheets, no formulas`, async () => {
      const r = readXlsx(await profile(t));
      expect(r.bad).toBeNull();
      for (const part of ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml", "xl/worksheets/sheet3.xml"]) expect(r.parts).toContain(part);
      expect(r.names).toEqual(["Financials", "Sources", "Notes"]);
      expect(r.hasFormula).toBe(false);
    });

    it(`${t}: every footnote id in Financials matches exactly one Sources row; every note id resolves`, async () => {
      const p = await profile(t);
      const r = readXlsx(p);
      const fin = values(r, "Financials");
      const src = values(r, "Sources");
      const srcIds = src.map((row) => String(row[0] ?? "")).filter((id) => /^S\d+$/.test(id));
      expect(new Set(srcIds).size).toBe(srcIds.length);
      const finIds = fin.flat().filter((v): v is string => typeof v === "string" && /^S\d+$/.test(v));
      expect(finIds.length).toBeGreaterThanOrEqual(p.table.rows.length * p.table.years.length);
      for (const id of finIds) expect(srcIds.filter((x) => x === id)).toHaveLength(1);
      const noteIds = values(r, "Notes").map((row) => String(row[0] ?? ""));
      for (const cell of [...fin.flat(), ...src.map((x) => x[13])]) {
        if (typeof cell === "string" && /^(N\d+)(, N\d+)*$/.test(cell)) for (const n of cell.split(", ")) expect(noteIds).toContain(n);
      }
    });
  }

  it("Sources has separate columns and a missing value reads 'not reported', never 0 or blank", async () => {
    const p = await profile("KO");
    const r = readXlsx(p);
    const src = values(r, "Sources");
    const header = src.find((row) => row[0] === "Footnote")!;
    expect(header).toEqual(["Footnote", "Metric", "Fiscal year", "Value", "Unit", "Status", "Form", "Filed", "Period end / observation date", "XBRL tag / FRED series", "Accession", "URL", "Formula", "Note ids", "Notes"]);
    const rev = src.find((row) => row[1] === "Revenue")!;
    expect(rev[6]).toBe("10-K");
    expect(String(rev[11])).toMatch(/^https:\/\/www\.sec\.gov\//);
    expect(String(rev[9])).toMatch(/^us-gaap:/);
    expect(String(rev[10])).toMatch(/^\d{10}-\d{2}-\d{6}$/);
    // knock a metric out: the cell must say "not reported"
    const miss: Profile = structuredClone(p);
    const m = miss.table.rows.find((x) => x.id === "total_debt")!.cells[4]!;
    Object.assign(m, { value: null, status: "not-reported", sources: [], formula: undefined, notes: [] });
    const fin = values(readXlsx(miss), "Financials");
    expect(fin.flat()).toContain("not reported");
  });

  it("MSFT D&A FY26: computed, formula, inputs as their own source rows, caveat kept", async () => {
    const p = await profile("MSFT");
    const r = readXlsx(p);
    const src = values(r, "Sources");
    const fin = values(r, "Financials");
    const daRow = fin.find((row) => String(row[0]).startsWith("D&A"))!;
    const id = String(daRow[daRow.length - 2]); // last year's footnote id
    const main = src.find((row) => row[0] === id)!;
    expect(main[2]).toMatch(/FY26/);
    expect(main[3]).toBe(39000000000);
    expect(main[5]).toBe("Computed");
    expect(main[12]).toBe("Depreciation + AmortizationOfIntangibleAssets");
    expect(String(main[14])).toContain("does not tie to the cash-flow line");
    const kids = src.filter((row) => String(row[0]).startsWith(`${id}.`));
    expect(kids.map((k) => k[9])).toEqual(["us-gaap:Depreciation", "us-gaap:AmortizationOfIntangibleAssets"]);
    expect(kids.map((k) => k[3])).toEqual([34300000000, 4700000000]);
    for (const k of kids) { expect(k[10]).toBe("0001193125-26-323660"); expect(k[6]).toBe("10-K"); expect(k[7]).toBe("2026-07-29"); expect(String(k[11])).toMatch(/^https:\/\/www\.sec\.gov\//); }
    const noteRow = values(r, "Notes").find((row) => String(row[3]).includes("does not tie to the cash-flow line"))!;
    expect(String(noteRow[1])).toContain(id);
    console.log("MSFT D&A FY26 Sources rows:\n" + [main, ...kids].map((x) => JSON.stringify(x)).join("\n"));
  });

  it("units, header and macro rows are present; percentages are numeric with a % format", async () => {
    const p = await profile("AAPL");
    const r = readXlsx(p);
    const fin = values(r, "Financials");
    const flat = fin.flat();
    expect(flat).toContain("$ in millions, except per-share data; shares in millions");
    expect(flat).toContain("Not investment advice.");
    expect(flat).toContain(p.company.cik);
    expect(flat).toContain(p.generatedAt);
    const om = r.sheets.Financials!.find((row) => row.cells[0]?.v === "Operating margin")!;
    const cell = om.cells[2]!;
    expect(typeof cell.v).toBe("number");
    expect(cell.s).toBe(3); // 0.0% style
    expect(Math.abs((cell.v as number) - Math.round(p.table.rows.find((x) => x.id === "operating_margin")!.cells[0]!.value! * 1000) / 1000)).toBeLessThan(1e-9);
    expect(flat.some((v) => typeof v === "string" && v.includes("DGS10"))).toBe(true);
    expect(values(r, "Sources").flat()).toContain("DGS10");
  });

  it("is deterministic", async () => {
    const p = await profile("AAPL");
    expect(Buffer.from(buildXlsx(buildExport(p))).equals(Buffer.from(buildXlsx(buildExport(p))))).toBe(true);
  });
});

describe("injection", () => {
  const evil = ["=HYPERLINK(\"http://evil\",\"x\")", "+1+1", "-2+3", "@SUM(1)", " =1+1", "\t=1", "\r=1", "\n=1", "  -1", "=cmd|' /C calc'!A0"];

  const hostile = async (): Promise<Profile> => {
    const p = structuredClone(await profile("AAPL"));
    p.company.name = evil[0]!;
    p.warnings = evil.slice(1);
    const m = p.table.rows[0]!.cells[4]!;
    m.notes = evil;
    m.label = evil[1]!;
    p.table.rows[0]!.label = evil[2]!;
    return p;
  };

  it("isFormulaLike covers = + - @, leading whitespace, tab, CR, LF", () => {
    for (const s of evil) expect(isFormulaLike(s)).toBe(true);
    for (const s of ["Revenue", "FY26 (Sep-26)", "(1,234)", "a=b", "10-K"]) expect(isFormulaLike(s)).toBe(false);
  });

  it("csvField neutralizes every text case and leaves numbers numeric", () => {
    for (const s of evil) expect(csvField(s).replace(/^"/, "").startsWith("'")).toBe(true);
    expect(csvField("-5")).toBe("'-5");
    expect(csvField(-5)).toBe("-5");
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField(null)).toBe("");
  });

  it("CSV: no text field starts with a formula character", async () => {
    const csv = profileCsv(await hostile());
    for (const row of parseCsv(csv)) for (const f of row) if (f !== "" && Number.isNaN(Number(f))) expect(isFormulaLike(f)).toBe(false);
    expect(csv).toContain("'=HYPERLINK");
  });

  it("xlsx: no <f> element; formula-like text is an inline string with the quotePrefix style", async () => {
    const r = readXlsx(await hostile());
    expect(r.hasFormula).toBe(false);
    let seen = 0;
    for (const rows of Object.values(r.sheets)) for (const row of rows) for (const c of row.cells) {
      if (typeof c.v === "string" && isFormulaLike(c.v)) { seen++; expect(c.t).toBe("inlineStr"); expect(r.quotePrefixXfs).toContain(c.s); }
    }
    expect(seen).toBeGreaterThan(10);
  });

  it("real negative numbers stay numeric in both formats", async () => {
    const p = structuredClone(await profile("AAPL"));
    const m = p.table.rows.find((x) => x.id === "net_income")!.cells[4]!;
    m.value = -5_000_000_000;
    const r = readXlsx(p);
    const row = r.sheets.Financials!.find((x) => x.cells[0]?.v === p.table.rows.find((y) => y.id === "net_income")!.label)!;
    expect(row.cells[2 + 4 * 2]).toMatchObject({ t: null, v: -5000 });
    const csvRow = parseCsv(profileCsv(p)).find((x) => x[0] === p.table.rows.find((y) => y.id === "net_income")!.label)!;
    expect(csvRow).toContain("-5000");
  });

  it("XML-illegal control characters and markup in text cannot break the file", async () => {
    const p = structuredClone(await profile("AAPL"));
    p.company.name = "Evil\u0000\u0008 </t></is></c><f>1+1</f> & Co \"q\"";
    const r = readXlsx(p);
    expect(r.hasFormula).toBe(false);
    expect(String(values(r, "Financials")[0]![0])).toContain("</t></is></c><f>1+1</f> & Co");
  });
});

describe("csv", () => {
  it("has a UTF-8 BOM, CRLF row ends, the same footnote ids and the Sources columns", async () => {
    const p = await profile("MSFT");
    const csv = profileCsv(p);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(Buffer.from(new TextEncoder().encode(csv)).subarray(0, 3).toString("hex")).toBe("efbbbf");
    expect(csv.replace(/\r\n/g, "").includes("\n")).toBe(false);
    expect(csv.endsWith("\r\n")).toBe(true);
    const rows = parseCsv(csv);
    expect(rows.some((r) => r[0] === "Footnote" && r.includes("Accession") && r.includes("XBRL tag / FRED series") && r.includes("Formula"))).toBe(true);
    expect(rows.filter((r) => /^S\d+$/.test(r[0]!)).length).toBeGreaterThan(70);
    expect(csv).toContain("does not tie to the cash-flow line");
    expect(csv).toContain("https://fred.stlouisfed.org/series/DGS10");
  });
});

describe("filename", () => {
  it("<TICKER>-teardown-<YYYY-MM-DD>.<ext>", () => {
    expect(exportFilename("BRK-B", "xlsx", new Date("2026-12-13T23:59:00Z"))).toBe("BRK-B-teardown-2026-12-13.xlsx");
    expect(exportFilename("../x", "csv", new Date("2026-01-02T00:00:00Z"))).toBe("x-teardown-2026-01-02.csv");
  });
});

const soffice = ["/usr/bin/soffice", "/usr/bin/libreoffice"].find(existsSync);
describe("real reader: LibreOffice headless", () => {
  it.skipIf(!soffice)("opens the .xlsx and converts every sheet to CSV with the expected values", async () => {
    const p = await profile("MSFT");
    const f = join(dir, "lo.xlsx");
    writeFileSync(f, buildXlsx(buildExport(p)));
    const out = join(dir, "lo-out");
    const res = spawnSync(soffice!, ["--headless", `-env:UserInstallation=file://${dir}/lo-profile`, "--convert-to", 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,-1', "--outdir", out, f], { encoding: "utf8", timeout: 120000 });
    expect(res.status).toBe(0);
    const files = readdirSync(out).sort();
    console.log("LibreOffice produced:", files.join(", "));
    expect(files).toEqual(["lo-Financials.csv", "lo-Notes.csv", "lo-Sources.csv"]);
    const fin = readFileSync(join(out, "lo-Financials.csv"), "utf8");
    expect(fin).toMatch(/microsoft/i);
    expect(fin).toContain("Revenue");
    expect(fin).toMatch(/\b331,?839\b/);
    const srcCsv = readFileSync(join(out, "lo-Sources.csv"), "utf8");
    expect(srcCsv).toContain("us-gaap:AmortizationOfIntangibleAssets");
    expect(srcCsv).toContain("0001193125-26-323660");
    expect(readFileSync(join(out, "lo-Notes.csv"), "utf8")).toContain("does not tie to the cash-flow line");
  }, 150000);
});
