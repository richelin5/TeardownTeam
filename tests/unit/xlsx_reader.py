"""Independent .xlsx reader for tests/unit/export.test.ts: python's zipfile verifies every CRC-32,
ElementTree verifies every XML part is well-formed. Prints JSON: parts, sheets -> rows -> cells."""
import json, sys, zipfile
import xml.etree.ElementTree as ET

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
z = zipfile.ZipFile(sys.argv[1])
bad = z.testzip()  # re-computes each CRC-32 and compares with the stored one
parts = {}
for n in z.namelist():
    parts[n] = ET.fromstring(z.read(n))  # raises on malformed XML
wb = parts["xl/workbook.xml"]
names = [s.get("name") for s in wb.find("m:sheets", NS)]
has_formula = any(e.tag.endswith("}f") for r in parts.values() for e in r.iter())
sheets = {}
for i, name in enumerate(names, 1):
    rows = []
    for row in parts[f"xl/worksheets/sheet{i}.xml"].iter("{%s}row" % NS["m"]):
        cells = []
        for c in row:
            t = c.get("t")
            if t == "inlineStr":
                v = "".join(x.text or "" for x in c.iter("{%s}t" % NS["m"]))
            else:
                ve = c.find("m:v", NS)
                v = float(ve.text) if ve is not None else None
            cells.append({"ref": c.get("r"), "t": t, "s": int(c.get("s", 0)), "v": v})
        rows.append({"r": int(row.get("r")), "cells": cells})
    sheets[name] = rows
print(json.dumps({"bad": bad, "parts": sorted(parts), "names": names, "hasFormula": has_formula,
                  "quotePrefixXfs": [i for i, x in enumerate(parts["xl/styles.xml"].find("m:cellXfs", NS)) if x.get("quotePrefix") == "1"],
                  "sheets": sheets}))
