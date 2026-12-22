# Phase 304: SENTRYALERTS - Pattern Map

Mapped at HEAD `cd30eaf1e`. No RESEARCH.md was present in the phase directory. Line numbers are from that commit; re-resolve by symbol.

## File classification

| File | Role / flow | Closest analog | Match |
|---|---|---|---|
| `src/lib/founder-alert.ts` (new) | server utility, event send | `src/lib/sentry-capture.ts`, `src/lib/hold-capture.ts` | partial: neither confirms delivery |
| `src/lib/founder-alert.test.ts` (new) | test | `src/lib/hold-capture.test.ts` | role |
| `cron/flag-monitor/route.ts` sweep (D-04) | cron, batch read + update | `src/app/api/alert-digest/route.ts` | role |
| other sender routes (A2-A9) | route | their current email call site | exact |
| `analytics-service/services/ops_alert.py`, `sentry_init.py` | service / config | themselves | exact |

## 1. Typed Sentry helper

**Lazy import, never rejects:** `captureToSentry`, `src/lib/sentry-capture.ts:207`
```ts
return import("@sentry/nextjs")
  .then((Sentry) => {
    try { Sentry.captureException(payload, { tags, extra, level: options.level ?? "error" }); }
    catch { /* caller already logged */ }
  })
  .catch(() => {});
```
It also has an outer try returning `Promise.resolve()`. `sentry-capture.ts` is imported by client components and must import only `./seam-redaction`, so put `founder-alert.ts` in its own server-only module.

**Waiting on a flush:** `holdCapture`, `src/lib/hold-capture.ts:20` (same shape: `scheduleAnonReadCapture`, `src/lib/queries.ts:740`)
```ts
after(() =>
  Promise.resolve(capture)
    .catch(() => {})
    .then(() => import("@sentry/nextjs"))
    .then((Sentry) => Sentry.flush(2000))
    .catch(() => {}),
);
// catch: after() throws outside a request scope -> queueMicrotask fallback
```

Three different guarantees; do not copy the weaker ones as "accepted":
- `await captureToSentry` only hands the event to the SDK.
- `flush(2000)` here has its result discarded.
- D-02 (this event id answered 2xx, via `afterSendEvent`) has **no analog** in `src`.

**Test analog:** `src/lib/hold-capture.test.ts`
```ts
const after = vi.hoisted(() => vi.fn());
vi.mock("next/server", () => ({ after }));
const flush = vi.hoisted(() => vi.fn());
vi.mock("@sentry/nextjs", () => ({ flush }));
import { holdCapture } from "./hold-capture";
// beforeEach: mockReset + flush.mockResolvedValue(true)
await after.mock.calls[0][0]();
expect(flush).toHaveBeenCalledWith(2000);
```
For the new helper the mock also needs `getClient().on("afterSendEvent", ...)`, `captureMessage` returning an event id, and `withScope`/`withIsolationScope` as used. Cases: 2xx, non-2xx, timeout, no client, no id, never throws.

`src/lib/sentry-capture.test.ts` has the recorder-array form (`sentryRecorderModule()` + `vi.mock`, then `vi.waitFor`).

## 2. Cron step: bounded batch, then update

**Batch read and mark:** `src/app/api/alert-digest/route.ts`
```ts
const { data: pending, error: fetchError } = await admin
  .from("portfolio_alerts")
  .select("id, ...")
  .is("emailed_at", null)
  .order("triggered_at", { ascending: true })
  .limit(ALERT_FETCH_LIMIT);
...
// @audit-skip: cron-triggered batch-email tracking. <reason>
const { error: updateError } = await admin
  .from("portfolio_alerts")
  .update({ emailed_at: new Date().toISOString() })
  .in("id", sentAlertIds);
if (updateError) { console.error(...); /* + Sentry capture */ }
```
For D-04, mark each row only after its own 2xx. The row shape and `status` update are in `src/lib/email.ts` (`dispatchRow` insert near line 262; `markDispatch` near line 497, which swallows errors and logs).

**Audit pragma gate:** `src/__tests__/audit-coverage.test.ts` scans `src/app/api/**/route.ts`. Each `.insert/.update/.delete/.upsert` needs `logAuditEvent` or `// @audit-skip: <reason>` within 8 lines above the chain start (the colon is required). The sweep's update in the route needs one. It does not scan the `src/lib` helper's insert as a route chain, but it also walks imported mutator helpers (class d in its header, `findImportedMutatorCalls`), so **routes calling `founder-alert` may need a pragma at the call site**. Check this by running the test on the touched tree.

**Placement in `flag-monitor/route.ts`:** `handle` (line 606) returns early on missing Sentry credentials, before `createAdminClient()` (line 642). Later returns: numerator, denominator, `total === 0`. The sweep must create its client before those and be wrapped so it cannot break the monitor. `maxDuration = 60` bounds batch size times wait and retries.

**Failure status:** `monitorReadFailed` (line 171) shows the 503 convention (`MONITOR_FAILURE_STATUS`) D-05 asks for.

**Test double to extend:** `cron/flag-monitor/route.test.ts` `createSupabaseMock(rec)`. It branches on `table === "audit_log"`; every other table falls into the `feature_flags` branch. Add an explicit `notification_dispatches` branch (`select/eq/order/limit` resolving seeded rows, `update().eq()` recording), with recorders in `makeFlagMonitorRecorders`. The existing branch would otherwise answer it silently.

## 3. Current email stubs and how to replace them

Use one stub shape for the helper (modelled on `flag-monitor`'s capture spy):
```ts
const sendFounderAlert = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/founder-alert", () => ({ sendFounderAlert }));   // name at your discretion
// false => not accepted
```
Tests using `vi.resetModules()` with call assertions need the spy hoisted, as above.

| Test | Stubs today | Change |
|---|---|---|
| `cron/flag-monitor/route.test.ts` | `vi.mock("resend")` with `sendEmailSpy`; `captureToSentrySpy` wrapper; env `RESEND_API_KEY`, `RESEND_ALERT_FROM`, `FOUNDER_LP_REPORT_TO` | drop resend mock and env; assert kind and level; add `false` => 503; keep the capture spy |
| `cron/founder-lp-report/route.test.ts` | `captureExceptionMock` on `@sentry/nextjs`; `vi.mock("resend")` with `sendMock` | keep the resend mock (success PDF email stays); failure cases assert the helper and that `sendMock` has no `[ALERT]` call |
| `for-quants-lead/route.test.ts` | `@/lib/email` mock with `emailState.{sends,shouldThrow}`; `@sentry/nextjs` `sentryState` | replace the email mock with the helper stub (`false` replaces throw); keep the Sentry mock; drain with `flushMicrotasks()` (setImmediate x4); marker writes are in `dbState` |
| `for-quants-lead/route.gaps.test.ts` | `after` run via `Promise.resolve().then`; `@/lib/email` clean-send mock | swap for the helper stub |
| `for-quants-lead/route.founder-skip.test.ts` | real `@/lib/email`, mocked `resend`; pins "skipped is not sent" | the skip state goes away: rewrite as "not accepted => no `notify_succeeded_at`, fixed `notify_error`" or delete |
| `account/deletion-request/route.test.ts` | `@/lib/email` `escapeHtml` + `notifyFounderGeneric` | helper stub; assert kind `deletion_request` |
| `intro/route.test.ts` | `@/lib/email` three notifiers; hoisted `captureToSentry` | keep the manager and allocator mocks; drop `notifyFounderIntroRequest`; add helper stub |
| `admin/notify-submission/route.test.ts` | `notifyFounderNewStrategy`, `resolveManagerName` | helper stub; `resolveManagerName` is called at `route.ts:86` only to feed the founder mail, so it is likely dead |
| `strategies/finalize-wizard/route.test.ts` | `notifyFounderNewStrategy` pushes to `STATE.notifyFounderCalls`; `captureToSentry` pushes to `STATE.captureToSentryCalls` | push helper args into `STATE`; reset in the same `beforeEach` |

In `finalize-wizard`, tests near lines 1989-2006 assert the strategy **name** passed to the founder mail came from the DB row. D-01 forbids free text, so that intent cannot carry over; assert the strategy uuid and record the change.

The `after` stubs in these files differ. `finalize-wizard` only runs the callback when `STATE.runAfterCallback` is set.

Also matched on `@/lib/email|resend` but not read: `cron/ops-alert/route.test.ts` (deleted with its route), `src/lib/email.test.ts`, `admin/strategy-review`, `admin/match/send-intro`, `admin/intro-request`, `intro-response`, `alert-digest`, `webhooks/resend` tests, `src/__tests__/audit-fanout-integration.test.ts`, `src/__tests__/redteam-b02-regressions.test.ts`. Grep them for the functions D-10 deletes.

**Call site being replaced:** `for-quants-lead/route.ts`, `after(async ...)` at line 679: `notify_attempted_at` write, send, `notify_succeeded_at` on success, else `notify_error`. Every marker write is in its own try with an `@audit-skip` comment. `captureFailure` (line 81) stays for non-alert failures. Today `notify_error` can hold `err.message`; D-11 forbids that.

## 4. Python

**Scoped, fingerprinted capture** (also the only model for the TS scope and fingerprint work): `page`, `services/ops_alert.py:569`
```python
with sentry_sdk.new_scope() as scope:
    scope.set_tag("ops_alert_source", source_n)
    scope.fingerprint = ["ops_alert", source_n, cause_n, event_n]
    event_id = sentry_sdk.capture_message(..., level=...)
```
`logger.error` is called only after the scope exits, so the log line does not join the alert's issue.

**Held background task and settle callback** (D-06 keeps this shape): `_schedule_founder_email` (line 348)
```python
task = loop.create_task(_post_founder_email(payload))
_OPS_ALERT_TASKS.add(task)
task.add_done_callback(_OPS_ALERT_TASKS.discard)
```
then `email_task.add_done_callback(functools.partial(_settle_window, key, now, sentry_counts, delivered))`. `_settle_window` releases the window on failure and always resolves `delivered`. Today `page` resolves `delivered` True immediately when `sentry_counts`; under D-06 it must wait for confirmation. The `_sentry_credited_at[key] = now` stamp is set at capture time and must follow confirmation too, or an unsent page blocks its own retry for the interval.

**Off-loop blocking call:** `await asyncio.to_thread(...)` (`services/okx_archive_download.py:423`) is the pattern for `flush`. No `sentry_sdk.flush` exists in `services`, `routers` or the service root.

**Fixture:** `tests/test_ops_alert.py` `chan` (line 84)
```python
spy = MagicMock()
monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
monkeypatch.setattr(ops_alert, "time", clock)          # FakeClock
ops_alert._reset_ops_alert_for_tests()                 # before and after
def _new_scope():
    scope = MagicMock(); scope.tags = {}
    scope.set_tag.side_effect = lambda k, v: scope.tags.__setitem__(k, v)
    cm = MagicMock(); cm.__enter__.return_value = scope; cm.__exit__.return_value = False
    return cm
spy.new_scope.side_effect = _new_scope
```
`FakeHttp` and the `OPS_ALERT_APP_URL` env line go. Set what the confirmation reads on `spy` (flush and drop count), since a bare MagicMock is truthy and could pass a broken check.

**Draining:** `await ops_alert._drain_ops_alert_tasks_for_tests()` (def `ops_alert.py:194`) gathers `_OPS_ALERT_TASKS`; the confirm task must join that set. Assert outcomes with `await ops_alert.await_delivery(delivery)`; `_delivered(**over)` (test line 780) wraps it. Failure paths are forced today with `chan.http.status = 502`; use a drop or pending flush instead.

Other test files naming the removed symbols: `tests/test_mt5_outage_alert.py`, `tests/test_mt5_validation_liveness.py`, `tests/test_prober_cadence_alert.py`.

**Init options:** `init_sentry` (`sentry_init.py:391`) calls `sentry_sdk.init(dsn=..., include_local_variables=False, before_send=_redact_before_send, before_send_transaction=..., environment=...)`. Add `transport=` there. Test analog, `tests/test_sentry_init.py` `test_inits_with_canonical_kwargs_when_dsn_set`:
```python
captured: dict = {}
monkeypatch.setenv("SENTRY_DSN", "<placeholder dsn>")
monkeypatch.setattr("sentry_init.sentry_sdk.init", lambda **kwargs: captured.update(kwargs))
sentry_init.init_sentry()
assert captured["include_local_variables"] is False
```
Add `assert captured["transport"] is <subclass>`. `test_an_unset_dsn_in_production_logs_one_ERROR` pins only "SENTRY_DSN is unset in production"; the rest of that log line and the `init_sentry` and module docstrings still say the founder email is a paging channel and need rewording.

## Shared patterns

- An alert path never raises: inner try around the SDK call, outer try around setup.
- Log fixed text and `type(exc).__name__`, never the SDK or database message.
- Server-only scheduling uses `after()` with a fallback (`hold-capture.ts`).

## No analog

- Waiting for one event id's HTTP status (`afterSendEvent`, TS) and counting dropped events (`HttpTransport` subclass, Python). Verify both against the installed SDK source.
- TS isolation from request context (D-12): no `withScope` or `withIsolationScope` use was found by grep in non-test `src/lib`, `src/app/api` or `src/instrumentation.ts`.
