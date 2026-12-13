# Interview Brief rules (v2, PRD F1)

**Status: draft for finance-reviewer and qa-tester sign-off.** Drafted by financial-data-engineer on 2026-12-13.
Code: `src/insights/brief.ts` (`buildBrief`). Tests: `tests/unit/brief.test.ts` (goldens for AAPL, MSFT and KO, property checks, edge cases) and `tests/unit/insights.test.ts`.
Acceptance criteria: `docs/product/v2-prd.md`, F1, B1–B11. Metric definitions: `docs/finance/definitions-v1.md`, unchanged by this feature.

## 1. Global rules
| # | Rule | How it is enforced (test) |
|---|---|---|
| G1 | **Pure and deterministic.** `buildBrief(profile)` reads only `table`, `macro` and `company.sic`. No clock, randomness, network, environment, AI, or default-locale formatting. The same Profile gives byte-identical JSON. | `brief determinism`: two clocks, `Math.random` trapped, rows reversed, `generatedAt` changed; the module source is scanned for `Date`, `Math.random`, `fetch(`, `process.env`, `Intl`, `toLocale`. The only formatter (`src/ui/format.ts`) pins `en-US`. |
| G2 | **Fixed slots, in this order:** P1, P2, P3 (kind `point`), Risk (kind `risk`), X1 (kind `rates`). Always 5 items. | `checkBrief` on every brief built in the tests. |
| G3 | **Missing data is stated, never padded.** A slot whose rule lacks an input shows exactly one sentence: "Not enough reported data for this item: needs <metric> for <fiscal label>, which is not reported \| n.m. (not meaningful)." If all 5 slots are insufficient, the UI shows "Not enough reported data for an Interview Brief on this company." once. | B4 tests: latest-year missing, n.m. revenue, one year only, no years, all missing. |
| G4 | **Per-sentence citations.** Each sentence has its own `cites` (metric id + fiscal label + column index, and the profile's own `Metric` object). The UI prints "Based on: <row label>, <fiscal label>" plus that cell's footnote link after each sentence. | `checkBrief`: every cite is the same object as the table/macro cell, is reported or computed, has ≥ 1 source, and every source URL passes `safeUrl`. |
| G5 | **Numbers.** Every number in a fact sentence is the page's display string of a cited cell (`formatLong` "$478,834M", `formatValue` "33.0%", "4.91%"), or a derived figure (G6). A negative ratio may be quoted as its magnitude ("declined 2.8%" for a cell shown as "(2.8%)") only after a direction word (declined, down, fell, lower, contraction). | `checkBrief` tokenizes every sentence (after removing fiscal labels, FRED dates, "N-year"/"53-week" tenors and the stated formula) and matches each token. |
| G6 | **Derived figures** (not on the page) are allowed only from two cited cells, with "(computed: <formula>)" right after the figure. Values are computed at full precision and shown with page rounding (1 decimal). | `checkBrief` recomputes each one and checks its inputs are cited in the same sentence. |
| G7 | **Never characterize "not reported" or n.m.** Such cells are never cited, and no direction or degree word is applied to them. A growth clause whose growth cell is unusable is simply omitted. | B3 sweep: each of 11 input rows set to not-reported, then to n.m., in every year, for AAPL, MSFT and KO. |
| G8 | **Computed stays computed.** EBITDA: "EBITDA (computed: operating income + D&A, unadjusted)". Computed total debt: "total debt (incl. finance leases; computed: sum of the tagged debt and finance lease lines)". A single-fact total debt is not called computed. No fact sentence citing a computed cell uses the word "reported". | Goldens, plus the "reported total debt" test and the `checkBrief` "reported" check. |
| G9 | **Computed D&A caveat (B5).** When the latest year's D&A cell is computed (MSFT: `Depreciation + AmortizationOfIntangibleAssets`), P3 adds: "D&A for <FY> is itself computed (depreciation + amortization of intangibles) because the company does not tag a D&A total; it does not tie to the cash-flow line, and EBITDA inherits the difference." It cites the D&A cell, whose footnote carries the full note. | MSFT golden and the B5 test (AAPL and KO show no caveat). |
| G10 | **Fiscal labels and 53-week years.** Years are always quoted with the full fiscal label ("FY26 (Sep-26)"). A growth rate whose year or prior year is 53 weeks long (from `years[].weeks53`, or the resolver's growth note for the first column) gets "; <FY> is a 53-week year, so growth rates that include it are not like-for-like". A CAGR gets the clause if an endpoint is 53 weeks. R6 is not evaluated on 53-week-affected growth. | AAPL FY22–FY23 and FY23–FY24 slices (real cells). |
| G11 | **Neutral language.** No buy, sell, hold, undervalued, overvalued, will, expect, forecast, likely to, going to, target, recommend, should, predict. No degree adjectives (strong, weak, impressive, healthy, dangerous, attractive, solid). Wording changes only at the documented thresholds (§3). | `brief language` over AAPL, MSFT and KO plus 18 synthetic variants. |
| G12 | **Definition sentences** (kind `definition`) state no fact about the company and quote no number (except the "10-year" tenor). Only the rates angle has them. | `definition sentences` test. |
| G13 | **Thresholds compare the displayed value** (percent or pp rounded to 1 decimal), so the wording never contradicts the number shown. For example, a −0.47 pp move shows as "0.5 pp" and is called a contraction. | AAPL FY22–FY23 slice: "a contraction of 0.5 pp". |

## 2. Slots
| Slot | Rule | Inputs (latest column = L, first column = 0) | Output | Insufficient when |
|---|---|---|---|---|
| P1 "Scale and growth" | S1: "Revenue was {rev L} in {FY L}[, up\|down {growth L} from {FY L−1}][53-week clause]." Growth that displays as 0.0% reads "unchanged (0.0%)". S2 (CAGR): "Revenue rose\|fell from {rev 0} in {FY 0} to {rev L} in {FY L}, a {n}-year CAGR of {x} (computed: (ending revenue / beginning revenue)^(1/n) − 1)." | revenue L; revenue_growth L (optional); revenue 0 and L for the CAGR | 1–2 sentences | revenue L unusable |
| P2 "Operating margin" | "Operating margin (operating income / revenue) was {om L} in {FY L}[ versus {om 0} in {FY 0}, {phrase} (computed: ending margin − beginning margin)]." Phrase: Δ ≥ +0.5 pp "an expansion of Δ"; Δ ≤ −0.5 pp "a contraction of Δ"; Δ shown as 0.0 pp "a change of 0.0 pp"; otherwise "higher\|lower by Δ". | operating_margin L; operating_margin 0 (optional) | 1 sentence | operating_margin L unusable |
| P3 "EBITDA and net income" | S1: "EBITDA (computed: operating income + D&A, unadjusted) was {ebitda L} in {FY L}[, a {ebitda margin L} EBITDA margin]." S2: the G9 caveat when D&A L is computed. S3: "Net income was {ni L} in {FY L}[, a {net margin L} net margin]." | ebitda L; ebitda_margin L, da L, net_income L, net_margin L (optional) | 1–3 sentences | **Financial institution** (SIC 6020–6029 or 63xx, same test as the resolver, kept equal by a unit test) with EBITDA n.m.: "Not enough reported data for this item: EBITDA is not meaningful for financial institutions (n.m.)." (B10). Otherwise when ebitda L is unusable. |
| Risk | The first rule in §3 that fires. If none fires and every rule could be evaluated: R0. If none fires and any rule lacked data: insufficient, listing every missing input. | see §3 | 1–2 sentences | as stated |
| X1 "Rates angle" | §4 | DGS10, FEDFUNDS, total_debt L, cash L | 2–5 sentences | both FRED series unusable |

**CAGR conditions:** at least 3 columns; consecutive fiscal years (`fy` increases by 1 each column); revenue > 0 at both ends; n = fy(L) − fy(0). Computed at full precision.

## 3. Risk rules (evaluated in this order; the first that fires is shown)
| Id | Title | Fires when | Text (template) | Why this order |
|---|---|---|---|---|
| R1 | Risk to probe: revenue decline | revenue_growth L < 0 and not shown as 0.0% | "Revenue declined {abs growth L} in {FY L} from {FY L−1}[53-week clause]." | The top line shrinking is the most material operating fact. |
| R2 | Risk to probe: margin contraction | operating margin L − L−1, shown to 1 decimal, ≤ −0.5 pp | "Operating margin fell from {om L−1} in {FY L−1} to {om L} in {FY L}, a contraction of {Δ} (computed: ending margin − beginning margin)." | Operating profitability next. |
| R3 | Risk to probe: slowing growth | revenue growth L − L−1, shown to 1 decimal, ≤ −0.5 pp | Two columns: "Revenue growth slowed from {g L−1} in {FY L−1} to {g L} in {FY L}." Longer run (each year lower than the one before): "Revenue growth was lower than the year before in every year from {FY s+1} to {FY L}: {g s} in {FY s}, …, and {g L} in {FY L}." [53-week clause] | Operating trend. It ranks above R4 because net income includes below-the-line items (tax, other income). |
| R4 | Risk to probe: net income decline | net_income_growth L < 0 and not shown as 0.0% | "Net income declined {abs} in {FY L} from {FY L−1}[53-week clause]." | Bottom line, after the operating signals. |
| R5 | Risk to probe: rising debt | total debt L / total debt 0 − 1, shown to 1 decimal, ≥ 25%, with debt 0 > 0 | "{Total debt label} rose from {debt 0} at {FY 0} year-end to {debt L} at {FY L} year-end, an increase of {x} (computed: ending / beginning − 1)." Plus, when the cell's note says finance leases were added from outside the debt lines: "The {FY L} figure includes finance lease liabilities that the company presents outside its debt lines (see its source note)." | Balance-sheet change over the window. |
| R6 | Risk to probe: high comparison base | revenue growth L − CAGR, shown to 1 decimal, ≥ 5.0 pp; no 53-week year in growth L or at a CAGR endpoint | "Revenue growth of {g L} in {FY L} compares with a {n}-year revenue CAGR from {FY 0} to {FY L} of {x} (computed: …)." + "Growth in the next fiscal year is measured against {FY L} revenue of {rev L}." | A definitional fact about next year's base, with no prediction. |
| R0 | Risk to probe | No rule fired and every rule had its inputs | "No risk rule fired for {FY L}: revenue did not decline, operating margin did not contract by 0.5 pp or more, revenue growth did not slow by 0.5 pp or more, net income did not decline, total debt did not rise 25% or more over the years shown, and revenue growth was not 5.0 pp or more above its CAGR." (`status: "no-trigger"`) | Honest rather than inventing a risk. |

Thresholds live in `THRESHOLDS` (`src/insights/brief.ts`): margin change 0.5 pp, growth slowdown 0.5 pp, debt rise 25%, above trend 5.0 pp.

Debt with leverage context was **not** made a risk rule. "Debt > cash" would have to use a cash line that excludes investments (see §4). Higher debt alone is covered by R5.

## 4. Rates angle (X1)
1. "The 10-year Treasury yield was {DGS10} as of {observation date} (FRED DGS10)."
2. "The effective federal funds rate averaged {FEDFUNDS} in {Mon-YYYY} (FRED FEDFUNDS, monthly average)." (FEDFUNDS is a monthly average dated the 1st of the month, so the month is quoted, not a day.)
3. "At {FY L} year-end, {total debt label} was {debt L} and cash & cash equivalents were {cash L}; the cash line excludes short-term investments and marketable securities, so the difference between the two is not net debt."
4. Definition (only when DGS10 is present): "In a DCF, the 10-year Treasury yield is the usual proxy for the risk-free rate, so a higher yield means a higher discount rate and a lower present value for the same cash flows, all else equal."
5. Definition (only when FEDFUNDS is present): "Short-term rates such as fed funds are the reference for interest earned on cash and for the cost of floating-rate borrowing."

Degradation: a missing series gets "The {label} (FRED {ID}) is unavailable on this page." (rule-note), and the other series is still quoted. If both are missing, the slot is insufficient. If debt or cash is missing: "The balance-sheet comparison is omitted: {metric} for {FY}, which is not reported." No forecast and no "will", and refinancing is never mentioned (B9).

### Decision for finance-reviewer: debt vs cash (PM gap 5)
**Chosen: state both levels with no over- or under-indebtedness judgment, and say explicitly that the cash line excludes short-term investments and marketable securities and that the difference is not net debt.** Rejected alternative: quoting the excluded amount from the cash cell's note (e.g. AAPL "$20,417M current marketable securities"). Reasons:
- That amount is text inside a note, not a `Metric`. Quoting it would break B8 (every number is the display string of a cited Metric).
- The note quantifies only the *first* matching investment tag ("and any other investment lines on the balance sheet; see filing"). AAPL's non-current marketable securities, for example, are not in it (us-gaap:MarketableSecuritiesNoncurrent = $80,213M at 2026-09-26, 10-K accn 0000320193-26-000026, from the raw companyfacts in `fixtures/sec/raw/`), so "debt minus cash minus that amount" would still not be net debt as defined in `banker-metric-definitions` (cash & **ST investments**).
- A net-debt figure needs a finance-approved `cash_and_st_investments` metric. That is a v3 resolver change (tag chain + sign-off), not a brief rule.

## 5. Number format
The brief uses the page's own display strings: `formatLong` for USD ("$478,834M", the tooltip format of a table cell showing 478,834 under "$ in millions") and `formatValue` for ratios ("33.0%") and FRED rates ("4.91%"). Billions ("$478.8B") are **not** used: they appear nowhere on the page, and B8 requires the exact displayed string of the cited Metric.

## 6. Golden output (fixtures, 2026-11-27 capture)
The golden text for AAPL, MSFT and KO is asserted verbatim in `tests/unit/brief.test.ts` (`GOLDEN`). Rules fired: AAPL R6, MSFT R5, KO R3.

## 7. Open items for reviewers
- Risk order R1 → R6 and the four thresholds are judgment calls (finance-reviewer).
- B11 (print): with the brief on screen, print-to-PDF of AAPL, MSFT and KO measured 3 pages both for the draft and for this version. Hide or fit is the ux-designer's call (CSS is out of this change's scope).
