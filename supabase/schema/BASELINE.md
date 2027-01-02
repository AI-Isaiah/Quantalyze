# `baseline.sql` — committed full-schema snapshot

**What it is:** a byte-identical `supabase db dump` (schema only, zero data statements)
of the production catalogue. It is the schema source for the VAC-07 local-stack lane,
which cannot use `supabase db reset` because the migration chain does not replay — see
`scripts/local-stack/REPLAY-SPIKE.md` for that measurement.

## ✅ WIRED 2026-09-07 (Phase 164.5, criterion 1) — the lane reads this file

`scripts/local-stack/run.sh` sets
`BASELINE_FILE="${REPO_ROOT}/supabase/schema/baseline.sql"`, and `load_baseline()` feeds
exactly that file to `psql -v ON_ERROR_STOP=1` against the local stack's `DB_URL`. Ask the
lane rather than reading the assignment — that is what the seam is for:

```
bash scripts/local-stack/run.sh --print-baseline-path
# -> <repo>/supabase/schema/baseline.sql
```

`src/__tests__/baseline-wiring-claim.test.ts` pins this in BOTH directions: it resolves
the lane's answer and this document's prose to absolute paths and fails if either moves
without the other. This section exists because that test requires it — while the lane was
unwired the document had to say so, and the moment the repoint landed the test went RED
until this prose matched. The RED was observed, not assumed (`164.5-01-SUMMARY.md`).

**What is NOT claimed here.** Nothing in `.github/workflows/` invokes
`scripts/local-stack/run.sh up`; the boot recorded in `164.5-01-SUMMARY.md` is a dated
developer-box measurement, not a CI-enforced fact. And this wiring is not a staleness
gate — see the UNGATED section below.

### Committing a regenerated dump is a deliberate, reviewed act

**Relocated from `.gitignore` in this same commit** (Phase 164.5 P-05). A lane-local
`baseline.sql` used to be gitignored, with the reasoning carried in a comment above the
ignore line. The ignore line is gone — the lane no longer reads that path — but the
reasoning is the asset, so it lives here now:

> A schema dump can carry a DSN, a host, or a project ref. Committing one is therefore a
> deliberate, reviewed act, never a casual `git add`. Run the secret scan recorded in
> `scripts/local-stack/REPLAY-SPIKE.md` **first**, and treat any hit as **do not commit**
> (threat T-164.3-09).

⚠️ This repository is PUBLIC. The scan command and the five classes it must cover are in
the *Regenerating* section below; keep the prose claim and the grep pattern identical —
SP-M03 records what happens when they drift apart.

## ⭐ 2026-09-23 (Phase 164.4.2 DECISION F) — the lane REPLAYS the migrations this dump does not carry

**What changed.** Until now the lane's currency gate REFUSED to boot whenever a migration had
landed after this dump (Phase 164.4.2 plan 03). That made every migration merge redden every lane
job until the founder re-dumped PRODUCTION, and it left a PR unable to exercise its own migration
on the lane at all. Since plan 06, `scripts/local-stack/run.sh up` loads this file and then
REPLAYS, in filename order, exactly the `supabase/migrations/*.sql` files this dump does not
carry — each applied as authored, one psql call per file, its
`supabase_migrations.schema_migrations` row written only after it applied. The set is **named on
every boot**, the zero case included (`baseline-replay: 0 migration(s) newer than the dump (none)`),
and a migration newer than the dump is now the normal case, not a red.

**Where the carried set comes from.** `supabase/schema/baseline-carried-migrations.txt` — one
basename per line, headed by a `baseline-sha256:` line that must equal this file's sha256. It is
read by `node scripts/check-baseline-currency.mjs --replay-set` (via `run.sh --check-currency`
and `run.sh up`), never inferred from commit dates. The lane REFUSES to boot when the set cannot
be determined: marker absent, unbound (`marker-sha-absent`), bound to another dump
(`marker-sha-mismatch`), empty, malformed, naming a migration this checkout lacks
(`dump-ahead-of-checkout` — bring in the base branch), or an unclassifiable file in
`supabase/migrations/`. A replayed migration that errors is FATAL, and the ephemeral stack is torn
down. Its bootstrap content is the 273 `*.sql` basenames in the tree of merge `2091fea6` — the
merge whose PRODUCTION apply preceded the 2026-09-23 capture.

**What the marker cannot vouch for.** It records the founder's statement of which migrations had
applied to PRODUCTION when the dump was taken. It does **not** re-derive the dump's catalogue, and
nothing checks that the catalogue actually contains every listed migration's effect — that is
still the content gates' question (`baseline-content-drift-check`, function bodies only).

**Why a full list and not a frontier version.** MEASURED at planning time across
`git log --diff-filter=A` of `supabase/migrations/`: **5** timestamp-versioned migrations were
committed AFTER a migration with a higher version already existed (e.g.
`20260513094906_enable_pg_cron.sql` after `20260515210400_commit_scenario_batch_high_hardening.sql`),
and `supabase-migrate.yml` applies with `db push --include-all` precisely to apply such files. A
frontier ("everything up to version V is carried") would classify such a file as carried, never
replay it, and boot green on a schema missing it. A full list cannot make that mistake.

## Provenance

| | |
|---|---|
| Taken | 2027-01-02 |
| Source | production catalogue, read-only `supabase db dump --linked` |
| Supabase CLI | 2.98.2 (the `redump-dump` job, Supabase Migrate run `53318982904`) |
| sha256 | `204d7720a6ab6964b3995525c46d7026a11ed78df5bcbf0f378c677aa488d28d` |
| Shape | 72 tables, 153 policies, 171 function statements (169 distinct names), **0 data statements** |

Secret-scanned before commit with the exact pattern recorded in
`scripts/local-stack/REPLAY-SPIKE.md`: no DSN, no `\connect`, no `ALTER DATABASE`, no JWT,
no project ref. The only matches for the words `SECRET` / `PASSWORD` / `api_key` are inside
documentation comments that already ship publicly in `supabase/migrations/**`, so this file
discloses nothing that the migration history did not already.

### Regenerated 2027-01-02 — automated re-dump after Supabase Migrate run 53318982904

Taken read-only by the `redump-dump` job of Supabase Migrate run `53318982904`, after that run's `apply` job applied merge `868fccad` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224060000_ledger_staleness_covers_stated_days.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2027-01-02 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 153 → 153, function statements 171 → 171, distinct function names 169 → 169 |
| Data statements | 0 → 0 |
| sha256 | `66d965b4…` → `204d7720…` |
| Currency gate | `baseline-currency: carried=395 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 171 — MATCH 168, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2027-01-01 — automated re-dump after Supabase Migrate run 53108324120

Taken read-only by the `redump-dump` job of Supabase Migrate run `53108324120`, after that run's `apply` job applied merge `59b0a961` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224059200_deletion_request_insert_columns.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2027-01-01 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 153 → 153, function statements 171 → 171, distinct function names 169 → 169 |
| Data statements | 0 → 0 |
| sha256 | `927b8303…` → `66d965b4…` |
| Currency gate | `baseline-currency: carried=394 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 171 — MATCH 168, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2027-01-01 — carried-migrations marker advanced for a data-only migration, dump byte-equal (Supabase Migrate run 53100107712)

The dump taken read-only by the `redump-dump` job of Supabase Migrate run `53100107712`, after that run's `apply` job applied merge `e02d1421` to PRODUCTION, is byte-equal to the committed `baseline.sql` (sha256 `927b8303…`, unchanged). Only the carried-migrations marker moved, and the `## Provenance` capture rows above are unchanged.

**Which migrations the marker now carries** — from the marker diff:

- `20261224059000_drop_bybit_funding_rows_stored_as_fills.sql`

**MEASURED:**

- Currency gate: `baseline-currency: carried=393 replay=0 marker-sha=match defects=0`
- Body drift: `baseline-content-drift: functions compared 171 — MATCH 168, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0`

### Regenerated 2027-01-01 — automated re-dump after Supabase Migrate run 53094568272

Taken read-only by the `redump-dump` job of Supabase Migrate run `53094568272`, after that run's `apply` job applied merge `bae90d22` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224058900_drop_erased_strategy_write.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2027-01-01 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 153 → 153, function statements 170 → 171, distinct function names 168 → 169 |
| Data statements | 0 → 0 |
| sha256 | `851e37c7…` → `927b8303…` |
| Currency gate | `baseline-currency: carried=392 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 171 — MATCH 168, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-31 — automated re-dump after Supabase Migrate run 53015284151

Taken read-only by the `redump-dump` job of Supabase Migrate run `53015284151`, after that run's `apply` job applied merge `aff7e6ef` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224058800_clear_erased_log_details.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-31 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 153 → 153, function statements 169 → 170, distinct function names 167 → 168 |
| Data statements | 0 → 0 |
| sha256 | `b98ed1d1…` → `851e37c7…` |
| Currency gate | `baseline-currency: carried=391 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 170 — MATCH 167, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-31 — automated re-dump after Supabase Migrate run 53011367969

Taken read-only by the `redump-dump` job of Supabase Migrate run `53011367969`, after that run's `apply` job applied merge `cc3bbf66` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224058000_sanitize_user_erases_identity_and_text.sql`
- `20261224058600_empty_unused_stored_login.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-31 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 153 → 153, function statements 169 → 169, distinct function names 167 → 167 |
| Data statements | 0 → 0 |
| sha256 | `2ff4fd5d…` → `b98ed1d1…` |
| Currency gate | `baseline-currency: carried=390 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 169 — MATCH 166, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-31 — automated re-dump after Supabase Migrate run 52975779796

Taken read-only by the `redump-dump` job of Supabase Migrate run `52975779796`, after that run's `apply` job applied merge `3cef8b0a` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224057500_old_composite_failure_superseded.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-31 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 153 → 153, function statements 169 → 169, distinct function names 167 → 167 |
| Data statements | 0 → 0 |
| sha256 | `ed85b0fb…` → `2ff4fd5d…` |
| Currency gate | `baseline-currency: carried=388 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 169 — MATCH 166, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-24 — automated re-dump after Supabase Migrate run 51554192467

Taken read-only by the `redump-dump` job of Supabase Migrate run `51554192467`, after that run's `apply` job applied merge `badb63c3` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224057100_intro_request_columns.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-24 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 153 → 153, function statements 169 → 169, distinct function names 167 → 167 |
| Data statements | 0 → 0 |
| sha256 | `f46d7e99…` → `ed85b0fb…` |
| Currency gate | `baseline-currency: carried=387 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 169 — MATCH 166, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-24 — automated re-dump after Supabase Migrate run 51544594887

Taken read-only by the `redump-dump` job of Supabase Migrate run `51544594887`, after that run's `apply` job applied merge `649571f9` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224056900_intro_request_reads.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-24 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 153 → 153, function statements 169 → 169, distinct function names 167 → 167 |
| Data statements | 0 → 0 |
| sha256 | `562ae57d…` → `f46d7e99…` |
| Currency gate | `baseline-currency: carried=386 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 169 — MATCH 166, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-24 — automated re-dump after Supabase Migrate run 51534046399

Taken read-only by the `redump-dump` job of Supabase Migrate run `51534046399`, after that run's `apply` job applied merge `42f9e10c` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224056800_upload_keeps_its_label.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-24 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 153 → 153, function statements 168 → 169, distinct function names 166 → 167 |
| Data statements | 0 → 0 |
| sha256 | `f6b4582f…` → `562ae57d…` |
| Currency gate | `baseline-currency: carried=385 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 169 — MATCH 166, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-24 — automated re-dump after Supabase Migrate run 51529597392

Taken read-only by the `redump-dump` job of Supabase Migrate run `51529597392`, after that run's `apply` job applied merge `7cd9adc4` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224056700_internal_columns_and_unused_rules.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-24 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 155 → 153, function statements 168 → 168, distinct function names 166 → 166 |
| Data statements | 0 → 0 |
| sha256 | `d42a10b6…` → `f6b4582f…` |
| Currency gate | `baseline-currency: carried=384 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 168 — MATCH 165, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-24 — automated re-dump after Supabase Migrate run 51522837386

Taken read-only by the `redump-dump` job of Supabase Migrate run `51522837386`, after that run's `apply` job applied merge `680d9a23` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224056600_intro_requests_written_by_the_server.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-24 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 155, function statements 168 → 168, distinct function names 166 → 166 |
| Data statements | 0 → 0 |
| sha256 | `f9a78971…` → `d42a10b6…` |
| Currency gate | `baseline-currency: carried=383 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 168 — MATCH 165, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-24 — automated re-dump after Supabase Migrate run 51511854505

Taken read-only by the `redump-dump` job of Supabase Migrate run `51511854505`, after that run's `apply` job applied merge `4dfb11e7` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224056500_outcome_batch_rescores_and_fills_windows.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-24 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 168 → 168, distinct function names 166 → 166 |
| Data statements | 0 → 0 |
| sha256 | `1680493f…` → `f9a78971…` |
| Currency gate | `baseline-currency: carried=382 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 168 — MATCH 165, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-24 — automated re-dump after Supabase Migrate run 51503584832

Taken read-only by the `redump-dump` job of Supabase Migrate run `51503584832`, after that run's `apply` job applied merge `e5bac138` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224056200_blocked_draft_does_not_stop_the_sweep.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-24 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 168 → 168, distinct function names 166 → 166 |
| Data statements | 0 → 0 |
| sha256 | `06fe164e…` → `1680493f…` |
| Currency gate | `baseline-currency: carried=381 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 168 — MATCH 165, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-24 — automated re-dump after Supabase Migrate run 51497221696

Taken read-only by the `redump-dump` job of Supabase Migrate run `51497221696`, after that run's `apply` job applied merge `68fd35fc` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224056040_approval_names_the_review_it_saw.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-24 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 167 → 168, distinct function names 165 → 166 |
| Data statements | 0 → 0 |
| sha256 | `205004ed…` → `06fe164e…` |
| Currency gate | `baseline-currency: carried=380 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 168 — MATCH 165, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-23 — automated re-dump after Supabase Migrate run 51359932863

Taken read-only by the `redump-dump` job of Supabase Migrate run `51359932863`, after that run's `apply` job applied merge `26192e26` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224056010_reviewed_strategy_columns_locked.sql`
- `20261224056020_approval_before_strategy_and_share.sql`
- `20261224056030_no_client_upload_to_storage.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-23 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 165 → 167, distinct function names 163 → 165 |
| Data statements | 0 → 0 |
| sha256 | `c128b492…` → `205004ed…` |
| Currency gate | `baseline-currency: carried=379 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 167 — MATCH 164, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-23 — automated re-dump after Supabase Migrate run 51340802124

Taken read-only by the `redump-dump` job of Supabase Migrate run `51340802124`, after that run's `apply` job applied merge `6e8fb817` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224056000_bridge_outcomes_stay_valid_and_owned.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-23 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 165 → 165, distinct function names 163 → 163 |
| Data statements | 0 → 0 |
| sha256 | `ee4d5008…` → `c128b492…` |
| Currency gate | `baseline-currency: carried=376 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 165 — MATCH 162, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-23 — automated re-dump after Supabase Migrate run 51316513648

Taken read-only by the `redump-dump` job of Supabase Migrate run `51316513648`, after that run's `apply` job applied merge `001cfa60` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261224052000_cron_sweep_locks_key_first.sql`
- `20261224055000_draft_sweep_spares_submitted_and_older_key.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-23 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 164 → 165, distinct function names 162 → 163 |
| Data statements | 0 → 0 |
| sha256 | `819de9a4…` → `ee4d5008…` |
| Currency gate | `baseline-currency: carried=375 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 165 — MATCH 162, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-23 — automated re-dump after Supabase Migrate run 51311868847

Taken read-only by the `redump-dump` job of Supabase Migrate run `51311868847`, after that run's `apply` job applied merge `bd62eb52` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261223050000_founder_intro_names_its_kind.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-23 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 164 → 164, distinct function names 162 → 162 |
| Data statements | 0 → 0 |
| sha256 | `dcea6606…` → `819de9a4…` |
| Currency gate | `baseline-currency: carried=373 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 164 — MATCH 161, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-23 — automated re-dump after Supabase Migrate run 51279236300

Taken read-only by the `redump-dump` job of Supabase Migrate run `51279236300`, after that run's `apply` job applied merge `9a0ca10e` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261223030000_profiles_and_strategy_references.sql`
- `20261223040000_clear_stored_credential_copies.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-23 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 161 → 164, distinct function names 159 → 162 |
| Data statements | 0 → 0 |
| sha256 | `3e0c9a80…` → `dcea6606…` |
| Currency gate | `baseline-currency: carried=372 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 164 — MATCH 161, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-23 — carried-migrations marker advanced for a data-only migration, dump byte-equal (Supabase Migrate run 51267467701)

The dump taken read-only by the `redump-dump` job of Supabase Migrate run `51267467701`, after that run's `apply` job applied merge `e56e4c31` to PRODUCTION, is byte-equal to the committed `baseline.sql` (sha256 `3e0c9a80…`, unchanged). Only the carried-migrations marker moved, and the `## Provenance` capture rows above are unchanged.

**Which migrations the marker now carries** — from the marker diff:

- `20261223020000_copy_sparse_twin_days.sql`

**MEASURED:**

- Currency gate: `baseline-currency: carried=370 replay=0 marker-sha=match defects=0`
- Body drift: `baseline-content-drift: functions compared 161 — MATCH 158, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0`

### Regenerated 2026-12-23 — automated re-dump after Supabase Migrate run 51256656113

Taken read-only by the `redump-dump` job of Supabase Migrate run `51256656113`, after that run's `apply` job applied merge `13e66639` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261223010000_tighten_direct_database_access.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-23 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 161 → 161, distinct function names 159 → 159 |
| Data statements | 0 → 0 |
| sha256 | `748929da…` → `3e0c9a80…` |
| Currency gate | `baseline-currency: carried=369 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 161 — MATCH 158, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-22 — automated re-dump after Supabase Migrate run 51186297921

Taken read-only by the `redump-dump` job of Supabase Migrate run `51186297921`, after that run's `apply` job applied merge `6a772e2c` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261222230000_sanitize_user_erases_derived_book.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-22 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 160 → 161, distinct function names 158 → 159 |
| Data statements | 0 → 0 |
| sha256 | `9d9d57e3…` → `748929da…` |
| Currency gate | `baseline-currency: carried=368 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 161 — MATCH 158, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-22 — automated re-dump after Supabase Migrate run 51113095198

Taken read-only by the `redump-dump` job of Supabase Migrate run `51113095198`, after that run's `apply` job applied merge `8ed26bc3` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261222180000_ops_staleness_recovery_repost.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-22 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 160 → 160, distinct function names 158 → 158 |
| Data statements | 0 → 0 |
| sha256 | `b89d9e29…` → `9d9d57e3…` |
| Currency gate | `baseline-currency: carried=367 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 160 — MATCH 157, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-22 — automated re-dump after Supabase Migrate run 51051781456

Taken read-only by the `redump-dump` job of Supabase Migrate run `51051781456`, after that run's `apply` job applied merge `0e921706` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261222010000_draft_sweep_keeps_key_with_holdings.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-22 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 160 → 160, distinct function names 158 → 158 |
| Data statements | 0 → 0 |
| sha256 | `f6fe9613…` → `b89d9e29…` |
| Currency gate | `baseline-currency: carried=366 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 160 — MATCH 157, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-21 — automated re-dump after Supabase Migrate run 50860657535

Taken read-only by the `redump-dump` job of Supabase Migrate run `50860657535`, after that run's `apply` job applied merge `65c49ca2` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261221120000_key_lifecycle_tombstone.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-21 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 155 → 160, distinct function names 153 → 158 |
| Data statements | 0 → 0 |
| sha256 | `d5895ee3…` → `f6fe9613…` |
| Currency gate | `baseline-currency: carried=365 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 160 — MATCH 157, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-20 — automated re-dump after Supabase Migrate run 50647184332

Taken read-only by the `redump-dump` job of Supabase Migrate run `50647184332`, after that run's `apply` job applied merge `6623ed96` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261220150000_authenticated_dollar_columns_revoke.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-20 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 155 → 155, distinct function names 153 → 153 |
| Data statements | 0 → 0 |
| sha256 | `055ff53c…` → `d5895ee3…` |
| Currency gate | `baseline-currency: carried=364 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 155 — MATCH 152, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-20 — automated re-dump after Supabase Migrate run 50603754636

Taken read-only by the `redump-dump` job of Supabase Migrate run `50603754636`, after that run's `apply` job applied merge `2b326b45` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261220120000_read_strategy_dollar_figures.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-20 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 154 → 155, distinct function names 152 → 153 |
| Data statements | 0 → 0 |
| sha256 | `c5791021…` → `055ff53c…` |
| Currency gate | `baseline-currency: carried=363 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 155 — MATCH 152, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-14 — automated re-dump after Supabase Migrate run 49382956260

Taken read-only by the `redump-dump` job of Supabase Migrate run `49382956260`, after that run's `apply` job applied merge `79370abf` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261211120000_anon_dollar_columns_revoke.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-14 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 154 → 154, distinct function names 152 → 152 |
| Data statements | 0 → 0 |
| sha256 | `216e25eb…` → `c5791021…` |
| Currency gate | `baseline-currency: carried=362 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 154 — MATCH 151, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-14 — automated re-dump after Supabase Migrate run 49294949916

Taken read-only by the `redump-dump` job of Supabase Migrate run `49294949916`, after that run's `apply` job applied merge `82a55345` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261210120000_clear_compute_job_seed_hold.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-14 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 72, policies 156 → 156, function statements 153 → 154, distinct function names 151 → 152 |
| Data statements | 0 → 0 |
| sha256 | `e245bf8b…` → `216e25eb…` |
| Currency gate | `baseline-currency: carried=361 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 154 — MATCH 151, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-10 — automated re-dump after Supabase Migrate run 48641159904

Taken read-only by the `redump-dump` job of Supabase Migrate run `48641159904`, after that run's `apply` job applied merge `449795d0` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261209150000_refresh_snapshot.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-10 |
| Supabase CLI | 2.98.2 |
| Shape | tables 71 → 72, policies 155 → 156, function statements 151 → 153, distinct function names 149 → 151 |
| Data statements | 0 → 0 |
| sha256 | `3a309e7c…` → `e245bf8b…` |
| Currency gate | `baseline-currency: carried=360 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 153 — MATCH 150, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-09 — automated re-dump after Supabase Migrate run 48358223850

Taken read-only by the `redump-dump` job of Supabase Migrate run `48358223850`, after that run's `apply` job applied merge `17ed3485` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261207120000_prod_prober_dispatch.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-09 |
| Supabase CLI | 2.98.2 |
| Shape | tables 71 → 71, policies 155 → 155, function statements 150 → 151, distinct function names 148 → 149 |
| Data statements | 0 → 0 |
| sha256 | `49fe8ee1…` → `3a309e7c…` |
| Currency gate | `baseline-currency: carried=359 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 151 — MATCH 148, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-06 — automated re-dump after Supabase Migrate run 47660733857

Taken read-only by the `redump-dump` job of Supabase Migrate run `47660733857`, after that run's `apply` job applied merge `364abae4` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261206120000_api_keys_venue_server_normal_form.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-06 |
| Supabase CLI | 2.98.2 |
| Shape | tables 71 → 71, policies 155 → 155, function statements 150 → 150, distinct function names 148 → 148 |
| Data statements | 0 → 0 |
| sha256 | `aea62e6c…` → `49fe8ee1…` |
| Currency gate | `baseline-currency: carried=358 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 150 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-06 — automated re-dump after Supabase Migrate run 47648796749

Taken read-only by the `redump-dump` job of Supabase Migrate run `47648796749`, after that run's `apply` job applied merge `7b26ee80` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261206103400_ledger_fanout_key_ahead_releases_cap.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-06 |
| Supabase CLI | 2.98.2 |
| Shape | tables 71 → 71, policies 155 → 155, function statements 150 → 150, distinct function names 148 → 148 |
| Data statements | 0 → 0 |
| sha256 | `bd3b7e7e…` → `aea62e6c…` |
| Currency gate | `baseline-currency: carried=357 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 150 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-05 — automated re-dump after Supabase Migrate run 47567289664

Taken read-only by the `redump-dump` job of Supabase Migrate run `47567289664`, after that run's `apply` job applied merge `d96d1566` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261202160000_ops_staleness_delivery_and_episodes.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-05 |
| Supabase CLI | 2.98.2 |
| Shape | tables 71 → 71, policies 155 → 155, function statements 150 → 150, distinct function names 148 → 148 |
| Data statements | 0 → 0 |
| sha256 | `606d5a56…` → `bd3b7e7e…` |
| Currency gate | `baseline-currency: carried=356 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 150 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-12-01 — automated re-dump after Supabase Migrate run 46676075136

Taken read-only by the `redump-dump` job of Supabase Migrate run `46676075136`, after that run's `apply` job applied merge `dc3d3dd7` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261129090000_okx_legacy_fill_quantity.sql`
- `20261201090000_okx_legacy_fill_fee_sign.sql`
- `20261201150000_sanitize_user_finite_ban.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-12-01 |
| Supabase CLI | 2.98.2 |
| Shape | tables 71 → 71, policies 155 → 155, function statements 150 → 150, distinct function names 148 → 148 |
| Data statements | 0 → 0 |
| sha256 | `0483fe17…` → `606d5a56…` |
| Currency gate | `baseline-currency: carried=355 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 150 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-28 — automated re-dump after Supabase Migrate run 46194005679

Taken read-only by the `redump-dump` job of Supabase Migrate run `46194005679`, after that run's `apply` job applied merge `07fd2c9c` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261128210000_deadleftovers_drop.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-28 |
| Supabase CLI | 2.98.2 |
| Shape | tables 73 → 71, policies 155 → 155, function statements 152 → 150, distinct function names 150 → 148 |
| Data statements | 0 → 0 |
| sha256 | `4e373545…` → `0483fe17…` |
| Currency gate | `baseline-currency: carried=352 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 150 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-28 — automated re-dump after Supabase Migrate run 46155170495

Taken read-only by the `redump-dump` job of Supabase Migrate run `46155170495`, after that run's `apply` job applied merge `9a6e3039` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261128120000_compute_job_seed_hold.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-28 |
| Supabase CLI | 2.98.2 |
| Shape | tables 73 → 73, policies 155 → 155, function statements 151 → 152, distinct function names 149 → 150 |
| Data statements | 0 → 0 |
| sha256 | `150e7162…` → `4e373545…` |
| Currency gate | `baseline-currency: carried=351 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 152 — MATCH 149, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-28 — automated re-dump after Supabase Migrate run 46136704462

Taken read-only by the `redump-dump` job of Supabase Migrate run `46136704462`, after that run's `apply` job applied merge `416a2efb` to PRODUCTION, and composed and pushed straight to `main` by the `redump-push` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261127220100_api_keys_insert_fence.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-28 |
| Supabase CLI | 2.98.2 |
| Shape | tables 73 → 73, policies 155 → 155, function statements 150 → 151, distinct function names 148 → 149 |
| Data statements | 0 → 0 |
| sha256 | `89693c20…` → `150e7162…` |
| Currency gate | `baseline-currency: carried=350 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 151 — MATCH 148, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-27 — automated re-dump after Supabase Migrate run 46068622836

Taken read-only by the `redump-dump` job of Supabase Migrate run `46068622836`, after that run's `apply` job applied merge `9c5c414b` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261127220000_strategy_analytics_anon_column_revoke.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-27 |
| Supabase CLI | 2.98.2 |
| Shape | tables 73 → 73, policies 155 → 155, function statements 150 → 150, distinct function names 148 → 148 |
| Data statements | 0 → 0 |
| sha256 | `ab1b1720…` → `89693c20…` |
| Currency gate | `baseline-currency: carried=349 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 150 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-27 — automated re-dump after Supabase Migrate run 46057037202

Taken read-only by the `redump-dump` job of Supabase Migrate run `46057037202`, after that run's `apply` job applied merge `588d8869` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261127200000_strategy_analytics_unit_segments.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-27 |
| Supabase CLI | 2.98.2 |
| Shape | tables 73 → 73, policies 155 → 155, function statements 150 → 150, distinct function names 148 → 148 |
| Data statements | 0 → 0 |
| sha256 | `d2beb328…` → `ab1b1720…` |
| Currency gate | `baseline-currency: carried=348 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 150 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-27 — automated re-dump after Supabase Migrate run 46036945243

Taken read-only by the `redump-dump` job of Supabase Migrate run `46036945243`, after that run's `apply` job applied merge `1863fe80` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261127130000_cron_destinations_exact.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-27 |
| Supabase CLI | 2.98.2 |
| Shape | tables 73 → 73, policies 155 → 155, function statements 150 → 150, distinct function names 148 → 148 |
| Data statements | 0 → 0 |
| sha256 | `b45cb90a…` → `d2beb328…` |
| Currency gate | `baseline-currency: carried=347 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 150 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-27 — automated re-dump after Supabase Migrate run 46028836679

Taken read-only by the `redump-dump` job of Supabase Migrate run `46028836679`, after that run's `apply` job applied merge `8e8c0753` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261127120000_client_role_statement_timeout_pin.sql`
- `20261127120100_insert_api_key_rpc_and_user_id_immutable.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-27 |
| Supabase CLI | 2.98.2 |
| Shape | tables 73 → 73, policies 155 → 155, function statements 148 → 150, distinct function names 146 → 148 |
| Data statements | 0 → 0 |
| sha256 | `24ba8a9b…` → `b45cb90a…` |
| Currency gate | `baseline-currency: carried=346 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 150 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-26 — automated re-dump after Supabase Migrate run 45885399093

Taken read-only by the `redump-dump` job of Supabase Migrate run `45885399093`, after that run's `apply` job applied merge `eedbc243` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261126180000_poll_positions_cohort_ccxt_venues.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-26 |
| Supabase CLI | 2.98.2 |
| Shape | tables 73 → 73, policies 155 → 155, function statements 148 → 148, distinct function names 146 → 146 |
| Data statements | 0 → 0 |
| sha256 | `0e814551…` → `24ba8a9b…` |
| Currency gate | `baseline-currency: carried=344 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 148 — MATCH 145, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-26 — automated re-dump after Supabase Migrate run 45824919779

Taken read-only by the `redump-dump` job of Supabase Migrate run `45824919779`, after that run's `apply` job applied merge `734e51f5` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261126140500_api_keys_venue_server_index.sql`
- `20261126150000_strategy_fills_reread_bound.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-26 |
| Supabase CLI | 2.98.2 |
| Shape | tables 72 → 73, policies 154 → 155, function statements 147 → 148, distinct function names 145 → 146 |
| Data statements | 0 → 0 |
| sha256 | `b4f15e84…` → `0e814551…` |
| Currency gate | `baseline-currency: carried=343 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 148 — MATCH 145, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-26 — automated re-dump after Supabase Migrate run 45807605366

Taken read-only by the `redump-dump` job of Supabase Migrate run `45807605366`, after that run's `apply` job applied merge `9c26bf3f` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261126140000_mt5_terminal_lease.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-26 |
| Supabase CLI | 2.98.2 |
| Shape | tables 71 → 72, policies 154 → 154, function statements 144 → 147, distinct function names 142 → 145 |
| Data statements | 0 → 0 |
| sha256 | `25b2314d…` → `b4f15e84…` |
| Currency gate | `baseline-currency: carried=341 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 147 — MATCH 144, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-26 — automated re-dump after Supabase Migrate run 45800983848

Taken read-only by the `redump-dump` job of Supabase Migrate run `45800983848`, after that run's `apply` job applied merge `f34c9cac` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261126130000_strategy_analytics_computed_at_nullable.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-26 |
| Supabase CLI | 2.98.2 |
| Shape | tables 71 → 71, policies 154 → 154, function statements 144 → 144, distinct function names 142 → 142 |
| Data statements | 0 → 0 |
| sha256 | `e2976d39…` → `25b2314d…` |
| Currency gate | `baseline-currency: carried=340 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 144 — MATCH 141, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-25 — automated re-dump after Supabase Migrate run 45709237626

Taken read-only by the `redump-dump` job of Supabase Migrate run `45709237626`, after that run's `apply` job applied merge `7b31cdc4` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261125212222_computation_error_copy_contact_form.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-25 |
| Supabase CLI | 2.98.2 |
| Shape | tables 71 → 71, policies 154 → 154, function statements 144 → 144, distinct function names 142 → 142 |
| Data statements | 0 → 0 |
| sha256 | `60db287a…` → `e2976d39…` |
| Currency gate | `baseline-currency: carried=339 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 144 — MATCH 141, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-25 — automated re-dump after Supabase Migrate run 45678391811

Taken read-only by the `redump-dump` job of Supabase Migrate run `45678391811`, after that run's `apply` job applied merge `2636fb1e` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261125151936_commit_scenario_batch_venue_server_identity.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-25 |
| Supabase CLI | 2.98.2 |
| Shape | tables 71 → 71, policies 154 → 154, function statements 144 → 144, distinct function names 142 → 142 |
| Data statements | 0 → 0 |
| sha256 | `3629afc7…` → `60db287a…` |
| Currency gate | `baseline-currency: carried=338 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 144 — MATCH 141, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-25 — automated re-dump after Supabase Migrate run 45654413951

Taken read-only by the `redump-dump` job of Supabase Migrate run `45654413951`, after that run's `apply` job applied merge `205653b0` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261125132334_api_keys_venue_server_owner_read.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-25 |
| Supabase CLI | 2.98.2 |
| Shape | tables 71 → 71, policies 154 → 154, function statements 144 → 144, distinct function names 142 → 142 |
| Data statements | 0 → 0 |
| sha256 | `98821446…` → `3629afc7…` |
| Currency gate | `baseline-currency: carried=337 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 144 — MATCH 141, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-24 — automated re-dump after Supabase Migrate run 45429669614

Taken read-only by the `redump-dump` job of Supabase Migrate run `45429669614`, after that run's `apply` job applied merge `d04ef47c` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261124120000_jobledger_attempt_failures.sql`
- `20261124120100_jobledger_reset_ledger_and_bridge.sql`
- `20261124120200_compute_job_claim_renewal.sql`
- `20261124120300_reconcile_readmit_exhaustions.sql`
- `20261124120400_first_hop_enqueue_sweep.sql`
- `20261124120500_poll_positions_cohort.sql`
- `20261124120600_orphan_reaped_attempt_record.sql`
- `20261124120700_sanitize_user_attempt_failures.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-24 |
| Supabase CLI | 2.98.2 |
| Shape | tables 68 → 71, policies 154 → 154, function statements 139 → 144, distinct function names 137 → 142 |
| Data statements | 0 → 0 |
| sha256 | `e5d41466…` → `98821446…` |
| Currency gate | `baseline-currency: carried=336 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 144 — MATCH 141, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-23 — automated re-dump after Supabase Migrate run 45280186079

Taken read-only by the `redump-dump` job of Supabase Migrate run `45280186079`, after that run's `apply` job applied merge `3cc96839` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261123180000_api_keys_venue_server.sql`
- `20261123180100_swap_account_slot.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-23 |
| Supabase CLI | 2.98.2 |
| Shape | tables 68 → 68, policies 154 → 154, function statements 138 → 139, distinct function names 136 → 137 |
| Data statements | 0 → 0 |
| sha256 | `5a096883…` → `e5d41466…` |
| Currency gate | `baseline-currency: carried=328 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 139 — MATCH 136, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-20 — automated re-dump after Supabase Migrate run 44790317370

Taken read-only by the `redump-dump` job of Supabase Migrate run `44790317370`, after that run's `apply` job applied merge `b87eb7c0` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261120120000_auth_user_has_password.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-20 |
| Supabase CLI | 2.98.2 |
| Shape | tables 68 → 68, policies 154 → 154, function statements 137 → 138, distinct function names 135 → 136 |
| Data statements | 0 → 0 |
| sha256 | `0558f094…` → `5a096883…` |
| Currency gate | `baseline-currency: carried=326 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 138 — MATCH 135, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-20 — automated re-dump after Supabase Migrate run 44725236453

Taken read-only by the `redump-dump` job of Supabase Migrate run `44725236453`, after that run's `apply` job applied merge `d4f93d47` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261119120000_sync_profile_email_from_auth.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-20 |
| Supabase CLI | 2.98.2 |
| Shape | tables 68 → 68, policies 154 → 154, function statements 136 → 137, distinct function names 134 → 135 |
| Data statements | 0 → 0 |
| sha256 | `0a1a7771…` → `0558f094…` |
| Currency gate | `baseline-currency: carried=325 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 137 — MATCH 134, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-17 — automated re-dump after Supabase Migrate run 44111377237

Taken read-only by the `redump-dump` job of Supabase Migrate run `44111377237`, after that run's `apply` job applied merge `357232af` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261117120000_mt5_server_clock_readings.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-17 |
| Supabase CLI | 2.98.2 |
| Shape | tables 67 → 68, policies 154 → 154, function statements 135 → 136, distinct function names 133 → 134 |
| Data statements | 0 → 0 |
| sha256 | `e8a2f5e3…` → `0a1a7771…` |
| Currency gate | `baseline-currency: carried=324 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 136 — MATCH 133, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-14 — automated re-dump after Supabase Migrate run 43651289345

Taken read-only by the `redump-dump` job of Supabase Migrate run `43651289345`, after that run's `apply` job applied merge `2d1020dd` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261114151700_ledger_staleness_closed_composites.sql`
- `20261114152300_ledger_fanout_no_advance_weekly_cap.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-14 |
| Supabase CLI | 2.98.2 |
| Shape | tables 67 → 67, policies 154 → 154, function statements 135 → 135, distinct function names 133 → 133 |
| Data statements | 0 → 0 |
| sha256 | `559fe7c0…` → `e8a2f5e3…` |
| Currency gate | `baseline-currency: carried=323 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 135 — MATCH 132, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-14 — automated re-dump after Supabase Migrate run 43594887781

Taken read-only by the `redump-dump` job of Supabase Migrate run `43594887781`, after that run's `apply` job applied merge `aabe7427` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261114120000_get_published_trade_venues_open_windows.sql`
- `20261114130000_enqueue_dedup_record_retract.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-14 |
| Supabase CLI | 2.98.2 |
| Shape | tables 66 → 67, policies 153 → 154, function statements 134 → 135, distinct function names 132 → 133 |
| Data statements | 0 → 0 |
| sha256 | `10799455…` → `559fe7c0…` |
| Currency gate | `baseline-currency: carried=321 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 135 — MATCH 132, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-10 — automated re-dump after Supabase Migrate run 42902366311

Taken read-only by the `redump-dump` job of Supabase Migrate run `42902366311`, after that run's `apply` job applied merge `2516d8b1` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261110150000_intro_path_authz_hardening.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-10 |
| Supabase CLI | 2.98.2 |
| Shape | tables 66 → 66, policies 153 → 153, function statements 134 → 134, distinct function names 132 → 132 |
| Data statements | 0 → 0 |
| sha256 | `7568d083…` → `10799455…` |
| Currency gate | `baseline-currency: carried=319 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 134 — MATCH 131, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-10 — automated re-dump after Supabase Migrate run 42853884383

Taken read-only by the `redump-dump` job of Supabase Migrate run `42853884383`, after that run's `apply` job applied merge `1f3256f3` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261110120000_get_verified_cohort_rank_unreadable_dates.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-10 |
| Supabase CLI | 2.98.2 |
| Shape | tables 66 → 66, policies 153 → 153, function statements 134 → 134, distinct function names 132 → 132 |
| Data statements | 0 → 0 |
| sha256 | `00ff175d…` → `7568d083…` |
| Currency gate | `baseline-currency: carried=318 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 134 — MATCH 131, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-08 — automated re-dump after Supabase Migrate run 42479251239

Taken read-only by the `redump-dump` job of Supabase Migrate run `42479251239`, after that run's `apply` job applied merge `959ef982` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261107140000_get_verified_cohort_rank_span_gate.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-08 |
| Supabase CLI | 2.98.2 |
| Shape | tables 66 → 66, policies 153 → 153, function statements 134 → 134, distinct function names 132 → 132 |
| Data statements | 0 → 0 |
| sha256 | `aa24e1a4…` → `00ff175d…` |
| Currency gate | `baseline-currency: carried=317 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 134 — MATCH 131, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-04 — automated re-dump after Supabase Migrate run 41932983784

Taken read-only by the `redump-dump` job of Supabase Migrate run `41932983784`, after that run's `apply` job applied merge `a363392e` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261106120000_refusalrace_metadata_merge_rpcs.sql`

| migration | what it adds | expected shape delta |
|---|---|---|
| `20261106120000_refusalrace_metadata_merge_rpcs.sql` | Phase 191 (D-01, D-03, D-07). Two new service-role-only `SECURITY DEFINER` functions with `search_path = public, pg_catalog`: `mark_compute_job_kept_figures(uuid) RETURNS boolean` merges the derive's refusal marker into `compute_jobs.metadata` in one UPDATE, and `retract_ledger_refresh_marker(uuid, text) RETURNS jsonb` retracts an inherited ledger-refresh marker in one UPDATE. EXECUTE revoked from PUBLIC, anon and authenticated, granted to service_role | function statements +2, distinct function names +2; no table or policy added or dropped (matches the measured shape) |

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-04 |
| Supabase CLI | 2.98.2 |
| Shape | tables 66 → 66, policies 153 → 153, function statements 132 → 134, distinct function names 130 → 132 |
| Data statements | 0 → 0 |
| sha256 | `02dc52f8…` → `aa24e1a4…` |
| Currency gate | `baseline-currency: carried=316 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 134 — MATCH 131, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-04 — automated re-dump after Supabase Migrate run 41823381066

Taken read-only by the `redump-dump` job of Supabase Migrate run `41823381066`, after that run's `apply` job applied merge `8f452313` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

| migration | what it adds | expected shape delta |
|---|---|---|
| `20261105120000_sync_status_protect_refused_derive.sql` | Phase 186 (D-11, D-13). A `CREATE OR REPLACE` of `sync_strategy_analytics_status(uuid, uuid)`, re-based on `20261023120000`: a final derive refusal that kept the last complete figures (marker `read_refusal_kept_figures` on the `derive_broker_dailies` job) protects the strategy's published status instead of overwriting it, and a computing row returns to complete or complete_with_warnings by that job's provenance. ACL, SECURITY DEFINER and search_path unchanged; its COMMENT is replaced | none: one function body changes, no table, policy or function added or dropped (matches the measured shape) |

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-04 |
| Supabase CLI | 2.98.2 |
| Shape | tables 66 → 66, policies 153 → 153, function statements 132 → 132, distinct function names 130 → 130 |
| Data statements | 0 → 0 |
| sha256 | `bddcf273…` → `02dc52f8…` |
| Currency gate | `baseline-currency: carried=315 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 132 — MATCH 129, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-02 — automated re-dump after Supabase Migrate run 41518895623

Taken read-only by the `redump-dump` job of Supabase Migrate run `41518895623`, after that run's `apply` job applied merge `ce9014d4` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

| migration | what it adds | expected shape delta |
|---|---|---|
| `20261104120000_drop_allocator_equity_snapshots.sql` | Phase 176 PR 3 (D-02, D-09). It drops the legacy table `allocator_equity_snapshots` with its policies, and the functions `replace_allocator_equity_snapshots`, `replace_allocator_equity_snapshots_window`, `extract_symbol_value_at` and `enqueue_refresh_allocator_equity_for_all`. It is a `CREATE OR REPLACE` of `delete_allocator_api_key`, re-based without the table: a last-key hard delete removes the allocator's derived `equity_curve` row and that key's `key_inputs` row | tables -1, policies -3, function statements -4, distinct names -4 (matches the measured shape) |

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-02 |
| Supabase CLI | 2.98.2 |
| Shape | tables 67 → 66, policies 156 → 153, function statements 136 → 132, distinct function names 134 → 130 |
| Data statements | 0 → 0 |
| sha256 | `28ff8853…` → `bddcf273…` |
| Currency gate | `baseline-currency: carried=314 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 132 — MATCH 129, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-11-01 — automated re-dump after Supabase Migrate run 41324221495

Taken read-only by the `redump-dump` job of Supabase Migrate run `41324221495`, after that run's `apply` job applied merge `6c919f4f` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261103120000_request_allocator_holdings_sync_no_reconstruct.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-11-01 |
| Supabase CLI | 2.98.2 |
| Shape | tables 67 → 67, policies 156 → 156, function statements 136 → 136, distinct function names 134 → 134 |
| Data statements | 0 → 0 |
| sha256 | `30216c75…` → `28ff8853…` |
| Currency gate | `baseline-currency: carried=313 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 136 — MATCH 133, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-31 — automated re-dump after Supabase Migrate run 41239837180

Taken read-only by the `redump-dump` job of Supabase Migrate run `41239837180`, after that run's `apply` job applied merge `5db85bb0` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261102120000_bridge_outcome_holding_branch_derived.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-31 |
| Supabase CLI | 2.98.2 |
| Shape | tables 67 → 67, policies 156 → 156, function statements 134 → 136, distinct function names 132 → 134 |
| Data statements | 0 → 0 |
| sha256 | `7f82cb20…` → `30216c75…` |
| Currency gate | `baseline-currency: carried=312 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 136 — MATCH 133, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-28 — automated re-dump after Supabase Migrate run 40722154656

Taken read-only by the `redump-dump` job of Supabase Migrate run `40722154656`, after that run's `apply` job applied merge `d9b69ca7` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261101120000_api_key_flow_prices.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-28 |
| Supabase CLI | 2.98.2 |
| Shape | tables 66 → 67, policies 156 → 156, function statements 134 → 134, distinct function names 132 → 132 |
| Data statements | 0 → 0 |
| sha256 | `b2b6bba2…` → `7f82cb20…` |
| Currency gate | `baseline-currency: carried=311 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 134 — MATCH 131, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-28 — automated re-dump after Supabase Migrate run 40648704098

Taken read-only by the `redump-dump` job of Supabase Migrate run `40648704098`, after that run's `apply` job applied merge `dae62ece` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261031120000_allocator_trade_reads.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-28 |
| Supabase CLI | 2.98.2 |
| Shape | tables 64 → 66, policies 156 → 156, function statements 134 → 134, distinct function names 132 → 132 |
| Data statements | 0 → 0 |
| sha256 | `abaa7f88…` → `b2b6bba2…` |
| Currency gate | `baseline-currency: carried=310 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 134 — MATCH 131, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-27 — automated re-dump after Supabase Migrate run 40514974360

Taken read-only by the `redump-dump` job of Supabase Migrate run `40514974360`, after that run's `apply` job applied merge `6807be34` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261030120000_ledger_fanout_marks_paused_weekly.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-27 |
| Supabase CLI | 2.98.2 |
| Shape | tables 64 → 64, policies 156 → 156, function statements 134 → 134, distinct function names 132 → 132 |
| Data statements | 0 → 0 |
| sha256 | `82d513ee…` → `abaa7f88…` |
| Currency gate | `baseline-currency: carried=309 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 134 — MATCH 131, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-26 — automated re-dump after Supabase Migrate run 40418851201

Taken read-only by the `redump-dump` job of Supabase Migrate run `40418851201`, after that run's `apply` job applied merge `bc913db7` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261029120000_api_key_nav_marks.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-26 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 64, policies 155 → 156, function statements 133 → 134, distinct function names 131 → 132 |
| Data statements | 0 → 0 |
| sha256 | `086028e7…` → `82d513ee…` |
| Currency gate | `baseline-currency: carried=308 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 134 — MATCH 131, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-22 — automated re-dump after Supabase Migrate run 39857947783

Taken read-only by the `redump-dump` job of Supabase Migrate run `39857947783`, after that run's `apply` job applied merge `131c3b04` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261028120000_replace_allocator_equity_snapshots_window.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-22 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 132 → 133, distinct function names 130 → 131 |
| Data statements | 0 → 0 |
| sha256 | `4fffa63f…` → `086028e7…` |
| Currency gate | `baseline-currency: carried=307 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 133 — MATCH 130, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-20 — automated re-dump after Supabase Migrate run 39466416794

Taken read-only by the `redump-dump` job of Supabase Migrate run `39466416794`, after that run's `apply` job applied merge `0848bd77` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261027120000_commit_scenario_batch_fingerprint_sameday_empty.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-20 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 132 → 132, distinct function names 130 → 130 |
| Data statements | 0 → 0 |
| sha256 | `8d428d8a…` → `4fffa63f…` |
| Currency gate | `baseline-currency: carried=306 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 132 — MATCH 129, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-15 — automated re-dump after Supabase Migrate run 38817173974

Taken read-only by the `redump-dump` job of Supabase Migrate run `38817173974`, after that run's `apply` job applied merge `f5dc21b3` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261026120000_okx_archive_rebuild.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-15 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 131 → 132, distinct function names 129 → 130 |
| Data statements | 0 → 0 |
| sha256 | `19cedd5e…` → `8d428d8a…` |
| Currency gate | `baseline-currency: carried=305 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 132 — MATCH 129, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-15 — automated re-dump after Supabase Migrate run 38793480096

Taken read-only by the `redump-dump` job of Supabase Migrate run `38793480096`, after that run's `apply` job applied merge `d1852bc2` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261024120000_fan_in_graph_and_decision_cascade.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-15 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 130 → 131, distinct function names 128 → 129 |
| Data statements | 0 → 0 |
| sha256 | `8e972fb8…` → `19cedd5e…` |
| Currency gate | `baseline-currency: carried=304 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 131 — MATCH 128, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-15 — automated re-dump after Supabase Migrate run 38758688220

Taken read-only by the `redump-dump` job of Supabase Migrate run `38758688220`, after that run's `apply` job applied merge `3742dfa5` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261023120000_sync_status_runner_stamps_computed_at.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-15 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 130 → 130, distinct function names 128 → 128 |
| Data statements | 0 → 0 |
| sha256 | `47d80c8c…` → `8e972fb8…` |
| Currency gate | `baseline-currency: carried=303 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 130 — MATCH 127, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-15 — automated re-dump after Supabase Migrate run 38707977330

Taken read-only by the `redump-dump` job of Supabase Migrate run `38707977330`, after that run's `apply` job applied merge `c494c5e4` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261022120000_strategies_anon_api_key_id_revoke.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-15 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 130 → 130, distinct function names 128 → 128 |
| Data statements | 0 → 0 |
| sha256 | `84b15efe…` → `47d80c8c…` |
| Currency gate | `baseline-currency: carried=302 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 130 — MATCH 127, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-14 — automated re-dump after Supabase Migrate run 38634481177

Taken read-only by the `redump-dump` job of Supabase Migrate run `38634481177`, after that run's `apply` job applied merge `ad6bf65b` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261021120000_refresh_fanout_owed_key_reconstruct.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-14 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 130 → 130, distinct function names 128 → 128 |
| Data statements | 0 → 0 |
| sha256 | `a53d0e6f…` → `84b15efe…` |
| Currency gate | `baseline-currency: carried=301 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 130 — MATCH 127, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-14 — automated re-dump after Supabase Migrate run 38621573993

Taken read-only by the `redump-dump` job of Supabase Migrate run `38621573993`, after that run's `apply` job applied merge `fc040995` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261020120000_ops_staleness_check.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-14 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 129 → 130, distinct function names 127 → 128 |
| Data statements | 0 → 0 |
| sha256 | `2e32e2d7…` → `a53d0e6f…` |
| Currency gate | `baseline-currency: carried=300 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 130 — MATCH 127, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-14 — automated re-dump after Supabase Migrate run 38586289795

Taken read-only by the `redump-dump` job of Supabase Migrate run `38586289795`, after that run's `apply` job applied merge `9c982aaa` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261019120000_get_published_trade_venues.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-14 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 128 → 129, distinct function names 126 → 127 |
| Data statements | 0 → 0 |
| sha256 | `a28e44f7…` → `2e32e2d7…` |
| Currency gate | `baseline-currency: carried=299 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 129 — MATCH 126, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-14 — automated re-dump after Supabase Migrate run 38548221327

Taken read-only by the `redump-dump` job of Supabase Migrate run `38548221327`, after that run's `apply` job applied merge `7579622c` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261014120000_api_keys_history_reconstruct_marker.sql`
- `20261014120100_log_audit_event_deny_worker_only_actions.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-14 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 127 → 128, distinct function names 125 → 126 |
| Data statements | 0 → 0 |
| sha256 | `17a51332…` → `a28e44f7…` |
| Currency gate | `baseline-currency: carried=298 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 128 — MATCH 125, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-13 — automated re-dump after Supabase Migrate run 38465831758

Taken read-only by the `redump-dump` job of Supabase Migrate run `38465831758`, after that run's `apply` job applied merge `def5e599` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261013120000_strategy_analytics_hold_computed_at_until_success.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-13 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 126 → 127, distinct function names 124 → 125 |
| Data statements | 0 → 0 |
| sha256 | `afce6f5e…` → `17a51332…` |
| Currency gate | `baseline-currency: carried=296 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 127 — MATCH 124, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-11 — automated re-dump after Supabase Migrate run 38174945189

Taken read-only by the `redump-dump` job of Supabase Migrate run `38174945189`, after that run's `apply` job applied merge `31b7d6f8` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261011120000_allocator_holdings_per_key_unique.sql`
- `20261011120100_commit_scenario_batch_fingerprint_unpriced.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-11 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 126 → 126, distinct function names 124 → 124 |
| Data statements | 0 → 0 |
| sha256 | `2eefab3e…` → `afce6f5e…` |
| Currency gate | `baseline-currency: carried=295 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 126 — MATCH 123, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-10 — automated re-dump after Supabase Migrate run 38027977271

Taken read-only by the `redump-dump` job of Supabase Migrate run `38027977271`, after that run's `apply` job applied merge `09d5049b` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261010130000_strategy_analytics_trade_fetch_provenance.sql`
- `20261010140000_cron_sync_tick.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-10 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 125 → 126, distinct function names 123 → 124 |
| Data statements | 0 → 0 |
| sha256 | `48fa55a2…` → `2eefab3e…` |
| Currency gate | `baseline-currency: carried=293 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 126 — MATCH 123, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-09 — automated re-dump after Supabase Migrate run 37970216345

Taken read-only by the `redump-dump` job of Supabase Migrate run `37970216345`, after that run's `apply` job applied merge `b226da99` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261010120000_btcusdview_native_balance.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-09 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 125 → 125, distinct function names 123 → 123 |
| Data statements | 0 → 0 |
| sha256 | `4fb6fb2c…` → `48fa55a2…` |
| Currency gate | `baseline-currency: carried=291 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 125 — MATCH 122, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-09 — automated re-dump after Supabase Migrate run 37928464477

Taken read-only by the `redump-dump` job of Supabase Migrate run `37928464477`, after that run's `apply` job applied merge `2982177f` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261009150000_revoke_trigger_maintain_anon_authenticated.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-09 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 125 → 125, distinct function names 123 → 123 |
| Data statements | 0 → 0 |
| sha256 | `2c0fb148…` → `4fb6fb2c…` |
| Currency gate | `baseline-currency: carried=290 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 125 — MATCH 122, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-08 — automated re-dump after Supabase Migrate run 37820135534

Taken read-only by the `redump-dump` job of Supabase Migrate run `37820135534`, after that run's `apply` job applied merge `1c8e79fb` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261009130000_revoke_truncate_anon_authenticated.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-08 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 125 → 125, distinct function names 123 → 123 |
| Data statements | 0 → 0 |
| sha256 | `cae5e296…` → `2c0fb148…` |
| Currency gate | `baseline-currency: carried=289 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 125 — MATCH 122, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-08 — automated re-dump after Supabase Migrate run 37765078161

Taken read-only by the `redump-dump` job of Supabase Migrate run `37765078161`, after that run's `apply` job applied merge `f2d8c8da` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261009120000_sync_status_analytics_scope.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-08 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 125 → 125, distinct function names 123 → 123 |
| Data statements | 0 → 0 |
| sha256 | `28f356c4…` → `cae5e296…` |
| Currency gate | `baseline-currency: carried=288 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 125 — MATCH 122, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-07 — automated re-dump after Supabase Migrate run 37667399720

Taken read-only by the `redump-dump` job of Supabase Migrate run `37667399720`, after that run's `apply` job applied merge `239106dc` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261008120000_for_quants_leads_contact_source.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-07 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 125 → 125, distinct function names 123 → 123 |
| Data statements | 0 → 0 |
| sha256 | `5870bb2a…` → `28f356c4…` |
| Currency gate | `baseline-currency: carried=287 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 125 — MATCH 122, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-07 — automated re-dump after Supabase Migrate run 37656080684

Taken read-only by the `redump-dump` job of Supabase Migrate run `37656080684`, after that run's `apply` job applied merge `db481fe5` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261007120000_api_keys_account_currency.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-07 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 125 → 125, distinct function names 123 → 123 |
| Data statements | 0 → 0 |
| sha256 | `2852a8c6…` → `5870bb2a…` |
| Currency gate | `baseline-currency: carried=286 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 125 — MATCH 122, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-03 — automated re-dump after Supabase Migrate run 37126803648

Taken read-only by the `redump-dump` job of Supabase Migrate run `37126803648`, after that run's `apply` job applied merge `26b041ce` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261003120000_sync_status_bridge_residues.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-03 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 125 → 125, distinct function names 123 → 123 |
| Data statements | 0 → 0 |
| sha256 | `a45dcc44…` → `2852a8c6…` |
| Currency gate | `baseline-currency: carried=285 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 125 — MATCH 122, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-10-02 — automated re-dump after Supabase Migrate run 36981647441

Taken read-only by the `redump-dump` job of Supabase Migrate run `36981647441`, after that run's `apply` job applied merge `5a88a165` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20261001120000_compute_job_fence_errcode_55006.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-10-02 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 125 → 125, distinct function names 123 → 123 |
| Data statements | 0 → 0 |
| sha256 | `43302190…` → `a45dcc44…` |
| Currency gate | `baseline-currency: carried=284 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 125 — MATCH 122, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-09-30 — automated re-dump after Supabase Migrate run 36679743686

Taken read-only by the `redump-dump` job of Supabase Migrate run `36679743686`, after that run's `apply` job applied merge `a953d5b5` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20260929120000_commit_scenario_batch_fingerprint_reader_set.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-09-30 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 125 → 125, distinct function names 123 → 123 |
| Data statements | 0 → 0 |
| sha256 | `92b7d216…` → `43302190…` |
| Currency gate | `baseline-currency: carried=283 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 125 — MATCH 122, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-09-29 — automated re-dump after Supabase Migrate run 36590346974

Taken read-only by the `redump-dump` job of Supabase Migrate run `36590346974`, after that run's `apply` job applied merge `6ca90e73` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20260928140000_refresh_fanout_bootstraps_zero_snapshot_books.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-09-29 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 125 → 125, distinct function names 123 → 123 |
| Data statements | 0 → 0 |
| sha256 | `af1760aa…` → `92b7d216…` |
| Currency gate | `baseline-currency: carried=282 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 125 — MATCH 122, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-09-28 — automated re-dump after Supabase Migrate run 36391461817

Taken read-only by the `redump-dump` job of Supabase Migrate run `36391461817`, after that run's `apply` job applied merge `0bea4a9d` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20260927180000_working_holder_rule_d18.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-09-28 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 125 → 125, distinct function names 123 → 123 |
| Data statements | 0 → 0 |
| sha256 | `6ea5065a…` → `af1760aa…` |
| Currency gate | `baseline-currency: carried=281 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 125 — MATCH 122, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-09-27 — automated re-dump after Supabase Migrate run 36340841055

Taken read-only by the `redump-dump` job of Supabase Migrate run `36340841055`, after that run's `apply` job applied merge `5ce71a98` to PRODUCTION, and composed onto `main` by the `redump-pr` job. Every value below is measured.

**Which migrations the new dump now carries** — from the marker diff:

- `20260927120000_claim_pair_pre_rank_exclusion.sql`

**MEASURED:**

| | |
|---|---|
| Taken | 2026-09-27 |
| Supabase CLI | 2.98.2 |
| Shape | tables 63 → 63, policies 155 → 155, function statements 125 → 125, distinct function names 123 → 123 |
| Data statements | 0 → 0 |
| sha256 | `5a32d248…` → `6ea5065a…` |
| Currency gate | `baseline-currency: carried=280 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift: functions compared 125 — MATCH 122, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0`; `baseline-content-drift: findings 0` |

### Regenerated 2026-09-27 — the #870 and #873 applies, two migrations, two new functions

⛔ **A SEPARATE REVIEWED ACT, taken by the founder** with a read-only `supabase db dump --linked`
(CLI 2.84.2); this checkout runs no database command against a remote. Taken AFTER both
migrations had applied to PRODUCTION: Supabase Migrate run `36266617140` on merge commit
`74f9b5cd2` (#870) and run `36274235531` on merge commit `37e6e6f7a` (#873), `apply-test` and
`apply` success on each. `37e6e6f7a` is the `MERGE` used to regenerate the marker. The next merge,
`8c0871735` (#869), touches no file under `supabase/migrations/**`.

**Which migrations the new dump now carries** — measured from the marker diff, the complete set
added since the 2026-09-26 capture:

| migration | what it adds | expected shape delta |
|---|---|---|
| `20260925120000_api_keys_account_identity.sql` | three `api_keys` columns and their constraints, `enforce_api_keys_account_share_same_owner` + its trigger, `set_departed_key_history_inclusion`, index `api_keys_account_shared_with_idx`, a re-based `reconnect_allocator_api_key`, column SELECT grants, re-stated COMMENTs | +2 function statements, +2 distinct names, +1 trigger, +1 index |
| `20260926120000_mark_compute_job_bridge_advisory_lock.sql` | `CREATE OR REPLACE` of `mark_compute_job_done` and `mark_compute_job_failed` | none of the counted shapes (body replacement of existing functions) |

**MEASURED:**

| | |
|---|---|
| Shape | 63 tables, 155 policies, 123 → **125** function statements (121 → **123** distinct names), 35 → 36 triggers, 126 → 127 indexes |
| Data statements | **0** — unchanged |
| sha256 | `22cce9c0…` → `5a32d248…` |
| Secret scan (all five classes) | **0** matches, `grep -a` |
| Home path / local username / project ref | 0 matches |
| File integrity | single `SET client_encoding`, no NUL bytes |
| Currency gate | `baseline-currency: carried=279 replay=0 marker-sha=match defects=0` |
| Body drift | `baseline-content-drift`: compared 125 — MATCH 122, DRIFT 3 (the three allowlisted `[DRIFT-06]` rows), findings **0**. The pre-dump reading was findings on 5 functions: `enforce_api_keys_account_share_same_owner`, `set_departed_key_history_inclusion`, `reconnect_allocator_api_key`, `mark_compute_job_done`, `mark_compute_job_failed`. |

### Regenerated 2026-09-26 — the Phase 164.9.1 apply, three migrations, no shape change

⛔ **A SEPARATE REVIEWED ACT, taken by the founder** with a read-only `supabase db dump --linked`
(CLI 2.84.2); this checkout runs no database command against a remote. Taken AFTER Phase 164.9.1's
migrations had applied to PRODUCTION (Supabase Migrate run `36221903723`, `apply-test` and `apply`
jobs success, on merge commit `96219c04a`, the `MERGE` used to regenerate the marker). No later
merge touches `supabase/migrations/**` (`096671f2d`, #861, changes CI only).

**Which migrations the new dump now carries** — measured from the marker diff, the complete set
added since the 2026-09-24 capture:

| migration | what it adds | expected shape delta |
|---|---|---|
| `20260924230827_fanin_initial_status_10param.sql` | `CREATE OR REPLACE` + `COMMENT ON FUNCTION` of `_enqueue_compute_job_internal` | none of the counted shapes (body replacement of an existing function) |
| `20260924233749_allocator_sync_restore_inflight_prefetch.sql` | `CREATE OR REPLACE` + `COMMENT ON FUNCTION` of `request_allocator_holdings_sync` | none of the counted shapes |
| `20260925071300_bridge_outcomes_invariant_comments.sql` | `COMMENT ON TABLE` / `COMMENT ON COLUMN` on `bridge_outcomes` | none of the counted shapes |

**MEASURED:**

| | |
|---|---|
| Shape | 63 tables, 155 policies, 123 function statements — **unchanged** |
| Data statements | **0** — unchanged |
| sha256 | `b473ab7e…` → `22cce9c0…` |
| Secret scan (all five classes) | **0** matches; gitleaks over the file: no leaks |
| Home path / local username | 0 matches |
| File integrity | single `SET client_encoding`, no NUL bytes |
| Currency gate | `baseline-currency: carried=277 replay=0 marker-sha=match defects=0` |
| Function snapshot | `dump-sql-functions.ts --check`: 121 names agree, 0 ratcheted disagreements |
| Body drift | `baseline-content-drift`: compared 123 — MATCH 120, DRIFT 3 (the three allowlisted `[DRIFT-06]` rows), findings **0**. The pre-dump reading on `main` was DRIFT 5 with findings, the red `sql-gate-lint` this dump clears. |

### Regenerated 2026-09-24 — the Phase 164.6 apply, two function bodies, nothing else

⛔ **A SEPARATE REVIEWED ACT, taken by the founder** with a read-only `supabase db dump --linked`
(CLI 2.84.2); this checkout runs no database command against a remote. Taken AFTER Phase 164.6's
migration had applied to PRODUCTION (Supabase Migrate run `36040151966`, `apply` job success, on
merge commit `762c03c8`, the `MERGE` used to regenerate the marker).

**Which migrations the new dump now carries** — measured from the marker diff, the complete set
added since the 2026-09-23 capture:

| migration | what it adds | expected shape delta |
|---|---|---|
| `20260924120000_ledger_fanout_failure_count.sql` | the two fan-out bodies record a `candidate_enqueue_failed` run row and honour its cooldown | none of the counted shapes (`CREATE OR REPLACE` of existing functions) |

**MEASURED:**

| | |
|---|---|
| Shape | 63 tables, 155 policies, 123 function statements — **unchanged**, as a body replacement must leave them |
| Data statements | **0** — unchanged |
| sha256 | `efe49c15…` → `b473ab7e…` |
| Secret scan (all five classes) | **0** matches; gitleaks over the file: no leaks |
| Home path / local username | 0 matches |
| File integrity | single `SET client_encoding`, no NUL bytes |
| Currency gate | `baseline-currency: carried=274 replay=0 marker-sha=match defects=0` |

### Regenerated 2026-09-23 — the Phase 167 apply, one widened CHECK, nothing else

⛔ **A SEPARATE REVIEWED ACT, taken by the founder** with a read-only `supabase db dump --linked`
(CLI 2.84.2); this checkout runs no database command against a remote. Taken AFTER Phase 167's
migration had applied to PRODUCTION (Supabase Migrate run `35819065230`, `apply` job success, on
merge commit `2091fea6`), so the dump carries it rather than predating it.

**Which migrations the new dump now carries** — measured, not assumed, as the complete set added
since the 2026-09-22 capture:

| migration | what it adds | expected shape delta |
|---|---|---|
| `20260922120000_api_keys_sync_status_sign_in_failed.sql` | widens `api_keys_sync_status_check` to admit `sign_in_failed` | none of the counted shapes |

**MEASURED:**

| | |
|---|---|
| Diff against the prior capture | **exactly one line** — the `api_keys_sync_status_check` definition, now ending in `'sign_in_failed'`; every prior value still present |
| Shape | 63 tables, 155 policies, 123 function statements / 121 distinct names — **unchanged**, as a CHECK widening must leave them |
| Data statements | **0** — unchanged, as a schema-only dump must be |
| sha256 | `447a3a60…` → `efe49c15…` |
| Secret scan (all five classes) | **0** matches; gitleaks over the file: no leaks |
| Home path / local username | 0 matches |
| File integrity | single `SET client_encoding`, no NUL bytes; leading/trailing whitespace shape (3 / 32) byte-identical to the prior capture |

⚠️ The dump ran while a full vitest run was reading the tree. Per the 2026-09-22 hazard note
below, `-f` truncates the target for the dump's whole duration, so any baseline-reading test in
that run is re-run after the dump rather than trusted.

### Regenerated 2026-09-22 — the two migrations that landed after the 2026-09-18 capture

⛔ **A SEPARATE REVIEWED ACT, taken by the founder** — this checkout runs no database command
against a remote, so the dump itself is a founder step. Taken at the request of Phase 164.4.2
plan 03, whose currency gate had correctly REFUSED: the committed dump was 2026-09-18 while
`supabase/migrations/` had moved on 2026-09-20.

**Which migrations the new dump now carries** — measured, not assumed, as the complete set added
since the prior capture:

| migration | what it adds | expected shape delta |
|---|---|---|
| `20260919120000_strategy_sync_cursors.sql` | `strategy_sync_cursors` + RLS + a deny-all policy + a service_role grant | +1 table, +1 policy |
| `20260920120000_api_keys_venue_account_id_grant.sql` | a column-level `GRANT SELECT (venue_account_id)` | none of the counted shapes |

**MEASURED:**

| | |
|---|---|
| Shape delta | tables 62 → **63**, policies 154 → **155** — exactly the one table and one policy above |
| Functions | 123 statements / 121 distinct names — **unchanged**, as a grant-only migration must leave them |
| Data statements | **0** — unchanged, as a schema-only dump must be |
| sha256 | `d8dd1786…` → `447a3a60…` |
| Secret scan (all five classes) | **0** matches |
| Home path / local username | 0 matches |
| File integrity | single dump preamble, single `SET client_encoding`, no NUL bytes; leading/trailing whitespace shape (3 / 32) byte-identical to the prior capture, i.e. the CLI's own output shape |

⚠️ **An in-flight hazard was created and closed during this regeneration, recorded because the
next person deserves the warning.** `supabase db dump -f <path>` TRUNCATES its target before it
writes, so the file reads **0 bytes for the whole duration of the dump**. A reader who measures
the file mid-run sees an empty file and can wrongly conclude the dump failed; acting on that
reading by restoring the previous content writes into a path the running CLI still owns. That
happened here. The dump completed and overwrote the interference, and the file was then verified
intact by the structural checks in the table above — one preamble, coherent counts, and a shape
delta that maps exactly to the two migrations. ⛔ **Do not read the file while the dump is
running, and do not write to that path until the command has exited.**

### Regenerated 2026-09-18 — the Phase 164.1.1 apply, one NEW function, nothing else

⛔ **A SEPARATE REVIEWED ACT, TAKEN AFTER THE APPLY.** The apply is run **`35347643879`**
(`apply-test` success → founder-approved `Production` gate → `apply` success, all six jobs green
on merge commit `eec8a659`); the dump followed it. Taking it before would have recorded a
production that did not yet exist. The prior capture (2026-09-17, sha256 `4335f524…`) moves to
`d8dd1786…`.

**Why it was taken:** `sql-gate-lint` was RED on `main` from the moment PR #815 merged — the
committed baseline had no body at all for `public.prod_prober_cadence_check()`, which the phase's
forward migration `20260918120000` creates. That is the intended sequence, not a failure: gates
carrying applied-ness probes are red on a migration PR by construction
(`[164.8-PUSH-RACE-VAC08]`), and this regeneration is what clears them. Precedent: PR #778 merged
red and PR #782 cleared it; PR #815 merged red and this clears it.

**MEASURED, not assumed:**

| | |
|---|---|
| Function present in the new dump | yes — 6 occurrences of `prod_prober_cadence_check` |
| Shape delta | 122 → **123** function statements, 120 → **121** distinct names. Exactly one. |
| Tables / policies / data | 62 / 154 / **0** — all unchanged, as a schema-only dump must be |
| `baseline-content-drift` before | `compared 123 — MATCH 119, DRIFT 3, SNAPSHOT_MISSING 1`, findings 1 |
| `baseline-content-drift` after | `compared 123 — MATCH 120, DRIFT 3, SNAPSHOT_MISSING 0`, **findings 0, exit 0** |
| `DRIFT-06` trio | still 3, untouched — this regeneration was never expected to clear them |
| Secret scan (all five classes) | **0** matches; gitleaks over the file: no leaks |

⭐ **A ratchet row was DELETED, not added.** Phase 164.1.1 had carried a `snapshot-only`
`NAME_SET_RATCHET` row in `scripts/dump-sql-functions.ts` for this function, with its clearing
condition written into the row. This regeneration satisfied it, the gate reported it
`ratchet-stale` — *"present on BOTH sides; the disagreement is gone"* — and the row was removed.
`--check` now reads *"SQL function snapshot is current (121 functions) … 0 ratcheted
disagreement(s) carried."* The list may only shrink, and this is the shrink.

### Regenerated 2026-09-17 — the Phase 164.5.1.1 apply, one function body, nothing else

⛔ **A SEPARATE REVIEWED ACT, taken AFTER the apply and not before it.** Taking it before would
have recorded a production that did not yet exist. The apply is run **`35247369125`**
(`apply-test` success → founder-approved `Production` gate → `apply` success); the dump followed
it. The prior capture (2026-09-12, sha256 `a00b3cc5…`) moves to `4335f524…`.

**Why it was taken at all:** `sql-gate-lint` had been RED on `main` since the Phase 164.5.1.1
migration applied — the committed baseline still described PROD's pre-apply body for
`enqueue_ledger_refresh_for_strategies`. That is the intended sequence in this repo, not a
failure: gates carrying applied-ness probes are red on a migration PR by construction
(`[164.8-PUSH-RACE-VAC08]`), and the baseline regeneration is what clears them. Precedent: PR #778
merged red, PR #782 cleared it.

**MEASURED, not assumed:**

| | |
|---|---|
| shape | **UNCHANGED** — 62 tables, 154 policies, 122 function statements, 126 indexes |
| data statements | **0** |
| diff | 37 added / 9 removed, read hunk by hunk |
| hunk attribution | BOTH hunks belong to `20260917120000_ledger_fanout_admit_private.sql` — the widened lifecycle conjunct with its comment, and the check-7b comment that the same migration restored. Nothing else moved. |
| baseline-content-drift | `MATCH 118, DRIFT 4, findings 1` → **`MATCH 119, DRIFT 3, findings 0`**, exit 0 |
| secret scan | **0 hits** across all five classes, `grep -a` |

⛔ **`CONTENT_DRIFT_ALLOWLIST` NOT edited — it neither grew nor shrank.** Still exactly three rows
(`check_fan_in_ready/1`, `reject_sentinel_writes/0`, `retention_delete_guard/0`), the permanent
DRIFT-04/06 family whose own `clearedBy` says a regeneration will never clear them — and it did
not. The row this apply would have needed was never added: the drift cleared itself, which is the
only legitimate way. The list may only shrink.

⚠️ **What this regeneration could have absorbed silently, checked rather than trusted:** a `db
dump` captures whatever PROD holds, so an unrelated table, policy or body that drifted underneath
us would ride along unnoticed. The shape row above is that check — every count is identical to the
2026-09-12 capture, and the only textual movement is the two attributed hunks.

### Regenerated 2026-09-12 — the Phase 164.8.6 apply, and NOTHING else came with it

⛔ **This regeneration is a SEPARATE REVIEWED ACT, as this file requires.** It was taken only
AFTER the migrations were applied to production — dispatched run `34686331921`, whose `apply`
reported `planned 2 migration version(s); push reported 2.` with both server-side NOTICEs.
Regenerating BEFORE the apply would have recorded a PROD that did not yet exist.

**The measured shape is UNCHANGED from the 2026-09-08 capture** — 62 tables, 154 policies, 122
function statements (120 distinct names), **0 data statements** — so nothing was added or
dropped. The whole diff is **372 added / 11 removed lines**, and every hunk is attributable to
the two migrations this repository just applied:

- **`match_engine_cron_tick`** — the cardinality-guarded Vault read (`INTO STRICT`), the
  whitespace-aware `btrim(v_key) = ''` guard, and the overload census.
- **`enqueue_ledger_refresh_for_strategies`** and **`enqueue_ledger_composite_refresh`** — both
  fan-outs re-based with the dormancy instrument (`v_found` / `v_read_failed` / `v_sqlstate` /
  `v_cause`).
- ⭐ **Two ACL hunks that are the WHOLE POINT of the hardening, and are visible here as
  production fact rather than as repo intent:**
  `GRANT ALL ON FUNCTION "public"."match_engine_cron_tick"() TO "service_role"` is **GONE** —
  EXECUTE is held by the owner alone (`164.7-WR02-SERVICE-ROLE-EXECUTE`); and `cron_runs` for
  `anon`/`authenticated` narrows from `GRANT ALL` to
  `GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE`, which is exactly
  `REVOKE TRUNCATE, REFERENCES, TRIGGER` from `20260911130000`.

⚠️ **The risk this regeneration carries, checked rather than assumed:** a `db dump` captures
PROD's WHOLE catalogue, so anything else that drifted since 2026-09-07 would ride along
silently. It was read hunk by hunk before committing — there is nothing in this diff that the
two migrations do not explain.

**Effect on the gate:** `node scripts/baseline-content-drift-check.mjs` goes from
`MATCH 116, DRIFT 6, findings 3` to **`MATCH 119, DRIFT 3, findings 0`**. The three remaining
DRIFT rows are exactly the three PERMANENTLY allowlisted ones — `check_fan_in_ready/1`,
`reject_sentinel_writes/0`, `retention_delete_guard/0` — which belong to Phase 164.10 BODYDRIFT
and whose own `reason`/`clearedBy` text says a regeneration will never clear them. ⛔ The
allowlist was NOT edited: it neither grew nor shrank, and the rows this apply made stale
cleared themselves.

### Regenerated 2026-09-08 — a PURE DELETION, 91 lines, nothing else moved

The prior capture (2026-09-07, sha256 `9fad9a1b…`, 726 198 bytes, 123 function statements /
121 distinct names) differs from this one by **91 removed lines and ZERO added lines**. That
is the whole diff. It is the `create_allocator_connected_strategy` block and its attendant
`GRANT` / `REVOKE` / `COMMENT` statements, removed from PROD by migration
`20260908120000_drop_create_allocator_connected_strategy.sql` (PR #758).

⭐ **The zero-added-lines reading is itself a measurement worth keeping**: it says PROD's
catalogue moved in exactly one way since 2026-09-07 and in no other. Had any function body,
policy or table drifted underneath us, this regeneration would have silently absorbed it —
a pure-deletion diff is what rules that out. Table and policy counts are unchanged at
62 / 154; function statements fall 123 → 122 and distinct names 121 → 120, the single
overload that was dropped.

Re-secret-scanned after the dump with the FULL five-class pattern under `grep -a`
(the `-a` is not optional — this repository contains a measured NUL-bearing file and grep
reports such a file as clean with exit 1): **no matches**.

### Regenerated 2026-09-07 — what moved, and what did NOT

The prior capture (2026-08-29, sha256 `514ba9bc…`, 14 921 lines / 701 524 bytes, 61 tables /
152 policies / 121 function statements / 119 distinct names) stays here as dated lineage. It
was regenerated on a founder decision because DRIFT-05 gate (b)'s first credentialed run went
RED and was RIGHT: two functions existed in PROD and in no committed baseline.

**The diff is 449 changed lines out of 15 260 (394 added, 55 removed) across 27 hunks, and
NONE of it is cosmetic.** The same CLI (2.84.2) produced both files, and the unified diff's
first hunk starts at line 3766 — there is no header, version, ordering or quoting churn
anywhere in the file. Every hunk is content:

| Change | Origin |
|---|---|
| `system_settings` table + 2 policies + URL allow-list constraint + grants + comments | Phase 164.7 `20260907120000` |
| `match_engine_cron_tick()` + owner + grants + comment | Phase 164.7 `20260907120000` |
| `enqueue_ledger_composite_refresh` / `enqueue_ledger_refresh_for_strategies` bodies re-based off the unsettable `app.*` GUC onto `public.system_flags` | Phase 164.7 `20260907130000` |
| `strategy_analytics_drop_stale_error_provenance()` + its BEFORE UPDATE trigger + comments | Phase 164.2 `20260906120000` |
| `strategy_analytics.computation_error_source` / `.computation_error_job_id` columns, comments, and their appearance in two `sync_strategy_analytics_status` INSERT column lists | Phase 164.2 `20260906120000` |

Distinct function names went **119 → 121**, and the two additions are exactly the two names
DRIFT-05 reported as `live-only`. That gate's verdict and this dump agree number-for-number.

⛔ **The regeneration did NOT clear three drifting bodies, and that is the finding.**
`check_fan_in_ready`, `reject_sentinel_writes` and `retention_delete_guard` were all pinned in
`CONTENT_DRIFT_ALLOWLIST` with `clearedBy: "A regeneration of supabase/schema/baseline.sql
from PROD"`. The regeneration happened and **their `snapshotHash` values did not move by a
single bit** — PROD's bodies were never stale. PROD runs an EARLIER revision of each than the
migration chain renders. `retention_delete_guard` is the cleanest specimen: exactly one
migration in this repository defines it, and PROD's `RAISE` message is missing a clause that
single defining migration contains, which a live catalogue cannot lag. That is a PROD-vs-REPO
divergence of the DRIFT-04 family, not baseline staleness; it is tracked as **DRIFT-06** in
`TODOS.md` and each allowlist row now records the measurement instead of the falsified claim.

## Why it exists rather than a migration replay

`scripts/dump-sql-functions.ts` snapshots FUNCTION bodies hermetically by text-replaying the
migrations. Its own header records the boundary: tables, columns, policies and triggers evolve
via incremental `ALTER`s that text-replay cannot reconstruct, and it deferred the full-schema
case to "the Supabase local stack in CI". Phase 164.3 plan 04 measured that route and it is
closed — 69 of 262 migrations fail to replay from empty, from at least six independent causes,
one of which (`20260823120000_revoke_api_keys_insert.sql`) refuses BY DESIGN to run against a
database it cannot identify and therefore can never replay onto a fresh local DB.

So the baseline is a dump, not a replay. **Derivation is a one-time act; it is not a standing
coupling.** This file is pinned in git and reviewed in a PR, so every developer and every CI
run gets identical bytes — the same relationship a lockfile has to a registry.

⭐ **Dated note, 2026-09-23 (Phase 164.4.2 DECISION F).** The claim above about replaying the chain
**from EMPTY** stands unchanged — the lane still never does that. What is new is a **TAIL** replay:
on top of this dump, the lane applies only the migrations the dump does not carry (named by
`baseline-carried-migrations.txt`), and that is now its normal boot path. See the DECISION F
section near the top of this file.

## ✅ GATED as of 2026-09-07 (Phase 164.5) — WINDOWS.md 29 is closed

⚠️ **This section said the opposite until 2026-09-07 and the claim outlived its truth by nine
days.** It read: *"There is no staleness check on this file yet … nothing yet gates this …
Building the gate is Phase 164.5 scope."* That is exactly the defect class this phase exists to
close — a claim never compared to the thing it describes — so it is corrected here rather than
quietly overwritten.

TWO gates now cover this file, and they cover DIFFERENT things:

1. **`scripts/check-baseline-staleness.mjs`** (Phase 164.5 plan 02) — a CO-EDIT gate. It fails
   when `supabase/schema/baseline.sql`'s sha256 stops matching the value recorded in THIS file,
   and passes only when both move together. Wired into `.github/workflows/sql-function-snapshot.yml`,
   self-test first. Defect kinds: `baseline-sha-mismatch`, `baseline-sha-absent`,
   `baseline-sql-unreadable`.
2. **`scripts/baseline-content-drift-check.mjs`** (Phase 164.5 plan 03) — a CONTENT gate pinning
   this file to the MIGRATION CHAIN. The co-edit gate above cannot fire when a migration changes
   a function body and `baseline.sql` is left untouched; this one can.

⛔ **Neither gate makes the dump comprehensively current.** Gate 2 compares FUNCTION BODIES ONLY
— not tables, columns, policies, triggers, grants, indexes, defaults or extensions — and its
chain side is a hermetic text replay, not a live one (69 of 262 migrations fail to replay from
empty, so a live replay is impossible here, not merely slow). Read its own SCOPE line, which it
prints on every run. The provenance number above is still only "true on 2026-09-07" for
everything outside function bodies — the regeneration refreshes WHEN that statement was taken,
never WHAT it covers.

**Version-skew caveat for whoever writes that gate:** the local CLI is 2.84.2, CI pins 2.98.2.
If `pg_dump` output formatting differs between them, a `--check` authored against these bytes
will red on CI for cosmetic reasons. Phase 164.3 plan 02 hit this exact class — migration source
and `pg_get_functiondef` render the same function differently — and solved it by comparing
extracted bodies rather than whole statements. Normalize before diffing, or pin the dumper
version in the gate. Do not discover this as a mystery red.

## Regenerating

Read-only, from a checkout linked to production, DSN never committed or echoed:

```
supabase db dump --linked -f supabase/schema/baseline.sql
grep -anE 'postgres(ql)?://|@[a-z0-9.-]+\.supabase\.(co|com)|[a-z]{20}\.supabase|\\connect|ALTER DATABASE|eyJ[A-Za-z0-9_-]{10,}|sb_secret_[A-Za-z0-9_-]{16,}|(^|[^_A-Za-z])[Pp][Aa][Ss][Ss][Ww][Oo][Rr][Dd]("? *(:=|=| ) *[Ee]?[^ -&(-~][!-&(-~]|"? *: *"[!#-~]|=[!-&(-~]|=[^ -&(-~]{2}[!-&(-~])' supabase/schema/baseline.sql
```

Any hit on the second command means **do not commit**.

⛔ **Then regenerate `supabase/schema/baseline-carried-migrations.txt` in the SAME commit** (Phase
164.4.2 DECISION F). Take the list from the tree of the merge whose PRODUCTION apply preceded the
dump — not from your working tree, which may hold migrations PRODUCTION has not received — and
recompute the sha line:

```
MERGE=<the merge commit whose Production apply preceded the dump>
{ sed -n '/^#/p' supabase/schema/baseline-carried-migrations.txt
  printf 'baseline-sha256: %s\n' "$(shasum -a 256 supabase/schema/baseline.sql | cut -d' ' -f1)"
  git ls-tree --name-only "$MERGE" supabase/migrations/ | grep '\.sql$' | sed 's#.*/##' | sort
} > /tmp/carried && mv /tmp/carried supabase/schema/baseline-carried-migrations.txt
bash scripts/local-stack/run.sh --check-currency   # expect marker-sha=match defects=0
```

**If this step is skipped,** the lane refuses to boot with `marker-sha-mismatch` — the new dump's
sha256 no longer matches the marker's — rather than replaying against a list that describes a
different dump. That refusal is the point.

**Regenerate-then-shrink.** Each regeneration moves the migrations it now carries from the replay
set into the marker, so the set the lane replays shrinks back toward zero. Refreshing the dump is
therefore periodic upkeep, **not** a per-migration founder action: between regenerations a new
migration simply replays on the lane.

⭐ **AUTOMATED 2026-09-26 (Phase 164.9.5 AUTOREDUMP).** The procedure above now runs by itself.
After `supabase-migrate.yml`'s `apply` job succeeds on `main`, the `redump-dump` job re-dumps
PRODUCTION read-only with the same credential set as `apply`, and the `redump-pr` job proposes
the result as ONE pull request from the fixed branch `automation/baseline-redump`, reused across
applies. The logic lives in `scripts/baseline-redump.mjs`: `--gate-dump` runs in the credentialed
job, `--compose`, `--check-bot-branch` and `--open-or-edit-pr` in the write-token job, so the
PROD credential and the write token never share a job. It REFUSES, and proposes nothing, on any
of: a hit of the secret scan above (the five classes, a Supabase `sb_secret_` key, or a password
in a credential form, in any case: a quoted string after the word, a JSON `"password":` member,
or `password=` in a connection string, a quoted value as pg_dump doubles it (`password=''…''`) included,
while `WHERE password = x` and `password = ''` are not hits; only the count and line numbers are printed, never the
line); a gitleaks finding over the dump (explicit `.gitleaks.toml`, redacted, inline allow
comments ignored, a missing or empty dump refused rather than read as clean); a NUL byte, a
`SET client_encoding` count other than one, or a home-directory path; zero tables or any data
statement; a dump that lost a `CREATE EXTENSION` name the committed dump carries (the same check
reads `CREATE SCHEMA` names too, but that half is forward-looking only: the committed dump has 0
`CREATE SCHEMA` lines, so it covers nothing today);
a `main` that lacks a migration the merge carries (it would pair PROD with a marker that
disagrees with it; a re-run attempt is NOT refused by its number, because this listing check
already judges it, D-32); a marker not taken from the tree of the
applied merge; an artifact whose merge is not an ancestor
of `main`, or whose marker omits a migration `main`'s marker carries and `main`'s checkout still
holds (a migration renamed or deleted on `main` is exempted and named in a `::notice::`); a red currency, content-drift
or staleness gate on the composed tree; the skip trailer in the commit message or the PR text;
a proposal already on the bot branch whose marker carries a migration the composed commit lacks
and `main`'s checkout holds (a re-run of an older run's `redump-pr` never replaces a newer open
proposal); and a commit on the bot branch that the bot did not author, while an open pull request has that
branch as its head (once that pull request is merged or closed, the next run resets the branch). It writes only the six paths PR #864
changed (the dump, the marker, this file, `CHANGELOG.md`, `VERSION`, `package.json`), with
measured values only. It never writes the "what it adds" column; the PR body asks the reviewer
to add it. ⛔ **It never merges.** Its CI runs wait for a human to click
**Approve workflows to run**, and because branch protection is off, a merge with zero completed
checks is possible: read each head-SHA run's conclusion before merging. When the dump and marker
are byte-identical to the committed pair, it opens nothing and prints a `::notice::` instead.
It does the same, and leaves the baseline alone, when `main` already carries a migration the
applied merge lacks (D-31): PROD has not applied that later migration yet, so this dump would be
superseded, and that migration's own apply run re-dumps. That verdict is taken BEFORE the
`CREATE EXTENSION` completeness check, so a superseded re-run is skipped and never refused by it
(R3-01); the secret, gitleaks, integrity and data-statement refusals still run first.
**Recorded limits (D-33).** A dump truncated after its `CREATE EXTENSION` lines is NOT refused:
those lines sit near the top of the file, and the tail-count floor that tried to catch a
truncated dump was reverted by founder decision D-33 because it refused correct dumps (a
`DROP COLUMN` removes column-level `GRANT` lines with no `REVOKE`). Such a dump reaches only the
bot pull request, where the reviewer sees a large deletion; nothing merges without a human. And an
extension dropped on PROD outside a migration (a dashboard or CLI change) makes the next dump
one `CREATE EXTENSION` short, so the completeness check refuses it, and every later migration
merge's re-dump refuses too, until a hand re-dump through `## Regenerating` commits a dump without it.
The manual procedure above REMAINS the fallback, for a refusal that needs a human reading of the
dump, or when the automation is unavailable.

⛔ **CORRECTED 2026-11-27 (Phase 258 REDUMPDIRECT): the re-dump no longer goes through a pull request.** The AUTOMATED paragraph above is kept as lineage; where it says a bot branch, a pull request, a reviewer, **Approve workflows to run** or a human merge, read this paragraph instead. Founder ruling, 2026-11-27: "Push to main directly".
After a succeeded `redump-dump` that found a changed dump, the `redump-push` job runs `scripts/baseline-redump.mjs --compose-and-push`. It composes the same six-path commit onto current `main` and pushes it straight to `main` with the job token. There is no bot branch, no pull request, no click and no human merge. A push refused because `main` moved is retried by re-composing onto the fresh `main`, three attempts at most. Any other refusal fails the job red.
Every refusal listed above still refuses, and a refusal now reaches nowhere but a red job: nothing is pushed and nobody is asked. What verifies the bot commit runs before the push and is all automated. In `redump-dump` it is the five-class secret scan, the sha256-pinned gitleaks scan, the integrity gate, the shape gate (any data statement refuses the dump, so the content is schema only and never table rows) and the marker regeneration. In `redump-push` it is the compose-side re-scan of the same dump, the offline currency, content-drift, staleness and version-bump gates, the staged-set judge and the skip-token judge.
A push made with the workflow token starts no workflow, so the bot commit on `main` carries no CI run. That is its normal shape, by construction, and it is not the skip-trailer failure `CLAUDE.md` describes. The full `ci.yml` and `sql-function-snapshot.yml` verdict on the re-dump tree arrives at the next push to `main`, and Railway deploys the check-less commit.
⚠️ The D-33 recorded limit, now wider: a dump truncated after its `CREATE EXTENSION` lines is still not refused, and with no reviewer it now reaches `main` itself, where the sentence above saying it reaches only a pull request no longer holds. The next push's CI and the next re-dump are its first readers, and the remedy is a hand re-dump through the procedure above.

⚠️ **SP-M03 — the CLAIM used to exceed the COMMAND.** The certification above names five
classes (DSN, `\connect`, `ALTER DATABASE`, JWT, project ref); this grep matched only three
of them. A future regeneration carrying a `\connect` line or a JWT would have passed the
documented check and landed in a PUBLIC repo. The pattern now covers all five, and `-a` is
not optional — this repository contains a MEASURED NUL-bearing file, and grep reports a
NUL-bearing file as clean with exit 1. Today's `baseline.sql` is clean under the FULL set
(re-run independently 2026-08-29, and again on the 2026-09-07 regeneration — the nine NEW
matches for those three words are two `vault.decrypted_secrets` / `decrypted_secret`
IDENTIFIERS and three `COMMENT ON` bodies, carrying no secret VALUE and already shipping
publicly in `supabase/migrations/20260907120000`), so this is forward-looking, not a live
exposure. If you
widen the prose, widen this line in the same edit — that mismatch is the defect class this
whole phase exists to remove.

## What the first use of this file found

Diffing its function names against `supabase/schema/functions/` surfaced
`create_allocator_connected_strategy`: present in production, defined by **no migration in this
repo**. Its own comment points at "migration 043", a legacy numbered file that does not exist
here. Nothing in `src/` calls it.

⚠️ **SP-I05 — this paragraph used to read as a live vulnerability, and it is not one.** It
described the function as `SECURITY DEFINER` + `OWNER TO postgres` + `GRANT ALL … TO
authenticated` writing encrypted credential material, and OMITTED the guards. All three
attributes are true, and the body — re-read from `baseline.sql` on 2026-08-29 — refuses
anything but a self-write:

| Guard | Effect |
|---|---|
| `v_auth_uid UUID := auth.uid();` then `IF v_auth_uid IS NULL THEN RAISE` | no anon caller |
| `IF v_auth_uid <> p_user_id THEN RAISE` | cannot write for another user |
| `IF v_portfolio_owner IS NULL THEN RAISE` | portfolio must exist |
| `IF v_portfolio_owner <> p_user_id THEN RAISE` | portfolio must be the caller's |

It also carries `SET search_path TO 'public', 'pg_catalog'`, which closes the usual
SECURITY DEFINER hazard. **It is not exploitable**, and triaging DRIFT-04 as a security
incident would spend the response budget in the wrong place.

The real issue is GOVERNANCE, and it is unchanged: a production function defined by no
migration, carried by no snapshot, called by nothing in `src/`, and INVISIBLE TO EVERY GATE —
so its next edit is unreviewable by construction. Disposition stays **DROP** (or adopt it
under a migration); that is a founder call, not a remediation deadline.

Neither existing gate could see it. `dump-sql-functions.ts` is hermetic, so a function absent
from the migrations is absent from its input and therefore from its diff. VAC-04 compares
committed snapshots against production bodies, and there is no snapshot to compare. Tracked as **DRIFT-04** in
`TODOS.md` (the missing gate direction is DRIFT-05); the disposition (drop it, or adopt it under a migration) is a founder call.
