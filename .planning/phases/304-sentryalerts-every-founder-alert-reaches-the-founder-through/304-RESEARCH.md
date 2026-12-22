# Phase 304: SENTRYALERTS - Research

**Researched:** 2026-12-22
**Domain:** Sentry send confirmation (TypeScript `@sentry/nextjs` 11.8.0, Python `sentry-sdk` 2.73.0), founder-alert email removal, alert retry
**Confidence:** HIGH for SDK behaviour (probed offline) and the repo census; MEDIUM for behaviour in a deployed Vercel or Railway runtime (not observed)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

Founder rulings (verbatim):

- 2026-12-14: "I will not use resend".
- 2026-12-14, choice made: "Sentry is the channel (Recommended)": remove the founder-alert email path; each founder alert becomes one deliberate Sentry event with a Sentry alert rule that notifies the founder; to be booked as a v1.25 phase.
- 2026-12-22, asked which channel should replace email for alerts: "sentry".

Agent decisions:

- **D-01 One TypeScript helper.** A new `src/lib/founder-alert.ts` exports one async function that sends one founder alert and returns whether Sentry accepted it. The kinds are a closed union. It sets the tag `founder_alert=<kind>`, a fixed message per kind, a fingerprint, and only typed safe fields (uuids, numbers, a fixed reason token, an admin path). Free text cannot be passed by type, and values are also checked at run time.
- **D-02 Accepted means Sentry answered 2xx.** An event id only means queued. On the TypeScript side the installed SDK (`@sentry/core` 11.8.0) emits `afterSendEvent(event, sendResponse)`; the helper waits for its own event id with a 2xx status, with a bounded timeout. No client, no event id, a non-2xx answer or a timeout means not accepted. The helper retries a small fixed number of times inside the call, then logs at error level. It never throws.
- **D-03 One-shot alerts get their own Sentry issue.** A6 to A9 fingerprint on the row's uuid, so no earlier alert's action interval can swallow them.
- **D-04 One-shot alerts that Sentry did not take are kept and retried.** On final failure the helper inserts one `notification_dispatches` row: `notification_type='founder_alert'`, `status='failed'`, `recipient_email='sentry'`, the kind and safe fields in `metadata`. The 15-minute flag-monitor cron re-sends such rows (bounded batch, oldest first) and marks a row `sent` only after a 2xx. No migration: the table's only CHECK is on `status`. The sweep runs before the monitor's own early returns and cannot break the monitor. A row that has aged past a bound is still retried; nothing is dropped silently.
- **D-05 Standing alerts retry by re-reading.** A2 to A4 are re-evaluated every 15 minutes, so they need no stored row. A2 and A3 send on every run while the condition holds, as the email did. A4 sends once per silent episode: fingerprint on the last attempt's time, sent on the first few runs past the threshold (streak 3 to 6) so one rejected send is retried. If the capture is not accepted, the route answers 503, so the cron run shows as failed instead of answering `alerted`. A5 runs monthly, so it uses the D-04 store.
- **D-06 Python: remove the email half of `page`, keep its contract.** `_post_founder_email`, `_schedule_founder_email`, `_resolve_ops_alert_url` and their constants go. The done-callback structure stays: the background task that used to post the email now confirms the Sentry send. The rule for "delivered" is: an event id, outside the rule's action interval, and confirmed sent. `page` never raises and never makes its caller wait on the network. `await_delivery` keeps its meaning.
- **D-07 Python send confirmation.** `sentry_sdk` 2.73.0 reports lost events through `HttpTransport.on_dropped_event`, and `flush(timeout, callback)` reports what is still pending. Confirm with a small transport subclass that counts drops, set in `sentry_init.py`, plus a flush run off the event loop. Any drop or anything pending during the confirmation counts as not delivered: a duplicate page is acceptable, a lost one is not. The researcher must verify this against 2.73.0 source and say so if a simpler exact signal exists.
- **D-08 The action interval stays modelled.** `SENTRY_RULE_ACTION_INTERVAL_S` stays 3600 because the live rule 1369443 still has frequency 60 (read 2026-12-22). A capture inside the interval stays unspent and is retried on the next reading, as today. The two error lines behind QUANTALYZE-36 and QUANTALYZE-37 become one line that says the page is not delivered and will be retried, and it no longer mentions an email.
- **D-09 The contract file goes.** With the route gone, `src/lib/ops-alert-contract.ts` and `src/__tests__/ops-alert-contract-parity.test.ts` have no reader and are deleted. The Python source set, event set and cause pattern stay.
- **D-10 Dead email code goes with it.** `notifyFounderNewStrategy`, `notifyFounderIntroRequest`, `notifyFounderGeneric`, the `throwOnSkip` option if nothing uses it, the `founder_*` notification types, `renderFailureAlertHtml` if nothing uses it, and the env names nothing reads any more (`RESEND_ALERT_FROM`, `OPS_ALERT_APP_URL`). `ADMIN_EMAIL` stays: admin observation and the intro copies still read it.
- **D-11 Lead markers keep their meaning.** `notify_attempted_at`, `notify_succeeded_at` and `notify_error` on `for_quants_leads` now describe the Sentry alert. `notify_succeeded_at` is written only after an accepted alert, including one accepted later by the sweep. `notify_error` holds a fixed reason, never an SDK or database message.
- **D-12 No context leaks.** Events from the helper carry no request body, cookies, headers, user or breadcrumbs from the request being served.
- **D-13 Ledger.** The ship deletes `[164.6.8-OPS-ALERT-EMAIL-UNCONFIGURED]` and `164.6.8-SFH-D16-01-SENTRY-ID-IS-QUEUED-NOT-SENT` from `TODOS.md`, corrects the "FIX NOW" item 1 about `RESEND_API_KEY`, and fixes every pointer to them outside `.planning/`.
- **D-14 One PR, no migration.** Version is picked from origin/main right before the push.

### Claude's Discretion

Names, file layout inside `src/lib`, timeouts and retry counts.

### Deferred Ideas (OUT OF SCOPE)

None booked. Q1 to Q3 (LP-report cron retirement, mail to other people, the `process_key_no_attempts` alert) go to the founder through the coordinating session.

Also out of scope (CONTEXT domain): mail to allocators, managers and leads, the LP report's own content, Sentry rule changes (the main session does those), and anything that needs a migration.
</user_constraints>

## Summary

The phase is feasible with no new package and no migration, but several statements in CONTEXT are false or incomplete. In order of severity. SDK findings were checked against source and an offline probe (fake DSN, stubbed transport; no event left the machine); repo findings against the source.

1. **A8 does not cover the common submission path (contradicts the inventory and SC1).** `finalize-wizard` sends the founder notification only from `runLegacyFinalize`. A single-key API submission goes to `unifiedFinalizeWizardHandler`, which notifies nobody, and CSV submissions never did. Converting the existing senders does not make "a strategy is submitted for review" alert the founder. See "A8 coverage".
2. **Dedupe drops the retries (D-02, D-05).** The default `Dedupe` integration drops a repeat `captureMessage` from the same call site in one process. Use `captureEvent` with `logentry` instead of `message`.
3. **The D-07 signal does not work.** The Python `flush` callback fires after a fixed 100 ms wait, so a delivered 300 ms send reads as "pending"; `flush` returns `None`; the drop counter is global. A simpler exact signal exists: record the event id in `HttpTransport._handle_response` on 2xx.
4. **One Python page is never retried.** `_send_scrub_page` ignores the outcome of a scrub-row outage page, and awaiting it alone is not enough (Q3).
5. **Python ops-alert events carry earlier log lines as breadcrumbs** (probed). This is a leak against SC3, not a lost alert.
6. **D-04's "nothing is dropped silently" is literal-only false with `status='failed'`.** pg_cron deletes rows older than 180 days whose `status <> 'queued'`. It bites only after 180 days of failed sweeps. Use `status='queued'`.

Smaller: `withIsolationScope(callback)` cleans nothing (it clones); D-05's "streak 3 to 6" window can be skipped; D-13's item 1 is under "FOUNDER OPS", not "FIX NOW"; deleting `notify-admin` empties `supabase/functions/` and breaks two tests.

**Primary recommendation:** capture with `captureEvent({ logentry })` on a fresh isolation scope and a fresh current scope, confirm with `afterSendEvent` plus `client.flush` (TypeScript) and a per-event 2xx ack (Python), and store pending alerts as `queued`.

## Project Constraints (from CLAUDE.md)

- Read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code (`after`, route handlers). [CITED: AGENTS.md]
- Every ship writes a CHANGELOG entry covering every commit, in the same commit as the VERSION bump; `VERSION` and `package.json` are byte-equal 4-digit strings; never `npm version`.
- The ship deletes the `TODOS.md` entries it closed, names them in the CHANGELOG, and fixes every pointer. LOW and Info review survivors are not booked.
- Never write a CI skip token anywhere. No AI-attribution lines (user memory and CONTEXT).
- Tests verify intent (Rule 9); fail loud (Rule 12); surgical changes (Rule 3); match codebase conventions (Rule 11).
- Heavy commands run under `lockf -k /tmp/quantalyze-heavy.lock`, vitest with `--maxWorkers=2`, touched files only.
- PROOF-01: neuter from a byte backup (`cp`, `cmp`), never `git checkout`, `restore` or `stash`.
- No migration, no Sentry rule change, no production alert triggered.
- `.planning/` is tracked in a public repo: no secrets, PROD ids, home paths or account numbers.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Capture and confirm a founder alert (A2-A9) | API / Backend (Next route handlers, `src/lib`) | Sentry | The routes own the trigger and hold the request open |
| Keep and re-send an unaccepted one-shot alert | Database (`notification_dispatches`) | Vercel cron (`flag-monitor`) | Serverless memory does not survive; a row does |
| Ops outage and recovery pages (A1) | Python analytics service and worker | Sentry | `ops_alert.page` already owns windowing and credit |
| Notify the founder | Sentry alert rule | - | Configured by the main session, not by this phase |
| Lead delivery markers | Database (`for_quants_leads`) | Admin UI | D-11 |

## Standard Stack

No new library. The phase uses what is installed.

| Library | Version | Purpose | Evidence |
|---------|---------|---------|----------|
| `@sentry/nextjs` / `@sentry/core` / `@sentry/node` | 11.8.0 | capture, `afterSendEvent`, `flush`, `Scope` | [CITED: installed `package.json` of nextjs and core] |
| `sentry-sdk` | 2.73.0 pinned | capture, `HttpTransport` subclass | [CITED: `analytics-service/requirements.txt:239`] |

The primary checkout's venv has 2.71.0. Compared with the 2.73.0 tag on GitHub, `worker.py` is identical and `transport.py` differs only inside `record_lost_event`, so the 2.71.0 probe holds for the methods used here. [CITED: diff run this session]

## Package Legitimacy Audit

Not applicable: this phase installs no package.

## A8 coverage: which submissions reach `strategy_submitted`

| Submission path | Founder notified today | Evidence |
|---|---|---|
| Wizard, composite (member keys), manager | yes | composite hoist routes to `runLegacyFinalize` |
| Wizard, contribution | no, on purpose | terminal status `private`; the side effect is left out |
| **Wizard, single-key API, and drafts with no member keys** | **no** | `route.ts:1813` returns `unifiedFinalizeWizardHandler`, which holds no notify call |
| **CSV (`csv-finalize`)** | **no** | its docblock: "the CSV route never notified" (`csv-finalize/route.ts:2688`) |
| "Submit for review" on a draft (`StrategyActions`) | yes | posts `/api/admin/notify-submission` |

[VERIFIED: `src/app/api/strategies/finalize-wizard/route.ts:1741-1746`, verbatim: "Phase 106 Stage B (D2): single-key finalize now delegates UNCONDITIONALLY / to the unified backbone." and `:1745-1748` "runLegacyFinalize itself STAYS: it is reachable on the composite path via the / composite hoist above (:618), where every composite routes through it for / the stitch_composite enqueue + founder-email / last_sync_at / sync_trades / side-effect fan-out the unified arm does NOT replicate"]

The goal and SC1 name "a strategy submitted for review". **Recommendation:** send `strategy_submitted` on the unified arm too (after success, when the terminal status is `pending_review`, inside `after()`), and in `csv-finalize` under the same condition. This adds two call sites that send no email today, so the phase agent should record the call. If it declines, the CONTEXT inventory row and SC1 wording must say which paths are covered.

## Q1. TypeScript send confirmation

### What `afterSendEvent` does

`sendEvent` ends with `this.sendEnvelope(env).then((sendResponse) => this.emit("afterSendEvent", event, sendResponse))` (`node_modules/@sentry/core/build/cjs/client.js:358`). `sendEnvelope` catches a transport throw and returns `{}`. `on()` returns an unsubscribe function; call it in `finally`. The hook fires for `captureMessage` and `captureEvent` alike, from any caller of the client. The client lives on the SDK's global carrier, so a route bundle sees the client `instrumentation.ts` initialised (the existing `captureToSentry` relies on the same). [CITED: `client.js`, read this session]

### Probed outcomes (real `@sentry/nextjs` server build, stubbed request function)

```
A 2xx                                        | id yes | flush true | hook true  | sendResponse {"statusCode":200,"headers":{}} | on wire 1
D beforeSend returns null                    | id yes | flush true | hook false | sendResponse undefined | on wire 0
E sampled out (sampleRate 0)                 | id yes | flush true | hook false | sendResponse undefined | on wire 0
F transport throws                           | id yes | flush true | hook true  | sendResponse {} | on wire 1
G HTTP 500                                   | id yes | flush true | hook true  | sendResponse {"statusCode":500,"headers":{}} | on wire 1
H HTTP 429                                   | id yes | flush true | hook true  | sendResponse {"statusCode":429,"headers":{"retry-after":"60",...}} | on wire 1
I next send while locally rate limited       | id yes | flush true | hook true  | sendResponse {} | on wire 0
```

Reading it:
- **Accepted** is exactly `statusCode >= 200 && statusCode < 300`. `{}` covers a network error, a local rate limit, a full transport buffer and a disabled transport (`transports/base.js`). The real Node transport fills `headers` with `retry-after` and `x-sentry-rate-limits`.
- A `beforeSend` or event-processor drop (including Dedupe) and sampling **never fire the hook**. `await client.flush(t)` returns at once in those cases, so "flush done, one `setImmediate`, hook absent" is a deterministic "never sent"; no need to wait out a timeout.
- **An event id is returned in every row, and also with no client.** It proves nothing.
- After a 429 the SDK drops further sends locally for the retry-after window (60 s default). Stop in-call retries on 429 or `{}` after a 429; the sweep is the retry.
- `client.flush(t)` waits for client processing and then drains the transport, each bounded by `t`, so the worst case is about `2t`. It also waits for other in-flight events.

### Dedupe (D-02 is defeated as written)

`core.dedupeIntegration()` is a default (`node/build/cjs/sdk/index.js:35`, inherited by `@sentry/nextjs`). It compares each non-transaction event with the previous one: message, fingerprint, stack frames. It records the event before the send, so a 500 or 429 does not reset it. `attachStacktrace` is `true` here, so only same-call-site repeats match, which is exactly a retry loop, a warm instance's next cron run, or two identical alerts. [VERIFIED: `core/build/cjs/integrations/dedupe.js` and probe]

```
attachStacktrace true
K  captureMessage, same call site              | captured 3 | on wire 2 | hooks 2
K2 fresh scopes + captureMessage, same site    | captured 3 | on wire 1 | hooks 1
L  captureEvent({message}) same site           | captured 3 | on wire 1 | hooks 1
M  captureEvent({logentry}) same site          | captured 3 | on wire 3 | hooks 3
```

**Use `captureEvent` with `logentry: { message }`.** `_isSameMessageEvent` reads `event.message` only, so a `logentry` event is never a duplicate. `Event.logentry` is typed `{ message?: string; params?: unknown[] }` (`core/build/types/types/event.d.ts:22-25`). Sentry's message interface fills `formatted` from `message` when absent. [CITED: develop.sentry.dev/sdk/data-model/event-payloads/message/] How the issue title renders was not observed; the delivery test confirms it. Rejected: removing Dedupe in `instrumentation.ts` (changes every error event) and varying the message per attempt (breaks "fixed message per kind").

### D-12: no request context

```
J1 plain captureMessage                      | leaked ["leak@example.com","BODY-LEAK","COOKIE-LEAK","HEADER-LEAK","CRUMB-LEAK","CURSCOPE-LEAK"]
J2 withIsolationScope(cb) only               | leaked [all six]
J3 fresh isolation + fresh current scope     | leaked []
J4 fresh scopes, NO client on current        | sent? false
J5 fresh current only via client.captureEvent | leaked [all six]
```

`withIsolationScope(callback)` clones the ambient scope. Both scopes must be new, and the new current scope needs `setClient(client)` or nothing is sent. `Scope`, `getClient`, `withIsolationScope`, `withScope`, `captureEvent` are public exports of `@sentry/node`, re-exported by `@sentry/nextjs`. The global scope still merges (only a `turbopack` tag is set there by the SDK). Run `tsc` to confirm `new Sentry.Scope()` types through `@sentry/nextjs`.

Inside an active request span the event still carries `contexts.trace` ids, and the envelope header carries the route name (`trace.transaction`). Probed: no span attribute, request, user, breadcrumbs or extra rode along.

### Flushing on Vercel

`next.config.ts` does not use `withSentryConfig`, so no route handler is auto-wrapped and nothing flushes for you. The helper's own awaited `flush` is the flush, so it must run inside an awaited request or inside `after()`.

Two call sites are not awaited today and must be:
- `account/deletion-request/route.ts` uses `void notifyFounderGeneric(...)`. Move it into `after()`. Its `route.test.ts` does not mock `next/server`, so `after()` will throw there until mocked.
- `intro/route.ts` calls `notifyFounderIntroRequest(...)` without `await` inside `after()`.

The helper shape is under "Code Examples".

The whole body sits in one `try/catch` that returns not accepted (never throws). `beforeSend` is `scrubSentryEvent`; it rewrites only share paths and PostgREST `details`/`hint`, so uuids and admin paths pass, and it returns a replacement event instead of dropping on its own failure (`src/lib/sentry-scrub.ts:551-585`).

**Time budget.** `flag-monitor` and `founder-lp-report` set `maxDuration = 60` (`route.ts:42` and `:86`). Suggested: `FLUSH_MS = 2000`, 2 attempts inside a request, 1 attempt per row in the sweep. LP report: its PDF fetch can already take 25 s plus a 20 s retry wait plus 25 s, so the function can be killed before the alert; write the pending row for `lp_report_failed` **before** the capture there.

## Q2. Python send confirmation

All line numbers are in the 2.73.0 tag.

| D-07 assumption | Finding |
|---|---|
| default transport class | `HttpTransport`, chosen by `make_transport` (`transport.py:1204`). `transport=` accepts a subclass (`:1246`); it is instantiated only with a DSN. True. |
| `flush(timeout, callback)` reports what is pending | **False as a signal.** The callback fires after `initial_timeout = min(0.1, timeout)` (`worker.py:129-134`), then `flush` returns `None`. At the deadline it only logs. |
| `on_dropped_event` reports losses | Partly. Reasons: `full_queue`, `self_rate_limits`, `network`, `status_413`, `status_429`, `status_<n>`. It carries no event id, so it counts other envelopes too. |
| `is_healthy` | Only "queue full or rate limited" (`transport.py:480`). Says nothing about one event. |

Probe (venv 2.71.0, `_request` stubbed):

```
A 200                               | id yes  | callback []                | drops []                                  | acked True
B 200 after 0.3 s (slow, delivered) | id yes  | callback [(2, 2.0, 0.11)]  | drops []                                  | acked True
C before_send returns None          | id None | callback []                | drops []                                  | acked False
D HTTP 500                          | id yes  | callback []                | drops ['status_500', 'status_500']        | acked False
E network error                     | id yes  | callback []                | drops ['network', 'network']              | acked False
F slower than the flush timeout     | id yes  | callback [(2, 0.5, 0.11)]  | drops []                                  | acked False
G HTTP 429                          | id yes  | callback [(3, 2.0, 0.11)]  | drops ['status_429', 'self_rate_limits']  | acked False
H next send, locally rate limited   | id yes  | callback []                | drops ['self_rate_limits']                | acked False
```

B and F give the same callback; only the ack separates them. D shows one event producing two drops (the client report fails too).

Losses the D-07 counter misses: an exception while preparing or serialising the envelope (swallowed by `capture_internal_exceptions`, no `on_dropped_event`), and a worker thread that cannot start (`flush` then returns at once with no callback).

**Simpler exact signal (use this).** A positive acknowledgement per event id. Everything that is not a 2xx simply never appears, so every loss path fails closed.

The class is under "Code Examples".

- `capture_event` puts the returned id in the envelope header: `"event_id": event_opt["event_id"]` (`client.py:1206`).
- No `flush` and no thread are needed: the background worker sends at once, and the poll never blocks the loop.
- Record every acked id (bounded), because the send can finish before the caller asks.
- `_handle_response` is private. Pin it with a test that drives the real class with `_request` overridden, so an SDK bump that renames it goes red (the runtime failure mode is closed: nothing confirms).
- `sentry_init.py` passes `transport=AckingHttpTransport`. CI runs `mypy --strict` over `services/` and `sentry_init.py`.
- Python's Dedupe integration only compares `exc_info`, so `capture_message` retries are not dropped there. [VERIFIED: `integrations/dedupe.py`]

`capture_message` already returns `None` for client-side drops (no DSN, `before_send`, sampling), which the current code handles.

### How the Python tests stub Sentry

| Test file | Stub today | What must change |
|---|---|---|
| `test_ops_alert.py` (63 tests) | `chan` fixture: `ops_alert.sentry_sdk` = MagicMock, `ops_alert.httpx` = `FakeHttp`, fake clock | Drop `FakeHttp` (setattr on a removed `httpx` import raises). Patch the ack function (default True; tests set False). `real_sentry` fixture's fake `Transport` never acks: base it on the acking class with `_request` overridden |
| `test_mt5_outage_alert.py` | `real_channel` fixture (`:405-430`) spies Sentry, replaces `_schedule_founder_email` | Patch the ack; rewrite the "email 502 then recovers" cases (`:801-839`, `:942-985`, `:1256-1278`) as "not confirmed, then confirmed" |
| `test_mt5_validation_liveness.py` | replaces `_schedule_founder_email` / `_post_founder_email` (`:861`, `:1187-1213`, `:1251`) | same |
| `test_prober_cadence_alert.py` | autouse email stub (`:34`, `:66-74`), real-POST leak test (`:632-662`) | stub the ack; delete the leak test with the POST |
| `conftest.py` | swaps `mt5_outage_alert.ops_alert` for a recording `page` | unaffected |

`MagicMock` `capture_message` returns a truthy mock id, so the patched ack function is what decides delivery in mocked tests.

## Q3. Callers of `page` / `await_delivery`

| Caller | On False | Gap |
|---|---|---|
| `job_worker.py` three `mt5_server_clock` pages (`:11075`, `:11135`, `:11159`) | return value ignored; the window is released, so only the next derive that hits the condition re-pages | none new; accept or note |
| `readmit_ceiling_alert.py:153-163` | `break`; rows stay `paged_at IS NULL`, re-paged next watchdog pass | ok |
| `mt5_outage_alert` outage page (`_send_request`) | `_note_outage_delivery` leaves the run unmarked; the tracker pages again on the next qualifying reading | ok |
| `mt5_outage_alert` recovered (`_finish_recovered`) | record stays open; next healthy reading re-sends | ok |
| `mt5_outage_alert` relaunch-debt page | marks delivery only | re-paged by the next busy tick |
| `mt5_validation_liveness` `reader_failed` page | `reader_paged` stays False; next failed read re-sends | ok |
| `mt5_validation_liveness` reader recovery | stays owed | ok |
| `mt5_validation_liveness._close_after_recovered` | record kept, marked stale | ok |
| **`mt5_validation_liveness._send_scrub_page`, outage** (`:767-775`) | **never awaited** (`if request["event"] != "recovered": return False`); `_advance_cursor(row)` then runs (`:813`) | **lost until a redeploy re-reads the lookback. See below: awaiting alone does not fix it** |
| `routers/cron.py` `POST /api/prober-cadence-alert` | answers **503** `page not delivered`; `ops_staleness_check()` reads `non_2xx` and re-posts | the route's docstring says `prod_prober_cadence_check()`'s posts are read by nobody. The route now waits for the confirm (bounded under 15 s; the SQL caller allows 60 s) |

**The scrub-row page** [VERIFIED: `mt5_validation_liveness.py:518-566, 762-777`]:

- Nothing re-pages an open `outstanding_cause`. Only `_advance_scrub_state` builds outage requests; `outstanding_cause` feeds the recovery notice and the durable record.
- **Re-feeding the row is not idempotent.** `_advance_scrub_state` sets `state.last_paged_identity = identity` before the send, and returns `None` for that identity (`:553-557`). Holding the cursor alone re-reads the row, gets no request, and advances past it.
- So the fix is three steps together: await the outcome; on False **or cancellation** clear `last_paged_identity` (use `try/finally`); do not advance the cursor and `break`.
- Holding the cursor delays later rows while Sentry is not accepting. That is the `readmit_ceiling_alert` rule ("the next one will not be taken either"). Each row has its own cause, so the rule-interval case does not apply to a new row. With no DSN the cursor stays put until one exists.
- Tick budget: `READ_TICK_BOUND_S` (`:300-305`) covers **one** `_DELIVERY_WAIT_S`. Breaking on the first failure keeps to one slow wait; accepted pages confirm quickly. A batch with a slow confirm plus a recovery could overrun; the monitor then cancels the reader and counts a failed read (`mt5_session_monitor.py:404-423`), which is why the clear must survive cancellation.
- This needs its own test in `tests/test_mt5_validation_liveness.py`.

Keep `_DELIVERY_WAIT_S` above the confirm timeout (10 s confirm, 15 s wait works); `mt5_validation_liveness.py:303` uses it in a tick budget.

**Text that says "founder email"** (edit): Python `ops_alert.py` (module docstring `:1-55`, constants comments `:142-162`, `page` docstring, log lines at `:308-342`, `:444`, `:599-610`), `ops_alert_open.py:7,48`, `mt5_outage_alert.py:43,509`, `mt5_validation_liveness.py:296`, `routers/cron.py:3102`, `sentry_init.py:6-7, 395-406` (a **log line**), comment in `tests/test_sentry_init.py:173`. TypeScript `finalize-wizard/route.ts` (`:58, :1747, :2066, :2169-2175, :2441, :2496-2500`), `csv-finalize/route.ts:2688`, `for-quants-lead/route.ts` (`:22-52, :87-115, :138-153, :868`), `account/deletion-request/route.ts:16,75`, `flag-monitor/route.ts` header, `founder-lp-report/route.ts` header, `founder-lp/readiness.ts:12,21`, `DeleteAccountButton.tsx:8`, `RequestCallModal.tsx:145`, `email.ts:60-75`.

## Q4. Every file that names something removed

### Delete

`src/app/api/cron/ops-alert/route.ts` and `route.test.ts`; `src/lib/ops-alert-contract.ts`; `src/__tests__/ops-alert-contract-parity.test.ts`; `supabase/functions/notify-admin/index.ts`; `src/app/api/for-quants-lead/route.founder-skip.test.ts` (or rewrite to the Sentry markers).

### Gates that go red unless edited

| File | Exact edit |
|---|---|
| `src/__tests__/strategies-published-sole-writer-guard.test.ts` | `notify-admin` is the only thing in `supabase/functions/`; `walk` uses bare `readdirSync` (`:98-110`, call at `:157`) and will throw ENOENT in a fresh checkout. Change to `...(existsSync(FUNCTIONS_DIR) ? walk(FUNCTIONS_DIR, [".ts", ".tsx"]) : [])`, import `existsSync`, fix the comment at `:26-27` |
| `docs/architecture/adr-0008-cron-architecture.md` + `src/__tests__/adr-0008.test.ts` | the test "every repo path the ADR cites in backticks resolves on disk" fails on `supabase/functions/notify-admin/index.ts` (`:179`). Add a `FALSE_STATEMENTS` entry with that needle (`noteMustMention: [/removed|deleted/, /Phase 304/]`, adjusted to the note) and a dated CORRECTED note in the same paragraph. Also correct lines 28, 81, 106 and the "Only `notify-admin` source remains" note |
| `src/__tests__/contracts/ci-docs-path-filter.contract.test.ts` | remove the `NOT_READS` entries for `src/app/api/cron/flag-monitor/route.ts` and `src/lib/founder-lp/email-templates.ts` (around `:1413-1425`); both `.planning` mentions disappear with the email HTML and the test fails on a stale entry |
| `src/__tests__/audit-fanout-integration.test.ts` | drop `notifyFounderIntroRequest` and `notifyFounderGeneric` from the `@/lib/email` mock (`:73-80`); mock the helper |

### Other edits

| File | Edit |
|---|---|
| `src/__tests__/vercel-cron-limits.test.ts` | stale, not red: remove `UNSCHEDULED_CRON_DIR_HANDLERS` (`:224-229`), its filter clause and the "never schedules" test. The ten-cron literal is unchanged |
| `analytics-service/tests/test_alert_path_handlers_log_at_error.py` | stale, not red (`alert_path_defects` only filters on the allow map): remove the `ops_alert._resolve_ops_alert_url:...` entry (`:416`); add the new ack module to `_TARGETS` if it has `except` arms |
| `.env.example` | remove the `RESEND_ALERT_FROM` block (`:81-83`); drop the flag-monitor sentence under `FOUNDER_LP_REPORT_TO` and "failure alerts". `OPS_ALERT_APP_URL` is not listed. `env-manifest.test.ts` needs no change |
| `knip.json:4` | remove `"supabase/functions/*/index.ts"` (knip is non-blocking) |
| `scripts/unbounded-select-census/ledger-ts.txt:45-46` | comment naming `notify-admin`: remove |
| `docs/runbooks/seam-breaker.md:367-382` | rewrite "the alert can compute correctly and email nobody" for the Sentry rule |
| `docs/runbooks/ops-staleness-go-live.md:24` | "escalates to Sentry" only |
| `docs/runbooks/sentry-triage.md:64-66` | remove "emails the founder" (the sentence also still claims auto-flip, which Phase 106 removed) |
| `src/lib/email.ts` | remove the three `notifyFounder*`, the three `founder_*` types (`:24-26`), `throwOnSkip`; `throwOnFailure \|\| throwOnSkip` becomes `throwOnFailure`. Keep `founderEmail()` (intro cc) |
| `src/lib/email-skip.ts` | `recipient_invalid` is thrown only under `throwOnSkip`: remove that member |
| `src/lib/email.test.ts` | delete `:340-365` and the `notifyFounderGeneric` cases (`:440-520`) |
| `src/lib/founder-lp/email-templates.ts` and `.test.ts` | remove `renderFailureAlertHtml` (`:138-185`), its input type, and its tests |
| Route tests | `for-quants-lead/route.test.ts` and `route.gaps.test.ts`; `deletion-request/route.test.ts`; `notify-submission/route.test.ts`; `intro/route.test.ts`; `finalize-wizard/route.test.ts` (the H-0331 "founder-email canonical name" describe at `:1978` loses its subject); `founder-lp-report/route.test.ts` (captureException and alert-email assertions, `CRON_DOUBLE_FAILURE`); `flag-monitor/route.test.ts` (Resend mock, "D-12 alert sender" describe); `tests/integration/cron-flag-monitor.test.ts` (`ENV_KEYS`, WARN, ALERT, zero-denominator, I-T6) |
| `TODOS.md` | delete `:279` and `:2166-2176`; correct item 1 under **"FOUNDER OPS"** (`:214-226`), which was moved out of "FIX NOW" on 2026-11-14 |

**Not edited:** the `notifyFounderGeneric` comments in `supabase/migrations/20260510182622_...sql` and `supabase/schema/baseline.sql` (no migration); CHANGELOG history; `rbac-manifest.ts` and `route-contract-manifest.ts` (neither lists the deleted route); `vercel.json`.

### Tests that count files or routes

Searched `src/__tests__`, `src/lib`, `scripts` and `tests` for test files that walk directories and name API routes, then read their numeric pins. Nothing pins an exact count that this phase changes: `audit-coverage.test.ts:1757` (`routeFiles.length >= 40`) and `:1883` (`>= 60` mutation sites) are floors with room; the `vercel-cron-limits` literal lists scheduled crons only; `seam-budgets.invariant.test.ts`'s exact route-entry count does not name a touched route. No test was run, so CI is the final word.

### Two gates on the new code

- **Unbounded-select census.** The sweep's `.select(...).eq(...).order("created_at").limit(N)` with `N <= 1000` passes by syntax; no ledger row. [CITED: `ledger-ts.txt` header, `scan.ts`]
- **Audit coverage.** `findImportedMutatorCalls` flags every route that imports an **exported** function whose own body does `.insert(` / `.update(`. Either keep the writes in module-private functions (as `email.ts` `send` does), or put `// @audit-skip: <reason>` within 8 lines above each call site. [CITED: `audit-coverage.test.ts:738-830`]

**Deploy window.** Vercel drops the route at merge; Railway redeploys later. Until then the old service's POST gets 404 and logs "not accepted"; Sentry credit is unaffected. Harmless.

## Q5. The D-04 sweep

**Table** [VERIFIED: `supabase/schema/baseline.sql:16576-16587`, verbatim]:

```
"id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
"notification_type" "text" NOT NULL,
"recipient_email" "text" NOT NULL,
"subject" "text",
"status" "text" NOT NULL,
"error" "text",
"metadata" "jsonb",
"created_at" timestamp with time zone DEFAULT "now"(),
"sent_at" timestamp with time zone,
CONSTRAINT "notification_dispatches_status_check" CHECK (("status" = ANY (ARRAY['queued'::"text", 'sent'::"text", 'failed'::"text"])))
```

Only the primary key is unique, so any number of rows may share `recipient_email='sentry'`. RLS is admin-read plus service-role-all; write with the admin client.

**Retention (contradicts D-04).** `supabase/migrations/20260515210200_retention_crons_high_hardening.sql:224-226`:

```
DELETE FROM notification_dispatches
 WHERE created_at < now() - interval '180 days'
   AND status <> 'queued';
```

`scripts/prod-prober/cron-manifest.json` carries the same command for job `retention_notification_dispatches`. **Store a pending alert as `status='queued'`**, mark it `sent` on 2xx. `queued` rows are kept forever and are what "not yet delivered" means. If the planner keeps `failed`, the bound is 180 days and must be said. The only other writer of `queued` rows is the `api_key_rotation_reminder` cron, filtered by its own type; no code reads founder rows back.

**Other readers.** No admin page or script under `src/` or `scripts/` selects the table. `sanitize_user` deletes rows whose `recipient_email` matches the erased user's email, so `'sentry'` rows survive erasure: store only pseudonymous uuids, never a user's email or name. The GDPR export coverage script already excludes the table. Historical `founder_*` rows stay; nothing reads them.

**Overlap.** Select, send, then `update(...).eq("id", id).eq("status", "queued")`. Two runs can send twice; neither can lose. Same fingerprint, so a duplicate lands in the same issue. A failed `update` re-sends next run.

**Sweep rules.**
- Stop after the first row Sentry does not take (the next will fail too), and give the sweep its own time budget well under 60 s.
- A row whose metadata fails validation must **not** stop the batch, or one bad oldest row starves all newer ones. Send it with the kind and no fields, and log at error.
- For lead kinds: write `notify_succeeded_at` and clear `notify_error` first, then mark the row `sent`.
- Wrap the sweep in its own `try/catch`, after the auth check and before the Sentry env check.

**Residual, state it in the plan.** D-04 inserts only after the send failed, so a killed function or a failed insert loses the alert (log line only). Inserting before the send closes that; it is required for the LP report (time budget above) and recommended elsewhere if the planner reads D-04 as allowing it.

**Local, CI, preview.** With no DSN the helper returns not accepted, so e2e and local submissions write pending rows. Tests that count `notification_dispatches` rows should filter by type.

## Q6. Lead markers and visible strings

Readers of `notify_error` / `notify_succeeded_at`: `src/lib/for-quants-leads-admin.ts` (types `:40-50`, `LEAD_SELECT`, `markLeadProcessed` clears `notify_error`) and `ForQuantsLeadsTable.tsx:160-215`. Visible strings: badge "stuck pending notify"; tooltip `Founder notify failed: <notify_error>` or "Founder notify attempted but never confirmed." None says email. Doc comments at `for-quants-leads-admin.ts:43-49` name `notifyFounderGeneric` and `ADMIN_EMAIL`.

In `for-quants-lead/route.ts`:
- **Remove the `if (!process.env.ADMIN_EMAIL)` early return**, or an unset `ADMIN_EMAIL` suppresses the Sentry alert. Same for any `founderEmail()` gate.
- `notify_error` becomes one fixed reason. Today it can hold `err.message`.
- Remove the `founder_email_unset` and `founder_notify_skipped` capture stages and the two warned flags.
- `captureFailure(..., "db_insert", { email })` is not a founder alert and is unchanged.

Visible strings that stay or need a decision:
- `wizardErrors.ts:3629` `SUBMIT_NOTIFY_FAILED` says "the founder email did not deliver". Nothing in `src/` produces the code (union, copy, one envelope test). Reword to drop "email".
- `DeleteAccountButton.tsx` "We'll confirm by email within 72 hours" is the founder's manual reply, still true.

The Sentry event carries uuids only, so the founder reads details in admin: `/admin/for-quants-leads`, `/admin/deletion-requests`, `/admin/intros`, `/admin` (strategy review). [VERIFIED: `route-contract-manifest.ts:102-131`, routes verbatim: `"/admin"`, `"/admin/deletion-requests"`, `"/admin/for-quants-leads"`, `"/admin/intros"`]

## Q7. `finalize-wizard`

The sentence is at `route.ts:2441-2446`: "notify_founder_new_strategy is the ONLY signal a founder gets that a new strategy was submitted. Failure here means the strategy lands in pending_review with nobody told - escalate to Sentry instead of swallowing on stdout."

With a helper that never rejects, the `rejected` arm is dead for that label. Do **not** throw on `false` to revive it: that sends a second Sentry event about a channel that just refused one. Instead rewrite the comment to say an unaccepted alert is kept and retried by the flag-monitor sweep, and that this arm covers the other side effects. Then:
- `managerName` / `resolveManagerName` and `canonicalName` (and `name` in the `.select`) lose their only purpose; `extra: { manager_name }` in the rejection capture is a person's name and should go with them.
- After both routes stop using it, `resolveManagerName` in `email.ts` has no caller: delete.
- Keep the suppression for `terminalStatus === "private"`.

## Architecture Patterns

```
trigger (route / cron)                       Python reading (monitor, derive, cadence POST)
      |                                                 |
sendFounderAlert(kind, safe fields)              ops_alert.page(source, cause, event)
      |                                                 |
fresh scopes -> captureEvent(logentry)           capture_message -> event id
      |                                                 |
afterSendEvent + flush                           background task: confirmed(event id)
      |-- 2xx ----------> accepted                      |-- 2xx and outside interval -> credited
      |-- else                                          |-- else -> window released, retried
      |     one-shot: queued row in notification_dispatches
      |                 ^  flag-monitor sweep re-sends every 15 min
      |     standing:  no row; route answers 503, next run re-reads
      v
Sentry issue (fingerprint) --> alert rule (main session) --> founder
```

## Don't Hand-Roll

| Problem | Don't build | Use instead |
|---|---|---|
| Knowing Sentry took an event (TS) | a direct POST to the ingest API | `afterSendEvent` + `client.flush` |
| Same (Python) | drop counting, a private queue inspector | per-event ack in `_handle_response` |
| Removing request context | a `beforeSend` that strips fields | two fresh scopes |
| Retry storage | a new table (needs a migration) | `notification_dispatches` |
| Route-level test doubles of the SDK for send semantics | a mocked `@sentry/nextjs` (cannot see Dedupe, scopes or rate limits) | real `Sentry.init` with a stubbed `createTransport` request function |

## Code Examples

### TypeScript helper

```ts
// Scope shape probed (J3). Probe M sent `logentry.formatted`; `logentry.message` is the typed
// key, and its Dedupe immunity follows from source (only `event.message` is compared), not the probe.
const Sentry = await import("@sentry/nextjs");
const client = Sentry.getClient();
if (!client) return { accepted: false };
const seen = new Map<string, number | undefined>();
const off = client.on("afterSendEvent", (ev, res) => {
  if (ev.event_id) seen.set(ev.event_id, res.statusCode);
});
try {
  const id = Sentry.withIsolationScope(new Sentry.Scope(), () => {
    const scope = new Sentry.Scope();
    scope.setClient(client);
    return Sentry.withScope(scope, () =>
      scope.captureEvent({
        logentry: { message: MESSAGE[kind] },
        level,
        tags: { founder_alert: kind },
        fingerprint: ["founder_alert", kind, key],
        extra: safeFields,
      }),
    );
  });
  await client.flush(FLUSH_MS);
  await new Promise((r) => setImmediate(r));
  const status = seen.get(id);
  return { accepted: status !== undefined && status >= 200 && status < 300 };
} finally {
  off();
}
```

### Python ack transport

```python
# services/sentry_ack.py (name is discretion)
class AckingHttpTransport(HttpTransport):
    def _handle_response(self, response, envelope):
        super()._handle_response(response, envelope)
        if (envelope is not None and 200 <= response.status < 300
                and any(item.type == "event" for item in envelope.items)):
            _record(envelope.headers.get("event_id"))   # bounded OrderedDict

async def confirmed(event_id: str, timeout: float) -> bool:
    deadline = time.monotonic() + timeout
    while event_id not in _ACKED:
        if time.monotonic() >= deadline:
            return False
        await asyncio.sleep(0.05)
    return True
```

## Success criteria 2 and 3: conflicts to resolve in the plan

**Action interval on the TypeScript side (SC2 vs D-05).** SC2 says a capture inside the rule's action interval is never "answered as delivered", with tests on both sides. D-05 has no TypeScript interval model and a serverless route cannot keep a credit map. One-shot alerts are unaffected (own issue each, D-03). A2/A3 runs 2 to 4 within an hour are accepted by Sentry but do not notify; the first did. Recommendation: answer `alerted` there, and record in the plan that the interval clause applies to one-shot alerts by fingerprint and to standing alerts by their first capture. This needs the phase agent's explicit call.

**A4 window (D-05).** "Sent on streak 3 to 6" loses the episode if the four runs are missed, or if `getNumerator` fails (`handle` returns before `handleZeroDenominator`, `route.ts:651-672`). It also does not cover `streak === null`. Recommendation: send at every streak > 2 with fingerprint `["founder_alert", "process_key_no_attempts", <lastAttemptAt or "never">]` and let the rule notify on first seen only for that kind, or keep the window and write the loss case into the plan. Q3 (remove A4) makes this moot if the founder agrees.

**Python breadcrumbs (SC3).**

```
page          | breadcrumbs carry the log line: True
page-isolated | breadcrumbs carry the log line: False
```

`ops_alert.page` captures under `new_scope()`, which keeps the isolation scope's breadcrumbs (earlier INFO lines, possibly raw errors or numbers). Wrap the capture in `with sentry_sdk.isolation_scope() as iso:` and call `iso.clear_breadcrumbs()` (plus `sentry_sdk.get_current_scope().clear_breadcrumbs()`). Clearing request data with `iso.clear()` on the cadence route was not probed: test it. The mocked tests tolerate `isolation_scope` (a MagicMock context manager). The Python message also carries `detail`, scrubbed by `scrub_alert_detail`, unchanged.

**LP report (SC3).** `captureSentry` today sends the raw exception and `error_message`, and `readiness.reason` can include a database message (`readiness.ts:49`). Replace that capture with the helper (one event, `lp_report_failed`, a fixed `error_class` token); the raw text stays in `console.error`.

## Common Pitfalls

1. **Treating an event id as success.** Returned even with no client. Gate only on the 2xx.
2. **`captureMessage` in the helper.** Dedupe eats retries and repeats. A mocked test stays green.
3. **`withIsolationScope(cb)` as "clean".** It clones.
4. **Confirm timeout shorter than a cold send.** Gives duplicates, not losses; keep 2 s or more (TS), 10 s (Python).
5. **Rate limit.** One 429 blocks the process for the retry-after window; in-call retries are pointless then.
6. **Two Python log lines inside the capture scope.** `logger.error` inside `new_scope` joins the alert's issue; the merged D-08 line stays outside, and `test_ops_alert.py:1319,1330` assert the old strings.
7. **Sentry can still discard after a 2xx** (inbound filters, spike protection). [ASSUMED] The delivery test covers the normal path only.
8. **Rule scope.** Without an `environment:production` condition, preview deployments notify the founder too.
9. **Crediting at capture time (Python).** `page` sets `_sentry_credited_at[key]` and resolves `delivered` inside the capture. With the ack, **both must move to the confirm**. Otherwise an unconfirmed capture leaves a stamp and its retry reads as inside the rule interval for about an hour. The "decided without waiting on the email" tests (`test_ops_alert.py:849-909`) are rewrites.

## Runtime State Inventory

| Category | Items | Action |
|----------|-------|--------|
| Stored data | historical `founder_*` rows in `notification_dispatches`; `notify_error` text on existing leads | none |
| Live service config | Sentry: no rule filters on `founder_alert`; rules 1369443, 587552, 1636713 (CONTEXT read). Supabase PROD has no edge function deployed (CONTEXT read) | main session creates one rule |
| OS-registered state | none: no scheduler names the removed route (`vercel.json` never listed it) | none |
| Secrets/env vars | `RESEND_ALERT_FROM` (Vercel) and `OPS_ALERT_APP_URL` (Railway), if set, become unread. `SERVICE_KEY` and `ANALYTICS_SERVICE_KEY` stay in use elsewhere | optional cleanup |
| Build artifacts | none | none |

## Sentry rule and delivery test for the main session (SC5)

Create one rule (do not edit from this phase): name "Founder alert (304)"; filter tag `founder_alert` is set, environment `production`; conditions first seen, regression, every event; frequency 60; action email issue owners with fallthrough to active members (the shape of 1636713 and 1369443). Level-error kinds may also notify through 587552.

Delivery test after deploy: (1) re-send the ops drill (`source=drill`) and confirm the existing rule's email and no 404 or "not delivered" line; (2) submit one marked test lead through `/for-quants`, confirm the email, the issue title (this checks `logentry` rendering) and that the CRM row has `notify_succeeded_at`; (3) confirm the event has no request, user or breadcrumbs.

## Environment Availability

| Dependency | Required by | Available | Version | Note |
|---|---|---|---|---|
| Node | vitest, tsc | yes | 24.24.0 | `node_modules` is a symlink, no installs |
| Python | pytest, mypy | yes, in the primary checkout's `analytics-service/.venv` | 3.12.13, sentry-sdk 2.71.0 | the worktree has no venv; CI installs 2.73.0 |

## Validation Architecture

### Test framework

| Property | Value |
|----------|-------|
| Framework | vitest (projects `jsdom` and `node`); pytest under `analytics-service/` |
| Config | `vitest.config.ts`, `vitest.node-env.ts`; `analytics-service/pyproject.toml` |
| Quick run (TS) | `lockf -k /tmp/quantalyze-heavy.lock npx vitest run --maxWorkers=2 <touched files>` |
| Quick run (Python) | from `analytics-service/`: `lockf -k /tmp/quantalyze-heavy.lock <venv>/bin/python -m pytest tests/test_ops_alert.py tests/test_mt5_outage_alert.py tests/test_mt5_validation_liveness.py tests/test_prober_cadence_alert.py -q` |
| Full suite | CI |

### Success criteria to tests

| SC | Behaviour | Type | Where | Exists |
|----|-----------|------|-------|--------|
| 1 | each kind A2-A9 produces one event with its tag, level, fingerprint | unit (real SDK, stub transport) + one assertion per route | `src/lib/founder-alert.test.ts`, route tests | Wave 0 |
| 2 TS | no client, `beforeSend` drop, 500, 429, `{}`, timeout: not accepted; queued row written; a later sweep marks `sent`; standing alert answers 503 | unit | same + `flag-monitor/route.test.ts` | Wave 0 |
| 2 TS | two identical sends in one process both reach the transport | unit | `founder-alert.test.ts` | Wave 0 |
| 2 Py | unconfirmed capture, no id, inside interval: False, window released; slow 2xx confirms | unit | `tests/test_ops_alert.py`, `tests/test_sentry_ack.py` | Wave 0 |
| 2 Py | unconfirmed scrub page does not advance the cursor | unit | `tests/test_mt5_validation_liveness.py` | Wave 0 |
| 3 | planted request body, cookie, header, user, breadcrumb, name, email, DB message absent from the serialised envelope | unit (both languages) | `founder-alert.test.ts`, `test_ops_alert.py` | Wave 0 |
| 4 | non-founder `notify*` unchanged | existing | `src/lib/email.test.ts` | yes |
| 5 | ledger entries gone | review | - | n/a |

### PROOF-01 neuters (each must go red on its named arm)

`logentry` back to `message` (Dedupe arm); drop `new Sentry.Scope()` for the isolation scope (leak arm); accept any `sendResponse` (429 arm); Python: credit on event id alone (drop arm); remove the clear-breadcrumbs call (Python leak arm); store `failed` instead of `queued` if that is pinned (retention arm).

### Sampling

Per task: the touched files. Per wave: all files in the table. Phase gate: CI green.

### Wave 0 gaps

- [ ] A harness that runs the real SDK with a capturing transport (`src/test/helpers/`), once per file; add its users to `vitest.node-env.ts`. That `@sentry/nextjs` resolves to the server build in the vitest node project is [ASSUMED] (probed in plain Node).
- [ ] `src/lib/founder-alert.test.ts`, `analytics-service/tests/test_sentry_ack.py`.

## Security Domain

| ASVS | Applies | Control |
|---|---|---|
| V2 Authentication | yes | the deleted route removes a service-key endpoint; `flag-monitor` keeps `CRON_SECRET` with `safeCompare` |
| V4 Access control | yes | pending rows written with the service role; RLS unchanged |
| V5 Input validation | yes | closed kind union; uuid, finite number, fixed token and admin-path checks at run time, again on rows read back by the sweep |
| V7 Error handling and logging | yes | fixed reasons; no raw message to Sentry or `notify_error` |
| V3, V6 | no | - |

| Threat | STRIDE | Mitigation |
|---|---|---|
| personal data in a third-party event | Information disclosure | typed fields, fresh scopes, breadcrumb clear |
| public lead form floods the founder (a new issue per row) | Denial of service | existing IP limiter and per-day unique index on request-a-call leads; contact messages are limited only by the IP limiter, so many could be sent |
| alert silently lost | Repudiation | 2xx gate, queued row, error log |

## Assumptions Log

| # | Claim | Section | Risk if wrong |
|---|-------|---------|---------------|
| A1 | Sentry titles a `logentry`-only event by its message | Q1 | unreadable subject line; checked by the delivery test |
| A2 | Sentry may discard an accepted (2xx) event server-side | Pitfalls | residual loss the code cannot see |
| A3 | the vitest node project loads the server build of `@sentry/nextjs` | Validation | harness needs an explicit import path |
| A4 | the probes' behaviour holds inside a deployed Next route on Vercel | Q1 | hook or flush differs; the delivery test shows it |

## Open Questions (RESOLVED)

0. **A8 coverage** (above). Recommendation: add the alert to the unified wizard arm and the CSV arm.
   RESOLVED by D-15: both paths alert when the strategy lands in `pending_review`.
1. **SC2's interval clause for A2/A3** (above). Recommendation: state the reading in the plan; no TypeScript credit map.
   RESOLVED by D-05 (amended 2026-12-22): one stored alert per kind and UTC hour, so no capture falls inside the interval.
2. **`queued` instead of D-04's `failed`.** Recommendation: take `queued`; it is the only way D-04's own "nothing is dropped" holds without a migration.
   RESOLVED by D-04: `queued`.
3. **Outbox order** (insert before send). Recommendation: at least for `lp_report_failed`.
   RESOLVED by D-04: every kind is stored before it is sent.

## Sources

### Primary (HIGH)
- Installed SDK: `@sentry/core` `client.js`, `transports/base.js`, `integrations/dedupe.js`, `integrations/requestdata.js`, `utils/scopeData.js`, `scope.js`; `@sentry/node` `sdk/index.js`, `transports/http.js`; `@sentry/nextjs` `server/index.js`
- `getsentry/sentry-python` tag 2.73.0: `transport.py`, `worker.py`, `client.py`, `integrations/dedupe.py`
- Three offline probes run this session (TypeScript send outcomes and scopes; same-call-site dedupe; Python ack and breadcrumbs)
- Repo files cited above

### Secondary (MEDIUM)
- develop.sentry.dev message interface page

## Metadata

**Confidence breakdown:** SDK behaviour HIGH (source plus probes); census HIGH (repo-wide search for the removed names plus reading each gate; no test was run, so an unnamed census could still fire in CI); deployed-runtime behaviour MEDIUM.

**Research date:** 2026-12-22
**Valid until:** until an `@sentry/*` or `sentry-sdk` version bump
