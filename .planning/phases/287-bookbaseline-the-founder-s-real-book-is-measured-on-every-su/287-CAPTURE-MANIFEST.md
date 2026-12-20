# Phase 287 — Capture manifest

Records only. This file seals one capture, taken on one night, and lists what it holds. The capture itself stays untracked in `<capture-dir>`, and no path to it is written here. `287-CHECKS.mjs` recomputes every Rows and sha256 value below from the sealed files (check 6).

## Capture

| Item | Value |
|---|---|
| Capture day | 2026-12-20 [c:context#capture.capture_day] |
| Started (UTC) | 2026-12-20T04:03:34Z [c:context#capture.started_at] |
| Ended (UTC) | 2026-12-20T04:24:07Z [c:context#capture.ended_at] |
| Marker answer | ⛔ PRODUCTION — real customer data. No seeds, no fixtures, no DELETE without a scoped id. [c:marker#_.which_database] |
| Drain gate (jobs pending, running or done_pending_children) | 0 [c:drain#gate-open.n] |
| origin/main head | head cb1825722 [c:context#capture.origin_main_head] |
| v1.25 fix merges before the capture | none [c:context#capture.v125_fix_merges] |
| Retakes | 0 [c:context#capture.retakes] |
| Moved books | none [c:context#capture.moved_books] |
| Bracket | bind-before and bind-after hold 36 rows each and are byte-identical, so no witness moved during the screen pass. bind-after was read in digest form (see Amendments). |
| Amendments | 1 [c:context#capture.amendments]: stem bind-after, a read-form change, recorded in 287-CAPTURE-PROTOCOL.md section 11 |
| Ad hoc reads outside section 7 | 2, read-only SELECT, results not sealed; see 287-03-SUMMARY |
| Key names screened into collisions (count only) | 5 [c:context#capture.names_collisions] |
| Broker reports found (aggregate) | 3 [c:context#capture.broker_reports_found] |
| Labels basis, id-4 | OKX only, one key; manager in the research table |
| Labels basis, id-7 | 3 Deribit, 3 MT5-USD, 2 OKX, 1 Bybit revoked and disconnected; allocator in the research table |
| Labels basis, id-17 | 1 Bybit, 3 Deribit, 3 MT5-USD, 1 MT5-BTC; both roles in the research table. This is the screen book. |
| Labels basis, id-20 | 1 OKX plus 1 Bybit revoked and disconnected; manager in the research table |
| Labels basis, id-22 | 1 OKX plus 2 Bybit revoked and disconnected; both roles in the research table |
| Labels basis, id-23 | 3 Deribit (one disconnected), 3 MT5 non-BTC (one NULL currency), 1 MT5-BTC; both roles in the research table |

## Sealed files

| Stem | Query | Read (UTC) | Rows | sha256 |
|---|---|---|---|---|
| `marker` | q:marker | 2026-12-20T04:02:50Z | 1 | 8a712c8b9d42bb948a0a96b2a3a8548517b3a2f0ac37784f83556d798ba8d935 |
| `drain` | q:drain | 2026-12-20T04:03:10Z | 1 | 1fec428240b0c7f6023e2b4095b0e42921afd73a6afd6d3881962203225fb735 |
| `drain-jobs` | q:drain-jobs | 2026-12-20T04:03:34Z | 10 | 59e4ae411fcd91fe6ab8d3e15b1989dbb796ca85cb9ce98081b3a31e3c7622b1 |
| `bind-before` | q:bind | 2026-12-20T04:04:54Z | 36 | 7d10e1ed154108dbedc519db9c72be914c9a96c72308ebef13d1b8f24442f4b5 |
| `bind-after` | q:bind | 2026-12-20T04:20:33Z | 36 | 7d10e1ed154108dbedc519db9c72be914c9a96c72308ebef13d1b8f24442f4b5 |
| `census` | q:census | 2026-12-20T04:05:26Z | 10 | 6aca4138ece4d06683e13cf520eeb8669c6070b8a0c531f7ac0dbad886e8a709 |
| `roster` | q:roster | 2026-12-20T04:06:39Z | 30 | 79ee722f6341c5c7cb6fbab696d4fa6ab3d8700a1b7e6f9cc356a973abfdeab7 |
| `holdings` | q:holdings | 2026-12-20T04:07:42Z | 30 | 1a8106f40446c7ba5d72e7e9cf8884a96a139b8bd949b091072067d20f709c13 |
| `supersession` | q:supersession | 2026-12-20T04:08:42Z | 30 | 74bf8cc352bf9581b835d698b44552767c462ba2f2a88b565e19d9b275ac85e7 |
| `marks` | q:marks | 2026-12-20T04:09:31Z | 30 | 1c5242e1a8b167561b418b6a3f847bcd84168926994670387c484fbd0c7c3723 |
| `anchors` | q:anchors | 2026-12-20T04:12:28Z | 30 | ad920b70ae69a80af1cf379000354e22a9ca8452f9b113e760294f3151655a16 |
| `curve` | q:curve | 2026-12-20T04:13:06Z | 6 | 6af89791f5378e3624de98cf71e1d9dfdefaac4c2b9acaca3e18d7764c0005c2 |
| `returns` | q:returns | 2026-12-20T04:13:31Z | 30 | 86deb5d895fab190745f14dcaac7b45ce0443f577a492a58ad8f61e931ae1bc0 |
| `mt5-credit` | q:mt5-credit | 2026-12-20T04:13:58Z | 12 | 85421d610972da67f0381c3e60f3d70a99d9376e73428b0306096824d7ca0345 |
| `identity` | q:identity | 2026-12-20T04:14:40Z | 58 | d881a38c453390e11f5eb9e5787a3fecab79471ea6a7f3b488f701d6e8d852d8 |
| `scr-exchanges` | screen | 2026-12-20T04:16:10Z | 9 | 6b97660addb90669c116e036aa17a7d39a2babea4d5b96f90baa55b930e14205 |
| `scr-overview` | screen | 2026-12-20T04:17:17Z | 1 | 77ad9ce60e3d21287e652bf1c26b821cdd932e800278161f2679170b21de42ec |
| `scr-risk` | screen | 2026-12-20T04:17:46Z | 1 | 912657905bd6110031edfd08df68f8701be2655492a517d605bce1d670a7fdae |
| `scr-holdings` | screen | 2026-12-20T04:19:10Z | 47 | 661b071c9fb901d013ebf0eb637ee119488fa2700be3224240f9c2731b44aa85 |
| `docs` | web | 2026-12-20T04:22:55Z | 7 | 838450dc1d1392626e5638d02f41a9c9e6a2da20a61b8c9f6b5fc2254e11bb33 |
| `broker-credit` | file | 2026-12-20T04:23:57Z | 9 | ebe8ebbcce0665d4c663e04d726f9c28fe90896ca775a932fb381f3fbd82f2c2 |
| `context` | phase agent | 2026-12-20T04:24:07Z | 23 | bed50a81c5e998a12715cc826ca91ccbabc137f786a6d4703c17395bea2c1c6f |
| `labels` | phase agent | 2026-12-20T04:15:32Z | 6 | a22986963b94f1a9a1dcb0d87c89c0822107c33d0de496bd4c77d8deb280f516 |
| `names` | q:names | 2026-12-20T04:15:18Z | 30 | dca5613c10e77bfa9408f23213c9c06bdbd15682f93c3ca2391c5b0cb0758f71 |

Read times for `labels` and `names` come from the timestamp files the phase agent wrote beside them, since the context file carries a read time per raw file only. `marker` and `drain` were read before the recorded start time of the capture window; the start time is the drain-jobs read.

## Witness and completeness checks

Run before this section was filled, `--require-capture` over checks 6, 5, 1, 2, 3 and 7, exit 0. The 7b lists show the plan commits made before this one.

```text
check 1: PASS (cells 26, files 1)
check 2: PASS (citations 35, resolved 35)
check 3: PASS (read-time cells 8)
check 5: PASS (books 6, moved 0)
check 6: PASS (files 24)
check 7: PASS (files 17, deliverables 5)
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-RESEARCH.md:313 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-01-PLAN.md:13 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-01-PLAN.md:14 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-02-PLAN.md:13 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-02-PLAN.md:14 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-03-PLAN.md:15 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-03-PLAN.md:16 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-04-PLAN.md:13 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-04-PLAN.md:14 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-05-PLAN.md:13 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-05-PLAN.md:14 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-06-PLAN.md:13 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-06-PLAN.md:14 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-07-PLAN.md:13 digit-run
  - REVIEW .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-07-PLAN.md:14 digit-run
  - 7b paths changed by non-release commits since the merge base: 16
  - 7b list A: .planning/ROADMAP.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-01-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-01-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-02-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-02-SUMMARY.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-03-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-04-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-05-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-06-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-07-PLAN.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-PROTOCOL.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CHECKS.mjs
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CONTEXT.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-DISCUSSION-LOG.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-RESEARCH.md
  - 7b list A: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-VALIDATION.md
  - 7b paths changed by 287 plan commits: 4
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-01-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-02-SUMMARY.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CAPTURE-PROTOCOL.md
  - 7b list B: .planning/phases/287-bookbaseline-the-founder-s-real-book-is-measured-on-every-su/287-CHECKS.mjs
```
