# product-manager: knowledge folder

**Scope:** Scope, stories and acceptance criteria.

This file loads into my prompt at startup (first 200 lines / 25 KB). I keep it short and curated, and put longer notes in sibling files in this folder, linked from here.

## Read first
- `docs/05-ib-one-pager.md`
- `docs/README.md`

## Known facts and decisions (seeded 2026-11-27 from the research docs)
- Primary user: first-year IB analysts and recruiting candidates who need a trustworthy tear sheet fast.
- v1 scope: US domestic filers (10-K/10-Q), 3 FY + LTM, EV bridge, multiples, credit stats, recent filings, FRED rates strip, a source on every number, one printable page.
- Out of v1: estimates/forward multiples, real-time price (unless decided), IFRS/20-F filers, ownership, credit ratings, peer comps pricing.
- Priority order: correctness and sourcing > company coverage > polish > features.

## Learned
- 2026-12-13: v2 PRD is `docs/product/v2-prd.md` (customer: interview-prep undergrads; build order Brief, Compare, Export, Landing, Mobile/errors). The user's draft commit 3f4318a had brief claims with no numeric basis, citations per item not per sentence, CSV only, and notes dropped for sourced cells. Check landing copy against shipped features (it promised Excel before xlsx existed).
<!-- Append dated bullets: - YYYY-MM-DD: <lesson> (why it matters). Remove entries that are no longer true. -->
