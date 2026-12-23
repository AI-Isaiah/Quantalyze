---
phase: 310-cistable-a-red-check-means-a-real-problem-and-a-real-problem
plan: 02
subsystem: marketing
tags: [landing, streaming, resilience]
requires: []
provides:
  - "a landing page that does not wait for Supabase"
affects: [marketing]
---

# 310-02: the landing page streams its three database figures

Shipped as PR #1590. `getSocialProofStats()` is started and not awaited; a `Suspense` boundary shows the existing dash until it settles.

- Red on the old page: `AssertionError: the page waited for a read that never settled: expected null not to be null`. Green on the new one.
- Measured in the PR's own Lighthouse job, whose build points at a host that does not resolve: `/` answered in 11 to 181 ms, `/browse`, which was not changed, in 7.05 s.
