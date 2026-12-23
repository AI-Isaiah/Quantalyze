# Phase 315: APPPAGES - Review

Reviewers: gsd-code-reviewer and silent-failure-hunter, MEDIUM and above.

| Round | Subject | Result |
|---|---|---|
| 1 | seven branches | 1 HIGH, 13 MEDIUM. All fixed. |
| 2 | the round 1 fixes | 1 HIGH, 2 MEDIUM, plus unit tests that contradicted the source. All fixed. |
| 3 | the round 2 fixes and both bundles' merges | 1 MEDIUM. Fixed. Nothing lost in the merges. |
| 4 | the fixes from the before-pictures (bundle B, held branch) and the audit entry (bundle A) | 5 MEDIUM, all in bundle B. The audit entry and the held branch are clean. |
| 5 | the round 4 fixes | 4 closed, 1 only in part (scroll padding narrower than the pinned column). Widened from 288 to 400 px. |

The two findings that mattered most:

- **HIGH, round 2:** with `?draft=` naming a draft that cannot be opened, "start again" still took the
  stored token of another multi-key draft, and Continue replaced that draft's keys. Closed in
  `deriveWizardResumeOverrides` (`pointsAtAnotherDraft`).
- **MEDIUM, rounds 2 and 3:** a resumed multi-key draft without its own token started a second draft
  when a key was added. The draft's token is now read with the draft, on the page and in the overlay.

Not re-reviewed after round 5: the wider scroll padding (the reviewer's own proposal) and one entry
in the long-book desktop reading (the Alpha/Beta chart that is drawn now, taken from the CI log).

Not re-reviewed after round 3: the one-field fix in the wizard-draft route, taking #1619's newer
version of the submit button, and test pins. Each has a test.

Local checks: one typecheck per bundle and the test files that the bundle changed. The full suite,
lint, coverage and browser specs run in CI only.
