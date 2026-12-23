# Phase 314: PUBLICFACE - Context

**Gathered:** 2026-12-23
**Status:** Ready for planning

<domain>
## Phase Boundary

Everything an outsider meets around the factsheet: link previews, the tab icon, the home page, For quants, Security and Contact, Browse, the two share lanes and their dead-link pages, sign-in, sign-up and password pages, titles, robots and sitemap. Each must be true, finished, and look like one institutional product.

Founder's words (2026-12-23): "run a full depth test review. This is for production readines.. Especially frontend. Not just working, but beautiful frontend"; "include also beauty tests, not only functinoal."

Owned: `src/app/(marketing)/**`, `src/app/(auth)/**`, `src/app/browse/**`, `src/app/scenario-share/**`, `src/app/factsheet-share/**`, `src/app/api/og/**`, the tab icon and `public/` leftovers, `robots`, `sitemap`, `src/components/auth/{Login,Signup,ForgotPassword,ResetPassword}Form.tsx`, `src/components/legal/LegalFooter.tsx`, `src/components/marketing/**`, `src/components/factsheet/VisitorHeader.tsx`, `src/components/strategy/{FactsheetPreview,PercentileRankBadge}.tsx`.
Not owned: 312 UIKIT owns `src/components/ui/**`, `src/components/layout/**`, `globals.css`, tokens, every `error.tsx` and `global-error.tsx`. 313 owns `src/app/factsheet/**`. 315 owns the `(dashboard)` pages, the wizard and admin. A change needed there goes to its owner as a note.
</domain>

<decisions>
## Implementation Decisions

- **D-01 Link preview.** The card draws the strategy's public trust tier from `readPublicVerificationSignals`, label and colours from `TRUST_TIER_TOKENS`. No tier, no row, a failed read: nothing is drawn. The unconditional "verified" stamp goes. `OG_CARD_VERSION` moves so old cards are not answered. The card loads the three brand fonts from files in the repo and steps a long name down in size, clamped to two lines.
- **D-02 One true sentence.** Wherever a public page says where data comes from it says: "Each track record states its source: exchange API, CSV upload or self-reported." No "only platform", no "No self-reporting", no "every number is backed by exchange data", no blanket "verified strategies".
- **D-03 Home page counts.** Introductions (always a dash) and AUM (typed by managers, service-role read) leave the page. One exact count of published strategies stays, with no "+", as a dated line. PROD on 2026-12-23 holds a single-digit count, so a band of big centred numbers is the wrong form. In its place: one data panel that explains the three source tiers with the real badges.
- **D-04 Sample factsheet.** `FactsheetPreview` gains a `sample` state ("Sample, not a real strategy"). `verificationState` becomes required, so no caller is "verified" by default. The sample figures are computed from the sample curve in code; the adjectives "Strong" and "Moderate" go.
- **D-05 Tab icon.** Three marks as image files; the plainest is the default: an Instrument Serif "Q" in ink on white, drawn as outlines. `icon.svg`, `favicon.ico`, `apple-icon.png`. The five starter SVGs in `public/` go.
- **D-06 Share links.** A failed read on a share lane throws to an error page with "Try again"; only a real miss is the dead-link answer. The miss stays an equal answer for unknown, malformed and revoked tokens (no oracle). Both lanes send `noindex` in metadata and in an `X-Robots-Tag` header, and neither puts a strategy, scenario or owner name in a title or preview. One dead-link design for both lanes.
- **D-07 One public shell.** One `PublicHeader` (wordmark link; Browse, For quants, Security; Sign in, Sign up) and `LegalFooter` on marketing, Browse, factsheet visitor view, shared pages and sign-in pages. Two action labels only: "Sign up" and "Sign in"; "List a strategy" is the one manager-side link and goes to For quants.
- **D-08 Browse.** Every row states its source in table and grid; the filter bar sits under the header; no "Simulate impact" for a visitor; the sign-up box is a left-aligned hairline section.
- **D-09 Sign-in pages.** The H1 is the page's purpose in the display serif; success is a neutral status screen; known auth codes map to written sentences with one fallback; errors carry `role="alert"`; `/login?reset=1` shows its confirmation. Enumeration safety is unchanged.
- **D-10 Titles, previews, robots, sitemap.** Every public page has its own title and description, one static share image, a sitemap of public pages plus published factsheets only, and a robots file that never names a share path's token. Shared pages must be crawlable to be seen as `noindex`, so robots does not disallow them.
- **D-11 Ranks.** `PercentileRankBadge` is one neutral badge; no teal, emerald or amber. The category is printed by its name, not its slug.
- **D-12 Legal text is the founder's.** Terms, privacy and disclaimer wording is listed with a proposal and not edited. The home page rebuild is a mock-up only.
- **D-13 No figure changes and no migration.** Formatting may change, values may not.
- **D-14 Held PRs.** #1604 edits `scenario-share/[token]/page.tsx`, so every edit to that file is its own PR stacked on #1604 and marked HELD. What can live in a new `layout.tsx` beside it (header, footer, title, `noindex`) ships on main. #1616 changes one sentence of `for-quants/page.tsx`; edits there must not touch that hunk.

- **D-15 Answers to the planner (2026-12-23).** Share lanes and `/browse` get no `loading.tsx`, so 404, 410, 500 and redirects keep their real status. A row without a tier reads "Source unavailable" (PROD has none today: every published strategy is API verified). The sitemap leaves out example strategies. `/api/verify-strategy` stays in `PUBLIC_ROUTES` and its ledger entry stays, narrowed: the route's access is not this phase's. The security page takes the wizard's 45 seconds and 15 minutes. Plan 02 ships without lane `error.tsx` files if 312's `RouteError` is not on main yet.

### Claude's Discretion
Layout details inside DESIGN.md; test shape.
</decisions>

<code_context>
## Existing Code Insights
- Audit reports with file and line: `design-public.md` and `quality.md` in the session scratchpad. They are claims: re-measure.
- `readPublicVerificationSignals` (`src/lib/queries.ts`) is the one public trust reader; it never throws and answers an empty map on failure.
- The proxy matcher skips images and `robots.txt` but not `sitemap.xml`, so a sitemap 307s to `/login` until it is let through. A metadata image route without a file extension has the same problem.
- `for-quants-onboarding.spec.ts` pins "Verified by Quantalyze" on the sample. That pin encodes the defect.
- `Security` and its PDF are the best public surfaces; match them.
</code_context>

<specifics>
## Specific Ideas
Beauty is a requirement: compare each changed page with GlancePanel, StrategyTable and the Security page. For each PR write down page, role, width and state to photograph.
</specifics>

<deferred>
## Deferred Ideas
- Home page rebuild around a real factsheet: mock-up only, founder decides.
- Lawyer review, company details, terms acceptance at sign-up: founder.
</deferred>
