# Phase 313 - UI contract

**Status:** approved by the phase agent under DESIGN.md; the open founder choices are in 313-CONTEXT.md.

## Charts
| Chart | Height | Text | Rules |
|---|---|---|---|
| Equity, worst drawdowns | 280 px | 10 px mono | date labels at least 8 px apart; year labels survive thinning |
| Drawdown | 160 px | 10 px mono | as above |
| Rolling, histogram, streaks, static series | 200 px | 10 px mono | the warm-up label never covers the y axis |
| Signatures / cross signatures | 220 / 200 px | 10 px mono | five day labels at every width; strategy line in accent |
| End-of-year bars | per row | 10 to 11 px | HTML legend that wraps, value column sized by its longest label |
| Quantile box | 130 px | 10 px | the caption gives the worst and best day; a shortened whisker has no end cap |
| Correlations | per row | 10 to 12 px | matrix cells share the width, never under 52 px |

Paper: every chart at 624 px wide, so 10 px is about 7.5 pt.

## Text
- Floor 10 px (`text-micro`). Table heads `text-micro` mono. Sentences `text-caption` DM Sans, upright.
- One panel heading: `text-small font-semibold uppercase tracking-[0.14em]`, or 312's component once it is on main.
- Null is the em dash.

## Download
Name (serif 24), chart title and subtitle (sans 13 semibold), legend, plot, notes, hairline, dates and source left, Quantalyze right, disclaimer.
