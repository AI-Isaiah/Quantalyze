---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
plan: 01
asvs_level: 1
block_on: high
verdict: SECURED
threats_total: 9
threats_closed: 9
threats_open: 0
audited_head: 6eb628cd3 (branch phase-301-utamark)
scope: Tasks 1 and 2 (code) verified in code; Task 3 (PROD run) verified as designed only, not yet executed
---

# Phase 301 plan 01: security verification

Evidence is file:line in the worktree. `U` = `analytics-service/scripts/utamark_probe.py`, `T` = `analytics-service/tests/test_utamark_probe.py`, `P` = `301-01-PLAN.md`.

Run at HEAD: `pytest tests/test_utamark_probe.py` gives 70 passed. `deploy_fingerprint()` prints `utamark 0 1 46 20 11`. `git diff` against the merge-base shows no change under services, routers, models, supabase or src. No network, Railway or PROD was touched.

## Threat verification

| Threat | Severity | Disposition | Status | Evidence |
|---|---|---|---|---|
| T-301-01 info disclosure, `emit_record` and the pasted result | high | mitigate | CLOSED | See T-301-01 below |
| T-301-02 tampering, venue calls | high | mitigate | CLOSED | See T-301-02 below |
| T-301-03 tampering, database handle | medium | mitigate | CLOSED | See T-301-03 below |
| T-301-04 info disclosure, venue error text and logs | medium | mitigate | CLOSED | See T-301-04 below |
| T-301-05 DoS, worker start command | medium | mitigate | CLOSED as designed; run-time evidence pending | P:381-386, P:394 |
| T-301-06 tampering, wrong code on the worker | medium | mitigate | CLOSED as designed; see residual | P:377, P:380-384, P:394; U:1229-1243 |
| T-301-07 info disclosure, Railway variables | high | mitigate | CLOSED as designed; run-time evidence pending | P:81-83, P:374-376, P:394 |
| T-301-08 repudiation, probe measures something other than the gate | medium | mitigate | CLOSED | See T-301-08 below |
| T-301-SC supply chain | low | accept | CLOSED | See T-301-SC below |

### T-301-01 (high, mitigate): CLOSED

- Only path to stdout is `emit_record` (U:377-380). It calls `validate_record`, then `json.dumps(..., allow_nan=False)`. Every `print` in the module is either `emit_record` output (U:1214, U:1216) or a fixed string or exception-type string on stderr (U:1178, 1201, 1203, 1210, 1220, 1255).
- `validate_record` (U:356-374) refuses any key outside the 46- or 20-key whitelist (`_check_keys`, U:349-353), any value failing its per-key validator (U:371-373), then runs `assert_sanitized` (U:374). Messages name the path only.
- Numeric bounds, since `assert_sanitized` ignores numbers: `_is_deviation` (U:254-265) needs a float, finite, `|x| <= 10.0`, equal to its 3-s.f. rounding, and not `-0.0`. `_is_count_or_absent` (U:243-251) needs an int, not a bool, in 0..99. Label, date and ccxt-version are regex-bound (U:128-130, U:282-283, U:332). Verdict, gate outcome and failure class are closed token sets (U:137-161, U:285-326).
- `bounded` (U:410-414) turns an out-of-range quotient into `out_of_range`. A key whose record is refused prints `record_refused` and the loop goes on (U:1205-1214).
- Independent check I ran in memory: bool, int, numeric string, `-0.0`, inf, NaN, float count, free-text verdict, finer-than-day date, free-text gate outcome and free-text failure class were all refused, each with a path-only message.
- Tests: `test_a_planted_amount_never_reaches_stdout` (T:686), `test_the_emitter_refuses_a_planted_amount_by_path` with 5 arms (T:719), and `test_revalidate_pasted_record_restores_the_railway_rendering` (T:1110). `revalidate_pasted_record` (U:383-398) re-runs `validate_record` on every pasted line.
- The plan's Task 3 check also rejects any ISO timestamp, uuid, 10-or-more-digit run outside the two commit lines, and the home path (P:394).
- Residual, informational only (review IN-06): ratios are bounded, but the repo already carries the target key's NAV in dollars in `301-CONTEXT.md`, so a reader can combine them. That is a records-side judgment, outside the probe's contract.

### T-301-02 (high, mitigate): CLOSED

- `UtaReadView` subclasses `ReadOnlyRecordingExchange` (U:456). The parent resolves only the five plain attributes, two pure helpers, the closed `_READ_METHODS`, and names starting with the eight GET prefixes. It raises `AttributeError` for every other name (`derivegaps_probe.py:230-250`). `UtaReadView.__getattr__` refuses `_`-prefixed names and delegates to `super().__getattr__` (U:489-499). Its only added method is the counted, memoised `fetch_ticker` (U:501-511), with the ceiling check before the inner call.
- The gate function the probe replays, `_read_bybit_uta_mark`, and `_price_wallet_totals` take only the exchange object, so they cannot reach the database.
- Tests: `test_the_view_refuses_write_methods` for six write names, asserting zero venue calls (T:786-794). `test_the_view_counts_a_ticker_and_refuses_the_call_past_its_ceiling` (T:797). Whole-file source pin `test_the_probe_source_names_no_write_method` and its can-fail twin (T:811-825). I grepped the module independently for `.update(`, `.post`, `.put`, `requests`, `httpx`, `subprocess`, `open(` and `environ`: no hits.
- Note: `view._inner` is reachable as an instance attribute, as in the parent. The module never uses it, and the whole-file pin covers the module text.

### T-301-03 (medium, mitigate): CLOSED

- `ReadOnlySupabase(get_supabase())` (U:1164). It exposes `table().select` only and raises `AttributeError` for everything else, `rpc` included (`walletoffset_probe.py:135-163`).
- Exactly one select, on `api_keys` (U:1166-1174); no write verb anywhere in the module (grep).
- Tests: `T:828-831` asserts one `.select(` and one `supabase.table(`. The tracer asserts `writes == []` and `tables_touched == ["api_keys"]` (T:408-409), and again at T:1067-1068. The fake's `insert` records a write (T:312).

### T-301-04 (medium, mitigate): CLOSED

- Failures go through `failure_token` / `classify_failure`, which never read a message (`derivegaps_probe.py:1406-1415`, `bybit_upnl_probe.py:487-510`).
- Per-key failures print `type(exc).__name__` only (U:1203). `main` prints the type only (U:1255) and calls `logging.disable(logging.CRITICAL)` before `asyncio.run` (U:1251). `_once` stores exceptions without reading them (U:482-483).
- The one place an exception's text is printed is the `refused` path (U:1207-1210). It is the emitter's own `ValueError`, which names the key path, never a value. T:719 pins this.
- Tests: `test_a_planted_amount_never_reaches_stdout` asserts stderr is exactly `k2 failed: ExchangeError` (T:709-716). `test_a_failure_prints_its_class_only` (T:987). `test_main_prints_the_exception_type_only` (T:1129-1143).
- No `verbose` in `create_exchange` (grep of `services/exchange.py`).

### T-301-08 (medium, mitigate): CLOSED

- `gate = await _read_bybit_uta_mark(view)` replays the production function on the same memo (U:1052-1053). The tolerance is imported (U:87-88, U:446-448), never restated.
- `gate_replay_consistent` is computed at U:833-841. It reads false on a pricing disagreement or a mismatch disagreement.
- The summary counts it (U:1150). `run()` returns 1 when `gate_replay_inconsistent != 0` (U:1222-1226).
- Beyond the plan: a key counts as measured only if the gate returned `uta_wallet_mismatch` or a mark and the verdict had its inputs (U:1195-1198), so a replay that did not reproduce the gate leaves the key unmeasured and the run at exit 1.
- Tests: `test_the_gate_replay_agrees_with_the_probe_mismatch` (T:476), `test_a_pricing_disagreement_with_the_gate_reads_false` (T:652), and `test_a_gate_replay_disagreement_reads_false_and_exits_1` (T:1148-1168), the tripwire proven able to fail.

### T-301-SC (low, accept): CLOSED

- No dependency file changed (`git diff` against the merge-base shows only the two new files). The only imports are `ccxt` (already pinned) and repo modules (U:61-97).

### T-301-05, T-301-06, T-301-07 (Task 3, procedure): CLOSED as designed; run-time evidence pending

Task 3 has not run: `301-PROBE-RESULT.md` does not exist. These three are procedure threats, so the mitigation is the written run procedure and the automated check that gates acceptance. Both are present. The run itself must be re-audited when the main session records it.

- **T-301-07 (never read variables, never `railway ssh`).** The prohibition is in the frontmatter (P:81-83). P:374-376 repeats it: "Never `railway ssh`. Never read, list or print Railway variables"; the config read is "never variables". The only production change is the start command. The probe's own code never reads the environment except through `get_kek()` inside the worker process. The key is decrypted only inside `_read_one_key` (U:1123) and held in locals; nothing prints it.
- **T-301-05 (start command and restore).** The wrapper runs the probe in the background and `exec`s the normal worker in front (P:381-382). There is a 15-minute deadline with forced restore (P:385). Step 9 restores, redeploys and confirms the log shows no `IMPORT301` or `probe-exit:` (P:386). `worker-restored: yes` is a mandatory line in the RUN_OK check (P:394). The run window is stated at P:378 and gated by `run-in-window: yes` in the check. The window itself is not enforced by the wrapper, only by the procedure.
- **T-301-06 (wrong code).** Step 2 requires `git merge-base --is-ancestor <merge> <deployed>` and pins every redeploy to `<deployed-commit>` (P:377). The RUN_OK check re-tests the ancestor relation (P:394). The wrapper starts the probe only when the printed fingerprint equals the expected one, else prints `probe-skipped` (P:382); `import-check` must equal `fingerprint-expected` (P:394). `ccxt_version` is carried in the summary (U:1151). `Dockerfile` has `COPY . .` and `.dockerignore` does not exclude `scripts/`, so the import works on the worker, and an import failure leaves an empty fingerprint that skips the probe.
- **Residual, not blocking.** `deploy_fingerprint()` encodes only the two exit codes and three vocabulary sizes (U:1229-1243). Fixer rounds 1 and 2 changed verdict logic substantially and left the fingerprint at `utamark 0 1 46 20 11`. The fingerprint therefore proves the record shape only and cannot tell a pre-fix probe from a post-fix one. The binding to the reviewed code rests on the ancestor check against the merge commit, which is sound provided the merge is made from this branch head or later. Task 3 should record the deployed commit and not treat the fingerprint as a code hash.

## Unregistered flags

None. The `301-01-SUMMARY.md` has no `## Threat Flags` section; the review's IN-06 (public amounts plus ratios) is recorded as informational under T-301-01.

## Carry-forward for the main session

Re-audit when Task 3 is recorded, from `301-PROBE-RESULT.md` and the RUN_OK output:
1. `worker-restored: yes` and a post-restore log with no `IMPORT301` or `probe-exit:` (T-301-05).
2. `import-check` equal to `fingerprint-expected`, and the merge commit an ancestor of the deployed commit (T-301-06).
3. No Railway variable read or listed in the session (T-301-07).
4. Every pasted line validated by `revalidate_pasted_record` (T-301-01).

**threats_open:** 0
