# Runbook — Ledger-Refresh Go-Live (LEDGER, Phase 161.1)

**Owner:** founder (both activation ops are LIVE ops — no autonomous run may execute them) ·
**Audience:** whoever activates the recurring ledger refresh ·
**Risk:** activating against a venue that cannot serve the refresh. The cost is NOT what an
earlier draft of this phase assumed — see [Blast radius](#blast-radius--read-this-before-the-pre-flight-not-after-it),
which states the measured cost, the paths that are guarded, and the paths that are not.

## What this activates

After onboarding, a ledger-backed strategy (mt5 / sfox / deribit) was never recomputed. Both daily
strategy crons gate on ccxt-only closed sets, so `strategy_analytics` for these venues went stale
and stayed stale while every status badge stayed green. This runbook registers an **hourly,
staleness-gated, bounded fan-out** that enqueues the **chain tail** (`derive_broker_dailies`,
strategy-mode) for stale ledger strategies. Nothing else changes.

Two migrations carry the mechanism:

| Migration | What it defines |
|---|---|
| `supabase/migrations/20260825120000_ledger_refresh_staleness_view.sql` | `public.ledger_refresh_staleness` — the read-only freshness surface. The measuring instrument for every verification below. |
| `supabase/migrations/20260825130000_ledger_refresh_fanout_dormant.sql` | `public.enqueue_ledger_refresh_for_strategies()` — the zero-argument fan-out, shipped DORMANT. ⚠️ **Lineage since 2026-09-07:** the record of what applied on 2026-08-25, carrying a dated `-- APP-GUC-LINEAGE:` header. The live body is the row below. |
| `supabase/migrations/20260907130000_ledger_refresh_switch_to_system_flags.sql` | ⭐ **Where BOTH fan-out bodies now live.** `CREATE OR REPLACE` of `enqueue_ledger_refresh_for_strategies()` AND `enqueue_ledger_composite_refresh()`, each re-based on its committed snapshot, with Lock B rewritten as a fail-CLOSED read of `public.system_flags` and kept as the FIRST statement. Seeds `('ledger_refresh_enabled', FALSE)`. |

⚠️ **POINTER MOVED 2026-09-07 — this is the case the warning below was written for, and it has now
happened once.** The Step-2 registration statement invokes the body defined in
`20260907130000_ledger_refresh_switch_to_system_flags.sql`, **not** in `20260825130000`. Phase
164.7 moved the switch off an `app.*` GUC because that GUC cannot be set on this platform at all —
both the database-level and the role-level `ALTER … SET` return `42501`, measured on PROD
2026-09-05 — so the activation this runbook exists to perform was, until that migration,
impossible.

⚠️ **The Step-2 registration statement invokes the function body defined in the migration named in
the last row above.** If that migration is ever superseded by a later `CREATE OR REPLACE`, **this
pointer must move with it.** This is not pedantry: this phase's own research found a stale file
pointer keeping a gate green while the body it guarded was one nobody ran. A pointer that has
quietly stopped naming the live body is worse than no pointer, because it is still trusted.

⭐ **2026-11-14 (Phase 214 FRESHTRUTH) — the view gained two columns, `is_closed` and `closed_through`,
and a CLOSED composite no longer reads stale.**
`supabase/migrations/20261114151700_ledger_staleness_closed_composites.sql` re-defines
`public.ledger_refresh_staleness` (the file in the first row above stays as the record of what applied
2026-08-25). `is_closed` is true when the strategy is a composite, every `strategy_keys` member declares a
`window_end`, the latest `window_end` is today or earlier, and `last_return_date` has reached the day before
that end (`window_end` is exclusive); `closed_through` is that last day, NULL otherwise. A closed composite
reads `is_stale = false` and `stale_reason` NULL. Only the `series_behind` reason is excused: a closed
composite whose analytics run failed, is missing, or has an empty series still reads stale with its own
reason, and a composite with one open window, a series one day short, or a future end is not closed. The
composite fan-out is untouched and **stays unscheduled**; it selects on `is_stale`, so it simply stops
seeing a closed composite as a candidate. The manual rollback is
`supabase/migrations/down/20261114151700-rollback.sql`.

⭐ **2026-12-23 (Phase 302 NOCAPDAY) — `last_return_date` is now the last COVERED day, and
`last_return_row_date` is the last day with a return row.**
`supabase/migrations/20261224060000_ledger_staleness_covers_stated_days.sql` is the live definition of
`public.ledger_refresh_staleness`; the two files named above stay as the record of what applied. A day
that the small-balance rule leaves out (`services/tiny_base.py`) is measured but gets no return row, and the
derive states it in `data_quality_flags.tiny_base_days`. Such a day now covers the series once a finished
compute has published it, so a healthy small account no longer reads `series_behind`. ⛔ **To prove that new
bars landed, read `last_return_row_date`**: `last_return_date` can advance on a stated day alone. For an
account under the small-balance rule neither column proves a compute ran; read `analytics_computed_at` and
the job. The manual rollback is `supabase/migrations/down/20261224060000-rollback.sql`.

---

## Blast radius — read this BEFORE the pre-flight, not after it

Every gate below only makes sense once the real cost is known. What follows is **measured at
HEAD**, by reading the code, not recalled.

### The stamp that does the damage

When a derive job fails terminally through `_stamp_strategy_analytics_failed`
(`analytics-service/services/job_worker.py:2601`), the destructive branch
(`:2711-2733`) upserts onto that strategy's `strategy_analytics` row:

| Column | Written |
|---|---|
| `computation_status` | `'failed'` |
| `computation_warned` | `false` |
| `computing_started_at` | `NULL` |
| `computation_error` | the scrubbed message |
| `data_quality_flags` | `{"csv_source": true}` |
| `metrics_json_by_basis` | `NULL` |

…and then calls `_heal_delete_basis_series()` (`:2733`, defined `:2573-2593`), which DELETEs both
the `cash_settlement` and `mark_to_market` rows from `strategy_analytics_series`.

That is an authoritative clear of a live row. `computation_status = 'failed'` un-publishes.

**One thing survives, and the whole recovery hangs off it: the stamp never writes
`returns_series`.** The historical daily series stays on the row. That is why the damage is
confined to the status columns, `metrics_json_by_basis` and the two basis-series rows — all of
which a later successful run rewrites wholesale — and it is what the detection query in
[Rollback part 2](#rollback-part-2-of-2--remediation-find-and-repair-what-a-tick-already-downgraded)
keys on.

### ⚠️ What a mis-ordered activation actually costs — CORRECTED by measurement

An earlier draft of this phase stated that activating with `MT5_ENABLED` false would "downgrade the
whole MT5 cohort at once, on the FIRST tick". **Measured at HEAD, that is false, on two independent
counts.** It is corrected here rather than repeated, because a founder-facing runbook that states a
catastrophe a reader can disprove in five minutes teaches that reader to discard its real
constraints along with the false one.

1. **A disabled venue writes nothing to the analytics row.** The derive arm's MT5 kill-switch
   (`job_worker.py:3685-3690`) returns a permanent `FAILED` **before any stamp**. The
   `process_key_long` mirror (`services/ingestion/long_fetch.py:285-291`) does the same. A
   flag-off tick mints failed `compute_jobs` rows and touches `strategy_analytics` not at all.

2. **A wedged gateway is classified transient, and transient does not stamp.** The `-10005` IPC
   timeout class surfaces as an `Mt5ClientError` that `classify_mt5_login_error` does NOT call
   `auth` → transient return, **no terminal stamp** (`:3962-3969`); a hung read surfaces as
   `asyncio.TimeoutError` → transient, no stamp (`:3790-3815`); a handed-on session
   (`Mt5SessionAbandoned`, `:3816-3870`) and a mismatched terminal (`Mt5AccountMismatchError`,
   `:3871-3902`) likewise. Each is explicitly commented "no user-blame analytics row for a fault
   of ours." Only a genuine credential rejection (`_kind == "auth"`, `:3950`) stamps at all — and
   that path is the one the guard below covers.

3. **On top of both, the D-15 guard.** `job_worker.py:2606-2709` intercepts the stamp when the job
   carries `metadata.source = 'ledger-refresh'` **and** the row's existing `computation_status` is
   in `STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES` (`:576-578` — the PAIR `complete` and
   `complete_with_warnings`). On that path it writes only `computation_error` and
   `computing_started_at = NULL`, skips `_heal_delete_basis_series()`, and returns. Status,
   `computation_warned`, `metrics_json_by_basis`, `returns_series` and both basis-series rows all
   survive.

### ⛔ The residual is real, and it is NOT where the earlier draft looked

Do not read the above as "activation is safe." The guard covers **one** of the terminal-failure
stamps a refresh tick can reach. These are outside it, all measured at HEAD:

| Unguarded destructive stamp | Where | Reachable how |
|---|---|---|
| `_dispose_broker_nav_error` | `job_worker.py:2490-2510` | a structurally unre-priceable NAV input |
| `_mark_insufficient` | `job_worker.py:4671-4697` (+ heal-delete) | fewer than 2 daily-return days reconstructed |
| `_stamp_verdict_failed` | `job_worker.py:4754-4773` | MT5-12 series-completeness verdict refusal |
| **every stamp in the chain tail** | `analytics_runner.py:1316, :1682, :1725, :1778, :1814` | **`compute_analytics_from_csv`, which carries NO marker** |
| the guard's own fallback | `job_worker.py:2669-2678` | the existing-status read raises ⇒ deliberately takes the LOUD path |

**The chain tail is the one that matters most.** `derive_broker_dailies` auto-chains to
`compute_analytics_from_csv`, and `_enqueue_csv_analytics` (`job_worker.py:5344-5348`) passes
`p_strategy_id` and `p_kind` **and nothing else** — no metadata, so no marker, so no guard. This is
threat `T-161.1-21`, recorded ACCEPTED in plan 02: extending metadata propagation there touches a
path every strategy uses and was not done as a drive-by. Consequence for this runbook: **a refresh
whose derive SUCCEEDS and whose analytics hop then fails terminally downgrades a healthy row with
no guard in the way.**

So: the venue-flag gate below is still blocking, because a flag-off tick is pure waste and because
the gate costs nothing; and the remediation procedure is a **required section, not an appendix**,
because the paths it repairs are ones no gate closes.

### The cohort

Per the phase census (`.planning/phases/161.1-.../161.1-CONTEXT.md`, re-measured 2026-08-25):

- **5 ledger strategies visible in the staleness view** — 4 mt5 single-key, 1 deribit composite,
  0 sfox. All 5 read `complete_with_warnings`, a **success** status. There is no already-broken
  ledger row to fail; every strategy a tick touches is one it can only downgrade.
- **4 of those are what the fan-out selects.** The function excludes composites by an explicit
  `is_composite = FALSE` conjunct, so the deribit composite is skipped deliberately; its coverage
  is owed to the separate composite arm on `stitch_composite`. Do not read "5" as the tick size.

These are funded, published strategies.

---

## Pre-flight — ALL BLOCKING

**Any item that does not return its expected answer is an ABORT, not a note-and-continue.** Abort
means: do not run Step 1, do not run Step 2.

### P0 — which database is this? (BLOCKING, and FIRST in every session)

⛔ `current_database()` is `postgres` on BOTH projects and proves nothing. Neither does a green
query or a familiar-looking table. Before any statement in this runbook that WRITES — Step 1,
Step 2, either rollback — run this in the same session:

```sql
SELECT shobj_description(oid, 'pg_database') AS which_database
  FROM pg_database WHERE datname = current_database();
```

- **Expected:** the hand-set marker naming **PROD** (see `CLAUDE.md`, "Which database am I on?").
- **Abort if:** it names anything else, or comes back NULL. A NULL marker means the `COMMENT ON
  DATABASE` was lost; re-set it before writing rather than proceeding on a guess. The Supabase CLI
  and the browser SQL editor have **no** automated production guard — this marker is the only one,
  and this checkout's CLI is linked to production.

### P1 — the A7 tracer passed

The recurring `derive_broker_dailies` → `strategy_analytics` path must have been proven end-to-end
on one real strategy before anything is scheduled. **Executed on PROD 2026-08-25: PASS** —
`last_return_date` moved 2026-08-21 → 2026-08-25 (+4 real bars), status held
`complete_with_warnings`, derive `done` in 35 s, auto-chained `compute_analytics_from_csv` `done`,
44 s total.

If you are re-running this runbook against a materially changed worker, re-run the tracer first
(recipe: `161.1-01-SUMMARY.md`, "A7 MEASUREMENT RECIPE"). Do not schedule an unproven path.

- **Expected:** a recorded tracer PASS.
- **Abort if:** no tracer record, or a tracer whose job went green **without** `last_return_date`
  moving. A green job that changes nothing is not a workaround case — it means the chain tail does
  not reach `strategy_analytics` and the phase must stop and re-plan.

### P2 — both migrations are applied to PROD

```sql
SELECT to_regclass('public.ledger_refresh_staleness')          AS view_present,
       to_regprocedure('public.enqueue_ledger_refresh_for_strategies()') AS fn_present;
```

- **Expected:** both columns non-NULL.
- **Abort if:** either is NULL — the merge did not carry the migration.

⚠️ **ADDED 2026-09-07 — `to_regprocedure` non-NULL is no longer enough.** The function has existed
since 2026-08-25; what Phase 164.7 changed is its BODY. Assert the MECHANISM, not the name:

```sql
SELECT pg_get_functiondef('public.enqueue_ledger_refresh_for_strategies()'::regprocedure) ~ 'system_flags'
         AS guard_is_table_backed;
SELECT key, enabled, updated_at FROM public.system_flags WHERE key = 'ledger_refresh_enabled';
SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'ledger_refresh_fanout';
```

- **Expected:** `guard_is_table_backed = t`; exactly one flag row, `enabled = f` (the seed — the
  switch ships OFF); **zero** cron rows, because Step 2 has not run yet.
- **Abort if:** `guard_is_table_backed = f` — the merge carried `20260825130000` but not
  `20260907130000`, so the body still reads a GUC nobody can set and Step 1 would change nothing
  while every other check read green.
- **Abort if:** the flag row is absent — see Step 1a. Do not INSERT it by hand.

### P3 — ⛔ venue enable flags — THE HARD GATE

A refresh tick for a venue whose flag is off is pure waste and mints failed jobs on funded
accounts. Assert the flag **before** any strategy of that venue can be fanned.

**Part A — the declared value.** From `analytics-service/` with the worker service linked:

```bash
railway variables | grep -E '^\s*│?\s*MT5_ENABLED'
```

- **Expected:** `MT5_ENABLED` present with the exact value `true`. The server-side gate is
  `mt5_enabled_server()` (`analytics-service/services/closed_sets.py:108-109`) and it compares
  `(os.getenv("MT5_ENABLED") or "").strip().lower() == "true"` — fail-closed, so unset, empty,
  `1`, `on` and `yes` are all OFF.
- Likewise `SFOX_ENABLED` before any sfox strategy exists. Today the census has **0** sfox
  strategies, so its arm is unexercised; the assertion becomes load-bearing the day one is
  onboarded.

**Part B — the value the RUNNING worker actually holds.** ⛔ Part A alone does not satisfy this
gate. A variable set without the redeploy that publishes it is a dashboard value the running
process has never seen, and Railway silently SKIPS a deploy when the merge commit's CI check-suite
is red. For the redeploy requirement and the `/health` `git_sha` convergence check, cross-reference
`docs/runbooks/mt5-go-live.md` (Step 6, Pitfall 5) and `docs/runbooks/railway-worker.md`; for the
sFOX equivalent, `docs/runbooks/sfox-go-live.md` (Step 3).

> ⛔ **AMENDED 2026-10-31 (Phase 176 LEGACYRETIRE, D-04):** after PR 2 of the phase no new `refresh_allocator_equity_daily` job is created, so that row of the reading below is expected to stop growing; only `poll_allocator_positions` keeps counting. Original text kept below.

**Part C — the behavioural probe, which is the one that actually proves it.** A declared flag plus
a fresh deploy still does not prove the venue gateway answers. The authoritative evidence is
mt5-keyed jobs **completing recently**, because those only complete when the running worker has the
flag AND the terminal serves the read:

```sql
SELECT cj.kind,
       count(*)          AS done_jobs,
       max(cj.updated_at) AS newest
  FROM compute_jobs cj
  JOIN api_keys ak ON ak.id = cj.api_key_id
 WHERE ak.exchange = 'mt5'
   AND cj.kind IN ('refresh_allocator_equity_daily', 'poll_allocator_positions')
   AND cj.status = 'done'
   AND cj.updated_at > now() - INTERVAL '3 days'
 GROUP BY cj.kind;
```

⚠️ **Repointed 2026-09-16 from `completed_at`, which does not exist on `compute_jobs`** (measured on
PROD 2026-09-12, `ERROR: 42703: column cj.completed_at does not exist`, and re-read from
`supabase/schema/baseline.sql` — the table carries `claimed_at`, `created_at`, `updated_at` and
`next_attempt_at`, no `completed_at`). `updated_at` is the terminal-status timestamp for a `done`
row — the query aborted with 42703 before, it did not return a stale answer.

- **Expected:** both kinds present, each with a healthy count and a `newest` within hours. The
  2026-08-25 pre-tracer reading was **12 `done` of each within 3 days, newest 5 h old**.
- **Abort if:** either kind is absent, or `newest` is stale by more than a day. A stale reading
  means the gateway is wedged (it is on record wedging into `-10005` IPC timeouts three times in a
  single day) or the flag never reached the running process. Clear the wedge per
  `docs/runbooks/mt5-go-live.md` before proceeding.

⚠️ **DATED 2026-09-07 — read this, then run the probe anyway.** Issue **#747** (MT5
`initialize()` → `-6 authorization failed`, raised 2026-09-06 by the Phase 164.1 prober's first
live run) was **CLOSED the same day**: the founder re-logged the terminal over VNC and prober run
**34027776532** read `initialize=true`. ⛔ That does **not** discharge this gate. P3-C is a
BEHAVIOURAL probe over `compute_jobs`, and a closed issue is a statement about the past — the MT5
gateway is on record wedging three times in a single day. **Run the query at activation time and
read its answer.** If the reading is stale, the ABORT rule above applies as written: criterion 3
is then blocked by an operational fault outside this activation, and the honest outcome is to say
so, not to activate around it.

⛔ **DATED 2026-09-16 — the 2026-09-10 and 2026-09-12 readings recorded in this runbook's own prose
(and in `TODOS.md`'s `[PREFLIGHT-P3C-UNRUNNABLE]` / `[164.7-ACTIVATION-DEFERRED]` entries; the latter was closed and deleted 2026-11-23, since PROD's
`ledger_refresh_fanout` job is active and listed in `scripts/prod-prober/cron-manifest.json`) are
DATED, and neither was produced by running this query.** The `completed_at` column did not exist,
so the query aborted 42703 every time it was actually run; both recorded values were derived by
arithmetic from the terminal Journal instead. Re-run this repaired query FRESH at activation time
and record its OUTPUT — do not carry either dated value forward as current. The 2026-09-12
arithmetic reading found `poll_allocator_positions` at **34.7 hours** old, FAILING the one-day
`Abort if` bar above (MT5 was at `-6` that day) — so a DEFER at Step 3 is the expected-value
outcome of a fresh run, not a surprise if it recurs.

### P4 — the BEFORE census

```sql
SELECT strategy_id, exchanges, is_composite, computation_status,
       last_return_date, days_since_last_return, is_stale, stale_reason
  FROM ledger_refresh_staleness
 ORDER BY exchanges, days_since_last_return DESC;
```

**Record this output somewhere outside the SQL session** — a file, a note, anywhere durable. It is
two things at once: the number you watch drain, and the pre-incident snapshot the remediation step
diffs against. A remediation with no BEFORE cannot tell a row a tick broke from a row that was
already failing. Record at minimum: the row count, the per-venue counts, **each row's
`computation_status`**, and the maximum `days_since_last_return`.

- **Expected (2026-08-25 shape):** 5 rows — 4 mt5 single-key, 1 deribit composite; all
  `complete_with_warnings`; all `is_stale = true` with `stale_reason = series_behind`.
  Since 2026-11-14 (Phase 214) a composite whose member windows have all closed no longer appears
  among the `series_behind` rows: it reads `is_stale = false` with `is_closed = true` (see the
  `is_closed` paragraph near the top).

### P5 — worker health and claim role

Confirm the worker is live and consuming (`/health` per `docs/runbooks/railway-worker.md`:
`status: "ok"`, a fresh `worker_last_tick_at`, `git_sha` equal to `main` HEAD), and note the
`WORKER_CLAIM_ROLE` value on the service.

- If it is the default all-kinds value, **the ledger batch and interactive onboarding share one
  queue.** A refresh tick can therefore sit in front of a user's onboarding job. That is a wait,
  not a crash, and it is the shape the v1.11 incident took
  (`docs/runbooks/flipretry-derived-equity-go-live.md`, "Why this document exists").
- ⚠️ State this as a **known condition of activation**, never as a mitigation already in place.
  Nothing in this phase isolates the ledger fan-out onto a dedicated worker. With the measured
  44 s chain cost and a 2-job tick the exposure is small, but it is not zero and it is not
  structurally prevented.

⚠️ **This item's two halves differ, and the difference is deliberate — do not treat them alike.**

- **Worker health is BLOCKING.** **Expected:** `status: "ok"`, `worker_last_tick_at` fresh,
  `git_sha` equal to `main` HEAD. **Abort if:** any of the three fails. A schedule against a dead
  or stale worker is the v1.11 wedge; and a `git_sha` behind `main` is also how a set-but-never-
  published `MT5_ENABLED` slips past P3.
- **The claim-role note is INFORMATIONAL and does not abort.** There is no value of
  `WORKER_CLAIM_ROLE` that blocks activation. Record what it is so that, if onboarding latency is
  reported afterwards, you already know whether the queues were shared.

---

## Step 1 — the activation flag (LIVE op 1 of 2)

The fan-out's first statement is a fail-CLOSED read of `public.system_flags` (migration
`20260907130000_ledger_refresh_switch_to_system_flags.sql`, Lock B in **both** bodies). It opens on
exactly one state: a row with `key = 'ledger_refresh_enabled'` and `enabled = TRUE`. A **missing
row**, a row with `enabled = FALSE`, and a read that **RAISES** (permission denied, table absent,
connection fault) are all dormant — the last logs a `WARNING` carrying its SQLSTATE and returns 0
rather than propagating.

**Op 1 comes first on purpose.** A failure discovered here costs nothing, because nothing can tick
yet: Step 2 has not registered the schedule.

### ⚠️ Steps 1a–1d were REWRITTEN 2026-09-07 — the old ones could not execute

What this runbook used to print, and what those statements actually do on this platform:

| Statement the earlier revision instructed | Measured result on PROD |
|---|---|
| `ALTER DATABASE postgres SET app.ledger_refresh_enabled = 'true'` (old 1a) | **`ERROR: 42501: permission denied to set parameter`** |
| `ALTER ROLE <role> SET app.ledger_refresh_enabled = 'true'` (old 1c) | **`ERROR: 42501: permission denied to set parameter`** |
| `SET app.ledger_refresh_enabled = 'true'` (session-scoped) | ✅ returns `true` |

**Measured 2026-09-05 in the Supabase SQL editor as `postgres`**, all three forms, and recorded in
`.planning/ROADMAP.md` under Phase 164.7. A custom placeholder GUC needs superuser to persist and
`postgres` is not one here. Anyone following the old Step 1 stalled at 1a and then again at 1c.

The third row is why a session GUC can **never** be the out-of-band switch this runbook needs: it
dies with the session that set it, so no operator action outside the tick can reach the tick. That
is the whole reason Phase 164.7 re-based Lock B on a table.

⚠️ **The old 1c's pg_cron-username trap is gone with the mechanism, not merely unmentioned.** It
warned that a role-level GUC applies only to that role's sessions while pg_cron runs each job as
`cron.job.username`, so setting it on the wrong role left the fan-out permanently dormant behind
green checks. A table row is visible to every session and every role that can read
`public.system_flags` — there is no role left to get wrong.

### 1a — throw it

```sql
UPDATE public.system_flags SET enabled = TRUE, updated_at = now() WHERE key = 'ledger_refresh_enabled';
```

(One line on purpose: it is pasted into a SQL editor, and a statement split across lines is a
statement half of which can be pasted.)

- **Expected:** `UPDATE 1`.
- **Abort if:** `UPDATE 0`. The seed row is missing, i.e. `20260907130000` did not apply (it seeds
  `('ledger_refresh_enabled', FALSE)` with `ON CONFLICT DO NOTHING`). ⛔ **Do not INSERT the row by
  hand under incident pressure** — re-check P2 instead. A row no migration owns is a row the next
  apply will not reconcile.

### 1b — verify, in the SAME session

```sql
SELECT key, enabled, updated_at, updated_by
  FROM public.system_flags
 WHERE key = 'ledger_refresh_enabled';
```

- **Expected:** exactly one row, `enabled = t`, `updated_at` within seconds of now.
- **Abort if:** zero rows, or `enabled = f`.

⚠️ **Why the old "disconnect and reconnect" rule no longer applies.** The old database-level form
only reached sessions opened *after* it, so reading it back in the session that ran it proved
nothing — which is why the old 1b insisted on a new session. A **table read is not
session-cached**: the committed row is visible to this session and to every later one, including
every pg_cron tick. Same-session verification is now the correct check, not a weaker one.

### 1c — (deleted)

The role-level fallback and its `cron.job.username` trap are gone; see the correction table above.
There is no fallback to reach for, because on this platform there was never a form of
`ALTER … SET` that worked — which is what made the old fallback dangerous rather than merely
redundant.

### 1d — the execution record (OQ-3 is CLOSED)

⭐ **Open question OQ-3 — "which form persisted the setting?" — is closed by measurement, and the
answer is NEITHER.** The 2026-09-05 table above settles it, so nothing is owed to this runbook's
own execution any more.

What the execution record takes instead:

- the `updated_at` and `updated_by` returned by 1b, and
- the P0 which-database marker output, from the same session.

---

## Step 2 — the schedule (LIVE op 2 of 2)

⛔ **MEASURED 2026-09-07: the schedule is NOT REGISTERED on PROD, so activation is TWO live ops —
not one.** `scripts/prod-prober/cron-manifest.json`, captured from production by the Phase 164.1
prober, holds **14 jobnames and none of them is `ledger_refresh_fanout`**; `161.1-VERIFICATION.md`
measured the same absence on 2026-08-28. Throwing the flag in Step 1 therefore changes nothing on
its own — the body is dormant because no job calls it as well as because the flag was off. Both
ops are required, in this order, and both are LIVE.

```sql
SELECT cron.schedule(
  'ledger_refresh_fanout',
  '25 * * * *',
  $$SELECT public.enqueue_ledger_refresh_for_strategies();$$
);
```

**Minute 25 is chosen, not arbitrary.** It clears the `*/15` reaper grid
(`reap_strategy_analytics_stuck_computing`, minutes 0/15/30/45), the hourly
`match_engine_cron` at `:00`, the `reconcile_dropped_enqueue_sweep` at `:35`, the
`retention_compute_jobs_orphaned_running` terminalizer at `:50`, and every occupied daily slot
(03:00, 03:05, 03:10, 03:15, 03:20, 03:30, 04:00, 04:15, 05:00, 05:30 UTC).

> **MOVED 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, D-03).** The daily chain now runs at
> 00:05Z (benchmark), 00:10Z (trade-sync tick) and 00:40Z (allocator derive) from the live move
> recorded in `docs/runbooks/navmtm-chain-move-go-live.md`. Minute 25 still clears all
> three, so this choice stands; the merge hold for a ledger-refresh change is 00:00-01:45 UTC from
> that move.

**Verify:**

```sql
SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'ledger_refresh_fanout';
```

- **Expected:** one row, `25 * * * *`, `active = t`.

### ⛔ **This statement lives HERE and NEVER in a migration.**

**Migrations auto-apply to PROD on merge.** A merge whose worker deploy is then silently skipped —
Railway skips the deploy when the merge commit's CI check-suite is red — starts a schedule against
a worker that cannot serve it. That is the v1.11 wedge recreated verbatim, and it is the standing
rule at `docs/runbooks/flipretry-derived-equity-go-live.md:169`. Both ledger-refresh migrations
were verified at merge to contain **zero** pg_cron registration verbs, and a static gate keeps them
that way. Live pg_cron state and git therefore diverge **on purpose**.

### 2e — re-capture the cron manifest, IMMEDIATELY after registering

⚠️ **ADDED 2026-09-07 — this is part of the operation, not follow-up.** The Phase 164.1
`cron-drift` prober arm compares live `cron.job` against the committed manifest by **jobname set
equality first**. The moment Step 2 succeeds, PROD carries a 15th job the manifest does not, and
the arm reports drift on every run until the manifest is re-captured. That is not a false positive
to wait out — it is the arm doing its job, and leaving it red teaches the next reader to ignore it.

```bash
node scripts/prod-prober/run.mjs --capture-manifest --out scripts/prod-prober/cron-manifest.json
```

Then **read the `command` text of every job in the resulting diff before committing.** The manifest
is a committed, world-readable file in a public repository, and each command string was
individually approved for publication when it was first captured. Commit it as its own reviewed
change.

- **Expected:** the diff ADDS exactly one job — `ledger_refresh_fanout`, `25 * * * *`, active — and
  changes nothing else.
- **Abort if:** any other job moved. A second unexplained difference means PROD drifted somewhere
  this runbook is not looking, and committing the manifest would bless it.

---

## First tick — what to expect

The function returns the number of jobs **actually inserted** (not called — it pre-counts, see
`20260825130000:365-378`).

Bounds: **per-tick LIMIT 4, per-venue rank cap 2, 20-hour attempt cooldown.** The cooldown is the
binding bound; the LIMIT is a burst/smoothing cap.

**For the current backlog:** all 4 fan-out-eligible strategies share one venue, so the **per-venue
cap of 2 binds** — the tick enqueues **2**, and the 20-hour cooldown excludes those 2 from the next
tick. The backlog therefore clears in **2 ticks ≈ 2 hours**. In general, a single-venue backlog of
B strategies takes `ceil(B / 2)` hours; a multi-venue backlog takes `ceil(B / min(4, 2 × venues))`
hours.

**Say the trade honestly:** a slow, observable catch-up was chosen over a fast one because a fast
one is the wedge. The measured chain cost is 44 s against a 1500 s ceiling — about 34× conservative
— so the bounds are far larger than this cohort needs. They are a ceiling, not an estimate, and
they are not retuned on one measurement.

---

## Watching it

Re-run the P4 census query. Then:

```sql
SELECT cj.kind, cj.status, cj.created_at, cj.updated_at,
       cj.updated_at - cj.claimed_at AS duration,
       cj.error_message
  FROM compute_jobs cj
 WHERE cj.metadata ->> 'source' = 'ledger-refresh'
    OR (cj.kind = 'compute_analytics_from_csv'
        AND cj.created_at > now() - INTERVAL '4 hours')
 ORDER BY cj.created_at DESC
 LIMIT 20;
```

⚠️ **Repointed 2026-09-16 from `completed_at`** (does not exist on `compute_jobs` — measured on PROD
2026-09-12, `ERROR: 42703`, re-read from `supabase/schema/baseline.sql`). `updated_at` is the
terminal-status timestamp for a `done` row. The `duration` expression therefore changed meaning:
`updated_at - claimed_at` is a PROXY for completion latency, not an exact completion duration — it
is only meaningful for a row whose terminal `status` is `done`, since `updated_at` moves on any
write to the row, not only on completion.

**Success is the stale count going down and the maximum `days_since_last_return` going down.**

⚠️ **A job reaching a green terminal status is NOT success.** The defect this phase fixes wore a
green badge for weeks — re-enqueuing `process_key_long` returns `DONE` on a published strategy and
leaves `strategy_analytics` untouched. **Check the view, not the job.**

### Did the tick itself run, and how much did it enqueue?

```sql
SELECT d.start_time, d.status, d.return_message
  FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid
 WHERE j.jobname = 'ledger_refresh_fanout'
 ORDER BY d.start_time DESC LIMIT 3;

SELECT count(*) AS enqueued_this_tick
  FROM compute_jobs
 WHERE metadata ->> 'source' = 'ledger-refresh'
   AND created_at > now() - INTERVAL '65 minutes';
```

- **Expected:** `succeeded`, and `enqueued_this_tick = 2` for the four-strategy single-venue
  backlog (the per-venue cap of 2 binds — see "First tick"). The count the function returns is a
  NOTICE and does not reach `return_message`, which is why the second query exists at all.
- A `failed` run rolled its whole tick back: nothing it enqueued and no failure row survived. Since
  the Phase 164.6 round-2 fix the fan-out raises on purpose in ONE case only, when the failure row's
  own write failed on a tick that enqueued nothing. Its `return_message` then starts with
  `enqueue_ledger_refresh_for_strategies: failure instrument write failed`. Any other failed run is
  an error the fan-out did not handle. A tick whose candidates failed is NOT a failed run any more;
  see the next subsection. The prod prober's cron-obs arm reports a failed run as
  `cron-ledger-fanout-failed`.
- ⚠️ Neither of these is success. They tell you the mechanism fired; the census above tells you it
  worked.

#### Did a candidate fail to enqueue this tick? (Phase 164.6, OPS-08-F2)

Since migration `20260924120000_ledger_fanout_failure_count.sql`, a tick in which any candidate's
enqueue raised writes **exactly one** `public.cron_runs` row. Its `error` is
`candidate_enqueue_failed` and its `metadata` carries the failed, enqueued and lost-race counts. Both
fan-outs write it under the same `cron_name`. Since the Phase 164.6 round-2 fix, the tick then
COMMITS whether or not it enqueued anything: the all-candidates-failed raise is gone, so the row
survives and the 20-hour skip below always has something to read.

The one exception is the row's own write failing:

- **On a tick that enqueued nothing**, the fan-out RAISES `failure instrument write failed`, and the
  scheduler records the run as `failed`. The first query in "Did the tick itself run" above shows
  it. There was nothing enqueued to lose.
- **On a tick that enqueued something**, it only raises a Postgres `WARNING` and returns, so the
  good enqueues are kept. See the "Zero rows is not proof of health" bullet below.

**What the prod prober watches.** Its cron-obs arm reads the `ledger_refresh_fanout` job every run
and counts, never selecting a message or `metadata`:

| count | window | defect |
|---|---|---|
| runs started | 3 h | `cron-ledger-fanout-absent` when fewer than 2 (the job is hourly) |
| runs finished outside the success form, `1 row` or `SELECT 1` | 3 h | `cron-ledger-fanout-failed` |
| runs with no end time, started over 30 minutes ago | 24 h | `cron-ledger-fanout-stuck` |
| `candidate_enqueue_failed` rows, by `completed_at` | 21 h | `cron-ledger-fanout-candidate-failed` |

- The failed-run count is taken from the SUCCESS form, so it also catches a pg_cron start failure or
  an error with no `CONTEXT` line. How many of those runs name the function is printed beside it as
  a classification only, telling you whether to start from the function body or from pg_cron.
- A stuck run holds the fan-out's advisory lock, so every later tick skips and finishes in the
  success form. Nothing else would show it.
- 21 hours covers the 20-hour skip plus one tick, so one failed candidate stays alerted for as long as
  it is being skipped. The count clears by itself.
- ⚠️ **Assumption the first PROD prober run measures.** A succeeded run records `1 row` (pg_cron in
  connection mode) or `SELECT 1` (background-worker mode). PROD's succeeded fan-out runs were
  recorded as `1 row` in the Phase 164.5.1.1 session, but no failed PROD run has been observed. If
  PROD records any other success form, every run reads as failed and the arm goes red on its first
  run. That is loud, never silent.

A tick with no failure writes nothing. Run this in the admin SQL editor (row security admits
platform admins and `service_role` only):

```sql
SELECT completed_at,
       error,
       metadata->>'function'                  AS fn,
       (metadata->>'failed_count')::int       AS failed,
       (metadata->>'enqueued_count')::int     AS enqueued,
       (metadata->>'lost_race_count')::int    AS lost_race
  FROM public.cron_runs
 WHERE cron_name = 'ledger_refresh_fanout'
   AND error = 'candidate_enqueue_failed'
   AND completed_at > now() - INTERVAL '65 minutes'
 ORDER BY completed_at DESC;
```

- **Expected:** zero rows in the last tick's window. A row means that tick recorded `failed`
  candidates, enqueued `enqueued` others (possibly 0), and committed. `fn` names the fan-out that wrote it
  (`enqueue_ledger_refresh_for_strategies` or `enqueue_ledger_composite_refresh`).
- ⚠️ **Zero rows is not proof of health.** Two failures leave no row here:
  - a tick that enqueued nothing and whose failure-row write failed. It raised, so read the run's
    `status` in the first query above instead. The prober reports it as
    `cron-ledger-fanout-failed`;
  - ⚠️ **recorded, not fixed (review L1):** a tick that enqueued something but whose failure-row
    write itself failed. That leaves only a Postgres `WARNING` (`failure instrument write failed`),
    which nothing reads, and the run finishes in the success form. It takes two independent faults,
    a failing candidate and a failing `cron_runs` write. It is SILENT to the prober. Only the census
    above catches it, as a strategy that stays stale.
- **History, not this tick.** Drop the `completed_at` line and add `LIMIT 20` to list older failure
  rows. `cron_runs` is never purged, so without the window the query returns rows forever once any
  tick has failed, and "zero rows" stops meaning anything.
- ⛔ **The per-target list is deliberately NOT selected.** The row's `metadata` also holds the
  failed strategy ids with their SQLSTATEs, but runbook output gets pasted into this public
  repository. Read the ids in the editor if you need them to repair a cause, and never paste them.
- **The function's return value still means jobs INSERTED** (D-10). A tick that returns `2` beside a
  failure row enqueued 2 and failed `failed` more. The return value is not a failure signal; the
  row and the run's `status` are.
- ⚠️ **Since Phase 164.6, a `cron_runs` row under `ledger_refresh_fanout` is no longer proof of
  dormancy.** It may be a per-candidate failure row. The two dormancy causes (`flag_read_failed`,
  `flag_row_invisible_or_absent`) and `candidate_enqueue_failed` share that `cron_name`, so any
  "is it dormant?" reading must filter on `error` (or `metadata->>'cause'`), never on the
  `cron_name` alone. Earlier readings that counted rows under `ledger_refresh_fanout` predate the
  failure row and are not a template.
- **How the fan-out behaves around a failure** (the migration is the source of truth; this list
  describes it and promises nothing beyond it):
  - **What is watched.** Every tick with a failed candidate, whether or not it enqueued anything,
    through the prober's failure-row count (the table above). A failed, stuck or missing run of the
    `ledger_refresh_fanout` job, through the prober's run counts.
  - ⚠️ **What is NOT watched.** The COMPOSITE fan-out's own runs. Its failure rows share the
    `cron_name` and are counted, but the prober reads only the `ledger_refresh_fanout` job's runs,
    so a failed or stuck composite run is invisible. The composite is dormant today; closing this
    is a scheduling precondition, and since Phase 164.6.7 (2026-09-25) it is the ONLY one still
    blocking: see item 6 of `[164.6-COMPOSITE-CLAIMTIME-SNAPSHOT]` below. Also
    not watched: the two-fault case in the "Zero rows" bullet above (L1).
    ⛔ **CORRECTED 2026-09-25 (Phase 164.6.7 round-1 review WR-04):** "the ONLY one still
    blocking" was wrong. TWO preconditions still block the composite schedule: item 6 (its runs
    are not watched) and item 7 (the re-read residue `[164.6.7-COMPOSITE-REREAD-RESIDUE]`). The
    sentence above is kept as lineage.
  - **A failed candidate is skipped for 20 hours.** The candidate query excludes any strategy named
    in a failure row written in the last 20 hours, the same window as the attempt cooldown, so a
    poisoned candidate no longer takes the same slot every tick and a healthy candidate takes it.
    Since the round-2 fix the failure row survives every tick, all-failed ones included, so this
    also holds when both per-venue slots, or the whole composite cohort, are poisoned. It does not
    hold on the one tick whose failure-row write failed, because no row exists to read.
  - **Only a lost enqueue race is not a failure.** SQLSTATE `40001` (serialization failure) means
    another writer won the enqueue race and is already serving the strategy. It is counted in
    `lost_race`, never names a strategy, never skips it for 20 hours and never writes a row on its
    own. SQLSTATE `40P01` (deadlock) is NOT a lost race: the other party can be any lock holder,
    such as a worker updating the row, so nothing guarantees a job exists for the strategy. Since
    the round-2 fix a deadlock is counted as a failure, named in the failure row and skipped for
    20 hours like any other.

### A `status = 'ok'` row under `ledger_refresh_fanout` is a skip-count row (Phase 214 FRESHTRUTH, 2026-11-14)

Since migration `20261114152300_ledger_fanout_no_advance_weekly_cap.sql` (founder decision, Phase 214
SC-2), a tick that holds one or more strategies back ONLY because of the no-advance weekly cap writes
**one** `public.cron_runs` row under `cron_name = 'ledger_refresh_fanout'`. The cap: a strategy whose completed
refresh cannot move its series gets a 7-day attempt cooldown instead of the 20-hour one, and is admitted again
once its last attempt is older than that, never excluded. Since migration `20261206103400_ledger_fanout_key_ahead_releases_cap.sql` (Phase 266
KEYAHEADCAP, founder ruling 2026-12-06) the cap does not apply to a strategy whose own key already holds a key-mode
`csv_daily_returns` day dated after its last return date: such a strategy is back on the 20-hour cooldown and is never
named in a skip row.

- **Row shape.** `status = 'ok'`, `error IS NULL`, `metadata->>'cause' = 'no_advance_weekly_cap'`,
  `metadata->>'skipped_count'`, and `metadata->'skipped_targets'`, which names each capped strategy with
  `days_unmoved`, the days since its series last advanced. One row per tick that capped something, and
  **no row on a tick that capped nothing**.
- **It is not a failure.** Its `error` is NULL, so the prober's `candidate_enqueue_failed` count does not
  include it, the failed-attempt cooldown does not read it, and the trigger that refuses a failure row does
  not match it. A capped strategy is waiting for its week to pass, which is the cap working.
- **Only the cap's own skips are counted.** A strategy enqueued this tick, one inside the ordinary 20-hour
  cooldown, one with an ineligible key, one whose marks are paused and, since Phase 266, one whose own key holds a
  newer key-mode day (the cap does not apply to it, even when it loses its slot to the per-venue cap or the per-tick
  limit) are not named.
- ⚠️ **Growth.** At most one row per tick, about 8.8 thousand rows a year if something stays capped all year,
  and `cron_runs` is never purged. Always read with a window and a `cause` filter.
- ⛔ **The per-target list holds strategy ids.** Read it in the admin editor and never paste it into this
  repository. The query below deliberately selects counts only.

```sql
SELECT completed_at,
       (metadata->>'skipped_count')::int AS capped
  FROM public.cron_runs
 WHERE cron_name = 'ledger_refresh_fanout'
   AND metadata->>'cause' = 'no_advance_weekly_cap'
   AND completed_at > now() - INTERVAL '65 minutes'
 ORDER BY completed_at DESC;
```

### A strategy whose marks paused is re-admitted weekly, not daily (Phase 174 MARKPAUSE)

Since migration `20261030120000_ledger_fanout_marks_paused_weekly.sql` (founder decision D-01,
2026-10-27, refined by D-04), the single-key fan-out gives a strategy whose
`strategy_analytics.data_quality_flags` carries a `marks_trailing_since` date that is **3 or more
days old** a **7-day** attempt cooldown instead of the 20-hour one. A younger pause (one transient
refusal that clears the next day), a missing value and a malformed value keep the 20-hour
cooldown, as does every other stale strategy.

- **What it changes.** A strategy whose marks paused stays stale (its returns series stops
  advancing), so it used to be re-derived about once a day for as long as the pause lasted. It is now
  re-derived once a week. The pause throttles and never excludes: once no attempt is younger than 7
  days the strategy is admitted again, and its derive either clears the flag (marks resumed, back
  to the daily window) or stamps it again (still paused, next attempt a week away).
- **What it does not change.** The staleness view, the composite fan-out, the per-venue cap, the
  per-tick limit, the failed-attempt cooldown and the return value are untouched. Nothing is
  scheduled or activated by the migration.
- **How to see it.** Read-only. Attempts per paused strategy, newest first; a healthy paused
  strategy paused for 3 or more days shows one derive chain (a `derive_broker_dailies` row and the
  analytics job it chains to) per 7 days, not one per day:

```sql
SELECT sa.strategy_id,
       sa.data_quality_flags ->> 'marks_trailing_since' AS paused_since,
       count(*) FILTER (WHERE cj.kind = 'derive_broker_dailies'
                          AND cj.created_at > now() - interval '7 days') AS derives_7d,
       max(cj.created_at) AS last_attempt
  FROM public.strategy_analytics sa
  LEFT JOIN public.compute_jobs cj
    ON cj.strategy_id = sa.strategy_id
   AND cj.kind IN ('derive_broker_dailies', 'compute_analytics_from_csv')
 WHERE sa.data_quality_flags ? 'marks_trailing_since'
 GROUP BY sa.strategy_id, sa.data_quality_flags
 ORDER BY last_attempt DESC NULLS LAST;
```

- **Retention is not the limit.** `compute_jobs` keeps finished rows 30 days and failed rows 90
  (cron manifest `retention_compute_jobs_done` / `_failed`), both longer than the 7-day window, so
  the sweeper never erases the attempt that keeps a paused strategy out of the candidate list.
- **Gate.** Arms P1 to P4 of `supabase/tests/test_ledger_refresh_fanout.sql`: a strategy paused 5
  days with a 2-day-old attempt is not enqueued, the identical unpaused one is, one paused only
  yesterday with the same attempt is, and one paused 12 days with an 8-day-old attempt is.

### Proving the kill switch — with the schedule still firing

This is the property the rejected `SET app.… ; SELECT …` workaround would have destroyed: a caller
that sets the flag on itself can never be switched off from outside.

```sql
UPDATE public.system_flags SET enabled = FALSE, updated_at = now() WHERE key = 'ledger_refresh_enabled';
SELECT key, enabled, updated_at FROM public.system_flags WHERE key = 'ledger_refresh_enabled';
```

Record that `updated_at` — it is the flip timestamp the next query needs. Then, after the next
`:25` tick, **with the schedule STILL registered**:

```sql
SELECT d.start_time, d.status
  FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid
 WHERE j.jobname = 'ledger_refresh_fanout' ORDER BY d.start_time DESC LIMIT 1;

SELECT count(*) AS enqueued_since_flip
  FROM compute_jobs
 WHERE metadata ->> 'source' = 'ledger-refresh'
   AND created_at > '<the updated_at recorded above>';
```

- **Expected:** the tick `succeeded` (it RAN) **and** `enqueued_since_flip = 0` (it did nothing).
  ⛔ Both halves are the assertion. A tick that did not run proves nothing about the switch.

---

## Rollback, part 1 of 2 — stop the bleeding

Two levels, fastest first.

### FAST — flip the activation flag off

```sql
UPDATE public.system_flags SET enabled = FALSE, updated_at = now() WHERE key = 'ledger_refresh_enabled';
```

- **Expected:** `UPDATE 1`.

Verify in the **same session** — a table read is not session-cached:

```sql
SELECT key, enabled, updated_at FROM public.system_flags WHERE key = 'ledger_refresh_enabled';
```

- **Expected:** `enabled = f`.

Then confirm the next tick enqueues nothing. The schedule keeps firing, Lock B reads `FALSE` and
the function returns 0. **No schedule operation, no deploy, no migration** — and, unlike the
mechanism this replaced, effective for the very next tick rather than only for sessions opened
afterwards.

⚠️ **REWRITTEN 2026-09-07, and this was the more dangerous half.** This section used to instruct `ALTER DATABASE postgres SET app.ledger_refresh_enabled = 'false'`, which returns **`42501: permission denied to set parameter`**, followed by a role-level reset with the identical result (both measured 2026-09-05 in the SQL editor as `postgres`; the table is in Step 1's correction block). A rollback that cannot execute is discovered under incident pressure, which is why it was corrected in the same commit as Step 1 rather than after it. There is no role-level reset left to remember: the flag is one row, visible to every session.

### FULL — unschedule the job

```sql
SELECT cron.unschedule('ledger_refresh_fanout');
```

**Verify:**

```sql
SELECT count(*) AS still_scheduled FROM cron.job WHERE jobname = 'ledger_refresh_fanout';
```

- **Expected:** `0`.

### Already-queued jobs

Neither rollback cancels jobs already enqueued. Inspect them:

```sql
SELECT id, kind, status, created_at
  FROM compute_jobs
 WHERE metadata ->> 'source' = 'ledger-refresh'
   AND status IN ('pending', 'running', 'done_pending_children', 'failed_retry')
 ORDER BY created_at;
```

The existing orphan-terminalizer (`retention_compute_jobs_orphaned_running`, hourly at `:50`) and
the stuck-row reaper (`reap_strategy_analytics_stuck_computing`, `*/15`) own these rows from here.
**Do not add a third mechanism racing them.**

### ⛔ Hand-off

**Stopping the schedule stops FUTURE damage and repairs nothing.** If any tick already ran, part 2
is mandatory.

---

## Rollback, part 2 of 2 — remediation: find and repair what a tick already downgraded

This section is the reason the rollback is a rollback.

### 1. Detect

⚠️ **Do not filter on the fan-out marker alone.** Per the blast-radius section, the marker-carrying
derive job is the path that is **guarded** — a marked derive failing on a terminal-success row
leaves no downgrade to find. The damage that does occur comes overwhelmingly from the **unmarked
chain-tail** `compute_analytics_from_csv` job, which carries no metadata at all. A detection query
keyed only on `metadata ->> 'source' = 'ledger-refresh'` would return zero rows on exactly the
incident you are investigating.

⛔ **If what you observe contradicts the blast-radius section, believe the observation.** That
section is a reading of the code at one commit; a later change can move any of those citations. If
you see a downgrade on a path the section calls impossible — a flag-off tick that DID clear statuses,
say — do not dismiss it because the runbook says it cannot happen. Proceed with the remediation
below exactly as written (it keys on damage, not on cause, so it works regardless), and then
re-measure the cited line ranges and correct this document.

Detect on the **damage**, and attribute with the job history:

```sql
SELECT sa.strategy_id,
       sa.computation_status,
       sa.computation_error,
       sa.metrics_json_by_basis IS NULL AS by_basis_cleared,
       jsonb_array_length(sa.returns_series) AS series_len,
       tail.kind        AS attributing_kind,
       tail.status      AS attributing_status,
       tail.updated_at
  FROM strategy_analytics sa
  JOIN LATERAL (
         SELECT cj.kind, cj.status, cj.updated_at
           FROM compute_jobs cj
          WHERE cj.strategy_id = sa.strategy_id
            AND cj.kind IN ('derive_broker_dailies', 'compute_analytics_from_csv')
            AND cj.created_at > now() - INTERVAL '48 hours'
          ORDER BY cj.created_at DESC
          LIMIT 1
       ) AS tail ON TRUE
 WHERE sa.computation_status = 'failed'
   AND jsonb_typeof(sa.returns_series) = 'array'
   AND jsonb_array_length(sa.returns_series) > 0
   AND EXISTS (
         SELECT 1 FROM compute_jobs m
          WHERE m.strategy_id = sa.strategy_id
            AND m.metadata ->> 'source' = 'ledger-refresh'
            AND m.created_at > now() - INTERVAL '48 hours'
       )
 ORDER BY tail.updated_at DESC NULLS LAST;
```

⚠️ **Repointed 2026-09-16 from `completed_at`** (does not exist on `compute_jobs` — measured on PROD
2026-09-12, `ERROR: 42703`, re-read from `supabase/schema/baseline.sql`). `updated_at` is the
terminal-status timestamp for a `done` row.

Each conjunct, and why none may be dropped:

- **`computation_status = 'failed'`** — the downgrade itself. This is the damage.
- **`returns_series` is a NON-EMPTY array** — ⛔ **this is the one a reader drops, and it is
  load-bearing.** The failure stamp never writes `returns_series`, so a surviving series is what
  distinguishes *a row a tick knocked down* from *a row that never had analytics at all*. Drop it
  and you sweep in every never-computed strategy and "repair" rows that were never damaged.
- **an `EXISTS` on a marked job within the window** — attribution. It proves the fan-out ran
  against this strategy at all. It is deliberately an `EXISTS` on the *marked derive*, not a filter
  on the *failing* job, because the failing job is usually the unmarked chain tail enqueued by that
  derive.
- **the `LATERAL` most-recent job** — shows you *which* hop failed, which tells you whether you are
  looking at a guarded path that fell through or the unguarded tail.
- **the 48-hour windows** — widen them to cover however long the schedule was live.

**Then diff against the P4 BEFORE census.** Treat a row as tick damage **only** if its recorded
BEFORE `computation_status` was in the success pair (`complete` / `complete_with_warnings`). The
census is what makes this a diff rather than a guess. A row that was already `failed` before
activation is not yours to repair here.

### 2. Repair — cause FIRST, then one strategy at a time

⛔ **Correct the cause before enqueuing anything.** Set the venue flag true and redeploy the worker,
or clear the wedged gateway per `docs/runbooks/mt5-go-live.md`. Then **re-assert pre-flight P3 in
full — Parts A, B and C.** A repair run against an uncorrected cause is just another tick.

Then, for **each** affected strategy, re-run the chain by hand exactly as the A7 tracer did — one
job, one strategy, with a repair-specific marker:

```sql
SELECT enqueue_compute_job(
         p_strategy_id := '<one affected strategy id>',
         p_kind        := 'derive_broker_dailies',
         p_metadata    := jsonb_build_object('source', 'ledger-refresh-repair'));
```

- ⛔ `p_strategy_id` **ALONE**. `enqueue_compute_job` enforces exactly-one-of
  `{p_strategy_id, p_allocator_id, p_api_key_id}` and raises SQLSTATE `22023` otherwise — measured
  on PROD during the A7 tracer.
- The marker `ledger-refresh-repair` is deliberately distinct from the fan-out's `ledger-refresh`
  and from the tracer's `ledger-refresh-tracer`, so repair jobs can never be swept into either
  population. ⚠️ Note the consequence: because it is not `ledger-refresh`, the D-15 non-destructive
  guard does **not** apply to a repair job. That is correct — a repair either succeeds or you want
  to see it fail loudly — but it means a failed repair on an already-`failed` row is a no-op, not a
  fresh injury.
- **Do not batch.** One at a time, watched to completion. MT5 serialises on a single shared
  terminal.
- **Do not re-enable the schedule to do the repair for you.**

### 3. Verify the repair — per row, all three assertions

For each repaired strategy:

```sql
SELECT computation_status,
       metrics_json_by_basis IS NOT NULL AS by_basis_present,
       last_return_date, last_return_row_date, days_since_last_return, is_stale, stale_reason
  FROM ledger_refresh_staleness
 WHERE strategy_id = '<that id>';
```

Assert **all three**:

1. `computation_status` is back in the success pair — `complete` or `complete_with_warnings`.
2. `metrics_json_by_basis` is **non-null** again.
3. `last_return_date` **advanced** (since 2026-12-23 this is the last covered day; `last_return_row_date`
   is the one that proves new bars).

⛔ **All three, not just the first.** A status alone flipping green is the exact shape of defect
this phase exists to eliminate — the whole phase started because a green badge sat over a strategy
that had not recomputed in weeks. And `metrics_json_by_basis` is the column the failure stamp
cleared, so a green status over a still-null by-basis column is a half-repair that looks whole.

⚠️ On assertion 2, one honest caveat: `metrics_json_by_basis` was measured **already NULL on all 4
production mt5 rows** before any of this ran. For that cohort a null by-basis column is the normal
state, not evidence of damage — so compare against **that row's P4 BEFORE value**, not against
"non-null" as an absolute. Assertions 1 and 3 carry the weight for those rows.

### 4. When the repair cannot succeed

If the venue is still down, the row stays `failed`. **That is an accepted, recorded state.**

⛔ **Do NOT hand-edit `strategy_analytics` to restore a success status or to re-populate
`metrics_json_by_basis`.** A status not produced by a real run is a fabricated green badge, which is
the precise failure mode this phase was opened to remove. Writing one by hand would make this
runbook the cause of the defect it exists to repair.

Instead: record the affected **count** and the **date** in `TODOS.md`, and re-run the repair when
the venue returns.

---

## ⛔ Before the COMPOSITE fan-out is ever scheduled — BLOCKING precondition [164.6-COMPOSITE-CLAIMTIME-SNAPSHOT]

This runbook activates the single-key fan-out only. Its composite twin gets no activation steps
here, but this precondition sits here because this is where a reader would go to schedule it.

1. **Where it stands.** `public.enqueue_ledger_composite_refresh()` is DORMANT. No `cron.schedule`
   registration names it, and no migration may add one (the rule under Step 2 applies to it
   unchanged).
2. ✅ **MET by Phase 164.6.7 COMPOSITECLAIMSNAPSHOT (2026-09-25).** The `_stamp_failed` closure
   of `run_stitch_composite_job` in `analytics-service/services/job_worker.py` now re-reads the
   LIVE `compute_jobs` row through `_refresh_marker_still_on_row` before it honours the
   `ledger-refresh-composite` marker, the same helper the single-key honour sites use. The
   claim-time snapshot is still the first filter, and the live read can only narrow it: a marker
   retracted after the claim, a missing row, or a re-read that fails all take the loud path.
   ⚠️ **Changed 2026-09-25 (round-1 silent-failure review SFH-01, orchestrator decision, CONTEXT
   D-09), and it narrows the sentence above.** The line is drawn between a read that FAILED and a
   read that ANSWERED. `_refresh_marker_still_on_row` now returns a `MarkerLiveState`, and it
   reads through `db_read_with_retry`, so a gateway 504 is retried inside that helper's budget
   first. If the read still raises, the state is `READ_ERROR`. It is logged at ERROR and sent to
   Sentry. The composite honour site in `_stamp_failed` then writes NOTHING to
   `strategy_analytics` and raises `RefreshMarkerRereadUnavailable`, which `classify_exception`
   maps to TRANSIENT, so the queue retries the whole job. If the retry budget runs out, the job
   ends `failed_final` with no terminal stamp from this site. Every DEFINITIVE answer other than
   `PRESENT` still takes the loud path, and that loud path is an un-publish: `RETRACTED`,
   `OTHER_SOURCE` (another source, no source, or non-dict metadata), `NO_ROW` and `NO_ID`. Only
   `RETRACTED` is logged as a user-initiated retraction. `NO_ROW` and `NO_ID` go out at ERROR as
   invariant breaches. ⚠️ This is the COMPOSITE site only. The single-key stamp closure in
   `run_derive_broker_dailies_job` still takes the loud path on `READ_ERROR`. ⛔ At scheduling
   time, read the `READ_ERROR` arm of the composite honour site on the DEPLOYED commit. On a
   commit older than this change, "a re-read that fails" above still means the loud path, which
   is an un-publish.
   ⛔ **CORRECTED 2026-09-26 (orchestrator decision, CONTEXT D-09 amendment), the scope sentence
   above ("This is the COMPOSITE site only …") kept as lineage.** The single-key stamp closure
   `_stamp_strategy_analytics_failed` in `run_derive_broker_dailies_job` now does the same: on
   `READ_ERROR` it writes nothing to `strategy_analytics` (neither the error-only write nor the
   destructive stamp) and raises `RefreshMarkerRereadUnavailable`, so that job retries too. Every
   caller of the closure was traced to `dispatch` with no handler that catches the raise (164.6.7
   REVIEW-FIX, "Round 1 — single-key completion"). The two single-key sites that do not stamp are
   unchanged: on `READ_ERROR` the chain-edge forward still sends hop 2 no marker, and the tail
   mirror only logs. The deploy-time instruction above now covers both stamps: on the DEPLOYED
   commit, find the `READ_ERROR` arm in `_stamp_failed` AND in
   `_stamp_strategy_analytics_failed`.
   ⛔ **CORRECTED 2026-09-26 (round-2 review, orchestrator decisions, CONTEXT D-10). Both
   paragraphs above are kept as lineage. One of their sentences is superseded and two overclaim.**
   - **Superseded: "the chain-edge forward still sends hop 2 no marker".** On `READ_ERROR`, the
     REUSE-01 forward in `run_derive_broker_dailies_job` now raises `RefreshMarkerRereadUnavailable`
     BEFORE `_enqueue_csv_analytics`. No follow-on is enqueued, and the marker stays on hop 1's
     row, so the job retries TRANSIENT. The tail mirror still only logs. On the DEPLOYED commit,
     confirm the raise sits before `_enqueue_csv_analytics`; a commit that predates it still
     drops the marker. The orchestrator REJECTED the alternative of forwarding the marker with
     an "unverified" flag, for two reasons.
     First, the failures are correlated, not independent: a read that still fails after
     `db_read_with_retry` means the database is unhealthy, and hop 2 runs against the same
     database. Second, re-crawling on a transient already has a precedent in this worker:
     `run_stitch_composite_job` returns transient after two complete crawls when its smoothed
     pass diverges.
     **End state when every chain-edge retry fails (round-3 review SFH-R3-04).** The row is
     MIXED-GENERATION, not untouched. Before the chain edge, hop 1 has already written
     `_prestamp_dq_flags` (`data_quality_flags` replaced wholesale, `series_completeness`,
     `metrics_json_by_basis`) and persisted or healed the MTM series. Hop 2 never runs, so the
     headline `metrics_json` is still the previous hop 2's. On a `complete_with_warnings` /
     warned row, branch (b-prime) keeps the row published (a plain `complete` row is
     un-published instead, see the overclaim bullet below), so the factsheet shows hop 1's flags, verdict and by-basis values next to the
     previous hop 2's headline metrics. This is the same class as a protected hop-2 failure,
     which D-15 already accepts. The upserts make the retry safe; they do not make the terminal
     row consistent.
     ⭐ **2026-12-10 (Phase 269 RECOMPUTE, DEBT-10) — the sentence "which D-15 already accepts"
     no longer describes a FINAL protected hop-2 failure, which is now restored.**
     The two sentences above are kept as lineage. A protected hop-2 failure that the queue
     FINALIZES now restores hop 1's writes from a server-side snapshot (founder ruling
     2026-12-09, side table): the four `strategy_analytics` columns (`data_quality_flags`,
     `metrics_json_by_basis`, `series_completeness`, `unit_segments`) and the three basis series
     kinds, `computed_at` included. This bullet's case, every chain-edge retry failing, is a
     HOP-1 failure: hop 2 never runs, so nothing restores, and the mixed-generation end state
     described above still holds. The restore has three named windows: a hop-2 job that ends
     `failed_final` through reclaim exhaustion never runs its handler, so nothing restores it;
     hop 1's key-level writes (`csv_daily_returns`, `allocator_equity_derived`, the `api_keys`
     unit stamp, MT5 clock readings) are not snapshotted; and the worker dying between its
     landed failed mark and the restore leaves hop 1's writes in place (the pre-phase behaviour).
   - **Extended (round 3, SFH-R3-01 / WR-03): D-09 now covers the composite stamp's own status
     read.** `_stamp_failed` reads `strategy_analytics` (`_read_existing_failed_row`) before it
     decides anything, for every composite terminal stamp, marked or not, a user's own stitch
     included. If that read still fails after `db_read_with_retry`, the handler's curated cause
     is logged at ERROR beside the read's failure kind, nothing is written, and the job fails
     TRANSIENT with the cause in `last_error`. Before this, the read's exception left the
     handler as itself: `last_error` named only the read, the cause was logged nowhere, and the
     job was filed `unknown`.
   - **Log level (round 3, WR-01).** When D-15 does protect a row (the live re-read answers
     `PRESENT`), that outcome is logged at WARNING only and produces no Sentry event. The cause
     goes out at ERROR on the failure arms (`READ_ERROR`, a failed stamp status read) and on the
     loud stamp over a live row after a definitive not-marked answer. Round 2 logged it at ERROR
     before every re-read, which paged once per protected strategy per refresh tick.
   - **Extended: D-09 now covers the entry publish-state read.** `_read_entry_publish_state` at
     the top of `run_derive_broker_dailies_job` reads through `db_read_with_retry`. If a marked
     refresh's read still fails, the job fails TRANSIENT (`RefreshMarkerRereadUnavailable`)
     before any crawl or write. Before this change, a failed entry read left the publish state
     unknown, logged only at WARNING, and sent a live factsheet down the destructive path at
     both hops.
   - **Overclaim: "the queue retries the whole job" does not mean the factsheet is protected
     for every row.** When the job goes to `failed_retry`, `mark_compute_job_failed` PERFORMs
     `sync_strategy_analytics_status`, and the bridge's non-terminal branch (a) rewrites the
     row's status. It KEEPS `complete_with_warnings`, and any row with
     `computation_warned = TRUE`. It REWRITES a plain `complete` to `computing`. **So the retry's
     protection holds for `complete_with_warnings` / warned rows only, unless the DEPLOYED commit
     carries a fix that persists the attempt-1 publish state somewhere the bridge cannot
     overwrite (round-2 review WR-01 / SFH-R2-03).** Confirm that on the deployed commit; do not
     assume it. Without that fix, a plain-`complete` row is unprotected in two ways. Attempt 2
     reads `computing`, which is not terminal-success, so a recurrence of the original failure
     stamps loudly. And if the retry budget runs out instead, branch (b) sees an unhealthy row
     and un-publishes it.
     ⛔ **CORRECTED 2026-09-26 (164.6.7 verification W-1), the bold sentence and "Confirm that on
     the deployed commit; do not assume it" above kept as lineage.** There is no such fix to look
     for. Round-2 fixer A took the qualify option, and keeping the attempt-1 publish state in job
     metadata cannot close the gap anyway, because branch (a) rewrites the row before attempt 2
     reads anything. So the condition is flat: **the retry protects `complete_with_warnings` /
     `computation_warned` rows only. A plain-`complete` row is unprotected across the retry, in
     both ways described above.** The gap is `TODOS.md` `[164.6.7-RETRY-PLAIN-COMPLETE]`, routed
     to Phase 164.5.2 BRIDGELOCK; its fix is a bridge migration. Until that phase ships, do not
     go looking for the fix on the deployed commit.
     ✅ **CLOSED 2026-10-03 by Phase 164.5.2.1 BRIDGERESIDUE, live once the merge applies it to PROD.**
     Migration `20261003120000_sync_status_bridge_residues.sql` gives the bridge's branch (a) a keep
     arm: a published plain `complete` row stays `complete` when every in-flight job carries an
     in-scope refresh marker and no unprotected failure is live (residue gate arms R1 and R5,
     RED-then-GREEN). On the deployed commit, confirm that migration is in the PROD ledger before
     relying on it; until then the flat condition above still holds.
   - **Overclaim: "ends `failed_final` with no terminal stamp from this site" is true of Python
     and says nothing about the bridge.** If the re-read also fails on the FINAL attempt, the job
     ends `failed_final` with `last_error_kind = 'transient'`. Its `last_error` should carry the
     curated cause sentence the stamp was about to write (round-2 review WR-03 / SFH-R2-01).
     Check that on the deployed commit by reading the `RefreshMarkerRereadUnavailable` raises;
     a commit that predates that fix records only the read failure. What the account holder
     then sees is decided by the bridge from the live marker and the live status. If the marker
     is still present and the row is still healthy, branch (b-prime) keeps the factsheet
     PUBLISHED BUT STALE, and overwrites `computation_error` with
     `computation_error_copy('transient')`, the generic "automatic retries" sentence, even when
     the underlying cause was permanent. If the marker was retracted, branch (b) takes the loud
     path, which is the right answer.
   - **Alert volume, a known property.** `init_sentry` does not disable the default
     `LoggingIntegration`, so every `logger.error` is a Sentry event. One failed re-read at a
     stamp site or at the chain edge produces 3 events: the helper's ERROR line, its explicit
     `capture_exception` (the only event with the traceback, and it carries no job tag), and the
     call site's ERROR line. A failed entry publish-state read produces 2. At most one read fails
     per attempt, because each failure ends the attempt, so with the default `max_attempts` of 3
     one job produces **at most 9 events**. A database outage multiplies that by the number of
     marked refreshes in flight. Global Sentry config is deliberately unchanged in this phase. If
     the deployed commit adds an ERROR line on this path, re-count the bound.
     ⛔ **CORRECTED 2026-09-26 (round-3 review WR-02 / SFH-R3-03), the bullet above kept as
     lineage.** Its count was stale when it landed: the round-2 pre-read cause line made a
     stamp-site read failure 4 events (12 per job), and every D-15 suppression 1. Round 3
     removed that line (WR-01), so the table below is re-counted from the code, by symbol, at
     the round-3 fix commit. An event is one `logger.error` (the default `LoggingIntegration`
     turns it into a Sentry event) or one `capture_exception`. A `logger.warning` is a
     breadcrumb and counts 0. Every capture now carries a `compute_job_id` tag
     (`_capture_read_failure`).

     | path, per attempt | ERROR lines | captures | events | attempt ends |
     |---|---|---|---|---|
     | D-15 protects (`PRESENT`), either stamp | 0 (D-15 line is WARNING) | 0 | **0** | permanent, terminal |
     | marker re-read `READ_ERROR` at either stamp | 2: `_refresh_marker_live_state`, `_log_marker_not_confirmed` (`READ_ERROR` arm, carries the cause) | 1 | **3** | transient |
     | composite stamp status read fails (`_read_existing_failed_row`) | 1 (carries the cause) | 1 | **2** | transient |
     | chain edge `READ_ERROR` | 2: helper, `_log_marker_not_confirmed` | 1 | **3** | transient |
     | entry publish-state read fails | 1 | 1 | **2** | transient |
     | entry read raises a programming error (`_READ_PROGRAMMING_ERRORS`) | 1 | 1 | **2** | `unknown` |
     | marked row, `RETRACTED` / `OTHER_SOURCE` → loud stamp | 1 (the "no longer protects it" line; the state line is WARNING) | 0 | **1** | permanent, terminal |
     | marked row, `NO_ID` / `NO_ROW` → loud stamp | 2 (breach line + "no longer protects it") | 0 | **2** | permanent, terminal |
     | tail mirror `READ_ERROR` (after hop 2 is enqueued) | 2: helper, `_log_marker_not_confirmed` | 1 | **3** | job DONE |

     **Derivation of the bound.** Every read failure except the tail mirror's raises, so it ends
     the attempt, and no attempt reaches two of the rows above: the entry read precedes the
     crawl, the chain edge precedes the tail mirror, and the composite status read precedes its
     marker re-read. The tail mirror runs only on an attempt that reached the chain edge
     cleanly. So one attempt produces **at most 3 events**, and with the default `max_attempts`
     of 3 one job produces **at most 9** (for example two chain-edge `READ_ERROR`s, then a DONE
     attempt whose tail mirror read fails). A database outage multiplies that by the number of
     marked refreshes in flight. **A protected failure produces none.** Scope: these are the
     lines in this phase's read and stamp code. The handler arm that calls a stamp may log its
     own failure before it does, and the worker loop logs every failed job at WARNING (`Job %s
     failed`); both predate this phase and are the same on every row. If the deployed commit adds
     an ERROR line or a capture on any of these paths, re-count.
     Every row except the tail mirror's is PINNED by an exact `log.error.call_count` (and, where
     a capture is expected, `capture_exception.call_count`) in its driving test in
     `tests/test_ledger_refresh_composite_nondestructive.py` or
     `tests/test_ledger_refresh_reuse_collision.py`, each marked "pins this path's row of the
     runbook's alert-volume table". A change to the count turns the test RED, so this table
     cannot go stale silently the way the bullet above did. The tail-mirror row has no dispatch
     driver and is counted from the code only.
     ⛔ **CORRECTED 2026-09-26 (round-4 review SFH-R4-01 / SFH-R4-02 / IN-01), the table above
     kept as lineage.** Its "D-15 protects → 0" row was silent, not zero, when the protected
     error-only write failed: that write had no handler, so the curated cause reached no ERROR
     line, no capture and not `last_error`. Round 4 closed the class, not the site. Every
     database read and write inside `_stamp_strategy_analytics_failed` and the composite
     `_stamp_failed` now goes through ONE wrapper, `_stamp_io`. That covers the composite status
     read, the live marker re-read, the D-15 error-only write and the loud stamp write. A
     failure there logs ONE ERROR carrying the operation kind and the cause, makes ONE capture
     tagged `compute_job_id`, and raises `StampIOUnavailable` (TRANSIENT, the cause in its text).
     A `_READ_PROGRAMMING_ERRORS` member is logged and captured the same way, then re-raised
     unchanged (`unknown`). So a stamp-site marker re-read failure is now 2 events, not 3: the
     site no longer holds a `READ_ERROR`. `_refresh_marker_live_state` (the chain edge and the
     tail mirror) splits programming errors off the same way. The "no longer protects it" line
     now fires only after the loud stamp has LANDED, so a failed loud write carries its cause on
     one ERROR line, not two. The stamp-site raise type is `StampIOUnavailable`, not
     `RefreshMarkerRereadUnavailable`; both subclass `HandlerIOUnavailable`, which
     `classify_exception` maps to TRANSIENT. Read those raises when checking a deployed commit's
     `last_error`. Re-counted from the code, by symbol, at the round-4 fix commit, with the same
     event definition as the table above:

     | path, per attempt | ERROR lines | captures | events | attempt ends | pinned by |
     |---|---|---|---|---|---|
     | D-15 protects (`PRESENT`), both stamp calls succeed | 0 (D-15 line is WARNING) | 0 | **0** | permanent, terminal | `test_the_protected_path_emits_no_error_and_no_capture` (both files), `test_the_protected_path_with_nothing_failing_pages_nobody` |
     | any `_stamp_io` call fails (composite status read, marker re-read, D-15 error-only write, loud write after `RETRACTED` / `OTHER_SOURCE` / an unmarked stamp) | 1 (`_stamp_io`, carries the cause) | 1 | **2** | transient | `test_a_failing_stamp_call_keeps_the_cause_and_files_transient` (every discovered call), `test_every_io_call_in_a_stamp_closure_is_inside_stamp_io`, `TestTransientReReadFailureRetries`, `TestAFailedStampReadKeepsTheCause`, `TestReReadFailsSafe` |
     | loud write fails after `NO_ID` / `NO_ROW` | 2 (breach line + `_stamp_io`) | 1 | **3** | transient | `test_a_failing_stamp_call_keeps_the_cause_and_files_transient`, the `loud-over-missing-row` upsert cases |
     | any `_stamp_io` call raises a programming error | 1, or 2 after a `NO_ROW` breach line | 1 | **2** / **3** | `unknown` | `test_a_programming_error_in_a_stamp_call_is_unknown_and_captured` |
     | a `_stamp_io` call is CANCELLED (the handler deadline, or a shutdown) | 1 (`_stamp_io`'s CANCELLED line, carries the cause), or 2 after a `NO_ROW` breach line | 0 | **1** / **2** | transient, `last_error` "Handler exceeded timeout" | `test_a_stamp_call_cut_off_by_the_handler_deadline_logs_the_cause` |
     | marked row, `RETRACTED` / `OTHER_SOURCE` → loud stamp lands | 1 (the landed "no longer protects it" line; the state line is WARNING) | 0 | **1** | permanent, terminal | `test_the_loud_stamp_over_a_live_row_logs_its_cause_at_error` (both files), `test_a_different_live_source_is_not_called_a_retraction`, `test_the_loud_stamp_over_another_source_logs_one_error` |
     | marked row, `NO_ID` / `NO_ROW` → loud stamp lands | 2 (breach line + landed line) | 0 | **2** | permanent, terminal | `test_a_missing_row_or_id_is_an_error_not_a_retraction`, `test_stamp_closure_calls_a_missing_row_an_error` |
     | single-key series heal fails after a landed loud stamp | +1 (the heal's ERROR: scrubbed failure text, job id, the stamp's cause) | +1 | **+2** | permanent, terminal | `test_a_failing_post_stamp_call_keeps_the_landed_stamp` |
     | single-key series heal raises a programming error after a landed loud stamp | +1 (the same line, labelled "a programming error") | +1 | **+2** | permanent, terminal | `test_a_programming_error_in_a_post_stamp_call_keeps_the_landed_stamp` |
     | composite stamp's status read answers a non-object `data_quality_flags` | +1 (job id, type, bounded scrubbed `repr`) | +1 (`capture_message`) | **+2**, added to whatever row the same attempt then reaches | that row's | `test_a_non_object_flags_value_is_stamped_once_not_restamped_by_f5` |
     | composite SUCCESS-path persist reads a non-object `data_quality_flags` | 1 | 1 (`capture_message`) | **2** | the persist continues (job DONE) | `test_a_non_object_flags_value_on_the_composite_success_path_is_dropped_loudly` |
     | entry publish-state read fails | 1 | 1 | **2** | transient | `test_a_failed_entry_read_fails_transient_before_the_crawl` |
     | entry read raises a programming error | 1 | 1 | **2** | `unknown` | `test_a_programming_error_is_not_relabelled_transient` |
     | chain edge `READ_ERROR` | 2 (`_refresh_marker_live_state`, `_log_marker_not_confirmed`) | 1 | **3** | transient | `test_a_raising_chain_edge_reread_enqueues_nothing_and_fails_transient` |
     | chain edge re-read raises a programming error | 1 | 1 | **2** | `unknown`, nothing enqueued | `test_at_the_chain_edge_it_is_unknown_and_enqueues_nothing` |
     | chain edge `NO_ID` / `NO_ROW` (marker dropped, hop 2 enqueued unmarked) | 1 (breach line) | 0 | **1** | job DONE | `test_chain_edge_calls_a_missing_row_an_error` |
     | tail mirror `READ_ERROR` (after hop 2 is enqueued) | 2 (helper, `_log_marker_not_confirmed`) | 1 | **3** | job DONE | `test_a_failed_tail_mirror_read_logs_and_the_job_is_done` |
     | tail mirror re-read raises a programming error | 2 (the helper's programming-error line, `_log_marker_not_confirmed`) | 1 | **3** | job DONE | `test_at_the_tail_mirror_it_is_logged_and_the_job_is_done` |
     | tail mirror `NO_ID` / `NO_ROW` | 1 (breach line, "enqueued job") | 0 | **1** | job DONE | `test_mirror_does_not_call_a_missing_tail_row_a_dedup` |

     **Derivation of the bound, round 4, re-derived in round 5.** ⛔ Superseded by the round-6
     derivation below; kept as lineage. Five rules decide it:
     - A stamp ends its attempt, whether it returns permanent or `_stamp_io` raises. No stamp
       follows the chain edge.
     - The single-key series heal is the one step that can follow a LANDED loud stamp in the
       same attempt, and it adds at most one ERROR and one capture.
     - The entry read precedes the crawl, and every failure of it raises.
     - The chain edge raises on `READ_ERROR` and on a programming error. On a definitive
       non-`PRESENT` answer it drops the marker, so the tail mirror does not run.
     - The tail mirror runs only after a clean chain edge, and it never raises for a failed
       read (only a future `MarkerLiveState` member with no logging arm can raise there).

     So one attempt reaches at most one row, plus the heal row after a landed single-key loud
     stamp. The largest is **4 events**: a loud stamp that lands after a `NO_ROW` breach line (2)
     followed by a failed heal (2). Every other row is at most 3. An infrastructure heal failure
     ends the job permanent, so it can only be the LAST attempt. A heal programming error is
     filed `unknown` and retried, so with the default `max_attempts` of 3 one job produces
     **at most 12** (it was 9 before round 5). A protected failure whose calls all succeed
     produces **none**.
     ⚠️ **One pre-existing addition, outside this phase's code** (reworded in round 5, R5
     IN-05; the round-4 wording said the line was added only when the re-issue also failed,
     which understated it). `upsert_or_drop_provenance` (Phase 164.2) logs one ERROR when the
     database refuses the provenance marker pair (a 23514 on a marker CHECK, or a `PGRST204` in
     the deploy window). It logs BEFORE it re-issues the write without the markers, so it adds 1
     to any row whose write meets a marker refusal, whether or not the re-issue lands. So in
     the deploy window "D-15 protects → 0" reads 1, and every landed-stamp row gains 1. The worst
     case is **5 events in one attempt**: breach line, the provenance line, the landed "no longer
     protects it" line, then the heal's ERROR and capture. It needs a marker refusal on the loud
     write AND a heal failure. A heal programming error retries it, so the per-job ceiling in
     that case is 15 (round 5; superseded by the round-6 derivation below). A failed re-issue instead (breach line, provenance line, `_stamp_io`'s
     ERROR, its capture) is still 4.
     Each row's count is pinned by the named test with an exact `log.error.call_count` (and,
     where a capture is expected, `capture_exception.call_count`). No row is counted from the
     code only any more.
     ⛔ **CORRECTED 2026-09-26 (round 5, R5 IN-01 / SFH-R5-02).** This sentence used to say that
     the exhaustive stamp test "derives its cases from the fake client's call log, so a database
     call added to either stamp closure later is held to the 2-event row without editing the
     test". That was false in two ways. The call log covers only the scenario paths, and a call
     on the composite `OTHER_SOURCE` branch passed every case. It also misses a call issued off
     the closure's thread (`asyncio.to_thread`, `run_in_executor`, `create_task`). What holds
     now in `analytics-service/tests/test_stamp_io_exhaustive.py`:
     - Discovery covers the calls on its 12 scenario paths, including `OTHER_SOURCE` and a marked
       job over an unpublished row in each closure.
     - A static scan, `test_every_io_call_in_a_stamp_closure_is_inside_stamp_io`, reads every
       line of both closures. It fails on any database call outside `_stamp_io`, on any branch,
       on or off the thread. `_heal_delete_basis_series` is the one named exemption.
     - ⛔ **CORRECTED 2026-09-26 (round 6, R6-03), the bullet above kept as lineage.** "Any
       database call" overstated it: the scan matched a hand-written name list, so a direct
       `await` of `_refresh_marker_live_state`, `_refresh_marker_still_on_row` or
       `sync_strategy_analytics_status` in a closure passed it. The names are now DERIVED
       (`_derive_io_call_names`): the base names (`db_execute`, `db_read_with_retry`,
       `.execute()`, `get_supabase`, `to_thread`, `run_in_executor`, `create_task`,
       `ensure_future`) plus every module-level function in `analytics-service/services/` that
       calls one of them, directly or through another such function. What the scan proves: no
       call through a base or derived I/O name sits outside `_stamp_io` in either closure, on
       any branch. What it cannot see: a method call (`self.x()`), a function defined outside
       `services/`, and I/O reached only through a callable passed in.
     ⭐ **Round 5 changes to the table, with their round-4 values as lineage:**
     - The heal row went from **+0** (WARNING only, raw exception) to **+2**, and a heal
       programming error went from permanent to `unknown` (SFH-R5-03).
     - The tail-mirror programming-error row went from **2** events, filed `unknown` after the
       enqueue, to **3** events with the job DONE (R5 IN-02 / LOW-2). A job whose work already
       landed and whose hop 2 is enqueued is no longer failed. A retry would re-crawl the venue,
       and a `failed_final` derive is one `sync_strategy_analytics_status` reads as a live
       failure over the row hop 2 just published.
     - The cancelled-call row is new (SFH-R5-01). Before round 5 a cancelled stamp call logged
       NOTHING carrying the cause.
     - The first failed-call row no longer lists "loud write after `PRESENT`". `PRESENT` always
       takes the D-15 error-only write and returns (R5 IN-04).
     - A composite row whose `data_quality_flags` is not a JSON object now lands its failed
       stamp once, with a WARNING, and ends permanent (SFH-R5-05). Before, `dict()` raised: F-5
       re-stamped it under the chain-break cause, and the job was filed `unknown` with no stamp.

     ⛔ **CORRECTED 2026-09-26 (round 6, R6-01 / R6-02 / R6-05), re-counted from the code by
     symbol.** Round 5's heal programming-error row was wrong in its disposition, not its count.
     The `unknown` raise retried the job, `mark_compute_job_failed` moved it to `failed_retry`,
     and `sync_strategy_analytics_status` branch (a) counts that as non-terminal: it wrote
     `computing` over the stamp that had just landed and NULLed its cause for the whole backoff
     window. A retry that took another path lost the cause for good. ⭐ **Round 6 changes to the
     table, with their round-5 values as lineage:**
     - The heal programming-error row went from `unknown` (retried) to **permanent, terminal**.
       Still +2 events. The heal never raises now, and its ERROR line carries the stamp's cause
       and the job id (R6-01). Branch (b) keeps the writer's cause.
     - The composite stamp's non-object `data_quality_flags` drop went from a WARNING (0 events)
       to **+2**: one ERROR naming the job, one tagged `capture_message` (R6-02). It sits after
       the status read and BEFORE the marker re-read and the write, so it adds to whichever row
       that attempt then reaches.
     - The composite success path's read of the same column is new: before round 6 `dict()`
       raised there on every re-stitch and the job ended `failed_final` with no curated stamp.
       Now it is **2** events and the persist lands (R6-05).

     **Derivation of the bound, round 6.** The five rules above still hold, with one change:
     - The single-key series heal NEVER raises, so a heal row always ends the job permanent. It
       can only be on the LAST attempt.
     - New: the composite flags drop is logged BEFORE the composite write. If that write then
       fails, nothing has replaced the value, so the next attempt logs it again.

     *Single-key job, or a composite whose flags are an object:*
     - A retried attempt is at most **3** events: a loud write that fails after a `NO_ROW`
       breach line, or a chain-edge `READ_ERROR`.
     - The last attempt is at most **4**: a loud stamp that lands after a breach line (2), then
       a failed heal (2).
     - So one job produces **at most 10** (3 + 3 + 4). Round 5's figure was 12.
     - With a provenance marker refusal (below), a retried attempt is at most **4** (breach
       line, provenance line, `_stamp_io`'s ERROR, its capture) and the last at most **5**, so
       **at most 13**. Round 5's figure was 15.

     *Composite whose `data_quality_flags` is not an object:*
     - Every attempt pays the +2 drop until a write lands. A retried attempt is at most **5**:
       the drop (2), the breach line, `_stamp_io`'s ERROR and its capture.
     - The last attempt is also at most 5. Either the write fails again, or it lands after a
       breach line (drop 2, breach, landed line = 4).
     - So one job produces **at most 15**, and with a provenance refusal on the write (6 per
       attempt) **at most 18**. These are the new per-job ceilings.
     - They need a malformed flags value AND a marked job whose row is gone AND the write
       failing on every attempt. A write that lands overwrites the value, so the drop cannot
       repeat after it.
     - The success-path drop (2) precedes no stamp, so it adds nothing to the stamp rows.

     Every row's count is still pinned by an exact `log.error.call_count` in the named test. The
     two flags rows also pin `capture_message.call_count == 1`. 📜 The round-6 review computed
     10 (13) and did not count the R6-02 capture it recommended; the composite 15 (18) is this
     fix round's own count, from the code.
   📜 *Lineage, superseded 2026-09-25:* "⛔ **BLOCKING.** No schedule naming
   `public.enqueue_ledger_composite_refresh()` may be registered until `run_stitch_composite_job`
   in `analytics-service/services/job_worker.py` re-reads the LIVE `compute_jobs` row's
   `metadata->>'source'` before it honours the `ledger-refresh-composite` marker. The single-key
   honour sites already do this through `_refresh_marker_still_on_row`. The composite guard today
   compares against the claim-time `job.get("metadata")` snapshot instead."
   ⛔ **CORRECTED 2026-09-26 (164.6.7 re-verification W-3, after review rounds 3–7), every
   deploy-time instruction above that names a `READ_ERROR` arm or `_refresh_marker_still_on_row`
   inside a stamp closure is kept as lineage and superseded.** Since round 4 neither stamp closure
   holds a `READ_ERROR` arm. On the DEPLOYED commit, check instead that `_stamp_failed` (inside
   `run_stitch_composite_job`) and `_stamp_strategy_analytics_failed` (inside
   `run_derive_broker_dailies_job`) read the live marker through
   `_stamp_io(lambda: _read_refresh_marker_state(...), op=_STAMP_OP_MARKER_READ)`, and that a
   failed read raises `StampIOUnavailable`, which `classify_exception` files transient. The static
   test `test_every_io_call_in_a_stamp_closure_is_inside_stamp_io` pins that every database call in
   both closures sits inside `_stamp_io`.
3. **Why it was blocking.** A user-initiated composite resync (the `stitch_composite` enqueues in
   `src/app/api/keys/sync/route.ts` and `src/app/api/strategies/finalize-wizard/route.ts`) can
   dedup onto a fan-out job that already carries the marker. Since Phase 164.6 those TypeScript
   sites retract the marker. A retraction that landed BEFORE the worker claimed the job was fully
   effective. A retraction that landed AFTER the claim was not: that run's Python guard still saw
   the stale marker in its snapshot, treated the run as a protected ledger refresh, and suppressed
   the user's failure, while the SQL status bridge (`sync_strategy_analytics_status`), which reads
   the live row, called the same job unprotected. The two layers disagreed about one job.
   **What that was measured to do**, on the local loopback lane (2026-09-25, lane only; no
   remote database was read). The quoted line is **the verdict recorded in the Phase 164.6.7
   plan 02 SUMMARY**, derived from the harm probe's per-arm `HARM-PROBE verdict:` lines. The
   three bullets under it transcribe those readings; they are not probe output.
   > HARM-VERDICT: end-state harm shown on the lane for retracted-warned, retracted-warned-inflight; scoped to the lane, production cohort unmeasured

   - **retracted-warned:** before the fix, the failed run ended `failed` with `computation_warned`
     still set, and the next bridge call brought back `complete_with_warnings` over it; after the
     fix it ends `failed` with the flag cleared and reads `computing` after the next bridge call.
   - **retracted-unwarned:** `failed`, then `computing`, both before and after the fix; only the
     decision differed.
   - **retracted-warned-inflight** (modelled, another job in flight): before the fix, terminal
     success (`complete_with_warnings`) straight after the failed run; after the fix, `computing`.

   Whether production composite rows carry `computation_warned = TRUE` is unmeasured, so no
   production cohort is claimed. ⚠️ A residual window remains: a retraction landing in the
   milliseconds between the live re-read and `mark_compute_job_failed` still leaves the old
   outcome, and the single-key derive honour site shares it. It is recorded, with its fix shape
   and owner, as `TODOS.md` `[164.6.7-COMPOSITE-REREAD-RESIDUE]`.
   ⛔ **CORRECTED 2026-09-25 (round-1 review IN-01 and IN-06), two sentences above kept as
   lineage.** (a) This item used to credit the quoted verdict to "the Phase 164.6.7 harm probe",
   which reads as if the probe printed it. At plan 02 it did not: the probe printed only
   `HARM-PROBE` lines, and the `HARM-VERDICT:` sentence was composed from them by hand. A
   round-1 review fix makes the probe derive and print a `HARM-VERDICT:` line itself. If a
   re-run on your lane prints one that disagrees with the quote above, the run is right and the
   quote is stale. If the probe you run prints none, the quote above is the only record.
   (b) "In the milliseconds" was asserted, not measured. The window's length is **unmeasured**,
   and several of its contributors have no bound: the error-only upsert through `db_execute`; on
   the member-ledger-error path, the `aclose_exchange` network close in the `finally` that runs
   after `_stamp_failed` returns; the heartbeat cancel in `main_worker`; and `_safe_mark` →
   `db_execute` for `mark_compute_job_failed`, which can queue behind a saturated `_DB_EXECUTOR`.
   The harm probe's zero-member driver exercises none of them. Item 7 makes the residue a
   scheduling precondition.
   ⛔ **CORRECTED 2026-10-03 (production UAT, Phase 164.6.7 human-verification item 2), the
   sentence "Whether production composite rows carry `computation_warned = TRUE` is unmeasured"
   above is kept as lineage.** It is measured now: of the 3 live composite `strategy_analytics`
   rows on PROD, `computation_warned` was TRUE on 2, FALSE on 1 and NULL on 0 (read-only,
   2026-10-03 21:31Z). So a production cohort exists that the post-claim retraction fix applies
   to. The composite fan-out itself had still never been scheduled on that date, so no live run
   has exercised the fix yet.
4. ✅ **MET in the tree; ⚠️ the deploy-time check is still yours.** The regression is
   `TestPostClaimRetractionTakesTheLoudPath` in
   `analytics-service/tests/test_ledger_refresh_composite_nondestructive.py`: its retraction, no-row
   and failing-re-read tests were each observed RED with the re-read neutered and GREEN restored.
   The harm probe, `analytics-service/scripts/probe_composite_claimtime.py`, is a recorded local run
   on the loopback lane, not a CI gate. ⚠️ **Merging the fix does not satisfy this item on its
   own.** At the moment the composite is scheduled, confirm the commit the worker is DEPLOYED from
   carries the live re-read: read `run_stitch_composite_job` at that commit and find the
   `_refresh_marker_still_on_row` call inside `_stamp_failed` before the marker is honoured. A code
   comment promising it does not count.
   ⛔ **CORRECTED 2026-09-26, the "failing-re-read" clause above kept as lineage.** That test
   (`test_live_reread_that_raises_takes_the_loud_path`) no longer exists. Round 1 of the 164.6.7
   review (SFH-01, CONTEXT D-09) reversed what a raising re-read does, so the raising case now
   lives in `TestTransientReReadFailureRetries` in the same file. It asserts the opposite
   outcome: no write to `strategy_analytics` and a TRANSIENT job failure. It was observed RED
   with the composite `READ_ERROR` arm neutered (the read error falling through to the loud
   stamp) and GREEN restored. The retraction and no-row tests in
   `TestPostClaimRetractionTakesTheLoudPath` still pin the loud path for a DEFINITIVE answer.
   ⛔ **CORRECTED 2026-09-26 (round-2 review WR-01 / SFH-R2-03), the paragraph above kept as
   lineage.** "No write to `strategy_analytics` and a TRANSIENT job failure" is what the test
   pins for ONE attempt against a fake. It does not show that the factsheet stays published
   across the retry. The bridge rewrites a plain-`complete` row to `computing` on `failed_retry`,
   so the protection holds for `complete_with_warnings` / warned rows only, under the condition
   stated in item 2's 2026-09-26 correction. No test drives one marked job through the Python
   `READ_ERROR` raise, the bridge on `failed_retry` and the next attempt in a single run; the
   `supabase/tests` corpus exercises the bridge on `failed_retry` on its own. Item 4 is met for the Python decision. Do not read it as met for the end state.
   ⛔ **CORRECTED 2026-09-26 (164.6.7 verification W-1), "under the condition stated in item 2's
   2026-09-26 correction" above kept as lineage.** That condition pointed at a fix that does not
   exist. There is no condition: the protection holds for `complete_with_warnings` /
   `computation_warned` rows only, and a plain-`complete` row is not protected across the retry.
   The gap is `TODOS.md` `[164.6.7-RETRY-PLAIN-COMPLETE]`, routed to Phase 164.5.2 BRIDGELOCK.
   ⛔ **CORRECTED 2026-09-26 (164.6.7 re-verification W-3), the deploy-time check above ("find
   the `_refresh_marker_still_on_row` call inside `_stamp_failed`") kept as lineage.** Round 4
   removed that call from the closure. On the DEPLOYED commit, find instead, inside `_stamp_failed`
   before the marker is honoured, `_stamp_io(lambda: _read_refresh_marker_state(...),
   op=_STAMP_OP_MARKER_READ)`, and confirm that a failed read raises `StampIOUnavailable`. The
   routing sentence above also moved: `[164.6.7-RETRY-PLAIN-COMPLETE]` now belongs to Phase
   164.5.2.1 BRIDGERESIDUE, split from 164.5.2 on 2026-09-26.
   ✅ **CLOSED 2026-10-03 by Phase 164.5.2.1 BRIDGERESIDUE** (the gap named twice in this block):
   migration `20261003120000_sync_status_bridge_residues.sql` keeps a plain-`complete` row across
   the retry under the condition in item 2's 2026-10-03 line. It is live only once the merge applies
   the migration to PROD.
   📜 *Lineage, superseded 2026-09-25:* "**How to check it is met.** Read
   `run_stitch_composite_job`: a live re-read of the row (through `_refresh_marker_still_on_row` or
   an equivalent) must sit before its composite-marker comparison. A test must go RED when that
   re-read is removed. Both must be true on the commit the worker is deployed from. A code comment
   promising it does not count."
5. ✅ **Owner: shipped.** Phase 164.6 did NOT implement the Python change; **Phase 164.6.7
   COMPOSITECLAIMSNAPSHOT** (inserted into the ROADMAP on `main` by PR #849, 2026-09-24) did. This
   precondition is now blocked ONLY by item 6. `TODOS.md` `161.1-D13` is closed on the same basis.
   ⛔ **CORRECTED 2026-09-25 (round-1 review WR-04):** not "ONLY by item 6". Items 6 AND 7 both
   block. The sentence above is kept as lineage.
   📜 *Lineage, superseded 2026-09-25:* "This precondition stays BLOCKING until that phase ships.
   `TODOS.md` `161.1-D13` already requires the composite twin of the reuse collision to be closed
   before this go-live op, not after."
6. ⛔ **BLOCKING: the composite's runs must be watched before it is scheduled** (review WR-03).
   The prod prober's cron-obs arm reads only the `ledger_refresh_fanout` job's runs. The composite's
   failure rows are already counted, because they share its `cron_name`, but a failed, stuck or
   missing composite run is invisible. Before scheduling, either extend cron-obs so its job and
   function constants cover the composite's own job, or schedule the composite as its own job
   together with that extension. ⛔ Never add it as a second statement of `ledger_refresh_fanout`'s
   command: pg_cron runs a multi-statement command as one transaction, so one fan-out's error
   would roll back the other's enqueues.
7. ⛔ **BLOCKING: the re-read residue must be closed, or accepted by the founder with a date,
   before the composite is scheduled** (added 2026-09-25, round-1 review WR-04). The residue is
   `TODOS.md` `[164.6.7-COMPOSITE-REREAD-RESIDUE]`: a retraction that commits after the live
   re-read (item 2) and before `mark_compute_job_failed` PERFORMs `sync_strategy_analytics_status`
   still yields an error-only Python write followed by a loud SQL status, so a warned composite
   can read `complete_with_warnings` again over a failed run. That is a data-integrity outcome on
   a funded account, and the window is unmeasured (item 3). Today it is unreachable only because
   the composite is unscheduled. Scheduling the composite is what makes it reachable, so this is
   the document that has to stop you. **Closed** means the fix shape in that entry has shipped:
   the bridge's branch (b) clears `computation_warned`, or the protect/loud decision moves inside
   the bridge's transaction. It is routed to **Phase 164.5.2 BRIDGELOCK** in `ROADMAP.md`, the
   phase that already changes the terminal mark RPCs fanning into that bridge. **Accepted** means
   a founder decision recorded here, with its date and reason, before the schedule is
   registered. Neither exists as of 2026-09-25.
   ✅ **CORRECTED 2026-10-03 — CLOSED ONCE APPLIED, by Phase 164.5.2.1 BRIDGERESIDUE**, the text
   above kept as lineage. Migration `20261003120000_sync_status_bridge_residues.sql` clears
   `computation_warned` in branch (b) AND in branch (a) whenever the row's writer job is among the
   unprotected live failures (decision D-04b, which superseded the branch-(b)-only D-04; residue
   gate `supabase/tests/test_sync_status_bridge_residues.sql` arms W1..W5 RED-then-GREEN). The item
   stops blocking only once the merge has applied that migration to PROD: check the PROD migration
   ledger before registering the schedule. ⛔ **One corner is ACCEPTED, not closed** (founder,
   default (a), 2026-09-27): the D-18 PRE corner, which needs BOTH a marker-retraction race AND a
   sibling terminal transition between the Python honour write and X's own mark. Narrowed
   2026-10-03 (closed on a `complete_with_warnings` row). Details and the founder's remaining exits
   are in `TODOS.md` `[164.6.7-COMPOSITE-REREAD-RESIDUE]`. Item 6 still blocks independently.

---

## What this runbook deliberately does not cover

- **The deribit composite.** The fan-out excludes composites by an explicit conjunct; deribit's
  sole live strategy is a composite, so it gets zero coverage from *this* mechanism. Its coverage
  is owed to the separate composite arm on `stitch_composite`. See `TODOS.md` item **0.3**.
  ⭐ **2026-11-14:** `TODOS.md` item 0.3 was removed. The founder decided that the two Deribit
  composites, whose member windows all end by 2026-04-30, are closed records, not stale ones, and
  the composite fan-out stays unscheduled. `.planning/ROADMAP.md` Phase 214 FRESHTRUTH owns it.
  ⛔ That arm's schedule is blocked by item 6 (the composite's own runs are not yet watched) of
  the precondition `[164.6-COMPOSITE-CLAIMTIME-SNAPSHOT]` in the section directly above.
  ⛔ **CORRECTED 2026-09-25 (round-1 review WR-04):** and by item 7 of the same precondition
  (the re-read residue `[164.6.7-COMPOSITE-REREAD-RESIDUE]`). The
  claim-time snapshot that gave the section its id was closed by Phase 164.6.7 (2026-09-25).
- **The ccxt sibling defect.** ccxt strategies with no new fills also never recompute — a different
  venue class and a different mechanism, out of scope here. See `TODOS.md` item **0.2**.
  ⭐ **2026-11-14:** `TODOS.md` item 0.2 was removed as resolved. The ccxt sync cron's D-02 arm
  (`analytics-service/routers/cron.py`, Phase 167.2.1.1.1 NAVMTM) now derives every eligible
  strategy of a healthy key daily, whether it stored new fills or not.
