---
phase: "294"
status: approved
source: "288-UI-SPEC.md (approved by the founder 2026-12-20, verbatim \"Design approved\")"
source_commit: "0fcbbd4b6d7dd0b888ebbd7c9b27af2a81d5bb20"
created: "2026-12-20"
---

# Phase 294 — UI Design Contract (extract of the approved 288 UI-SPEC)

> **This file is not a new design.** The binding contract for Phase 294's UI is `288-UI-SPEC.md` § S8, approved by the founder on 2026-12-20. Below is a verbatim copy of § S8, the S8 and S3 `.deleted` rows of its Copywriting Contract, its Responsive and accessibility section, and the FQ-10 / FQ-15 rulings, taken at commit `0fcbbd4b6` of branch `phase-288-bookdesign` (288's records PR carries it to main). If this extract and `288-UI-SPEC.md` ever disagree, `288-UI-SPEC.md` governs (Rule 7: one source, no blend).
>
> Why an extract and not `/gsd-ui-phase 294`: a fresh UI researcher would write a second spec for a screen the founder already approved, which is the two-sources defect Rule 7 forbids.

## S8 — Key removal on Profile → Exchanges (KEY-01, KEY-02, KEY-03, P-10)

The dialog is the existing confirm in `AllocatorExchangeManager` (`openDeleteConfirm` → `runDeleteChecks` → `handleDeleteKey`), on `Modal`. This section specifies its copy and controls for the `allocator` and `both` roles.

The `manager`-only role (no Disconnect) keeps today's dialog title `Delete {venue}?` and its buttons, now labelled `Keep key` / `Delete key`, with three changes:
- Its body becomes `This removes the key's credentials from your account. Its history stays.`
- `DELETE_REMOVES_HISTORY_HEAD` is removed for every role, because after 294 a delete keeps the history (P-10).
- The S8.3 refusal applies in its manager form (**ruled — FQ-10 (founder, 2026-12-20): every role**).

### S8.1 The dialog

- Title: `Remove {key label}?`
- Body, paragraph 1 (14px, `text-text-secondary`): `Disconnect stops syncing this key and keeps its credentials, so you can reconnect it. Delete key also removes its credentials; to count the account again you add a new key.`
- Body, paragraph 2: `Either way, its capital leaves AUM, and Holdings keeps listing the positions we last read from it. Its history through {formatDay(today UTC)} stays in your allocation's performance.`
- Only connected key (no other live key and no capital-bearing CSV strategy): `This is your only connected key. After you remove it, My allocation shows no AUM until you connect another key.`
- The shipped feeds lines (`deleteFeedsNote`) stay where they are, unchanged, except where S8.3 replaces them.
- **Removed** (it contradicts P-10, which says nothing is erased):
  - the "Also delete {n} historical holdings" checkbox and its two help lines;
  - `DELETE_REMOVES_HISTORY`, `DELETE_REMOVES_HISTORY_HEAD` and `CASCADE_REMOVES_DERIVED_HISTORY`;
  - the body sentence `We'll stop syncing this key. Your historical holdings stay available for audit and are reflected in past performance.` (replaced by paragraph 2).
  
  A test goes RED on each removed literal before it is removed (Rule 9).
- Buttons, right-aligned:
  - `Keep key` (secondary; was `Cancel`), which closes the dialog and changes nothing;
  - `Disconnect key` (`secondary` when `Delete key` is offered, otherwise `danger`, as shipped);
  - `Delete key` (`danger`; reads `Deleting…` while in flight). It is offered to `allocator` and `both` once the feeds and holdings reads have answered and S8.3 does not apply.
- The shipped holds stay: a failed feeds read holds `Delete key` and offers `Retry check` (was `Retry`). `Disconnect key` stays available, because it is reversible.
- **The key row's own button** on Profile → Exchanges, which opens this dialog, is renamed from `Disconnect` to `Disconnect key` (**ruled — FQ-15 (founder, 2026-12-20): "Use the new labels"**). Its `aria-label` keeps the shipped form `Disconnect {venue} key`. The manager-only row button keeps `Delete key`.

### S8.2 Unknown identity and the include switch (P-10, F-6)

**When.** `departedHistoryInclusion` (`src/lib/departed-history.ts`, the twin of the worker's `departed_history_inclusion`) would return the reason `account_unknown` for this key once it has departed. It does so when `accountIdentityTokens` gives the key no account token and the owner has not set `history_inclusion = 'include'`. The dialog evaluates that same function with the key treated as departed. It never re-derives the predicate. The dialog then shows, under paragraph 2:
- the line (12px, `text-text-secondary`): `We cannot tell whether this key reads the same exchange account as another key you have connected, so its history is not included by default. Include it if it was a different account.`
- the shipped switch, inline, beside that line: `role="switch"`, `aria-label="Include this account's history"`, default OFF. This is the 2026-09-25 default, which stays.
- The switch's state is applied with the removal (294 owns the call order with `set_departed_key_history_inclusion`). After the removal, the same switch stays on the key's row in the Disconnected keys card (`renderDepartedHistory`), unchanged.

### S8.3 A key linked to a strategy (KEY-03, F-8)

**When.** The feeds read lists one or more strategies. Then `Delete key` is **not rendered**, `Disconnect key` stays, and an amber line (12px, `text-warning`) replaces the feeds loss note:
- named: `{Strategy A} uses this key, so it cannot be deleted. Disconnect it instead, or link another key to {Strategy A} on its edit page first.` For several strategies: `{A} and {B} use this key…`, then `… link another key to each of them on its edit page first.`
- nameless composite (`KeyFeed.name === null`, R9): `A composite strategy you do not manage uses this key, so it cannot be deleted. Disconnect it instead.`
- manager-only role (no Disconnect is offered, so the sentences never mention it; ruled — FQ-10):
  - named: `{Strategy A} uses this key, so it cannot be deleted. Link another key to {Strategy A} on its edit page first.`
  - several: `{A} and {B} use this key, so it cannot be deleted. Link another key to each of them on its edit page first.`
  - nameless composite: `A composite strategy you do not manage uses this key, so it cannot be deleted. Use the contact form to have it checked.`

If the server refuses a delete anyway (a strategy linked after the read), the same sentence appears as the dialog's `role="alert"` error. It is amber, never red, because the refusal is recoverable.

> **Amended 2026-12-23 (founder ruling, 294-CONTEXT.md):** for the `allocator` role the named forms end at `Disconnect it instead.`, because the edit page is manager-only. The `both` and `manager` forms are unchanged. In S8.4 the daily-run clause is dropped when no daily run will compose the book, and in S8.5 the card's subline ends after `stopped syncing.`
>
> **Proposed 2026-12-23, awaiting founder (294-CONTEXT.md):** S8.1 paragraph 2 was approved as `Either way, its capital leaves AUM and its positions leave Holdings.`; the text above is the proposed replacement. The S8.4 note is not shown on Holdings, and it names the equity curve and factsheet instead of "this page".

### S8.4 Pending recompute note (KEY-01)

**When.** After a disconnect, delete or reconnect returns, and until the recompute it enqueued finishes. It shows in two places:
- under the key's row on Profile → Exchanges;
- on My allocation, above the glance panel on Overview and above Exposure on Holdings.

It is one muted `role="status"` paragraph, never a spinner and never a relative age.
- `allocation.recompute.pending`: `Recomputing your allocation since {formatDayTime(enqueued_at)}, after {key label} was {disconnected|deleted|reconnected}. The figures on this page are from {formatDayTime(computed_at)}, before that change. New figures replace them when the recompute finishes, and at the latest after the daily recompute that starts at {schedule time} UTC on {formatDay(next run day)}. Reload this page to see the latest status.`
- `allocation.recompute.failed`: `The recompute after {key label} was {disconnected|deleted|reconnected} on {formatDayTime(enqueued_at)} did not finish. The figures on this page are from {formatDayTime(computed_at)}. The daily recompute at {schedule time} UTC on {formatDay(next run day)} computes them again. Use the contact form to have it checked.`
- When several changes are pending, one line per change, by enqueue time.
- The note disappears when `computed_at` is later than the change's enqueue time.

**Reads.**
- Enqueue time and job state: **added by Phase 294 (KEY-01)**.
- `computed_at`: `derivedCurveComputedAt`.
- `{schedule time}`: one constant pinned against the `derive-allocator-key-dailies` cron schedule by a test (294). Research measured `40 0 * * *`. It is never typed into copy unsourced.

### S8.5 The tombstone row (KEY-02)

- A deleted key stays in the **Disconnected keys** card. The card's heading becomes `Disconnected and deleted keys` when at least one tombstone exists.
- The row shows the key label, a `Deleted` badge (Badge ladder, 4px radius, micro, `text-text-secondary` on `bg-track`: the neutral data-state chip rule), and the caption `Deleted {formatDay(day)} · credentials removed · history kept`.
- The shipped departed-history line and switch stay. There is no `Reconnect` and no `Sync now`, because no credentials remain.
- Source: the tombstone state and its day, **added by Phase 294 (KEY-02)**.

---


## Copywriting Contract rows for S8 (verbatim from 288-UI-SPEC.md § Copywriting Contract)

## Copywriting Contract

Voice: declarative, sentence case, active voice, a number wherever one exists, each limitation stated with its threshold, no exclamation marks (DESIGN.md Voice, AI-Slop Ban). Every degrade sentence goes through the registry (`src/lib/degrade-warnings.ts`) and renders through `DegradeLine`. The lines below are the **verbatim target lines** that each new registry id and action id quotes as its origin (the closed-vocabulary rule).

| Element | Copy |
|---------|------|
| Primary CTA | No new primary CTA. Shipped `+ Allocation` (header) stays. The S8 action labels are `Keep key`, `Disconnect key`, `Delete key` and `Retry check`. The key row's button is `Disconnect key` (FQ-15). |
| S3 `allocation.not-in-aum.disconnected` | `{label}: disconnected {day}. Its history through that day stays in your allocation's performance. ` + A-RECONNECT-TO-COUNT |
| S3 `.deleted` | `{label}: deleted {day}, and its credentials are removed. Its history through that day stays in your allocation's performance. ` + A-READD-TO-COUNT |
| Destructive confirmation (S8) | Title `Remove {label}?`. Body: `Disconnect stops syncing this key and keeps its credentials, so you can reconnect it. Delete key also removes its credentials; to count the account again you add a new key.` / `Either way, its capital leaves AUM, and Holdings keeps listing the positions we last read from it. Its history through {day} stays in your allocation's performance.` / only key: `This is your only connected key. After you remove it, My allocation shows no AUM until you connect another key.` / unknown identity: `We cannot tell whether this key reads the same exchange account as another key you have connected, so its history is not included by default. Include it if it was a different account.` Buttons: `Keep key`, `Disconnect key` (`Disconnecting…`), `Delete key` (`Deleting…`); after a failed check, `Retry check`. |
| S8 refusal (allocator, both) | `{Strategy} uses this key, so it cannot be deleted. Disconnect it instead, or link another key to {Strategy} on its edit page first.` / `{A} and {B} use this key, so it cannot be deleted. Disconnect it instead, or link another key to each of them on its edit page first.` / `A composite strategy you do not manage uses this key, so it cannot be deleted. Disconnect it instead.` |
| S8 refusal (manager-only, FQ-10) | `{Strategy} uses this key, so it cannot be deleted. Link another key to {Strategy} on its edit page first.` / `{A} and {B} use this key, so it cannot be deleted. Link another key to each of them on its edit page first.` / `A composite strategy you do not manage uses this key, so it cannot be deleted. Use the contact form to have it checked.` |
| S8 manager-only body | `This removes the key's credentials from your account. Its history stays.` |
| S8.4 | `allocation.recompute.pending` and `allocation.recompute.failed`, verbatim in §S8.4 (pending ends with shipped A-OWNER-RELOAD, failed with shipped A-CONTACT-CHECK) |
| S8.5 | `Disconnected and deleted keys`; badge `Deleted`; `Deleted {day} · credentials removed · history kept` |
| `A-RECONNECT-TO-COUNT` | `Reconnect it on the Exchanges page to count it again.` | exchanges, phrase `Exchanges page` |
| `A-READD-TO-COUNT` | `Add the key again on the Exchanges page to count it again.` | exchanges, phrase `Exchanges page` |
| `A-INCLUDE-IF-DIFFERENT` | `Include its history on the Exchanges page if it was a different account.` | exchanges, phrase `Exchanges page` |
| `A-INCLUDE-HISTORY` | `Include its history again on the Exchanges page.` | exchanges, phrase `Exchanges page` |

Removed literals (verbatim from the same section):

- `Deleting also removes this account's history.` and its `Disconnect instead to keep it.` form;
- `If this is your last key, your allocator equity history built from it (the equity curve and its inputs) is deleted too.`;
- `Also delete {n} historical holding(s) from this key`, with both of its help lines;
- `We'll stop syncing this key. Your historical holdings stay available for audit and are reflected in past performance.`;
- the `Disconnect {venue}?` title for the allocator and both roles;
- the manager-only body `This removes the key from your account. A strategy that uses it can no longer read its exchange.`;
- the Holdings table heading `Strategies` (FQ-13);
- the removal dialog's button labels `Cancel`, `Disconnect` and `Retry` (now `Keep key`, `Disconnect key` and `Retry check`);
- the key row's button label `Disconnect` on Profile → Exchanges (now `Disconnect key`, FQ-15).

## Responsive and accessibility

- `AumRow` stacks its stamp under the figure below `@lg` of the panel's own container, never on a viewport breakpoint (the `@container` host sits on a separate ancestor, the shipped `GlancePanel` rule).
- S2 and S6 tables sit in `ResponsiveTable` and scroll inside their own region. `#main-content` never scrolls sideways at 320px (`e2e/reflow-sweep-authed.spec.ts` covers `/allocations`; add the EUR state, a one-strategy fixture and a several-strategy fixture).
- Table semantics: `<th scope="col">` headers. The Total row is `<tfoot>` with a `<th scope="row">Total</th>`. A `—` cell carries sr-only text naming why (`no capital figure`, `not priced for {day}`).
- The toggle is a WAI-ARIA radiogroup: arrow keys move the selection, focus is visible (`outline-accent`), and segments are at least 44px tall below `md`.
- Chart markers are `aria-hidden` inside the SVG. `BasisChangeList` is the accessible and printable carrier.
- Live regions: `LiveRegion` (polite) for the toggle announcement. `RecomputeNote` is `role="status"`. The S8 server refusal is `role="alert"` inside the dialog.
- Dialog focus: on open, `Keep key`. Esc closes unless a request is in flight. Focus returns to the row's `Disconnect key` button (renamed from `Disconnect`, FQ-15).
- axe: `/allocations` (Overview and Holdings, USD and EUR, one and several strategies) and `/profile?tab=exchanges` with the dialog open must report zero `wcag2a`, `wcag2aa` and `best-practice` violations.
- Contrast: amber text `#B45309` on white is 5.05:1, and on `bg-warning/5` 4.56:1. The `Deleted` chip is `text-text-secondary` on `bg-track` at 6.87:1.

---


## Founder rulings that bind this UI (verbatim from 288-UI-SPEC.md § Founder rulings, 2026-12-20)

| Id | Question | Founder's answer (verbatim) | What it means in this spec |
|---|---|---|---|
| FQ-10 | Does the strategy-linked delete refusal apply to a manager-only account? | "Every role (Recommended)" | The refusal applies to every role. The manager-only form never mentions Disconnect (§S8.3). |
| FQ-15 | The removal dialog's labels, from the checker's revision | "Use the new labels (Recommended)" | The dialog's buttons are `Keep key`, `Disconnect key` and `Retry check`. The key row's own `Disconnect` button on Profile → Exchanges becomes `Disconnect key` too (§S8.1, § Responsive and accessibility, § Copywriting Contract). |
