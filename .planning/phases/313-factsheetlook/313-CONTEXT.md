# Phase 313: FACTSHEETLOOK - Context

**Gathered:** 2026-12-23
**Status:** Ready for planning

<domain>
## Phase Boundary

The published factsheet is readable and finished at 390, 768, 1024 and 1440 px and on Letter paper. In scope: every chart under `src/app/factsheet/**`, `ResponsiveChartFrame`, the masthead notes, caveats, panel headings, wording, chart downloads, the timeline control and the tear sheet's print form. The allocator view, the composer and the PDF use the same components and must keep working.

Out of scope: any figure, any migration, the link preview, the shared UI primitives (Phase 312), the public shell (314), the signed-in pages (315).

Founder's words: "run a full depth test review. This is for production readines.. Especially frontend. Not just working, but beautiful frontend"; "include also beauty tests, not only functinoal."
</domain>

<decisions>
## Implementation Decisions

### Charts
- A chart is drawn at its own container's width, one drawing unit per CSS pixel. The `isMobile` arms that enlarged text inside a scaled drawing go: they are the symptom of the scaling, not a fix for it.
- Heights are fixed in CSS px and the same at every width: equity 280, drawdown 160, rolling and distribution 200, signatures 220, cross signatures 200. The box is therefore the same before and after the browser takes over, so nothing jumps.
- Ticks and labels thin out by the width they need, in arithmetic. No DOM text measurement, so the server and the browser agree.
- On paper every chart is redrawn at 624 px (Letter less 1in margins) from the browser's `beforeprint` event.
- The desktop goldens and the two 1280 px readings change on purpose. They are baked again in CI, looked at one by one, and committed.

### Downloads
- SVG and PNG are redrawn at 960 px whatever the screen, carry the real fonts and colours, and name the strategy, chart, legend, dates and source. They repeat the page's what-if, basis and unit statements, because a saved image leaves the page.

### Page
- Caveats are DM Sans at caption size, not italic, not mono. Notes about data sit in one full-width block under the masthead.
- The near-black document frame (DP S3) is written up as a founder choice and not built.

### Decided autonomously
- [Charts] Q: "One wrapper component or a hook?" → Selected: "a hook, `useChartWidth`, beside the existing frame" — call sites compute scales inside `useMemo`, and the hook is one file.
- [Timeline] Q: "Date fields or slider handles for the keyboard?" → Selected: "slider handles" — no new layout, and the drag handles are already there.
- [Process] Q: "Who writes the plans and the code?" → Selected: "the phase agent writes the plans and executes them inline; reviewers and the verifier are separate agents" — the agent had already read every chart file, and a second reading would cost more than it checks.
</decisions>

<code_context>
## Existing Code Insights

- Reusable: `src/lib/chart-ticks.ts` (`estLabelWidth`, `fitTickLabel`, `fitXTickValues`), the histogram's HTML legend, `TRUST_TIER_TOKENS`, `figcaption` notes under a chart.
- `chart-ticks.ts` may not call transcendental or rounding functions other than `Math.ceil` and `Math.abs` (hydration, React #418).
- `useBreakpoint`, `useTapPin`, `TouchTooltip` and the Monte Carlo worker are frozen files and stay untouched.
- Open PRs that touch the same files: #1584 (DistributionPanels), #1597, #1608 and #1613 (FactsheetView, MetricsColumn). Edits there stay small.
</code_context>

<deferred>
## Deferred Ideas

- The document frame colour (founder choice).
</deferred>
