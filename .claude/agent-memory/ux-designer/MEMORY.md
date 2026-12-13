# ux-designer: knowledge folder

**Scope:** Layout, states, accessibility and print.

This file loads into my prompt at startup (first 200 lines / 25 KB). I keep it short and curated, and put longer notes in sibling files in this folder, linked from here.

## Read first
- `docs/05-ib-one-pager.md`
- `.claude/skills/one-pager-layout/SKILL.md`

## Known facts and decisions (seeded 2026-11-27 from the research docs)
- The page must fit one landscape US Letter page. Phone layout stacks sections, and tables scroll inside their containers.
- Banking color code: blue = hard-coded input (e.g. share price), black = calculated.
- Every number needs a source affordance (footnote marker + popover). In print, popovers become numbered endnotes.
- Required states: loading, not found, unsupported filer, partial data, rate-limited.

## Learned
<!-- Append dated bullets: - YYYY-MM-DD: <lesson> (why it matters). Remove entries that are no longer true. -->
- 2026-12-13: Landing F4 review: chips/links render 25-36 px tall (WCAG/PRD M2 wants 44) and focus uses the browser default ring (outline auto 1px); header "Try" chips duplicate landing chips. Check these first on any new page. Eyebrow repeating the brand wastes the top line. Previewing: `node scripts/preview-fixtures.mjs <port>`; Playwright via global require.
