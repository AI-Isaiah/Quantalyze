# Deferred items — phase 141.1

Out-of-scope discoveries found while executing plans in this phase. Logged, not
fixed, per the executor scope boundary.

---

## DEF-141.1-02-A — `process_key.py` comment over-claims the same thing D-05 just corrected

**Found during:** 141.1-02 Task 1 re-verification.

**What:** The resync draft pre-check in `process_key.py` carries a SCOPE BOUND
comment stating that the pre-check "closes the SEQUENTIAL retry class only" —
i.e. it claims the sequential class IS closed, and that only the concurrent
two-tab race remains.

D-05 established that this is an over-claim. The pre-check filters
`status='draft'`, and the worker's 30s tick advances SV#1 out of `draft`; when
that transition lands inside the 15s-timeout blip window the pre-check matches
nothing and a SECOND draft SV row is inserted. The sequential class is therefore
OPEN for that sub-case.

The registry evidence for `resync` now states this correctly (that was the whole
point of D-05). **The Python comment still says the opposite.** Two artifacts
now disagree about the same fact — which is precisely the audit/doc drift this
phase exists to close, just in the other direction.

**Why not fixed here:** plan 141.1-02 carries a hard fence — "zero Python
changes (this plan READS Python, WRITES TypeScript only)". Editing the comment
would breach it.

**Suggested owner:** whichever 141.1 plan is permitted to touch
`analytics-service/`, or a follow-up. The fix is comment-only: restate the scope
bound as "closes the sequential class EXCEPT the 15s-timeout sub-case where the
worker tick advances SV#1 out of draft mid-blip", and point at the registry
entry.

**Still open after 141.1-05 (2026-07-31).** Plan 05 checked: its
`files_modified` is `seam-retry-registry.ts` / `.test.ts` /
`process-key-client.ts` — TypeScript only, no `analytics-service/` path — so it
could not take this either. Carried forward unchanged.

**Blast radius:** documentation only. No behaviour change. Not user-facing.

---

## DEF-141.1-02-B — `teaser` NO evidence is loose about two of its three named writes

**Found during:** 141.1-02 Task 1 independent re-verification.

**What:** `RETRY_AUDIT_NO_FLOW_TYPES.teaser` says each call "writes a NEW
strategy_verifications row plus a NEW public_token and a NEW lead". Traced:

- NEW `strategy_verifications` row — **confirmed**.
- `public_token` — minted as a 32-byte base64url value in
  `verify-strategy/route.ts`, but persisted via an **UPDATE onto the same SV
  row**, not as a separate row. Calling it a third write overstates it slightly.
- "a NEW lead" — the landing-page lead is a **PostHog event** (ADR-0023 §3),
  explicitly NOT an `audit_log`/DB row; the route's own `@audit-skip` comment
  says so. There is no lead table write on this path.

**Why not fixed here:** (a) this text is PRE-EXISTING and was not touched by the
141.1 re-derivation except for the citation conversion; (b) it sits outside the
D-03/D-04/D-05/D-06 buckets this plan discharges; (c) the verdict is NO and the
imprecision errs in the CONSERVATIVE direction (it overstates the write
surface), so it cannot authorise a wrong retry.

**Blast radius:** audit prose only. Verdict unaffected — teaser stays NO on the
uncontested first item (a fresh uuid4 session per submission ⇒ a new SV row per
retry).

**Resolved:** 2026-12-07, Phase 281 (v1.24, LEFT-02) — the teaser NO verdict now names the strategy_verifications INSERT and the public_token UPDATE onto that row, and says the path writes no lead row and emits no lead event (the Phase 281 review found no PostHog lead event on this path, so the "PostHog event" reading above is itself wrong at HEAD).

---
  status: resolved

## DEF-141.1-09-A — two runbooks exist on disk but are absent from the index

**Found during:** 141.1-09 Task 1, while adding `seam-breaker.md` to
`docs/runbooks/README.md`.

**What:** `docs/runbooks/` holds 26 runbooks plus `README.md` (27 files). Two of
them are indexed nowhere in that README:

- `sfox-go-live.md`
- `flipretry-derived-equity-go-live.md`

Both are go-live procedures — the class most likely to be needed under time
pressure by someone who does not already know the filename. The README presents
itself as the entry point ("Start with **Incident response**…"), so a reader who
trusts it will not find them.

**Related measurement correction:** `141.1-RESEARCH.md` states "25 runbooks" in
one place and "26 entries including README" in another. Neither matches disk
(26 runbooks + README = 27). This is why the new `seam-breaker.md` deliberately
states **no runbook count** — a count in a runbook rots on the next file added,
and the phase's own citation discipline prefers a symbol over a number.

**Why not fixed here:** this plan's Task 1 is scoped to adding ONE index row for
the file it creates, and its acceptance criteria fence `compute-queue.md` to a
1–3 line change. Indexing two unrelated runbooks is a different (small) change
with its own placement decision — `sfox-go-live` and `flipretry-…` are go-live
procedures, and the README has no "Go-live" section, so it needs a category
call, not just a row.

**Suggested owner:** any future docs pass. One-line fix each once the section
question is answered.

**Blast radius:** documentation discoverability only. No behaviour change. Not
user-facing.
  status: acknowledged

## DEF-141.1-06-A — the counting arm's FALL-THROUGH exit is still unlogged

**Found during:** 141.1-06 (recorded in `141.1-06-SUMMARY.md`; added to this file
retroactively at phase verification, which found the two ledgers disagreed —
`TODOS.md` cited this item as a carry-forward "from deferred-items.md" while the
item lived only in the SUMMARY).

**What:** 141.1-06 gave the counting arm's `continue` (retry) exit a voice, worded
"retrying" so it can never be misread as a surrender. The **fall-through** exit
covers two different operator facts — the D-01 `Retry-After` fail-fast and a
last-attempt surrender — and neither is logged, so in production they are
**mutually indistinguishable**.

**Why not fixed here:** not a regression (the arm was silent before too). Left
rather than half-done: one sentence covering both exits would report neither
accurately, which is the over-claim class this phase existed to remove. Closing it
needs two distinct sentences, and the fail-fast one arguably belongs with the D-01
surface.

**Blast radius:** operator diagnosis only, no behaviour change. Recorded in
`docs/runbooks/seam-breaker.md` as a known gap so on-call is not misled by the
absence of a line.
