---
phase: 311-rolewalk
plan: 03
status: complete
completed: 2026-12-23
---

# 311-03: no screen promises a mail the product cannot send

The product has no mail sender. Every function in `src/lib/email.ts` that sends returns without sending, or throws for the two account approvals. Supabase Auth's own mails (sign-up confirmation, password reset, email change, reauthentication code) go out and were not touched. No provider or other channel is chosen here.

## What changed

- Four sentences that promised a mail or a notice now say where the answer appears: the wizard's submit step, the CSV submit step, the account deletion receipt, and the tear sheet's contact block.
- The admin sees a note after an account approval, a strategy approval or rejection, an intro status change, or an intro sent from the match queue, whenever no mail went out. The note names the person to tell. It stays after the refresh removes the row and when the admin switches tab, until they leave the page.
- `src/__tests__/no-email-promise-in-copy.test.ts` fails when a source file promises such a mail again. It matches common phrasings, not every possible one.

## Mails that would need a channel

| Mail | Who gets it | When | What they miss without it |
|---|---|---|---|
| Account approved | the new allocator or manager | an admin approves the account | They must sign in again to find out. The pending page says so. |
| Strategy approved | the manager | an admin approves the strategy | They must look at the status on their Strategies page. |
| Strategy sent back | the manager | an admin rejects the strategy | No such mail was ever written. The feedback is on their Strategies page. |
| New intro request | the manager | an allocator asks for an introduction | They must look at Intro Requests on their Strategies page. A request can wait unseen. |
| Intro request received | the allocator | right after they ask | Little: the factsheet shows the request as pending. |
| Intro status changed | the allocator | the manager or an admin accepts, declines or completes it | They must open that strategy's factsheet to see the answer. |
| Intro from the match queue, to the allocator | the allocator | the admin sends an intro | The manager's identity and the admin's note reach nobody. |
| Intro from the match queue, to the manager | the manager | the same moment | The admin's note reaches nobody. The request is on their Strategies page. |
| Alert digest | the owner of the allocation | daily, when there are new alerts | Critical alerts show on My Allocation, on wider screens only. Other severities are not pushed anywhere. |
| Monthly LP report | the founder | the 1st of each month | The PDF is not delivered. A Sentry alert reports the failure. |
| Deletion confirmed or completed | the person who asked | after the request, and when it is done | No such mail was ever written. The receipt is on screen; when it is done they can no longer sign in. |
| Deletion rejected | the person who asked | an admin rejects the request | No such mail was ever written and no screen shows it. They never learn of it or of the reason. |

Founder alerts are not in this table: they go through Sentry since Phase 304.

## Sentences left alone

Commitments a person keeps by hand:

- `for-quants/RequestCallModal.tsx`: "The founder will reach out within 24 hours." and "We'll be in touch at (address) within 24 hours."
- `for-quants/page.tsx`: "Founder reviews within 24 hours." The wizard says 48 hours.
- `for-quants/page.tsx`, `security/page.tsx`, the wizard's connect steps, `contact/page.tsx` and `ContactForm.tsx`: replies within one business day.
- `pending-approval/page.tsx`: "usually within one business day".
- `PendingIntros.tsx`: "Our team will connect you within 48h."
- `RequestIntroButton.tsx`: "The team will review your request and facilitate an introduction with the strategy manager."
- `security/page.tsx`: "we rotate infrequently and will notify ahead of any change" (the egress IP).
- `wizardErrors.ts`: "Ask us to let you know when this exchange opens", and the 48-hour manual check in `SUBMIT_NOTIFY_FAILED`.

True as written: "we have been notified and will add the server" (`wizardErrors.ts`), because the analytics service reports an unknown broker server to Sentry.

Legal text:

- `security/page.tsx`: the 72-hour breach notice sent to the account email.
- `legal/terms/page.tsx`: material changes "communicated via email or an in-product notice".
- `legal/privacy/page.tsx`: requests acknowledged within 72 hours and completed within 30 days.

## Shipped, 2026-12-23
Inside #1641 (v0.133.162.91), merged with #1632, which had changed the same send-intro route. There is one field for "no mail sender" now, `email_configured`, and #1606's `email_warning` is gone from that route. The panel shows a missing audit record and the no-mail notice together, and the note above the queue outlives the panel.

## Found and not fixed

- `/api/admin/intro-request` updates only rows that are still pending, so "Mark Complete" and "Save Note" on an "Intro made" row always answer 409.
- When a manager accepts an intro, the screen says the team will connect them within 48 hours, but nothing alerts the founder. Only the original request does.
- `/api/alert-digest` stamps `emailed_at` on alerts whose mail was skipped, so they would never be mailed once a channel exists.
- The match queue ignores `audit_warning` from `send-intro`.
- The shortlist button and the decision history in the match queue still say "Sent" and "Intro sent" for a recorded intro whose mail never went out.

## Review, round 1

Four MEDIUM findings, all fixed.

1. **Match queue notes.** A second intro replaced the first note, and neither named the strategy. Notes now stack: "Intro for (strategy) recorded. No email went out, so tell (allocator) and the manager yourself."
2. **Repeated intro.** With no sender, `send-intro` now returns `email_warning` on a repeat too. The panel says "This intro is already recorded, but no email went out for it. Tell the allocator and the manager yourself." Its banner reads "Intro already recorded", and the candidate detail says the same.
3. **Notes lost on a tab switch.** `AdminTabs` holds the notes once and shows them above the tabs.
4. **Deletion requests.** The reject prompt adds "No email is sent and the person sees no notice, so tell them yourself." The receipt reads "Deletion request received. We review it first and complete the deletion within 30 days, per our privacy policy. We do not send an email: once it is done, you are signed out and can no longer sign in."

- RED, tests before the fix: `Test Files 6 failed | 6 passed (12)`, `Tests 7 failed | 273 passed (280)`.
- GREEN, after the fix: `Test Files 12 passed (12)`, `Tests 280 passed (280)`. ESLint on the changed files and `tsc --noEmit` exit 0.

## Review, round 3

Two MEDIUM findings, both fixed.

1. **The receipt promised a deletion that a review can refuse.** It now reads "Deletion request received. We review it and, if we approve it, complete the deletion within 30 days, per our privacy policy. We do not send an email: once it is done, you are signed out and can no longer sign in. If you can still sign in after 30 days, contact us." This replaces the text quoted in round 1.
2. **A new request within 24 hours of a rejection was dropped.** The duplicate check treated the rejected row as pending. It now also requires `rejected_at` to be empty.

- RED, without the `rejected_at` filter: 1 failed, 14 passed. GREEN: 71 passed.
