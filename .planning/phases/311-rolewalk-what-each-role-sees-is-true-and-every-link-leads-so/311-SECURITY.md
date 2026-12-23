---
phase: "311"
slug: "rolewalk"
status: verified
threats_open: 0
audited_sha: 82c2af3f546b21ddd99548e441f0b8e9f1916a56
created: "2026-12-23"
---

# Phase 311: security

Read-only audit by gsd-security-auditor. SECURED, 3 of 3 declared threats closed, no new issue at MEDIUM or above.

| Threat | Verdict | Evidence |
|---|---|---|
| T-311-01: a shared scenario prints only names of strategies whose published series came back | CLOSED | `share-resolve.ts` gives any other strategy a neutral label; `leftOut.names` holds only strategies with a published series |
| T-311-02: the admin review lane does not widen public access | CLOSED | `factsheet/[id]/v2/page.tsx`: `isAdminUser` runs before the service-role client is created; probe and build read `pending_review` only; the shared cache is not used; metadata stays published-only |
| T-311-03: a non-admin keeps the same 404 | CLOSED | the admin check runs on every signed-in miss, so the answer does not tell whether the row exists |

Also checked and clean: the 15 admin pages, the returns route's own rate limit (still behind the allocator gate, published or own strategies only), the mail notes (fixed sentences, admin routes only), the deletion-request change (one extra row per rejection, rate limit unchanged), the partner import sample data.

Accepted: the LOW on unpublished ids in `311-REVIEW.md`.
