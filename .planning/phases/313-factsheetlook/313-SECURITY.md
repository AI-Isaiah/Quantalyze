---
phase: "313"
slug: "factsheetlook"
status: secured
# threats_open = count of OPEN threats at or above the block_on severity (high)
threats_open: 0
threats_open_below_threshold: 2
asvs_level: 1
register_authored_at_plan_time: false
created: "2026-12-23"
audited_sha: f1ea1352320be4e65e23bdd9e02c4880139a1b9d
---

# Phase 313 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail. The plans carry no threat model, so the register was built after the fact from the merged code (#1637, #1649, the factsheet, tear sheet and share card parts of #1652, #1653, #1655, #1656).

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| manager-supplied text -> saved SVG, PNG, CSV | a strategy name is free text on a private draft and reviewed by an admin before publication | name, chart series, caveats |
| factsheet page -> saved image | the file leaves the page and is passed on | page notes, dates, source label |
| published strategy -> anonymous reader | factsheet, tear sheet, share card | returns, public trust tier |
| private share link -> its holder | unpublished strategy through a token | the same payload, AUM stripped |
| client's own book and scenarios -> shared factsheet components | same React components, different data | portfolio curve, constituents |
| server error -> error page | thrown messages can be server text | digest only |

---

## Threat Register

`EX` = `src/app/factsheet/[id]/v2/chart-export.ts`, `TS` = `.../v2/TimeSeriesChart.tsx`,
`FV` = `.../v2/FactsheetView.tsx`, `PG` = `.../v2/page.tsx`. Lines are at the audited commit.

| Threat ID | Category | Component | Severity | Disposition | Mitigation (evidence) | Status |
|-----------|----------|-----------|----------|-------------|-----------------------|--------|
| T-313-01 | Tampering | markup in a name, note or label becomes markup in the saved SVG | high | mitigate | text enters through `textContent`, attributes through `setAttribute`, output through `XMLSerializer` (EX:79-81, `chartSvgFile`). Probed: hostile text in all five text fields gave only `svg`, `rect`, `text`, `line` elements, no link and no event attribute | closed |
| T-313-02 | Information disclosure | a saved image loads something from another host | medium | mitigate | fonts are embedded as data URLs, read only from style sheets the page may read (`embeddedFonts`); the CSP limits `connect-src`; the chart source has no image, link or foreignObject element | closed |
| T-313-03 | Tampering | file name built from supplied text | low | mitigate | chart key from the fixed config plus two record dates (TS:1587); no name in it | closed |
| T-313-04 | Tampering | strategy name in the header of the CSV download | low | mitigate | only commas are replaced (`downloadCsv`, TS:1589); a name is not neutralised for spreadsheet programs. Older than this phase and not changed by it; the admin review of a name before publication limits it | open, below threshold |
| T-313-05 | Information disclosure | key or venue of a left-out account in a saved image | medium | mitigate | the image writes its own sentence, which names neither (TS:981); the owner's sentence on the page is not marked to travel | closed |
| T-313-06 | Information disclosure | venue of a client's own account in a saved image | low | mitigate | the options caveat of My allocation names the exchange (FV:2694) and is marked to travel into the image, against the rule stated at TS:980. Only the client sees the page; no account, key or amount is in the sentence | open, below threshold |
| T-313-07 | Information disclosure | dollar figures in a saved image | medium | mitigate | only growth, percent and ratio charts have the download (`ChartValueFormat`); marked notes hold days and percentages, no amount | closed |
| T-313-08 | Spoofing | an image of an unpublished strategy passes as a reviewed one | medium | mitigate | `pageNotes` adds "Not published on Quantalyze and not reviewed" when any of the three visibility notices is on the page, the share link's included (TS:1842; FV:1435, :1580, :1603); a scenario says "Hypothetical scenario" (TS:1848) | closed |
| T-313-09 | Information disclosure | AUM and dollar trade figures for a visitor, on paper or by share link | high | mitigate | the payload is stripped on the server on all three mounts: PG:1306, `tearsheet/page.tsx:296`, `factsheet-share/[token]/page.tsx:486` (always stripped) | closed |
| T-313-10 | Information disclosure | key and venue names for a visitor | medium | mitigate | `ownerView` is false for every document mount without the owner prop (FV:520); a visitor gets the sentence without names (FV:2763) | closed |
| T-313-11 | Information disclosure | new lines on the printed tear sheet | low | mitigate | they print the public address and the document stamp, both only for a published strategy (`tearsheet/page.tsx:299`, `:339`); manager identity stays behind the attestation gate, unchanged | closed |
| T-313-12 | Information disclosure | share card shows an unpublished strategy or a false tier | medium | mitigate | the card reads through `withPublishedOnly`; the tier comes from the published-only function and an unknown value draws nothing; a failed read is not cached | closed |
| T-313-13 | Information disclosure | server message on the error page | medium | mitigate | `RouteError` shows the digest only; the thrown message goes to Sentry and the console; `boundaries.test.tsx:52` | closed |
| T-313-14 | Information disclosure | existence of an unpublished strategy revealed | medium | mitigate | an anonymous visitor, a signed-in stranger and a missing id reach the same `notFound()` (PG:658, :729); the page says "may not be published yet, or it may have been removed" for all of them | closed |
| T-313-15 | Repudiation | error or missing page answered with 200 | low | mitigate | #1652 removed the factsheet's `loading.tsx`, so a miss is a 404 and a throw a 500; `boundaries.test.tsx:87` fails if one returns | closed |
| T-313-16 | Information disclosure | a client's book or scenario on a public page | high | mitigate | the two private mounts are signed-in pages that build their own payload; no public mount passes one, and no field was added to the cached payload for them. "Composition" renders only in scenario mode; the shared scenario page does not use these components | closed |
| T-313-17 | Information disclosure | a client's book described as an offer | low | mitigate | `isOffered` removes thesis and terms for a book and a scenario (`MetricsColumn.tsx:362`) | closed |
| T-313-18 | Tampering | new raw HTML | high | mitigate | no `dangerouslySetInnerHTML` or `innerHTML` in the factsheet, `ResponsiveChartFrame` or the error components | closed |
| T-313-19 | Information disclosure | new storage or outside requests | medium | mitigate | the phase adds no cookie or browser storage; the one new `fetch` reads the page's own fonts. The download event carries chart key and format only, and is silent on both share lanes (`factsheet-analytics.ts:103`) | closed |
| T-313-SC | Tampering | new packages | high | mitigate | the six commits change only the version line of `package.json` and no lock file | closed |

*Status: open, below threshold = does not block and is not counted in `threats_open`.*

---

## Open, below the threshold

| Threat | Severity | Place | Smallest fix |
|--------|----------|-------|--------------|
| T-313-06 | low | `FactsheetView.tsx:2694`, read by `pageNotes` in `TimeSeriesChart.tsx:1836` | give the caveat a second wording without the exchange for the image and let `pageNotes` prefer it; the page keeps its sentence |
| T-313-04 | low | `TimeSeriesChart.tsx:1589`, `downloadCsv` | pass the header names through the existing `sanitizeCsvValue` (`src/lib/csv.ts`) and quote them |

Neither has been accepted as a risk by anybody.

---

## Accepted Risks Log

No accepted risks.

---

## Observations (not counted)

- No SUMMARY file has a Threat Flags section, so there are no unregistered flags.
- The name on an image of My allocation is the client's own portfolio name. The client makes the file, and the name says what it shows.
- A rebuilt range names the exchange in its note, and the image carries it. A published factsheet prints the same sentence for every reader.
- The tab-level share marker in browser storage and the share pages' error handling came with #1652 but belong to Phase 314.

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-23 | 20 | 18 | 2 (both low) | gsd-security-auditor |

- Depth: ASVS level 1, block on high; T-313-01, T-313-09, T-313-14 and T-313-16 followed through the code.
- Tests run on the audited source: 63 files, 984 passed (chart export, error pages, tear sheet, share link, share card, AUM gate, metrics column).
- T-313-01 has no test in the repository; the probe above was a one-off script that called the real export code.
- No browser, server or production read was used. PNG drawing and live status codes were not observed.

---

## Sign-Off

- [x] All threats have a disposition
- [x] Accepted risks documented (none)
- [x] `threats_open: 0` confirmed
- [x] `status: secured` set in frontmatter
