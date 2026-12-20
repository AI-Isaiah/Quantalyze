# Phase 287: BOOKBASELINE - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-20
**Phase:** 287-bookbaseline
**Areas discussed:** how the book is populated, which books and screens, when the reading is taken, BASE-03 sources

The phase agent ran smart discuss without asking the founder: the agent brief says a founder question is reported, not asked, and every hard-to-reverse question below is already settled by a binding decision in `REQUIREMENTS.md`.

---

## How the book is populated (BASE-01)

| Option | Description | Selected |
|--------|-------------|----------|
| Add keys through the founder's browser | ROADMAP success criterion 1 as written | |
| Use the keys the PROD books already hold | P-2's 2026-12-20 note ("Run it fully yourself") | ✓ |

**Choice:** settled by P-2's 2026-12-20 note; the ROADMAP sentence is recorded as superseded in CONTEXT and in the ROADMAP.

## Which books and screens

| Option | Description | Selected |
|--------|-------------|----------|
| One book only | the signed-in login's book | |
| Every book from stored data, screens for the signed-in login | six books, screens for [id-17] | ✓ |

**Choice:** every book is measured; the signed-in browser shows one login, so screens are read for that book only.

## When the reading is taken

| Option | Description | Selected |
|--------|-------------|----------|
| At once | mixes the 2026-12-19 compose with the running 2026-12-20 night | |
| After the 2026-12-20 nightly drains | one night, one `computed_at` per book | ✓ |

## BASE-03 sources

| Option | Description | Selected |
|--------|-------------|----------|
| Write credit as zero where nothing nonzero is stored | | |
| Name the source per cell; "not measurable" where no source covers it | broker report Credit Facility line, the stored `equity == balance` days | ✓ |

## Decided autonomously

[auto] [Records] — Q: "Where do raw PROD rows with real ids live?" → Selected: "A capture directory outside the repo; tracked files carry labels only" (reversible technical — decided autonomously: the capture can be re-taken from PROD)
[auto] [Records] — Q: "Which tracked files does the phase write?" → Selected: "287-BASELINE.md and 287-FINDINGS.md beside the normal phase files" (reversible technical — decided autonomously: file names inside the phase directory)
[auto] [Records] — Q: "Who takes the PROD, screen and venue-doc readings?" → Selected: "The phase agent; executors and the verifier compose and check from the capture only" (reversible technical — decided autonomously: a records plan can be re-run)
[auto] [Records] — Q: "How are money figures written?" → Selected: "USD, whole dollars in the table, raw values in the capture" (reversible technical — decided autonomously: presentation only)
[auto] [Records] — Q: "Deribit and Binance?" → Selected: "Deribit recorded, out of scope per P-13; no Binance key on PROD" (reversible technical — decided autonomously: matches P-13)

## Claude's Discretion

None.

## Deferred Ideas

- Reading funding wallets and MT5 `ACCOUNT_CREDIT` into stored data (to 289 BOOKAUM through the findings).
- The 409 check and a new key's overnight arrival (295 COUNTONCE, 298 BOOKUAT).
