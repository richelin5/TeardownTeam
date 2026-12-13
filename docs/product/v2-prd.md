# Company Teardown v2: Product Requirements

Owner: product-manager · Date: 2026-12-13 · Status: draft for user approval · Baseline: commit 3f4318a (user's first draft, live, unreviewed)

## Customer and problem
Undergrads preparing for finance interviews. They have a few minutes before a coffee chat or a superday and need to say something accurate about a company. They cannot afford a wrong number, and they will be asked "where did that come from?". v1 gives a sourced five-year table. v2 turns it into interview preparation: a brief, a side-by-side comparison, a spreadsheet to keep, a landing page that explains itself, and a phone-friendly layout with honest errors.

Priority rule: correctness and sourcing > coverage > polish > new features. Build order is fixed: F1 Brief, F2 Compare, F3 Export, F4 Landing, F5 Mobile and errors. Each feature ships with its own tests and a separate reviewer sign-off. Nothing starts until the previous feature's gate passes.

## Global rules (apply to every feature)
- G1. Existing tests (v1: 123 tests, 14 files) and typecheck and build stay green on every commit. QA records the count before and after each feature.
- G2. No AI or LLM call anywhere, and no new data source. Every number is an existing `Metric` with its own sources, or a labeled computed figure with its formula.
- G3. "not reported" means data missing. "n.m." means the data exists but the ratio is meaningless (`docs/finance/definitions-v1.md`). Never swap them.
- G4. Final live check (user, see end): the production URL loads with no login.

## Sign-off per feature (gate table)
| Feature | Required sign-off |
|---|---|
| F1 Brief | finance-reviewer (every sentence and label) + qa-tester (tests, determinism, tie-out of quoted numbers) |
| F2 Compare | finance-reviewer (period labeling, comparability notes) + qa-tester + ux-designer (layout) |
| F3 Export | finance-reviewer (units, labels) + qa-tester + security-reviewer (injection, any dependency) + software-architect (ADR if a dependency is added) |
| F4 Landing | product-manager (claims match shipped features) + ux-designer |
| F5 Mobile and errors | ux-designer + qa-tester + security-reviewer (error bodies leak nothing) |
| Deploy | devops-engineer + security-reviewer; production deploy needs the user's approval |

---
## F1. Interview Brief
**Story.** As a student, I see 3 talking points, 1 risk and 1 rates angle on every profile, so that I know what to say about the company, and each sentence shows exactly which numbers it rests on.

**Acceptance criteria**
- B1. Given a profile with all inputs reported, When the brief renders, Then it has exactly 3 items of kind "point", 1 "risk", 1 "rates", in that order.
- B2. Given any brief sentence, When a reviewer inspects it, Then that sentence has its own "Based on" list naming each metric and fiscal year it uses, each linking to that cell's footnote and source. A sentence with no numeric basis is only allowed if it is a definition (e.g. "EBITDA is operating income plus D&A") and states no fact about the company.
- B3. Given a metric with status "not-reported" or "n.m.", When any rule would use it, Then no sentence characterizes it (no "grew", "fell", "rose", "slipped", "squeezed", "up", "down", "flat"), and its basis is not listed. Test: set each input to not-reported, then to n.m., and assert the dependent sentences are absent.
- B4. Given the rule needs a metric that is missing, When the brief renders, Then that slot shows "Not enough usable data for this item" plus the missing or n.m. metric name (wording per finance-reviewer F1 round 1, accepted by orchestrator), rather than disappearing silently. If all slots are empty the Brief section shows that text once. (Draft: the item is dropped.)
- B5. Given a computed figure (EBITDA, MSFT computed D&A), When the brief quotes it, Then the sentence says "computed" with its formula, and for any year where D&A is computed it repeats the "does not tie to the cash-flow line" caveat. Test with the MSFT fixture.
- B6. Given the same Profile object, When `buildBrief` runs twice (or in different test orders, with a faked clock), Then the output is deeply equal. No `Date`, random or locale-dependent formatting.
- B7. Given the brief text of any fixture, Then it contains none of: "buy", "sell", "hold", "undervalued", "overvalued", "will", "expect", "forecast", "should outperform", "likely to", "going to", "target", and no adjective of degree (strong, weak, impressive, healthy, dangerous, attractive, solid) unless the same sentence quotes the number that justifies it. A banned-word test runs over AAPL, MSFT, KO and synthetic profiles.
- B8. Given a quoted number, Then it is the displayed string of the same Metric (`formatLong` or `formatValue`). A test asserts every number in the sentence equals one in its basis.
- B9. Given the 10-year yield, fed funds and balance-sheet numbers, When the rates angle renders, Then it states only the levels and the observation dates, and a definitional sentence about discount rates. It never says what rates "will" do, and never says debt "will be refinanced at higher rates".
- B10. Given a financial institution (EBITDA n.m.), Then the EBITDA item is replaced by the "not enough reported data" text with the reason "not meaningful for financial institutions".
- B11. Given print, Then the one-page landscape print still fits (v1 criterion). The Brief is either hidden in print or fits the page; ux-designer decides, QA checks AAPL, MSFT, KO. **Decision (F5): the Brief is hidden in print and replaced by one line, "Interview Brief: see the web version." (it does not fit on the one page); AAPL, MSFT, KO each print on 1 page.**

**Gap list (draft `src/insights/brief.ts`)**
- Draft does: 3 points, 1 risk, 1 rates item by fixed rules; `usable()` excludes not-reported and n.m.; basis list with footnotes per item; quotes display strings; test for counts, basis sourced, and all-missing returns null.
- Missing: citation is per item, not per sentence (B2). Unsupported claims: "points to pricing power or cost discipline" (shown even when no prior margin exists), "A slowing grower can lose the premium valuation it trades on", "If that continues, earnings grow slower than sales", "higher rates mostly help: it earns more on its cash", "the debt still has to be refinanced at future rates" (B7, B9). Slot silently dropped (B4). "Five years of filings" is hard-coded text even when fewer years exist. "up 0.0%" when growth is exactly 0. The debt-vs-cash comparison uses cash and equivalents only (excludes short-term investments, so AAPL looks more indebted than it is); finance-reviewer must rule on this wording. Computed caveat for MSFT D&A absent (B5). No determinism, banned-word, n.m. or MSFT tests.

**Out of scope.** Any AI-written text; forward-looking estimates; valuation opinions; peer-based claims in the single-company brief; user-editable brief; more than the 5 items; sector-specific talking points; saving or printing the brief as a separate document.

---
## F2. Compare view (2 to 3 tickers)
**Story.** As a student, I put 2 or 3 tickers side by side, so I can discuss differences, and I can see at a glance that their fiscal years end in different months.

**Acceptance criteria**
- C1. Given `/?compare=AAPL,MSFT,KO`, When it loads, Then one table shows the latest fiscal year of each company, with each column header showing the ticker and its own fiscal label (e.g. `FY26 (Sep-26)`, `FY26 (Jun-26)`, `FY25 (Dec-25)`). Columns are never relabeled to a common year.
- C2. Given period ends differ, When the table renders, Then a visible note above the table lists each company's fiscal year end date and says the periods are not aligned (e.g. "AAPL ends Sep-26, MSFT Jun-26, KO Dec-25: up to N months apart"). The note appears whenever any two period-end dates differ by more than 31 days. Test with the three fixtures.
- C3. Given a company has a 53-week year or other warnings from its profile, Then the column shows that warning (not silently dropped).
- C4. Given a value is missing for one company, Then that cell reads exactly "not reported" and the other columns are unaffected. An n.m. cell reads "n.m." with its reason in the tooltip.
- C5. Given every number cell, Then hover, focus or tap shows its source, same as the profile; computed cells carry the "c" mark and the formula.
- C6. Given 1 valid ticker, Then no table appears and the text says "Enter two or three tickers" with the field retained.
- C7. Given 4 or more tickers, Then the first 3 are compared and a visible message says "Compared the first 3: ignored X".
- C8. Given a duplicate (`AAPL, aapl`), Then it is counted once and the page says "AAPL was listed twice". Given a malformed entry (`$$$`), Then the page says which entry was ignored and why; it is not dropped silently.
- C9. Given one of 3 tickers fails (404, 422, 502), Then the other two still compare, and the failed one shows its own error with next step. Given fewer than 2 succeed, Then no table, only the errors.
- C10. Given the same tickers in a different order, Then column order follows the input order; the URL is shareable and reload gives the same page.
- C11. Given the rows, Then the set is fixed: Revenue, Revenue growth, Operating margin, EBITDA (computed), EBITDA margin, Net margin, Cash & cash equivalents, Total debt, with the exact v1 labels.

**Gap list (`compare.ts`, `main.ts`)**
- Draft does: 2 to 3 tickers parsed, deduped, capped; latest FY per company with its label in the header; generic caption about different months; failed tickers show an error; fixed row set; cells reuse the original Metrics so sources work.
- Missing: the note naming each month (C2; the caption is generic and the label is small); silent dedupe, silent cap, silent invalid-ticker drop (C7, C8); profile warnings not shown (C3); with exactly one success, the good profile is not shown and nothing says why; no loading skeleton on the table; "Compare with others" always picks from AAPL/KO/MSFT and the user cannot choose; no tests for different fiscal year ends, missing values, the cap, invalid input or partial failure.

**Out of scope.** Calendarizing or aligning fiscal years; more than 3 tickers; LTM or quarterly columns; multiples, EV, market cap; ranking or "winner" language; charts in compare; exporting the comparison (profile export only); saving comparisons; peer suggestions.

---
## F3. Excel (.xlsx) and CSV export
**Story.** As a student, I download a profile to a spreadsheet and keep every source, so I can build my own comps and still cite where each number came from.

**Decision for the user (dependency).** v1 ADR 0001 says zero runtime dependencies. Options: (A) hand-written minimal .xlsx writer in the browser, no dependency (recommended: no supply-chain risk, we only need sheets, strings, numbers and hyperlinks); (B) a library (SheetJS or ExcelJS: more features, larger bundle, security review burden). Recommendation A. Either way software-architect records an ADR and security-reviewer signs off.

**Acceptance criteria**
- E1. Given a loaded profile, When I click "Download Excel (.xlsx)" or "Download CSV", Then a file named `{TICKER}-company-teardown.xlsx|csv` downloads. The button label says what it is (the draft says "Export to Excel (CSV)").
- E2. Given the .xlsx, Then it opens in Excel and Google Sheets with three sheets: "Financials" (the five-year table), "Sources", "Notes". Test by unzipping and parsing the XML in Vitest.
- E3. Given any number in "Financials", Then it has a footnote id that matches exactly one row in "Sources" (or, for a computed value, a "Formula" and the inputs' source rows). No number exists without one of these.
- E4. Given "Sources", Then each row has separate columns: Metric, Fiscal year, Value, Status, Form, Filed, Period end, XBRL tag, Accession, URL (or FRED series and observation date), Formula. The URL is https and is a working hyperlink for sec.gov and fred.stlouisfed.org only.
- E5. Given a metric note or profile warning (MSFT computed D&A and "does not tie", 53-week year, "excludes operating leases", KO finance leases), Then it appears in "Notes" and is referenced from the cell. (Draft drops notes for sourced cells.)
- E6. Given units, Then each sheet states "$ in millions, except per-share data; shares in millions", each row has a unit column, and percentages are stored as numbers formatted as 0.0% (xlsx) or a value with unit "%" (CSV). Rounding is the display rounding; the full-precision value is in "Sources".
- E7. Given a missing value, Then the cell reads "not reported" (or "n.m." with its reason), never 0 and never blank.
- E8. Given any text from the data (company name, notes, tag names) that starts with `=`, `+`, `-`, `@`, tab, CR or LF (also after leading spaces), Then in CSV it is prefixed with `'`, and in xlsx it is written as a string cell. Test: unzip the xlsx and assert there is no `<f>` element; fuzz profile names and notes with these prefixes in both formats.
- E9. Given the CSV, Then it is UTF-8 with a BOM so Excel shows "–" and "·" correctly, fields with commas, quotes and newlines are quoted, and rows end CRLF.
- E10. Given macro rows, Then 10-year Treasury and fed funds are included with series id and observation date.
- E11. Given the export on any of AAPL, MSFT, KO, Then QA ties 10 sampled exported cells to the on-screen cell and to the filing.
- E12. Given the file's header, Then it carries ticker, CIK, generated timestamp, "Computed rows are labeled", and "Not investment advice".

**Gap list (`csv.ts`, `main.ts`)**
- Draft does: CSV only; table in $M with a unit column; a Sources block with one line per source; formula column; `csvField` neutralizes `= + @ - tab CR`; test for the one-line-per-source count and injection of `=HYPERLINK`.
- Missing: xlsx entirely; "Source" is one text string, not separate form/filed/tag/accession columns (E4); table cells are not linked to their source line by footnote id, only by label and year (E3); notes are dropped when a cell has sources (E5, important for MSFT); no BOM (E9); LF and leading-space cases not covered (E8); macro lacks observation date in the table; no test that every text cell in a real profile export is safe; no warnings sheet.

**Out of scope.** Live Excel formulas linking cells (values and formula text only); PDF export; compare export; multiple tickers in one file; charts in the workbook; server-side export; Google Sheets integration; styling beyond bold headers and number formats.

---
## F4. Landing section
**Story.** As a first-time visitor, I understand in 10 seconds who this is for, what I get and that it is free, and I can see a real result with one click.

**Acceptance criteria**
- L1. Given `/` with no ticker, Then the page shows: a "Who it's for" statement naming students preparing for finance interviews and what they can do with it; 3 example tickers (AAPL, MSFT, KO) as one-click links; a "How it works" strip of exactly 3 numbered steps.
- L2. Given a click or tap on an example, Then the profile loads without a page reload or a login, and the URL becomes `/?ticker=AAPL`. With JavaScript off the link still navigates.
- L3. Given the examples, Then each shows ticker and company name, and each has been tied out (AAPL, MSFT, KO are the v1 tie-out set).
- L4. Given every claim on the landing text, Then it is true of the shipped build: it says "Excel and CSV" only once xlsx ships (F3 gate), and says "SEC filings and FRED" (never "from the Fed"). It says "latest published" for rates, not "today's". It says US-listed companies with SEC 10-K filings, and notes that foreign filers and banks have limits.
- L5. Given the page, Then it states "Free, no sign-in, no AI writes the numbers" and "Not investment advice".
- L6. Given the steps, Then step 1 "Pick a company", step 2 "Check the sources" (hover or tap a number), step 3 "Prepare" (Brief, Compare, Export).
- L7. Given the landing at 390 px, Then the headline, 3 chips and the 3 steps are visible without horizontal scroll.

**Gap list (`intro()` in `main.ts`)**
- Draft does: eyebrow "For students preparing for finance interviews"; headline; lede; chips for AAPL, KO, MSFT plus "Compare all three"; a 3-step list with the right order.
- Missing: "who it's for" is one eyebrow line, not a section (L1); lede says "today's rates from the Federal Reserve" (L4); step 3 promises Excel while only CSV exists (L4); step 1 says "any US-listed ticker" without the limits; no "free, no sign-in, not investment advice" line (L5); no test for the chips; steps say "hover" but mobile needs "tap".

**Out of scope.** Marketing pages, pricing, sign-up, testimonials, screenshots or video, ticker autocomplete, analytics, a separate About page, dark mode.

---
## F5. Mobile layout and clear error states
**Story.** As a student on my phone in a hallway, I can read a profile, a compare table and an error message, and I always know what to do next.

**Acceptance criteria: mobile**
- M1. Given a 390 px viewport, Then for the landing, a profile (AAPL, MSFT, KO), the Brief, the compare view (3 tickers), the sources panel and every error state, `document.documentElement.scrollWidth <= 390`. Wide tables scroll inside their own container with a visible "swipe" hint. Playwright test at 390 x 844.
- M2. Given touch, Then every tap target (buttons, chips, ticker links, footnotes) is at least 44 x 44 px, and number tooltips open on tap and close on tap-away.
- M3. Given the Brief and the export and compare buttons, Then they stack on phone and stay readable (body text at least 14 px).
- M4. Given 320 px, Then the page does not break (no overlap); horizontal page scroll is still absent.

**Acceptance criteria: errors.** Every row shows plain-language text, never a stack trace, status code, code name or raw upstream body, and ends with a next step. The error region has `role="alert"` and focus moves to it.
| ID | Given | Then the page says | Next step shown |
|---|---|---|---|
| X1 | Bad ticker (400, empty, over 10 chars, symbols) | "That doesn't look like a ticker. Use 1 to 10 letters, digits or '-'." | The field stays filled; chips AAPL, KO, MSFT |
| X2 | Valid shape, not in SEC map (404) | "We couldn't find 'ZZZZ' among US SEC filers." | Check the spelling; try an example; EDGAR company search link |
| X3 | Unsupported filer (422: foreign/IFRS, no US GAAP data) | "ZZZZ files in a format we don't support yet (foreign or IFRS filers)." | Try a US filer; link to its filings on sec.gov if known |
| X4 | SEC down or 5xx (502) | "The SEC data service isn't responding. Nothing is wrong with your ticker." | "Try again" button; retry after about a minute |
| X5 | Rate-limited (429 or 502 with a rate-limit cause) | "Too many requests right now. Wait about 5 minutes and try again." (5 minutes matches the 300 s cache on SEC rate-limit errors) | Try again button; no automatic retry loop |
| X6 | FRED down while SEC works | The profile still renders; the rates strip says "not reported (FRED unavailable)" and the Brief omits the rates item with the B4 text | Try again for rates |
| X7 | Offline (`navigator.onLine` false or fetch throws) | "You look offline. Check your connection." | Try again button |
| X8 | Non-JSON or HTML response (CDN error page) | Same as X4 | Try again button |
| X9 | In compare, any of the above for one ticker | The same text, prefixed with the ticker, in its own column area | Remove it or retry just that ticker |
- M5. Given error responses, Then none contains the SEC User-Agent value, the FRED key, a path or a stack.

**Gap list (`fetchProfile` in `main.ts`)**
- Draft does: 400, 404 (server message), 422, "everything else" mapped to one SEC/FRED text; network failure message; chips as next step on single-profile errors; role="alert"; v1 verified 390 px for the profile.
- Missing: rate-limit (X5) and offline (X7) not distinguished; a non-JSON response is reported as "couldn't reach the server" (X8); no retry button anywhere; compare errors have no next step; 404 text relies on server wording; FRED-only failure behavior is untested (X6); no automated 390 px test, none for compare, Brief or errors (v1 used manual Playwright screenshots); no tap-size check.

**Out of scope.** Native app; PWA or offline mode (offline only shows a message); automatic retries or backoff UI; a status page; localization; dark mode; landscape-phone print.

---
## What the user must verify for the class demo
1. Production URL loads in a private window with no login, and AAPL, MSFT, KO each load from the landing chips (G4). Do this the morning of the demo; the SEC and FRED calls were not testable in the build container.
2. `SEC_USER_AGENT` and `FRED_API_KEY` are set in Netlify and `TEARDOWN_FIXTURES` is not set. If the rates strip says "not reported", the FRED key is the likely cause.
3. Read each brief aloud and confirm every sentence's footnote opens the right filing line. Expect MSFT's D&A caveat.
4. Compare AAPL, MSFT and KO: three different fiscal year labels are visible with the note.
5. Download .xlsx and .csv, open in Excel (not only a viewer), and check the Sources sheet and that nothing evaluates as a formula.
6. Phone: open the live URL on a real phone (our checks use emulation only). Try bad ticker, `ZZZZ`, and airplane mode.
7. Decide the dependency option for xlsx and the share-price question (still out of scope) before the demo; be ready to say "no price, no EV, no multiples yet" when asked.
8. Reviewer sign-offs exist for each feature (table above); the demo claims only what passed.
9. Class-honesty: "no AI calls" is true of the product; say that AI agents built it.

## Open questions
- Brief on print: hide or fit (ux-designer)? Debt-vs-cash wording given cash excludes short-term investments (finance-reviewer).
- Compare fiscal-gap threshold of 31 days: accept, or flag any difference?
- Is a Netlify per-IP limit of 30 requests per 60 s enough for 3-ticker compares in a classroom of shared Wi-Fi? (devops and security.)

## Success metrics
- All AC pass with reviewer evidence; v1 tests still green (G1).
- Zero unexplained mismatches on 10 sampled exported cells per ticker (E11).
- Zero horizontal scroll at 390 px across the listed pages (M1).
- Live site loads with no login (G4).
