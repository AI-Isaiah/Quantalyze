# Phase 280 review fix round, topic B (go-live runbook)

Branch `phase-280-fixB`. Edits are confined to the go-live runbooks; no code, workflow or test changed.

## WR-01 (commit df0c11e1b)

`docs/runbooks/prod-prober-dispatch-go-live.md` gains the blocking Data API exposure pre-flight that
founder ruling 3 (replaced) makes the acceptance depend on, and names the accepted residual
`[280-PGNET-QUEUE-PUBLIC-READ]`. Blast radius item 2 now cites the measured PUBLIC grant on the pg_net
tables instead of "any role that can use pg_net".

## Dead-dispatch wording (commit e6b960d4d)

The claim that the 10 h 25 m watchdog alarms on a dead dispatch was false while the `schedule:` fallback
delivers, because the watchdog judges the newest contact of ANY trigger. The dispatch runbook (Rotation
and "deliberately does not cover") and `docs/runbooks/prod-prober-cadence-go-live.md` now say that the
signal for a dead dispatch is the prober defect on fewer than 2 `trigger=pg_cron` contacts in 3 h, and
that the watchdog is the backstop only for the case where nothing contacts.

## WR-03 plus SC-1 (commit e1339b18c)

The SC-1 measurement in the dispatch runbook was rewritten:

- Counts only `public.cron_runs` rows with `cron_name = 'prod_prober'` and
  `metadata->>'trigger' = 'pg_cron'`, so fallback and hand-dispatch contacts cannot mask a dead dispatch.
- The window is closed: explicit `<window start, UTC>` and `<window end, UTC>` (whole hours), with a
  sentinel row at each end of the series, so the gap before the first and after the last contact is a row
  in `max_gap`. A window with no contact reads `max_gap` as the whole window.
- Coverage is `hours_with_contact` over the clock hours in `[start, end)` from `generate_series`,
  reported as `coverage_pct`, with `window_len` in the same row.
- The first statement is the database marker query. Read-only throughout.
- Acceptance is unchanged: window at least 48 h starting after go-live, at least 90 % of clock hours with
  a `pg_cron` contact, no gap over 2 h. The `gh run list` reading is kept as corroboration only.
- The `cron.schedule('prod_prober_dispatch', '5 * * * *', ...)` statement is untouched.

Not run: the SQL was not executed anywhere (no PROD or TEST access in this round); it is a read-only
statement reviewed by reading. Verification: `npx vitest run src/__tests__/prod-prober-dispatch-wiring.test.ts`
passed 17/17.

Caveat: `scripts/prod-prober/run.mjs` on this branch still writes `jsonb_build_object('schema_version', 1)`
as the contact metadata. The runbook relies on the `trigger` key that the other fixer round's contact-row
change records; the query returns zero contacts until that change is deployed.
