---
phase: "293"
slug: "bookperf-the-book-has-one-performance-series-and-its-risk-we"
status: verified
threats_open: 0
created: "2026-12-23"
audited_sha: 232a5b4869e0cb059993937cf4cb77c0e5e86205
---

# Phase 293 — Security

> Audited on the stacked branch before merge. 23 of 23 threats closed: 16 mitigated, 7 accepted.
> The auditor read code, tests and diffs and ran no test. The neuter runs (N0 to N25b) are the ones
> the plan SUMMARYs record; they were not repeated for this audit.

## Trust Boundaries

| Boundary | Data crossing |
|---|---|
| compose -> `allocator_equity_derived.payload` | worker-written JSONB, read by the app as untrusted |
| compose and readers -> logs and Sentry | counts and fixed phrases only |
| server payload -> client widgets | the owner's own figures, key labels and shares |

## Threat Register

| Threat ID | Category | Component | Severity | Disposition | Evidence | Status |
|---|---|---|---|---|---|---|
| T-293-01 | Information disclosure | compose refusal and fold warnings | medium | mitigate | one warning with a count only in `allocator_equity_compose.py:compose_allocator_equity`; `return_legs` is ids only; caplog tests | closed |
| T-293-02 | Tampering (integrity of a displayed money figure) | `key_contributions` linking | high | mitigate | contributions come from the loop that emits `r`; `_link_ytd_contributions` refuses outside its domain; independent sum oracle; N1-N4 | closed |
| T-293-03 | Tampering (silent figure move) | `returns` / `curve` bytes | high | mitigate | `_FIELDLESS_STITCHED_SHA256` identical at the base and at HEAD, never re-pinned; N0 | closed |
| T-293-04 | Denial of service | compose refusing on bad linking input | low | accept | R-293-01 | closed |
| T-293-05 | Spoofing / Integrity | `bookAssetClass` | medium | mitigate | `book-asset-class.ts:bookAssetClass`: unknown id, absent or empty roster reads crypto; N7a, N7c | closed |
| T-293-06 | Tampering (displayed figure) | `bookGlanceFigures` | medium | mitigate | `book-glance.ts:bookGlanceFigures` gates Sharpe and nulls non-finite values; N6 | closed |
| T-293-07 | Tampering | `readKeyContributions` | high | mitigate | `book-performance.ts:readKeyContributions`: any bad entry returns `[]`; 11-case malformed table; N9 | closed |
| T-293-08 | Spoofing / Integrity | `readReturnLegs` | medium | mitigate | `readReturnLegs` never filters by ownership; malformed reads the crypto clock | closed |
| T-293-09 | Information disclosure | reader reports | low | mitigate | `book-performance.ts:report` sends the reader name, a fixed phrase and counts; no-id tests | closed |
| T-293-10 | Repudiation (silent contract drift) | Python <-> TS names | medium | mitigate | `book-performance-literal-pin.test.ts` pins the names against the Python source; N8 | closed |
| T-293-11 | Tampering (displayed figure) | builder `assetClass` / AlphaBeta | high | mitigate | `queries.ts:derivePhase07Fields` derives the class once for the factsheet and alpha/beta; closed `z.enum`; N10, N12, N12b, N12c | closed |
| T-293-12 | Repudiation (misleading freshness) | factsheet stamp | medium | mitigate | `meta.computedAt ?? NEVER_COMPUTED_STAMP`; three stamp arms; N11 | closed |
| T-293-13 | Elevation / access | `apiKeys` exchange join | low | accept | R-293-02 | closed |
| T-293-14 | Tampering (contradictory displayed figures) | glance vs factsheet | high | mitigate | one memoised `bookGlanceFigures` feeds the glance and the S2 Total; `GlancePanel.factsheet-parity.test.tsx`; N13-N15 | closed |
| T-293-15 | Repudiation (a stale figure read as fresh) | glance under `allKeysStale` | low | accept | R-293-03 | closed |
| T-293-16 | Repudiation (misleading freshness) | glance caption | medium | mitigate | caption prints only with `derivedCurveComputedAt` and a series end day; N16 | closed |
| T-293-17 | Tampering (displayed figure) | decomposition weights | high | mitigate | `book-risk-input.ts:perKeyStrategies` weighs from stored terminals only; no equal-share branch; N18, N19 | closed |
| T-293-18 | Information disclosure | weight table | low | accept | R-293-04 | closed |
| T-293-19 | Tampering (silent omission) | decomposition / correlation key sets | medium | mitigate | `book-risk-input.ts:excludedKeys` names every S2 key left out; N20, N21 | closed |
| T-293-20 | Information disclosure | exclusion lines | low | accept | R-293-05 | closed |
| T-293-21 | Tampering (displayed figure) | Contribution cells and Total | high | mitigate | `AumByStrategyTable` prints stored entries and their sum; N23-N25b | closed |
| T-293-22 | Information disclosure | departed caption | low | accept | R-293-06 | closed |
| T-293-SC | Tampering | npm/pip/cargo installs | low | accept | R-293-07 | closed |

## Accepted Risks

| ID | Threat | Risk accepted |
|---|---|---|
| R-293-01 | T-293-04 | A refused linking window empties the contribution list only; curve and returns still store. |
| R-293-02 | T-293-13 | The venue join reads key rows the owner already loaded under RLS. |
| R-293-03 | T-293-15 | The glance keeps its values when every key is stale. The banner is the cue, except during a sync. OI-11: founder confirmation pending. |
| R-293-04 | T-293-18 | The owner sees their own capital shares, in percent. |
| R-293-05 | T-293-20 | The left-out lines show the owner's own key labels. |
| R-293-06 | T-293-22 | The departed caption shows one summed figure with no key named. |
| R-293-07 | T-293-SC | The phase adds or changes no dependency. |

## Observations (LOW, not booked)

- `book-performance.ts:report` captures to Sentry on every read, so one malformed stored field repeats while a tab is open. No data is exposed.
- `readKeyContributions` does not filter by ownership, so ids of departed keys reach the owner's own payload. They are summed, never printed, and filtering would break the Total.

No threat outside the register was found open: untrusted JSONB, Sentry text, cross-tenant reads, label markup and the share surfaces were all checked.
