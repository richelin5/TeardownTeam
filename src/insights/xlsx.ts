/**
 * Hand-written minimal .xlsx (SpreadsheetML in a STORE zip). Zero dependencies (ADR 0001).
 * Safety: every text cell is an inline string (t="inlineStr"), never a formula: this module never writes <f>.
 * Text that a spreadsheet could read as a formula gets the quotePrefix style (Excel's hidden apostrophe), so it
 * stays text even if the user edits or re-saves it. XML-illegal control characters are removed.
 */
import { zip } from "./zip";

export type NumFmt = "int" | "pct1" | "pct2";
export type TextStyle = "bold" | "head" | "wrap" | "muted";
/** null = empty cell; string = text; number = numeric; objects carry a number format or a text style. */
export type Cell = null | string | number | { n: number; f: NumFmt } | { t: string; s: TextStyle };
export type Sheet = { name: string; rows: Cell[][]; widths?: number[] };

export const MAX_CELL_CHARS = 32767;

/** Leading formula characters, also after whitespace, plus a leading tab/CR/LF (OWASP CSV injection list). */
export const isFormulaLike = (s: string) => /^[\t\r\n]/.test(s) || /^\s*[=+\-@]/.test(s);

const XML_BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿\uD800-\uDFFF]/g;
const esc = (s: string) =>
  s.replace(XML_BAD, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function colName(i: number): string {
  let n = i + 1, s = "";
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

// cellXfs indexes (see styles())
const XF = { default: 0, bold: 1, int: 2, pct1: 3, pct2: 4, quote: 5, head: 6, wrap: 7, muted: 8 } as const;

function cellXml(c: Cell, ref: string): string {
  if (c === null) return "";
  if (typeof c === "number") return Number.isFinite(c) ? `<c r="${ref}"><v>${c}</v></c>` : "";
  if (typeof c === "object" && "n" in c) return Number.isFinite(c.n) ? `<c r="${ref}" s="${XF[c.f]}"><v>${c.n}</v></c>` : "";
  const text = typeof c === "string" ? c : c.t;
  const style = typeof c === "string" ? XF.default : XF[c.s];
  const clean = text.slice(0, MAX_CELL_CHARS);
  const s = isFormulaLike(clean) ? XF.quote : style;
  return `<c r="${ref}" t="inlineStr" s="${s}"><is><t xml:space="preserve">${esc(clean)}</t></is></c>`;
}

function sheetXml(sh: Sheet): string {
  const cols = sh.widths ? `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  const rows = sh.rows
    .map((r, ri) => {
      const cs = r.map((c, ci) => cellXml(c, `${colName(ci)}${ri + 1}`)).join("");
      return cs ? `<row r="${ri + 1}">${cs}</row>` : "";
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows}</sheetData></worksheet>`;
}

const styles = () => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0;\\(#,##0\\)"/><numFmt numFmtId="165" formatCode="0.0%;\\(0.0%\\)"/><numFmt numFmtId="166" formatCode="0.00%"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><i/><sz val="11"/><color rgb="FF595959"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EDF4"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="9"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" quotePrefix="1"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** Sheet names are fixed by us (<= 31 chars, none of : \ / ? * [ ]). */
export function buildXlsx(sheets: Sheet[]): Uint8Array {
  for (const s of sheets) if (!/^[^:\\/?*[\]]{1,31}$/.test(s.name)) throw new Error(`bad sheet name ${s.name}`);
  const enc = new TextEncoder();
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const files: { name: string; data: string }[] = [
    { name: "[Content_Types].xml", data: `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { name: "_rels/.rels", data: `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: "xl/workbook.xml", data: `${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", data: `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: "xl/styles.xml", data: styles() },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ];
  return zip(files.map((f) => ({ name: f.name, data: enc.encode(f.data) })));
}
