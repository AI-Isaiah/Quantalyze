# Applied migrations: forward corrections register

Opened 2026-12-01 (Phase 248 SQLGATES2, plan 05, requirement SQLG-05).
**This file is a register, not a log.** Each row names one APPLIED migration that carries a
known defect, the later migration that corrects it, and the test that keeps both honest.

## The rule

An applied migration is never edited. Not for a typo, not for a comment-only tidy. Its row is in
the migration ledger on PROD and on shared TEST, and the ledger and the VAC-04 PROD-body gate both
read the file as history. A correction rides a **later** migration, and the correction is recorded
here so a reader who reaches the applied file can find it.

## Why a comment-only edit is not a harmless shortcut (measured 2026-12-01)

The defect that opened this register is PROSE inside an applied migration. The obvious tidy is a
comment-only edit of that file. A CLI plan reading on a local stack (never TEST or PROD; supabase
CLI 2.84.2 installed, CI pins 2.98.2) compared three dry-runs of `supabase db push --include-all
--dry-run` over a scratch copy of the migrations:

| reading | scratch copy | result |
|---|---|---|
| A, control | unchanged | `Remote database is up to date.` |
| B | comment-only edit appended to `20260907130000` | byte-identical to A (`cmp` exit 0) |
| C, positive control | a probe version added | the probe is listed under `Would push these migrations:` |

So the CLI's plan cannot see a comment-only edit: it matches versions, not file contents (the
v2.98.2 source reading agrees: pending migrations are found by version only). That is exactly why
an in-place edit would be dangerous. It would pass every plan-level check while the file and the
ledger quietly disagreed. The pin below is the guard the CLI does not provide.

⛔ **This register lives under `docs/` on purpose.** A file under `supabase/migrations/` is the
apply-test push trigger, and a register must never apply anything.

## The register

The pin test parses this table. Every row needs five cells, and each of the Applied, Corrected in,
Anchor and Pin cells carries its value in backticks.

| Applied migration | Defect | Corrected in | Anchor | Pin |
|---|---|---|---|---|
| `supabase/migrations/20260907130000_ledger_refresh_switch_to_system_flags.sql` | contradictory VAC-04 acknowledgement block (`<measured in plan 06>` placeholders against two earned pragmas) and a one-directional check-6 comment-strip note | `supabase/migrations/20260911130000_ledger_fanout_grantees_and_dormancy.sql` | `TWO CORRECTIONS TO 20260907130000, CARRIED HERE RATHER THAN MADE THERE` | `src/__tests__/applied-migration-forward-corrections.test.ts` |

## How to add a row

1. Ship the correcting migration first. Put a heading comment in it whose text is the Anchor.
2. Add one row above. The Anchor is a line (or the start of one) that appears in the corrector,
   written in the same words; the pin collapses whitespace and strips the leading `--` of each line
   before it looks.
3. The pin test fails if the applied file or the corrector is missing, or if the corrector no longer
   carries the anchor. If the applied file's bytes must be pinned too (as `20260907130000` is),
   add the constant in the pin test and record its sha256 there.

## What this register cannot see

It pins one applied file's bytes (`20260907130000`) and the anchors of its corrector. It does not
pin every applied migration, and a defect nobody registered is not in it.
