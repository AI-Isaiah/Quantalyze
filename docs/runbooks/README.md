# Runbooks

Operational procedures for Quantalyze. Start with **Incident response** when
something is broken in prod; the rest are subsystem and one-off references.

For deploy semantics and the CI/prod invariants, see the repo
[`CONTRIBUTING.md`](../../CONTRIBUTING.md).

## Incident response (start here)

| Runbook | When |
|---------|------|
| [deploy-rollback.md](./deploy-rollback.md) | A deploy regressed prod — roll back Vercel / Railway / schema |
| [railway-worker.md](./railway-worker.md) | Analytics worker is stale, wedged, or stuck on old code (skipped-deploy gotcha) |
| [shared-test-db-mutex.md](./shared-test-db-mutex.md) | A `main-ci-cancelled` issue was filed, main CI concluded cancelled, or the TEST-DB CI lock is stuck (manual unlock) |
| [migration-failure.md](./migration-failure.md) | A migration broke prod, the apply workflow failed, or `schema_migrations` drifted |
| [sentry-triage.md](./sentry-triage.md) | Investigating a Sentry alert/error (EU region, deploy-lag, read-only MCP) |
| [seam-breaker.md](./seam-breaker.md) | Vercel→Railway seam circuit breaker is open, or seam calls are failing (NOT the compute-queue 429 cooldown) |

## Subsystems

| Runbook | Subsystem |
|---------|-----------|
| [compute-queue.md](./compute-queue.md) | Durable compute-jobs queue |
| [match-engine.md](./match-engine.md) | Trade match engine |
| [bridge-outcome-cron.md](./bridge-outcome-cron.md) | Bridge outcome cron |
| [metrics-nan-policy.md](./metrics-nan-policy.md) | Metrics NaN handling policy |
| [posthog-wizard-funnel.md](./posthog-wizard-funnel.md) | PostHog wizard funnel dashboard |
| [vercel-cron-upgrade.md](./vercel-cron-upgrade.md) | Vercel cron scheduler |
| [mt5-go-live.md](./mt5-go-live.md) | MT5 prod gateway stand-up + real-broker soak + flag flip (private-net-only RPyC, GATE-CHECK, rollback) |
| [prod-prober-cadence-go-live.md](./prod-prober-cadence-go-live.md) | Registering the PROD-side prod-prober cadence observer (`pg_cron`, Phase 164.1.1 PROBERCADENCE) |
| [cron-sync-go-live.md](./cron-sync-go-live.md) | Registering the daily trade-sync tick (`cron-sync-trades`, `pg_cron` + `pg_net`, Phase 167.1.2.2.2 TRADESYNC): pre-tick proof, D-08 carry-forward with its oracle, D-10 seed, rehearsal verdict, registration, manifest, rollback |
| [okxhistory-go-live.md](./okxhistory-go-live.md) | Triggering the OKX quarterly-archive rebuild (`okx_archive_rebuild` compute job, Phase 167.1.2.2.2.1 OKXHISTORY): marker-guarded enqueue forms for preflight, calibrate and apply, D-02 disconnected-key refusal, one-cent reconciliation STOP (D-10), before/after/survival read-backs, founder-only rollback; the Q3 overlap expires about 2026-12-30 |
| [okxarchivefills-backfill.md](./okxarchivefills-backfill.md) | Backfilling OKX fills older than `fills-history`'s 3-month reach from the bills archive (`okx_archive_rebuild` modes `fills_calibrate` / `fills_apply`, Phase 259 OKXARCHIVEFILLS): marker-guarded calibrate, written go/no-go rule, backfill through `sync_trades` or a direct apply, per-ordinal before/after reads, idempotency proof, the automatic quarter walk past the 4-quarter cap (VROB-01) and the manual `quarters` override, founder-only rollback; the Q3 overlap expires about 2026-12-29 |

## Security & compliance

| Runbook | Topic |
|---------|-------|
| [breach-notification.md](./breach-notification.md) | Data-breach notification |
| [security-contact.md](./security-contact.md) | Security contact / disclosure |
| [security-packet-update.md](./security-packet-update.md) | Security packet updates |
| [soc2-readiness.md](./soc2-readiness.md) | SOC 2 Type 1 readiness |
| [workflow-security-baseline-b24.md](./workflow-security-baseline-b24.md) | CI workflow security baseline |
| [ci-hardening-permissions-c0293.md](./ci-hardening-permissions-c0293.md) | CI permissions map (C-0293) |

## Historical / one-off (audit campaign + single deploys)

Point-in-time records kept for provenance; not live operating procedures.

- [deploy-mig-117-claim-token-fence.md](./deploy-mig-117-claim-token-fence.md) — migration 117 claim-token fence deploy
- [audit-canonical-integration-2026-05-17.md](./audit-canonical-integration-2026-05-17.md)
- [fix-list-reverify-2026-05-17.md](./fix-list-reverify-2026-05-17.md)
- [sql-migrations-coverage-2026-05-16.md](./sql-migrations-coverage-2026-05-16.md)
- [sql-migrations-redteam-2026-05-16.md](./sql-migrations-redteam-2026-05-16.md)
- [sql-migrations-review-cluster-2026-05-16.md](./sql-migrations-review-cluster-2026-05-16.md)
- [ci-hardening-review-cluster-gate-2026-05-16.md](./ci-hardening-review-cluster-gate-2026-05-16.md)
