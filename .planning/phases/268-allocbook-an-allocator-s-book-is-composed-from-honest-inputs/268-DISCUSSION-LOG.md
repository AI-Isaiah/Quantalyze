# Phase 268: ALLOCBOOK - Discussion Log

> Audit trail only. Decisions live in 268-CONTEXT.md.

**Date:** 2026-12-07
**Mode:** smart discuss (autonomous); the founder question was asked by the coordinator through AskUserQuestion.

## DEBT-01 path (founder ruling)

| Option | Description | Selected |
|---|---|---|
| Withhold (Recommended) | Keep every row; readers leave pre-fix OKX cash rows out of venue weights and mark a named gap until they age out; a test proves no reader shows them as measured | ✓ |
| Correct | One-off PROD write of total minus same-day OKX derivative unrealized P&L on 199 rows (estimated, no stored cashBal) | |
| Delete | Remove the pre-fix OKX cash rows | |

**Founder's choice:** "Withhold (Recommended)", 2026-12-07.

## Decided autonomously

[auto] [DEBT-08] — Q: "How is an empty-but-present writer basis treated?" → Selected: "As absent: stitched all-empty raises writer_basis_absent_stitched; a non-stitched empty basis raises a named non-blocking flag" (reversible technical — decided autonomously: compose internals plus one payload token not rendered by name)
[auto] [DEBT-08] — Q: "Does read_writer_basis change shape?" → Selected: "Planner's call; test fails first" (reversible technical — decided autonomously: pure function, three call sites)
[auto] [DEBT-09] — Q: "Split or refuse departed and stitch-source keys with holes?" → Selected: "Split departed like counted; refuse stitch-source with holes as key_inputs_mismatch" (reversible technical — decided autonomously: compose internals, no schema)
[auto] [DEBT-13] — Q: "Order of the fallback removal?" → Selected: "One change with the rollback header" (reversible technical — decided autonomously: trigger measured on PROD today)
