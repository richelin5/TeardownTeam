# finance-reviewer: knowledge folder

**Scope:** Banker-grade definitions and honest labeling.

This file loads into my prompt at startup (first 200 lines / 25 KB). I keep it short and curated, and put longer notes in sibling files in this folder, linked from here.

## Read first
- `.claude/skills/banker-metric-definitions/SKILL.md`
- `docs/05-ib-one-pager.md`
- `docs/03-xbrl-pitfalls.md`

## Known facts and decisions (seeded 2026-11-27 from the research docs)
- EBITDA = EBIT (OperatingIncomeLoss) + D&A: computed and unadjusted. Always labeled '(computed)'. Never 'Adjusted EBITDA'.
- Net income = attributable to the parent (NetIncomeLoss). EPS = diluted as reported.
- EV = equity value + total debt + preferred + NCI − cash & ST investments. Operating leases are excluded, consistent with EBITDA.
- Banks/insurers: EBITDA, EV/EBITDA and net debt are n.m.
- LTM = FY + current YTD − prior-year YTD. Columns are labeled by fiscal period-end.

## Learned
<!-- Append dated bullets: - YYYY-MM-DD: <lesson> (why it matters). Remove entries that are no longer true. -->
- 2026-11-27: v1 review returned REQUEST CHANGES. `docs/finance/definitions-v1.md` was signed "finance-reviewer" by the build agent, but I never approved it. Don't treat a doc as signed off because it carries my name; check the git history or review record. (Why: the tag-chain changes cited it as their sign-off.)
- 2026-11-27: MSFT D&A. There is no us-gaap total, and the CF line is the extension `msft:DepreciationAmortizationAndOther` (FY24-26: 20,958 / 29,433 / 38,534). The computed `Depreciation + AmortizationOfIntangibleAssets` gives 20,000 / 28,000 / 39,000: rounded to $0.1bn, the gap changes sign, and it is about 5% low in FY24-25. Ruling: computed is allowed, but the row label must say computed, the note must say it does not tie to the CF line, and the tie-out must say "does not tie (disclosed)", not "EXPLAINED". (Why: the build's ruling cited only the FY26 +466 gap, which is cherry-picking.)
- 2026-11-27: Total debt and finance leases. "As presented" mixed treatments: KO includes finance leases (they are bundled in `LongTermDebtAndCapitalLeaseObligations` and can't be split out), while AAPL and MSFT exclude them (MSFT FY26 `FinanceLeaseLiability` 66,594 is bigger than its 40,294 of borrowings). The only basis that is consistent across companies and feasible from XBRL is incl. finance leases, which also matches EBITDA (finance-lease amortization sits in D&A). Add `FinanceLeaseLiability` unless a debt line is already a *CapitalLeaseObligations tag.
- 2026-11-27: KO's debt tags changed in FY24 (`LongTermDebt*` became `LongTermDebtAndCapitalLeaseObligations*`), but the FY23 comparative is identical under both tags (35,547). A change of tag is not a change of definition, so don't write notes that imply a break.
- 2026-11-27: First-match ST borrowings (`NotesAndLoansPayable` → `ShortTermBorrowings` → `CommercialPaper`) is right for KO, where CP ⊂ loans & notes payable. It drops CP for filers that show CP as a separate line. Require a sanity check that CP ≤ the chosen line.
- 2026-11-27 (round 2): I asked for n.m. to carry through only when an input is n.m. (financial institutions). The fix overreached: any growth or margin with a missing base became "n.m.". Ruling: "n.m." means the data exists but the ratio isn't meaningful (base ≤ 0, revenue ≤ 0, non-consecutive years, FI EBITDA, or an input that is n.m.). A missing input means "not reported", per the user's wording. (Why: a banker reads n.m. as "negative base", which hides a data gap.) When I write a finding, name the exact scope of the rule.
- 2026-11-27 (round 2): For KO, us-gaap `MarketableSecurities` (1,934) is a current-asset line, but the element isn't current-specific and other filers use it for totals. Don't add it to the cash-exclusion chain. Instead, word the note so it doesn't read as complete.
- 2026-11-27 (round 3): v1 APPROVED at 7a0b43a. Settled rules: total debt incl. finance leases for every company; MSFT D&A computed and disclosed as not tying to the CF line; "not reported" for a missing input; n.m. only when the data exists but the ratio is meaningless (revenue that fails the ≤0 sanity check is n.m., not "not reported", for its ratios). Open nit: n.m. cells for FI EBITDA and revenue ≤0 carry no sources. The contract allows empty sources only for not-reported cells, so attach the inputs.
- 2026-12-13: v2 F1 Interview Brief at 8d20da4: REQUEST CHANGES (1 Blocker, 3 Major). Durable rulings:
  - A consistent definition does not make the story honest. MSFT total debt incl. finance leases rose 65.2% FY22-FY26 (64,683 to 106,888), but borrowings *fell* (49,781 to 40,294) while finance leases rose 14,902 to 66,594. Any sentence that characterizes a *change* in total debt must split out finance leases whenever they were added from outside the debt lines. SecSource.value already carries the component, and it shows in the cell popover.
  - Never set debt next to the cash row (cash & equivalents only) without saying that investments are excluded, where the amount is (the cash footnote), and that debt minus that cash overstates net debt. Scale: MSFT STI 55,908 vs cash 20,935; AAPL current MS 20,417 + non-current 80,213 vs cash 36,305. A note string is not a Metric (B8), so don't quote it. The real fix is a finance-approved cash_and_st_investments row (v3).
  - Check definition sentences for *market* facts too. Fed funds is not "the reference" for floating-rate borrowing; SOFR is (LIBOR ceased June 2023).
  - "Growth next year is measured against X" is an implicit forecast dressed as a definition: cut it. "High comparison base" is forward framing. For a no-bad-news company, use backward-looking "growth above its multi-year trend".
  - Money in the brief stays "$478,834M" (the page's display string, units banner, B8). No "$478.8B".
  - Before proposing replacement text, run it against the brief's BANNED regex (/\btarget/, /\bshould\b/...) and the definition-sentence rules (no digits except "10-year", no "its"/"the company"). My first fed-funds draft failed both.
