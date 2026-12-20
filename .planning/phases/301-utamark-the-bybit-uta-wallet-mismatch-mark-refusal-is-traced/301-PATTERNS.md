# Phase 301: UTAMARK - Pattern Map (plan 01 only: the read-only probe)

**Mapped:** 2026-12-20
**Files analyzed:** 2 new files (`analytics-service/scripts/utamark_probe.py`, `analytics-service/tests/test_utamark_probe.py`)
**Analogs found:** 2 / 2 (both exact-role matches; five sub-parts have no analog and are listed under "No Analog Found")
**Scope:** plan 01 only. The later fix files are deliberately not mapped.
**Paths:** every path is relative to the repository root. Every analog named below was checked as git-tracked (`git ls-files`); no gitignored mirror is cited.

## File Classification

| New File | Role | Data Flow | Closest Analog | Match Quality |
|----------|------|-----------|----------------|---------------|
| `analytics-service/scripts/utamark_probe.py` | utility (one-shot, read-only venue probe) | request-response (GET reads) + transform (pure verdict layer) | `analytics-service/scripts/bybitreads_probe.py` (skeleton, run layer, fingerprint, main); `analytics-service/scripts/derivegaps_probe.py` (the view, `failure_token`); `analytics-service/scripts/bybit_upnl_probe.py` (signed validators, `classify_failure`, ccxt `parse_balance` on a credential-free client, per-key `wait_for`) | exact (composite of three) |
| `analytics-service/tests/test_utamark_probe.py` | test | request-response (fakes) | `analytics-service/tests/test_bybitreads_probe.py` (harness, planted amount, view refusal, source pin, fingerprint); `analytics-service/tests/test_bybit_upnl_probe.py` (real ccxt parser pin, once-per-read proxy, timeout test); `analytics-service/tests/test_nav_marks_bybit_uta.py` (`UtaVenue`, `_item` for the gate's own fake) | exact (composite of three) |

Reachable-from-nowhere: no runtime module imports the new script (CONTEXT, Integration Points). It imports `services.equity_reconstruction` (the gate) and `services.nav_marks.MARK_REFUSAL_TOKENS`; those are read-only imports.

---

## Pattern Assignments

### `analytics-service/scripts/utamark_probe.py` (utility, request-response + transform)

#### A. Module header, imports, exit codes

**Analog:** `analytics-service/scripts/bybitreads_probe.py` lines 1-97 (docstring with the REDACTION CONTRACT / READ-ONLY / USAGE / EXIT CODES blocks, then imports).

Copy the docstring's four-block shape (WHAT IT MEASURES, REDACTION CONTRACT, READ-ONLY, USAGE with the `deploy_fingerprint()` line, EXIT CODES). Imports to copy (bybitreads_probe.py:62-97), trimmed to what plan 01 needs:

```python
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import math
import re
import sys
from collections.abc import Callable, Mapping, Sequence
from datetime import datetime, timezone
from typing import Any, Final

import ccxt

from scripts.bybit_upnl_probe import FIELD_ABSENT, sig3          # bybitreads_probe.py:78
from scripts.derivegaps_probe import (                           # bybitreads_probe.py:79-83
    UNMEASURABLE_REASONS,
    ReadOnlyRecordingExchange,
    failure_token,
)
from scripts.deribit_ground_truth import assert_sanitized        # bybitreads_probe.py:84
from scripts.walletoffset_probe import ReadOnlySupabase          # bybitreads_probe.py:85
from services.allocator_equity_derive import eligible_key_predicate  # bybitreads_probe.py:86
from services.price_rule import is_stable_value                  # bybitreads_probe.py:94
# New for plan 01 (the gate, replayed on one snapshot):
from services.equity_reconstruction import (
    _BYBIT_UPNL_TOLERANCE_REL, _BYBIT_UPNL_TOLERANCE_USD,
    _price_wallet_totals, _read_bybit_uta_mark,
)
from services.nav_marks import MARK_REFUSAL_TOKENS
from services.okx_bills_chain import CallCeilingReached          # derivegaps_probe.py:111 (for the ceiling raise)

EXIT_OK: Final[int] = 0       # bybitreads_probe.py:96-97
EXIT_FAILED: Final[int] = 1
```

`FAILURE_CLASSES` also lives in `scripts/bybit_upnl_probe.py:100-111` (`none`, `AuthenticationError`, `PermissionDenied`, `RateLimitExceeded`, `RequestTimeout`, `NetworkError`, `BadRequest`, `ExchangeError`, `EmptyResponse`, `Timeout`, `other`); import it for the `failure_class` validator.

Do not import `bybitreads_probe` itself (its validators are the ones the research flags as unbounded; import only the building blocks above).

#### B. Closed vocabulary, validators, `validate_record`, `emit_record`

**Analog:** `analytics-service/scripts/bybitreads_probe.py` lines 163-398 (label/date regexes, `KEY_RECORD_KEYS`, `SUMMARY_RECORD_KEYS`, per-key validator dicts, import-time agreement assertion, `_check_keys`, `validate_record`, `emit_record`).

Declarations to copy verbatim in shape (bybitreads_probe.py:163-165):

```python
_MAX_KEYS: Final[int] = 999
_LABEL_RE = re.compile(r"^k[0-9]{1,3}$")
_DATE_RE = re.compile(r"^20[0-9]{2}-[0-9]{2}-[0-9]{2}$")
```

Small validator helpers to copy (bybitreads_probe.py:259-294): `_is_bool`, `_is_bool_or_absent`, `_is_count`, `_is_count_or_absent`, `_is_str_matching`, `_is_one_of`, `_is_token_or_absent`.

The import-time vocabulary/validator agreement tripwire (bybitreads_probe.py:358-364), copy exactly:

```python
for _name in SUMMARY_RECORD_KEYS:
    _SUMMARY_VALIDATORS.setdefault(_name, _is_count)

if set(_KEY_VALIDATORS) != set(KEY_RECORD_KEYS) or set(_SUMMARY_VALIDATORS) != set(
    SUMMARY_RECORD_KEYS
):  # pragma: no cover - a declaration error, caught at import
    raise RuntimeError("bybitreads_probe: a record vocabulary and its validators disagree")
```

`validate_record` + `emit_record` (bybitreads_probe.py:367-398), the redaction core. Copy as is (the message names the PATH, never the value; `assert_sanitized` is the last line; `emit_record` is the ONLY path to stdout):

```python
def validate_record(record: Mapping[str, Any]) -> None:
    if not isinstance(record, Mapping):
        raise ValueError("record: not a mapping")
    kind = record.get("record")
    if kind == "key":
        want, validators = KEY_RECORD_KEYS, _KEY_VALIDATORS
    elif kind == "summary":
        want, validators = SUMMARY_RECORD_KEYS, _SUMMARY_VALIDATORS
    else:
        raise ValueError("record.record: value outside the declared vocabulary")
    _check_keys("record", record, want)
    for key, check in validators.items():
        if not check(record[key]):
            raise ValueError(f"record.{key}: value outside the declared vocabulary")
    assert_sanitized(dict(record))

def emit_record(record: Mapping[str, Any]) -> str:
    validate_record(record)
    return json.dumps(record, sort_keys=True, separators=(",", ":"), allow_nan=False)
```

**DEVIATION (research Pitfall 1, must not be copied):** the numeric validators in the analogs have NO magnitude bound.
- `bybitreads_probe.py:267-268` `_is_count`: `isinstance(x, int) and not isinstance(x, bool) and x >= 0`, no upper bound.
- `bybitreads_probe.py:275-276` `_is_sig3_float`: `isinstance(x, float) and math.isfinite(x) and x >= 0.0 and float(f"{x:.3g}") == x`. Non-negative only, so it cannot carry a SIGNED deviation, and `98800.0` passes it.
- `bybit_upnl_probe.py:185-186` `_is_sig3_float`: signed (`math.isfinite(x) and float(f"{x:.3g}") == x`), still no bound. `bybit_upnl_probe.py:189-192` `_is_ratio` wraps it with `FIELD_ABSENT`.

The new probe needs its own signed, bounded validator pair (shape only; no analog carries the bound, see "No Analog Found"): a deviation validator that accepts `FIELD_ABSENT` or a finite `float` with `float(f"{x:.3g}") == x` and `abs(x) <= 10`, and a count validator with `<= 99`. Bool must be rejected from the count check (copy the `not isinstance(x, bool)` guard).

`assert_sanitized` (`analytics-service/scripts/deribit_ground_truth.py:390-411`) rejects deny-keys, email-shaped strings and 40+ character tokens, and NEVER looks at numbers; that is why the bound must live in the validators.

**"Not measured" word and 3 s.f. helper (copy, do not redefine):**
- `FIELD_ABSENT = "field-absent"` at `bybit_upnl_probe.py:90`.
- `sig3` at `bybit_upnl_probe.py:166-170`: returns the string `"non-finite"` for a non-finite input, which every ratio validator rejects.
- `_sig3_or_absent` at `bybitreads_probe.py:414-416`: `shown = sig3(x); return shown + 0.0 if isinstance(shown, float) else FIELD_ABSENT  # + 0.0: never "-0.0"`.
- Quotient helper `ratio_or_absent(numerator, denominator)` at `walletoffset_probe.py:169-179` (absent when either side is unread, denominator is 0, or the quotient is not finite; adds `+ 0.0`). Import it from `scripts.walletoffset_probe` (same module the script already imports `ReadOnlySupabase` from). Print deviations (`ratio - 1`), not ratios near 1 (research Pitfall 3: `sig3(1.0004)` is `1.0`); compute the deviation as `ratio_or_absent(a - b, b)`.

#### C. The read-only counted view (and the one thing the stock view cannot do)

**Analog:** `analytics-service/scripts/derivegaps_probe.py` lines 170-250: `_PLAIN_ATTRS`, `_GET_PREFIXES`, `_PURE_HELPERS`, `_READ_METHODS`, `class ReadOnlyRecordingExchange`.

The exact behaviour the subclass inherits (derivegaps_probe.py:195-250):

```python
_READ_METHODS: Final[tuple[str, ...]] = (
    "fetch_deposits", "fetch_withdrawals", "fetch_balance", "fetch_my_trades", "load_markets",
)

class ReadOnlyRecordingExchange:
    def __init__(self, inner: Any, ceiling: int) -> None:
        self._inner = inner
        self.ceiling = ceiling
        self.calls = 0
        self.ceiling_reached = False
        self.replies: dict[str, list[Any]] = {}
        self.requests: dict[str, list[dict[str, Any]]] = {}
        ...
    def __getattr__(self, name: str) -> Any:
        if name.startswith("_"):
            raise AttributeError(name)
        if name in _PLAIN_ATTRS or name in _PURE_HELPERS:
            return getattr(self._inner, name)
        if not (name in _READ_METHODS or name.startswith(_GET_PREFIXES)):
            raise AttributeError(f"ReadOnlyRecordingExchange resolves reads only, not {name!r}")
        method = getattr(self._inner, name)

        async def _counted(*args: Any, **kwargs: Any) -> Any:
            if self.calls >= self.ceiling:
                self.ceiling_reached = True
                raise CallCeilingReached(self.ceiling)
            self.calls += 1
            reply = await method(*args, **kwargs)
            ...
            return reply
        return _counted
```

Facts the subclass relies on (all measured in the source above):
- `fetch_balance` and every `privateGet*` / `publicGet*` / `private_get_*` / `public_get_*` name resolve; so `privateGetV5AccountInfo`, `privateGetV5AccountCollateralInfo` and `publicGetV5SpotMarginTradeCollateral` need no change to the parent.
- `fetch_ticker` is NOT in `_READ_METHODS`, so it raises `AttributeError`. `_price_wallet_totals` (`services/equity_reconstruction.py:484-505`) wraps `exchange.fetch_ticker(...)` in `except Exception` and records the coin as unpriced, so the stock view silently prices every non-stable coin as unpriced. The subclass must define its own `async def fetch_ticker(self, symbol, params=None)`; because it is a real method it is found before the parent's `__getattr__`.
- `_counted` increments `calls` even when the inner call raises; a failure replayed from a memo does not count twice. The memo keys on `(name, canonical args and kwargs)`, so the probe's own `fetch_balance()` (no arguments) and the gate replay's `fetch_balance()` (no arguments, `services/equity_reconstruction.py:897`) share one entry. `privateGetV5AccountInfo()` (no arguments, `:898`) likewise.
- A subclass `__getattr__` must call `super().__getattr__(name)` and wrap the result in the memo; names starting with `_` must still raise `AttributeError` (instance attributes like `self._memo` set in `__init__` are found by normal lookup and never reach `__getattr__`).

Ceiling and raise (for the subclass's `fetch_ticker`, copy the parent's three lines at derivegaps_probe.py:240-243):

```python
if self.calls >= self.ceiling:
    self.ceiling_reached = True
    raise CallCeilingReached(self.ceiling)
self.calls += 1
```

Single-read-per-venue-GET discipline: `bybit_upnl_probe.py:548-577` `ReadOnlyBybitProxy._once` is the other analog for "a second identical read is refused, because a retry would hide a flaky answer":

```python
def _once(self, endpoint: str, params: Mapping[str, Any]) -> None:
    marker = (endpoint, json.dumps(dict(params), sort_keys=True, default=str))
    if marker in self._seen:
        raise RuntimeError(f"second identical {endpoint} read refused")
    self._seen.add(marker)
```

The utamark view REPLAYS the first outcome (success or exception) instead of raising on a repeat, because `_read_bybit_uta_mark` legitimately re-asks for `fetch_balance()` and `privateGetV5AccountInfo()`; the `(ok, value)` memo shape is in RESEARCH Pattern 2 (the `_once` sketch in `301-RESEARCH.md`).

#### D. Reading the Bybit response (pure helpers to reuse the shape of)

**Analog:** `analytics-service/scripts/bybit_upnl_probe.py` lines 296-322 and 333-344 (defensive extractors that return `None` and never 0):

```python
def _account_row(resp: Any) -> Mapping[str, Any] | None:
    result = resp.get("result") if isinstance(resp, Mapping) else None
    entries = result.get("list") if isinstance(result, Mapping) else None
    if not isinstance(entries, list):
        return None
    for entry in entries:
        if isinstance(entry, Mapping):
            return entry
    return None

def _coin_rows(account):  # 308-312: account.get("coin") is a list, keep Mapping rows only
def _field(row, name):    # 322-323: _dec(row.get(name)) or None
```

The gate's own reading of the same response, so the probe parses it the same way (`services/equity_reconstruction.py:909-923, 933-951`): `balance["info"]["result"]["list"][0]` is the entry, `balance["total"]` is ccxt's parsed per-coin `walletBalance`, `entry["coin"]` is the coin list, and `_finite_float(entry.get("totalWalletBalance"))` / `_finite_float(entry.get("totalEquity"))` are the two totals. `bybit_upnl_probe.py:272-290` `_dec` / `_equal` are the Decimal-based equivalents if the plan wants exact decimals for the identity checks; the gate itself uses floats, and the probe must measure what the gate measures, so prefer the gate's `_finite_float` semantics for the `TWB` vs `ours_all` comparison.

#### E. Replaying the gate and our wallet on one snapshot (core pattern)

**Analog (the thing being replayed):** `analytics-service/services/equity_reconstruction.py` lines 831-961 `_read_bybit_uta_mark`, lines 441-518 `_price_wallet_totals`, lines 437-438 the tolerance constants.

```python
_BYBIT_UPNL_TOLERANCE_USD: Final[float] = 1.0
_BYBIT_UPNL_TOLERANCE_REL: Final[float] = 0.005
```

The comparison to reproduce (equity_reconstruction.py:953-961):

```python
our_wallet, partial = await _price_wallet_totals(exchange, wallet_balances)
_drop_bybit_dust_unpriced(partial, balance)
if partial:
    return "wallet_unpriced"
if abs(total_wallet - our_wallet) > max(
    _BYBIT_UPNL_TOLERANCE_USD, _BYBIT_UPNL_TOLERANCE_REL * abs(our_wallet),
):
    return "uta_wallet_mismatch"
return total_equity, total_equity - total_wallet, total_wallet
```

Refusal ladder before the comparison (equity_reconstruction.py:925-951): `balance_error` (raised read or no list), `account_mode_unsupported` (status not 5 or 6), `isolated_margin_unsupported`, `uta_totals_unreadable`, `borrow_present`, then totals. A refused account never reaches pricing, which is why the probe prices our wallet itself by calling `_price_wallet_totals` directly (research "Early-refusal path"), and records `gate_outcome` from the return value: `gate if isinstance(gate, str) else "marked"`.

`_price_wallet_totals` returns `(total, _AnchorPartialSet)`; stable-value assets (via `is_stable_value`, `services/price_rule.py:76-78`) count at 1.0 and every other asset costs one `exchange.fetch_ticker(f"{asset_upper}/USDT")` using `usable_price(t.get("last"))` (`price_rule.py:62-73`: finite, `> 0`, not bool). A non-empty partial set means our wallet is a known undercount, so the probe's verdict is `our_wallet_unpriced`, never a comparison.

`ccxt.RateLimitExceeded` is re-raised by `_price_wallet_totals` (equity_reconstruction.py:492-496); the probe's per-key handler must map it through `failure_token` like any other exception.

Coin classification (no coin list): `bybitreads_probe.py:801-835` `measure_exposure` is the in-repo precedent. Excerpt to copy the idiom from:

```python
code = str(coin).upper()
if code == "USDT":
    continue
if is_stable_value(code):
    stable = True
else:
    nonstable = True
```

The tests pin `"STABLECOINS" not in _PROBE_SRC` and `"is_stable_value(" in _PROBE_SRC` (`tests/test_bybitreads_probe.py:1469-1471`), so the script must call `is_stable_value(` and never name `STABLECOINS`. The only coin the script may name literally is `BTC` (the closed class `btc`).

#### F. Per-key run layer (eligibility, decrypt, timeout, failure by class only)

**Analog:** `analytics-service/scripts/bybitreads_probe.py` lines 945-981 (`_key_record`, `_unmeasured_record`), 1077-1146 (`_read_one_key`, `run`). Per-key timeout: `analytics-service/scripts/bybit_upnl_probe.py` lines 88 and 675-677.

`_key_record` / `_unmeasured_record` (bybitreads_probe.py:945-969), copy:

```python
def _key_record(label: str, run_date: str, **values: Any) -> dict[str, Any]:
    unknown = sorted(set(values) - set(KEY_RECORD_KEYS))
    if unknown:
        raise ValueError(f"_key_record: keys outside the whitelist {unknown}")
    defaults: dict[str, Any] = {key: FIELD_ABSENT for key in KEY_RECORD_KEYS}
    return {**defaults, "record": "key", "label": label, "venue": "bybit",
            "run_date": run_date, "measured": False, "unmeasurable_reason": "none", **values}

def _unmeasured_record(label, run_date, exc: BaseException | None = None):
    if exc is None:
        return _key_record(label, run_date, unmeasurable_reason="key_not_eligible")
    reason, _failure_class = failure_token(exc)
    return _key_record(label, run_date, unmeasurable_reason=reason)
```

Note the naming split in the analogs: `bybitreads_probe.py` prints the label under `"label"` plus `"venue"`; `derivegaps_probe.py` and `bybit_upnl_probe.py` print it under `"key"`. The research table lists `record`, `key`, `run_date`; either is in Claude's discretion (CONTEXT), but the test fixtures below must use whichever name the script picks. The research key record also has a separate `failure_class` key, so `_unmeasured_record` should use BOTH elements of `failure_token(exc)` (the bybitreads copy discards the class).

`failure_token` (derivegaps_probe.py:1406-1415), import it, do not copy:

```python
def failure_token(exc: BaseException) -> tuple[str, str]:
    if isinstance(exc, CallCeilingReached):
        return "call_ceiling", "none"
    if isinstance(exc, TimeoutError):
        return "timeout", "Timeout"
    return "failure", classify_failure(exc)
```

`classify_failure` (bybit_upnl_probe.py:487-510) never reads the message; most-specific-first order (`PermissionDenied` before `AuthenticationError`, `RateLimitExceeded` / `RequestTimeout` before `NetworkError`).

`UNMEASURABLE_REASONS` (derivegaps_probe.py:147-153): `none`, `key_not_eligible`, `call_ceiling`, `timeout`, `failure`.

`_read_one_key` (bybitreads_probe.py:1077-1091). The imports are LOCAL to the function on purpose; the test harness monkeypatches `services.encryption.decrypt_credentials`, `services.job_worker._make_exchange_client` and `services.exchange.aclose_exchange` by dotted path, which only takes effect for a lazy import. Copy exactly:

```python
async def _read_one_key(key_row, kek, now_ms):
    from services.encryption import decrypt_credentials
    from services.exchange import aclose_exchange
    from services.job_worker import _make_exchange_client

    client: Any = None
    try:
        api_key, api_secret, passphrase = decrypt_credentials(dict(key_row), kek)
        client = _make_exchange_client("bybit", api_key, api_secret, passphrase)
        return await _measure_key(client, now_ms)
    finally:
        if client is not None:
            await aclose_exchange(client)
```

`run()` (bybitreads_probe.py:1094-1146). Key points to copy: lazy `from services.db import db_execute, get_supabase, rows` and `from services.encryption import get_kek` inside `run`; `ReadOnlySupabase(get_supabase())`; one `.select("*").in_("exchange", ["bybit"]).order("created_at").execute()`; `_MAX_KEYS` refusal; `run_at = _utc_now()` (a module-level helper, patchable); label `k{index}` over EVERY Bybit row (so a revoked key still holds its number); `eligible_key_predicate(key_row)` false prints `key_not_eligible` and is never decrypted; `kek` is read lazily once; per-key failure prints `f"{label} failed: {type(exc).__name__}"` on stderr only; every record goes through `print(emit_record(record), flush=True)`; then the summary; then the "no eligible key measured is no evidence" refusal:

```python
    if summary["keys_measured"] == 0:
        print("refused: no eligible key was measured", file=sys.stderr)
        return EXIT_FAILED
```

Per-key timeout (bybit_upnl_probe.py:88 and 675-677). Module constant that a test lowers, then `wait_for` around the per-key measure:

```python
READ_TIMEOUT_S: float = 60.0
...
record = await asyncio.wait_for(
    measure_key_live(exchange, label, run_date, parser), READ_TIMEOUT_S
)
```

`bybitreads_probe.py` has no outer per-key `wait_for`, so this is the one piece of the run layer taken from `bybit_upnl_probe.py`. RESEARCH picks 120 s and a 30-call ceiling; make both module constants (not `Final`) so a test can lower them (bybitreads_probe.py:99-100 comment: "Module constants (not Final) so a test can lower them").

ccxt parser on a credential-free client (bybit_upnl_probe.py:597-604, 664-666, 685-686), for the research's "ccxt version" and any parse the probe does itself:

```python
parser = ccxt_async.bybit({})     # import ccxt.async_support as ccxt_async (bybit_upnl_probe.py:78)
...
finally:
    await parser.close()
```

Only needed if the probe parses a wallet response itself; the plan can avoid it entirely because `fetch_balance()` already returns `balance["total"]` and `balance["info"]`.

Exit rule (bybitreads_probe.py:1142-1146 is the shape):

```python
return (
    EXIT_OK
    if summary["keys_unmeasurable"] == 0 and summary["sections_failed"] == 0
    else EXIT_FAILED
)
```

Adapt `sections_failed` to the research's "no key's reads failed or hit the ceiling". No exit code 2 (no refuse-before-decrypt arm; `bybit_upnl_probe.py:84` `EXIT_REFUSED` is NOT copied).

#### G. Summary

**Analog:** `analytics-service/scripts/bybitreads_probe.py` lines 1031-1074 `summarize`, and 1015-1028 `_total_if_all_read` / `_max_seconds`. Pattern: counts derived in code from the printed key records; `keys` counts every record printed; `keys_unmeasurable` excludes `key_not_eligible`; one `verdict_<token>` count per token via `for verdict in VERDICTS: summary[f"verdict_{verdict}"] = sum(...)` (lines 1066-1073).

```python
measured = [r for r in records if r["measured"]]
not_eligible = [r for r in records if r["unmeasurable_reason"] == "key_not_eligible"]
...
"keys": len(records),
"keys_measured": len(measured),
"keys_unmeasurable": len(records) - len(measured) - len(not_eligible),
```

#### H. Fingerprint and `main`

**Analog:** `analytics-service/scripts/bybitreads_probe.py` lines 1149-1181.

```python
def deploy_fingerprint() -> str:
    return " ".join(
        ["bybitreads", str(EXIT_OK), str(EXIT_FAILED),
         str(len(KEY_RECORD_KEYS)), str(len(SUMMARY_RECORD_KEYS)),
         str(len(DEPOSIT_VERDICTS)), str(len(TRADE_VERDICTS))]
    )

def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="... (takes no arguments)")
    parser.parse_args(argv)
    logging.disable(logging.CRITICAL)
    try:
        return asyncio.run(run())
    except Exception as exc:  # noqa: BLE001 - the TYPE only; a message can carry an id
        print(f"failed: {type(exc).__name__}", file=sys.stderr)
        return EXIT_FAILED

if __name__ == "__main__":
    sys.exit(main())
```

New fingerprint per research: `utamark <EXIT_OK> <EXIT_FAILED> <len(KEY_RECORD_KEYS)> <len(SUMMARY_RECORD_KEYS)> <len(VERDICTS)>`. The fingerprint literal is pinned by a test, so any vocabulary change moves it in the same commit.

#### I. Source-text constraints the new file must satisfy (they are tests over its own text)

- `tests/test_bybitreads_probe.py:1452-1459`: the script text must not match `private_post_|create_order|cancel_order|withdraw\(|transfer\(|\.insert\(|\.upsert\(|\.delete\(|\.rpc\(|enqueue`. Do not write the word `enqueue` even in a docstring, and do not write `withdraw(` / `transfer(` in prose.
- `tests/test_ccxt_implicit_contract.py` (scans `scripts/` and `tests/`, `SCAN_DIRS` at line 105; allowlist at lines 239-244 and 268-273 may only shrink): every string shaped like an implicit ccxt method must be a real name. Real names to use: `privateGetV5AccountInfo`, `privateGetV5AccountCollateralInfo`, `publicGetV5SpotMarginTradeCollateral`. Do NOT put a prefix-filter string (`"private_get_"`, `"public_get_"`) in either new file; only `derivegaps_probe.py` is exempt. `private_post_v5_order_create` (as a negative fixture) is a real ccxt name and is fine, as `tests/test_bybitreads_probe.py:1405` already does.
- `tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin` (line 328) is RED in the main checkout's venv (ccxt 4.5.85 vs the 4.5.89 pin) and green in CI; deselect it in any local verify command.
- Optional pin worth copying from `tests/test_bybit_upnl_probe.py:715-718`: exactly one `.select(` and one `table(` in the source.

---

### `analytics-service/tests/test_utamark_probe.py` (test, request-response over fakes)

#### A. Header, imports, constants, autouse fixture

**Analog:** `analytics-service/tests/test_bybitreads_probe.py` lines 1-67. Docstring style: "Why each group matters (Rule 9)". Imports and constants (lines 28-61):

```python
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import ccxt
import ccxt.async_support as ccxt_async
import pytest

import scripts.utamark_probe as up           # bybitreads: `import scripts.bybitreads_probe as bp`
from scripts.bybit_upnl_probe import FIELD_ABSENT
from services.okx_bills_chain import CallCeilingReached

_PROBE_SRC = Path(up.__file__).read_text(encoding="utf-8")

_RUN_AT = datetime(2026, 11, 23, 12, 0, 0, tzinfo=timezone.utc)
_RUN_DATE = "2026-11-23"
_VENUE_MESSAGE = "venue-said-boom-secret-123"
_PLANTED_AMOUNT = 98765.4321
```

The bybitreads file's autouse fixture (`_clean_dq_buffer`, lines 64-67) clears `services.exchange`'s data-quality buffer because its sections call `services.exchange` readers. The utamark probe calls `services.equity_reconstruction` only, so it is not needed unless the plan finds the gate path writes DQ flags; check before copying.

#### B. Fakes: the gate's own venue fake, a real-parser pin, the DB harness

1. **Venue fake.** Closest: `analytics-service/tests/test_nav_marks_bybit_uta.py` lines 70-148 (`_account_info`, `_item`, `class UtaVenue`). It carries real ccxt names (`fetch_balance`, `privateGetV5AccountInfo`, `fetch_ticker`), counts every call, and supports `ticker_fails`, `balance_raises`, `info_raises`:

```python
def _item(**over): ...   # one wallet-balance list entry (totalWalletBalance, totalMarginBalance, totalEquity, totalPerpUPL, coin rows)
class UtaVenue:
    async def fetch_balance(self):
        ...
        return {"total": dict(self.wallet), "info": {"retCode": 0, "result": {"list": lst}}}
    async def privateGetV5AccountInfo(self) -> Any:  # noqa: N802 (ccxt's implicit method name)
        ...
        return {"retCode": 0, "retMsg": "OK", "result": self.account_info}
    async def fetch_ticker(self, symbol: str) -> dict[str, Any]:
        ...
        return {"last": self.tickers[asset]}
```

Mirror it in the new test file (do not import it: importing from `tests.test_nav_marks_bybit_uta` pulls autouse fixtures from `tests.test_nav_marks_writer`, which that file imports with `# noqa: F401  (autouse: re-binds the real writer)` at lines 44-49). The new fake needs three additions over `UtaVenue`: `usdValue`, `equity`, `collateralSwitch`, `marginCollateral` on each coin row; `privateGetV5AccountCollateralInfo`; `publicGetV5SpotMarginTradeCollateral`. Fake method names must be real ccxt names (implicit-name contract, above).

2. **Real ccxt parser pin.** Closest: `analytics-service/tests/test_upnl_venues.py` lines 110-158 (`bybit_coin`, `bybit_wallet_balance`, `real_bybit_parse_balance`) and `tests/test_bybit_upnl_probe.py:350-362`:

```python
async def real_bybit_parse_balance(payload: dict[str, Any]) -> dict[str, Any]:
    ex = ccxt_async.bybit({})
    try:
        return ex.parse_balance(copy.deepcopy(payload))
    finally:
        await ex.close()
```

```python
def test_real_ccxt_parse_balance_total_is_the_wallet_balance_not_the_equity() -> None:
    parsed = _parser().parse_balance(_open_wallet())
    assert parsed["USDT"]["total"] == 1000.0
    assert parsed["USDT"]["total"] != 1250.5
```

The new pin extends this: a recorded-shape response whose coin rows carry `usdValue`, `collateralSwitch`, `marginCollateral`; assert `parsed["BTC"]["total"]` equals the row's `walletBalance`, not `equity` and not `usdValue`. This is the pin the CONTEXT calls out (ccxt `parse_balance` sets `total` from `walletBalance`).

3. **Supabase / key-row / run harness.** Closest: `analytics-service/tests/test_bybitreads_probe.py` lines 1131-1230 (`_KEY_ONE`, `_FakeQuery`, `_FakeSupabase`, `_key_row`, `_Harness`, `_lines`). Copy `_FakeQuery` (only `select`, `in_`, `order`, `execute`, plus an `insert` that records a write), `_FakeSupabase` (records `tables_touched` and `writes`), `_key_row`, and `_Harness.install`:

```python
def install(self, monkeypatch: pytest.MonkeyPatch) -> None:
    async def _db_execute(fn): return fn()
    def _decrypt(row, _kek): self.decrypted.append(row.get("id")); return ("fake-k", "fake-s", None)
    def _make_client(_venue, *_a): return self.clients[len(self.decrypted) - 1]
    async def _aclose(exchange): self.closed.append(exchange)

    monkeypatch.setattr(bp, "_utc_now", lambda: _RUN_AT)
    monkeypatch.setattr("services.db.get_supabase", lambda: self.supabase)
    monkeypatch.setattr("services.db.db_execute", _db_execute)
    monkeypatch.setattr("services.encryption.get_kek", lambda: b"fake-kek")
    monkeypatch.setattr("services.encryption.decrypt_credentials", _decrypt)
    monkeypatch.setattr("services.job_worker._make_exchange_client", _make_client)
    monkeypatch.setattr("services.exchange.aclose_exchange", _aclose)
```

The same seven patch targets work for the new script only if it imports lazily inside `run()` / `_read_one_key` and exposes a module-level `_utc_now` (see script section F). The fake ids and cipher text (`fake-key-id-one`, `planted-cipher-text-zzz`) are invented strings; keep them that way (no UUID, no PROD id).

#### C. PROOF-01 gate G1: redaction, a planted amount must be refused

**Analog:** `tests/test_bybitreads_probe.py` lines 1347-1388 `test_a_planted_amount_never_reaches_stdout`, plus the emitter-refusal tests at lines 978-1031. Shape to copy:

```python
# (1) venue answers carry the planted amount everywhere an amount lives, the read fails with a hostile message
blob = json.dumps(records) + err
assert planted not in blob and "98765" not in blob
assert _VENUE_MESSAGE not in blob

# (2) a reading that carries the amount into a count key is refused by path and reaches no output
with pytest.raises(ValueError) as caught:
    await bp.run()
captured = capsys.readouterr()
assert "positions_open_inverse" in str(caught.value)
assert "98765" not in str(caught.value) + captured.out + captured.err
```

Emitter refusals to copy as parametrized rows (lines 989-1021): an undeclared key is refused by path and never by value (`record["extra_venue_text"] = _VENUE_MESSAGE`, assert the key is in the message and the value is not); a raw string where a token is declared; a float where a count is declared; negative count; bool where a count is declared; int where a bool is declared; an un-rounded float (`12.3456789`); a hostile label.

**DEVIATION (research G1, no analog):** the analog plants `98765.4321` only. Because the analog validators have no bound, add rows that plant a rounded amount and an integer amount, which the analog would ACCEPT: `98800.0` into a deviation key and `98765` into a count key must be refused by path. This is the arm that goes RED first when the `abs(x) <= bound` check is removed.

#### D. PROOF-01 gate G2: read-only

**Analog:** `tests/test_bybitreads_probe.py` lines 1391-1466. Copy as parametrized tests:

```python
@pytest.mark.parametrize(
    "name",
    ["private_post_v5_order_create", "create_order", "withdraw", "transfer", "cancel_order", "edit_order"],
)
def test_the_view_refuses_write_methods(name: str) -> None:
    inner = _Inner()
    view = bp._section_view(inner, 10)
    with pytest.raises(AttributeError):
        getattr(view, name)
    assert inner.hits == []
```

```python
async def test_the_view_counts_a_get_and_refuses_the_call_past_its_ceiling() -> None:
    inner = _Inner()
    view = bp._section_view(inner, 1)
    await view.private_get_v5_execution_list({})
    with pytest.raises(CallCeilingReached):
        await view.private_get_v5_execution_list({})
    assert inner.hits == ["get"]  # the venue never saw the second
    assert view.ceiling_reached is True
```

```python
_WRITE_NAMES = (
    r"private_post_|create_order|cancel_order|withdraw\(|transfer\(|\.insert\(|\.upsert\(|"
    r"\.delete\(|\.rpc\(|enqueue"
)
def test_the_probe_source_names_no_write_method() -> None:
    assert re.search(_WRITE_NAMES, _PROBE_SRC) is None
def test_the_write_name_pin_can_fail() -> None:
    assert re.search(_WRITE_NAMES, "await exchange.private_post_trade_order(params)") is not None
    assert re.search(_WRITE_NAMES, "client.table('x').insert(row)") is not None
    assert re.search(_WRITE_NAMES, "await view.withdraw(code, amount)") is not None
```

Adapt `_Inner` to answer the three utamark GET names with `getattr`-style fakes, keep the write stubs (`private_post_v5_order_create`, `create_order`, `withdraw`, `transfer`, `cancel_order`), and call the new view's constructor. The new view test adds: `fetch_ticker` resolves and is counted; `fetch_ticker` past the ceiling raises `CallCeilingReached` and sets `ceiling_reached`; a write name still raises `AttributeError` after the subclass's `__getattr__` memo wrapper is in place.

Complementary pins from `tests/test_bybit_upnl_probe.py` lines 691-718: `test_proxy_exposes_reads_only` (attribute access for write endpoints raises `AttributeError`), `test_the_probe_cannot_write_and_never_calls_the_breaker_preflight` (a loop over `(".insert(", ".update(", ".upsert(", ".delete(", ".rpc(", "enqueue")` asserting each is absent from the source), `test_the_probe_reads_api_keys_with_exactly_one_select`.

#### E. PROOF-01 gate G3: verdict table, one synthetic response per token

**Analog for structure:** `tests/test_bybitreads_probe.py` lines 442-475 `test_section_b_deposit_verdict_follows_the_decision_table` and lines 250-290 `test_trade_window_verdict_is_total_over_its_inputs` (a pure decision function driven by one `parametrize` row per cell, so "a cell the tests never visit" does not exist). `deposit_verdict` / `trade_window_verdict` themselves (`bybitreads_probe.py:510-536`, `656-682`) are the function-shape analogs for `uta_verdict(...)`: a pure function over already-measured numbers returning one closed token.

Rows from RESEARCH "Verdict table" and "Worked synthetic examples" (all figures invented): `agreement`, `collateral_ratio_haircut`, `collateral_switch_exclusion`, `index_basis`, `haircut_and_index_basis`, `our_wallet_unpriced`, plus `no_non_stable_coin`, `tier_unread`, `exclusion_and_haircut`, `unmeasured`, `unexplained`. Each row's expected token must be a literal; the expected arithmetic sits beside it (the style of `tests/test_nav_marks_bybit_uta.py:24` "Every expected number is a literal typed from the fake venue payload with its arithmetic beside it").

#### F. PROOF-01 gates G4 and G5: pricing and snapshot

No single analog; compose from:
- `tests/test_nav_marks_bybit_uta.py:157-168, 258-266, 368-380, 419-426` for how the gate is driven against `UtaVenue` (our wallet priced, a stablecoin-only account needs no ticker, a refused account is refused before any ticker read, unpriced is judged before the comparison).
- `tests/test_bybit_upnl_probe.py:659-688` for "each read goes out once; a failed read is not retried" (`len(stub.wallet_calls) == 2`, `len(stub.position_calls) == 1`, refused repeats never reach the venue). For utamark the assertion flips to REPLAY: the venue saw one `fetch_balance`, one `privateGetV5AccountInfo`; the second ask (from the gate replay) is served from the memo; a failed first read replays the same exception and is never re-sent.
- G4: `test_our_wallet_prices_the_non_stable_coin` (the BTC row reads priced) and `test_a_failed_ticker_reads_our_wallet_unpriced`. The neuter is "delete `UtaReadView.fetch_ticker`", which makes the first one fail.
- `test_the_gate_replay_agrees_with_the_probe_mismatch`: `gate_outcome == "uta_wallet_mismatch"` equals the probe's own `|TWB - ours_all| > tol` whenever the gate reached the comparison.

#### G. PROOF-01 gate G6: fingerprint

**Analog:** `tests/test_bybitreads_probe.py` lines 1477-1491. Copy and re-literal:

```python
def test_deploy_fingerprint_is_one_line_and_moves_with_the_vocabulary(monkeypatch):
    line = bp.deploy_fingerprint()
    assert line.startswith("bybitreads ")
    assert "\n" not in line
    assert line == "bybitreads 0 1 48 24 5 3"          # the reviewed literal; moves with the vocabulary
    parts = line.split()
    assert parts[3] == str(len(bp.KEY_RECORD_KEYS)) and parts[4] == str(len(bp.SUMMARY_RECORD_KEYS))
    monkeypatch.setattr(bp, "KEY_RECORD_KEYS", (*bp.KEY_RECORD_KEYS, "a_new_key"))
    assert bp.deploy_fingerprint() != line
```

#### H. Run-layer tests

**Analog:** `tests/test_bybitreads_probe.py` lines 1233-1344 (end to end, failure by class only, no key measured exits 1) and `tests/test_bybit_upnl_probe.py` lines 831-842 (timeout):

- End to end (1233-1264): two key rows (one eligible, one `sync_status="revoked"`), assert record kinds are `["key", "key", "summary"]`, the revoked row prints `key_not_eligible`, `summary["keys"]` equals the printed key lines, decrypted exactly once (`harness.decrypted == [_KEY_ONE]`), client closed (`harness.closed == [client]`), `harness.supabase.writes == []`, `harness.supabase.tables_touched == ["api_keys"]`, and none of the fake key id, user id, cipher text or fake credentials appear in `json.dumps(records) + err`. Pin the exit code to a literal the fixture really produces (the comment at 1254-1256: a restated `run()` expression passes whatever the run did).
- Failure outside the sections (1267-1284): `monkeypatch.setattr("services.encryption.decrypt_credentials", _boom)` raising `ccxt.AuthenticationError(_VENUE_MESSAGE)`; assert `unmeasurable_reason == "failure"`, `measured is False`, exit 1, venue message in no output. For the new probe also assert the printed `failure_class` equals `"AuthenticationError"`.
- No key measured (1306-1326): `parametrize` over `[]` and `[_key_row(sync_status="revoked")]`; assert `err.strip() == "refused: no eligible key was measured"`, exit 1, nothing decrypted.
- Timeout (bybit_upnl test 831-842): `monkeypatch.setattr(bp, "READ_TIMEOUT_S", 0.05)` with a hung stub, assert the record reads timeout and `services.closed == [hung]`.
- `main` (1494-1510): `monkeypatch.setattr(bp, "run", _boom)` raising `RuntimeError(_VENUE_MESSAGE)`; `try: assert bp.main([]) == bp.EXIT_FAILED finally: logging.disable(logging.NOTSET)`; assert `captured.err.strip() == "failed: RuntimeError"` and the message in no output. The `logging.disable(logging.NOTSET)` restore is load-bearing: `main` switches logging off process-wide.

---

## Shared Patterns

### Redaction contract (applies to every printed value)
**Source:** `analytics-service/scripts/bybitreads_probe.py:31-37` (the contract), `:367-398` (the enforcement).
**Apply to:** the whole script. Printed: label `k<n>`, run date, counts, booleans, closed tokens, bounded 3-s.f. deviations, the ccxt version string. Never an amount, id, symbol outside the closed coin classes, timestamp finer than the run date, or venue text. `assert_sanitized` is the last line of `validate_record`; `emit_record` is the only path to stdout. "Not measured" is `field-absent`, never 0.

### Failure by exception class only
**Source:** `analytics-service/scripts/derivegaps_probe.py:1406-1415` (`failure_token`) over `analytics-service/scripts/bybit_upnl_probe.py:487-510` (`classify_failure`).
**Apply to:** every `except` in the run layer. The message is never read, printed or logged. Run-level failure prints `failed: <ExceptionType>` on stderr only (`bybitreads_probe.py:1175-1177`). `logging.disable(logging.CRITICAL)` in `main` (line 1172).

### Lazy imports for patchable seams
**Source:** `analytics-service/scripts/bybitreads_probe.py:1080-1082, 1097-1098`.
**Apply to:** `run()` and `_read_one_key()`. Only `services.db`, `services.encryption`, `services.exchange` and `services.job_worker` are imported inside functions; the rest of the imports stay at module top.

### One definition of "the backfill derives this key"
**Source:** `analytics-service/services/allocator_equity_derive.py:404-420` `eligible_key_predicate`: `is_active` and `sync_status != "revoked"` and `disconnected_at is None`. A revoked key keeps `is_active = true`, so the `bybit_upnl_probe.py:638-661` filter (`.eq("is_active", True)` and a refuse on any inactive row) is NOT the analog to copy; use the `bybitreads_probe.py:1094-1125` shape.

### Read-only database handle
**Source:** `analytics-service/scripts/walletoffset_probe.py:135-163` (`_ReadOnlyTable`, `ReadOnlySupabase`): only `select` is exposed; every other attribute, `rpc` included, is an `AttributeError`.

### Mutation discipline for every gate (PROOF-01)
**Source:** `.planning/phases/301-.../301-RESEARCH.md` "Phase Requirements -> Test Map" (gates G1-G6, each with a named neuter and a named arm that must fail first). The analog test files have no neuter records of their own to copy; the procedure is: byte backup (`cp`), neuter, run the named arm RED, `cp` back, `cmp`, GREEN, recorded verbatim in the plan SUMMARY.

---

## No Analog Found

Parts of plan 01 with no in-repo precedent (the planner should take the shape from `301-RESEARCH.md`, which flags each as a deliberate deviation):

| Part | Role | Data Flow | Reason |
|------|------|-----------|--------|
| Memoising view subclass with a counted `fetch_ticker` | utility | request-response | The parent `ReadOnlyRecordingExchange` has no ticker read and no memo; `bybit_upnl_probe.ReadOnlyBybitProxy._once` refuses a repeat, it does not replay one. RESEARCH Pattern 2 sketches the `(ok, value)` memo. |
| Bounded numeric validators (`abs(x) <= 10` for deviations, `<= 99` for counts) | utility | transform | Every analog validator is unbounded (`bybitreads_probe.py:267-276`, `bybit_upnl_probe.py:185-192`); the bounds are new and the planted-amount test must plant `98800.0` and `98765`. |
| `uta_verdict(...)` and the tier-weighted models (`flat`, `excl`, `tier_all`, `excl_tier`) | utility | transform | Structure follows `deposit_verdict` / `trade_window_verdict` (pure decision function, one `parametrize` row per cell), but the Bybit collateral-ratio model has no precedent. The decision order and tolerances are in RESEARCH "Verdict table" (tolerance `near()` is flagged `[ASSUMED]`, A5). |
| Replaying the production gate (`_read_bybit_uta_mark`) from a script | utility | request-response | No existing probe calls a `services` gate function on a memoised snapshot; the earlier probes deliberately measure the venue only (`bybitreads_probe.py:5-8`). Here the opposite is the point (RESEARCH "Key insight"), guarded by `gate_replay_consistent`. |
| A fake carrying `usdValue`, `collateralSwitch`, `marginCollateral` and the two optional endpoints | test | request-response | `UtaVenue` and `bybit_coin` carry neither field set; extend a mirrored copy, not the originals (originals are pinned by other tests). |

## Metadata

**Analog search scope:** `analytics-service/scripts/*probe*.py`, `analytics-service/tests/test_*probe*.py`, `analytics-service/services/equity_reconstruction.py`, `services/nav_marks.py`, `services/price_rule.py`, `services/allocator_equity_derive.py`, `tests/test_nav_marks_bybit_uta.py`, `tests/test_upnl_venues.py`, `tests/test_ccxt_implicit_contract.py`.
**Files read:** `bybitreads_probe.py` (lines 1-430, 800-889, 940-1181), `derivegaps_probe.py` (100-260, 1395-1425, 1625-1799), `bybit_upnl_probe.py` (78-360, 480-706), `walletoffset_probe.py` (130-182), `deribit_ground_truth.py` (385-411), `equity_reconstruction.py` (425-520, 825-965), `test_bybitreads_probe.py` (1-70, 296-345, 975-1050, 1125-1510), `test_bybit_upnl_probe.py` (1-60, 350-365, 655-720, 828-845), `test_nav_marks_bybit_uta.py` (1-150), `test_upnl_venues.py` (100-160), `test_ccxt_implicit_contract.py` (1-60 and the allowlist hits).
**Tracked-source gate:** `git ls-files` printed every analog script and test named above, and `tests/test_ccxt_implicit_contract.py`; no `.gsd/capabilities` or other mirror path is cited.
**Pattern extraction date:** 2026-12-20
