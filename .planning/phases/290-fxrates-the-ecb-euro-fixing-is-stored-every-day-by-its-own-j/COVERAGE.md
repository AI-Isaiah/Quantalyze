# API Coverage — Phase 290 FXRATES

> Full coverage by default. Opt-outs are explicit, reasoned decisions.

Two external read-only APIs are integrated, each for ONE series read: the ECB EUR/USD reference fixing `EXR.D.USD.EUR.SP00.A` (USD per 1 EUR). Each API's capability list was built from its own documentation on 2026-12-20 (ECB Data Portal: `data.ecb.europa.eu/help/api/data`; Frankfurter: `frankfurter.dev/docs`), not from memory. Frankfurter is decided from its own full baseline, not by copying the ECB's opt-outs. Scope source: 290-CONTEXT.md "Refresh job and alarm" and "Backfill"; deferred by CONTEXT: other ECB currencies.

## ECB Data Portal (primary source)

| capability | decision | reason |
|---|---|---|
| ecb: data query /service/data/EXR/D.USD.EUR.SP00.A | INTEGRATE | the one series this phase stores (plans 290-01 nightly, 290-04 backfill) |
| ecb: format=csvdata | INTEGRATE | parsed by header name (CONTEXT locked decision) |
| ecb: detail=dataonly | INTEGRATE | attributes are not stored; smaller, faster answer |
| ecb: startPeriod | INTEGRATE | nightly window start (newest stored fixing minus 7 days) and each backfill year |
| ecb: endPeriod | INTEGRATE | bounds each per-year backfill window (one full-history request timed out at 90 s from Railway) |
| ecb: format=jsondata | OPT-OUT | not needed: csvdata carries the same observations and is the locked parse format |
| ecb: format=structurespecificdata (SDMX-ML) | OPT-OUT | not needed: csvdata carries the same observations and is the locked parse format |
| ecb: format=genericdata (SDMX-ML, the default) | OPT-OUT | not needed: the request always names csvdata |
| ecb: detail=full | OPT-OUT | not needed: observation attributes are not stored |
| ecb: detail=serieskeysonly | OPT-OUT | not needed: the one series key is fixed in code |
| ecb: detail=nodata | OPT-OUT | not needed: only observations are read |
| ecb: updatedAfter (deltas) | OPT-OUT | not needed: the nightly read is a 7-day window and insert-only; a revision surfaces as a read-back mismatch |
| ecb: If-Modified-Since conditional request | OPT-OUT | not needed: same reason as updatedAfter; a 304 would add a branch with no correctness gain |
| ecb: firstNObservations / lastNObservations | OPT-OUT | not needed: date windows are used so the window always contains the newest stored fixing |
| ecb: includeHistory (vintages) | OPT-OUT | not needed: only the current published value is stored |
| ecb: key wildcarding and OR (other currencies, other frequencies) | OPT-OUT | explicitly out of scope: other ECB currencies are a deferred idea in CONTEXT (P-14 names only BTC and EUR) |
| ecb: other dataflows (non-EXR) | OPT-OUT | explicitly out of scope: only the EUR/USD reference rate is needed |
| ecb: metadata queries (dataflow, structure, codelists) | OPT-OUT | not needed: the series key and CSV columns are fixed and pinned by tests |
| ecb: content negotiation via Accept header | OPT-OUT | not needed: the format query parameter is used instead |

## Frankfurter v2 (reader of the same ECB fixings, pinned to providers=ecb)

| capability | decision | reason |
|---|---|---|
| frankfurter: /v2/rates time series (from, to) | INTEGRATE | the per-window fallback reader when the ECB attempt fails (nightly and backfill) |
| frankfurter: base=EUR | INTEGRATE | the pair is EUR to USD, USD per 1 EUR |
| frankfurter: quotes=USD | INTEGRATE | the pair is EUR to USD, USD per 1 EUR |
| frankfurter: providers=ecb | INTEGRATE | pins the reader to the ECB fixings (founder ruling F-1) |
| frankfurter: JSON output | INTEGRATE | the measured bare-array shape is parsed strictly |
| frankfurter: /v2/rates latest (no date) | OPT-OUT | not needed: a dated window is always requested so every row carries its own fixing date |
| frankfurter: /v2/rates single historical date | OPT-OUT | not needed: the window form covers single days and returns the fixing date |
| frankfurter: group (week or month downsampling) | OPT-OUT | not needed: daily fixings only; downsampling would invent no data but lose fixings |
| frankfurter: expand=providers | OPT-OUT | not needed: providers=ecb already pins the single source |
| frankfurter: /v2/rates.csv and Accept text/csv | OPT-OUT | not needed: JSON is parsed; one format per reader keeps the strict parser small |
| frankfurter: NDJSON streaming | OPT-OUT | not needed: the full history is about 7.2k rows and 450 KB |
| frankfurter: /v2/rate/{base}/{quote} | OPT-OUT | not needed: the rates endpoint with base and quotes covers the pair over a window |
| frankfurter: /v2/currencies and /v2/currency/{code} | OPT-OUT | not needed: the currency pair is fixed in code |
| frankfurter: /v2/providers, /v2/providers/{key} | OPT-OUT | not needed: the provider key ecb is fixed in code |
| frankfurter: /v2/providers/{key}/rates and /rate/{base}/{quote} | OPT-OUT | not needed: equivalent to /v2/rates with providers=ecb, which is used |
| frankfurter: scope=all (legacy currencies) | OPT-OUT | not needed: EUR and USD are current currencies |
| frankfurter: other providers or datasets | OPT-OUT | explicitly out of scope: only the ECB fixings are a source of truth (F-1) |
