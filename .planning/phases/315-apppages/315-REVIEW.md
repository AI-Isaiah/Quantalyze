# Phase 315: APPPAGES - Review

Reviewers: gsd-code-reviewer and silent-failure-hunter, MEDIUM and above.

| Round | Subject | Result |
|---|---|---|
| 1 | seven branches | 1 HIGH, 13 MEDIUM. All fixed. |
| 2 | the round 1 fixes | 1 HIGH, 2 MEDIUM, plus unit tests that contradicted the source. All fixed. |
| 3 | the round 2 fixes and both bundles' merges | 1 MEDIUM. Fixed. Nothing lost in the merges. |
| 4 | the fixes from the before-pictures (bundle B, held branch) and the audit entry (bundle A) | 5 MEDIUM, all in bundle B. The audit entry and the held branch are clean. |
| 5 | the round 4 fixes | 4 closed, 1 only in part (scroll padding narrower than the pinned column). Widened from 288 to 400 px. |
| 6 | venue sentences (#1636), account and scenario benchmark (#1640), CSV unit | 6 MEDIUM left at the later tips: 2 in each part. The follow-up commits were clear. All fixed. |
| 7 | the round 6 fixes | 1 MEDIUM (one Binance clause). Fixed. Code of the other two branches clear. |
| 8 | four small commits | 1 MEDIUM ("about the same" could be untrue). Fixed. |
| 9 | the round 8 fix, ended session | 2 MEDIUM (false "signed out" offline, "Draft saved" in the key wizard). Fixed. |
| 10 | the round 9 fixes, scroll to an opened scenario | Code review clear. Silent-failure review: 5 MEDIUM (a save that changed no row shown as saved, and four more). All fixed. |
| 11 | the round 10 fixes | Clear, both reviewers. |
| 12 | wizard save note | Clear. |
| 13 | correlation table, exposure figures, risk bar axis | 1 MEDIUM (row names vanish with many strategies). Fixed. |
| 14 | the round 13 fix, scenario rows | Clear. |
| merge | `phase-315-next` merged onto main, read by a fresh reviewer | 1 HIGH (a navigation test still listed removed links), 1 older MEDIUM. Fixed. The second read found 1 older MEDIUM (empty CSV body after "Finish setup"). Fixed. |
| live 1 | the fixes from the live check (#1671) | 2 MEDIUM (a refusal stayed after its cause was gone, a browser check that could no longer fail). Fixed. Second read clear. |
| live 2 | the pinned buttons removed (#1674) | Read by the coordinator, no separate reviewer. |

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
