---
phase: 314
status: approved
approved_by: phase agent under the standing brief; founder choices listed in the report
---
# Phase 314 UI contract

Source of truth is DESIGN.md. This file only fixes what DESIGN.md leaves open for these pages.

## Shell
- `PublicHeader`: white, one bottom hairline, 64px, inner width follows the page (6xl marketing, 7xl Browse, 1440px factsheet). Wordmark: Instrument Serif `text-h3`, links to `/`. Nav: DM Sans `text-body`, secondary ink, 44px targets. Below 640px the three nav links move to a second hairline row that never scrolls the page sideways.
- `LegalFooter` closes every public page.
- Buttons come from `buttonClassName` (6px radius). No hand-written button classes on public pages.

## Type
- Page H1: `font-display text-page-title` (home: `text-hero`), ink, left-aligned, sentence case. No bold DM Sans titles.
- Section H2: `font-display text-h2`. Data eyebrows: Geist Mono uppercase, 0.18em.
- Figures: `font-metric`. A missing figure is an em dash without colour.

## Colour
- Accent only for an action or for "API verified". Never on 404, "Error", a rank or an adjective.
- Success on sign-in pages: neutral surface, hairline, ink text, `role="status"`.

## Pages
- Dead link and "try again" pages: header, mono eyebrow, serif title, one plain sentence, one action, footer. Left-aligned, 1100px prose measure.
- Source panel on the home page: one square data panel, three columns split by hairlines (one column on phones). Each column: the real `TrustTierLabel`, then one sentence.
- Sign-in pages: 384px column, left-aligned title, form, one alternative line.
- Shared scenario: header, mono eyebrow, serif name, one "projected" statement, KPI strip without an empty grey cell at any width, risk line, footer.

## Copy
| Place | Text |
|---|---|
| Source sentence | Each track record states its source: exchange API, CSV upload or self-reported. |
| Tier: API verified | Computed by Quantalyze from trades read through the exchange's API with a read-only key. |
| Tier: CSV uploaded | Uploaded by the manager as a file. Quantalyze checks the format, not the figures. |
| Tier: Self-reported | Stated by the manager. Quantalyze has not checked it. |
| Sample badge | Sample, not a real strategy |
| Share read failed | We could not open this link just now. The link itself may be fine. Try again in a moment. |
| Sign-up sent | Check your email. We sent a confirmation link to {email}. Open it to finish creating your account. |
| Reset done | Your password was changed. Sign in with the new one. |
