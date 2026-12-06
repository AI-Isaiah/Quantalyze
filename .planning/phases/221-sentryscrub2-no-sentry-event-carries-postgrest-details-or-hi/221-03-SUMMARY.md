---
phase: 221-sentryscrub2-no-sentry-event-carries-postgrest-details-or-hi
plan: 03
subsystem: infra
tags: [next-config, csp, sentry, env-inline, SCRB-02, PROOF-01]
requires: []
provides:
  - "SCRB-02 build half: next.config.ts inlines NEXT_PUBLIC_SENTRY_DSN (explicit wins over SENTRY_DSN) and NEXT_PUBLIC_SENTRY_ENVIRONMENT (VERCEL_ENV, else development; both undefined with no DSN)"
  - "withConfiguredSentryOrigin: the global CSP connect-src gains exactly the DSN's ingest origin when a DSN resolves, and is byte-identical to the literal otherwise"
affects: [next.config.ts, src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts, src/__tests__/contracts/REGISTRY.md]
tech-stack:
  added: []
  patterns: ["sibling of withConfiguredSupabaseOrigin, same directive regex, same cspSourceAllows, same DERIVED_CSP_HOST guard", "env block evaluated at config load, precedence carried in the value"]
key-files:
  created: []
  modified:
    - next.config.ts
    - src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts
    - src/__tests__/contracts/REGISTRY.md
key-decisions:
  - "[SCRB-02] CSP literal after value: untouched; the derivation runs at headers() return time, chained as withConfiguredSentryOrigin(withConfiguredSupabaseOrigin(value))"
  - "[SCRB-02] origin only (url.origin): the DSN public key and project path never reach a response header"
  - "[Claude's Discretion] chained call kept on one line so the plan's anchor grep matches it"
status: complete
metrics:
  duration: "~25 min"
  completed: 2026-11-27
commits: 4
plan_head_before: b03bf54301486327626c81353a1fecf1f119da1e
plan_head_after: 7987bc878ae6b76a724a40911aea8c5f813f4c82
actuals:
  tokens: 6800
  tasks: 2
  commits: 4
---

# Phase 221 Plan 03: SCRB-02 build half Summary

next.config.ts now inlines the Sentry DSN and the build's environment name for browser code and admits exactly the DSN's ingest origin in the global CSP `connect-src`, only when a DSN is set; with none set the header is byte-identical to the hand-typed literal.

## Tasks

| Task | Name | Commits |
| ---- | ---- | ------- |
| 1 (tracer) | A DSN set at build reaches the browser env and the CSP admits exactly its ingest origin | fc4b14c09 (RED test), a0ade80bf (feat), 0182e8a0b (one-line chain refactor) |
| 2 | The derivation refuses malformed or hostile DSNs, honours the precedence, shown RED on two neuters | 7987bc878 |

Plan anchors: `node scripts/verify-plan-anchors.mjs <this plan>` printed `OK: 1 plan file(s), no stale claims.` (exit 0).

## What changed

- `next.config.ts`: a top-level `env` block (after `outputFileTracingIncludes`); a private `withConfiguredSentryOrigin(csp)` directly after `withConfiguredSupabaseOrigin`; the headers() mapping chains it; two dated comment sentences. The CSP literal and `withConfiguredSupabaseOrigin` are not edited. `grep -c "Content-Security-Policy" next.config.ts` prints 2.
- Contract test file: a file-level `beforeEach` unsetting `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN`, plus the describe `[221 SCRB-02] the browser's Sentry DSN and its ingest origin` (12 cases). All 12 pre-existing D-14 cases are unchanged and green. Variables are set only with `vi.stubEnv` and read only through computed `process.env[NAME]`, so env-manifest stays green.
- `REGISTRY.md`: a dated addendum to the CSP contract's existing row; the row list is untouched, no contract file added.

## PROOF-01 record

Backups live in `<scratchpad>/221-03/` (outside the worktree, never committed): `next.config.ts.orig`, `contract.test.ts.orig`, `REGISTRY.md.orig` taken before any edit, and one fresh `mktemp -d` backup of `next.config.ts` per neuter (`n1.*`, `n2.*`).

### RED at HEAD (Task 1, before any next.config change)

Command: `npx vitest run src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts`

```
 ❯ |jsdom| src/__tests__/contracts/csp-connect-src-supabase-origin.contract.test.ts (14 tests | 2 failed)
   ❯ [221 SCRB-02] the browser's Sentry DSN and its ingest origin (2)
     × a DSN set at build: the CSP gains exactly its ingest origin and never the public key
     × a DSN set at build: env inlines the DSN and the build's environment, and the CSP admits that same origin
 Test Files  1 failed (1)
      Tests  2 failed | 12 passed (14)
```

First failure: expected the literal plus ` https://o0.ingest.de.sentry.io`, received the bare literal. Second: `expected undefined to be 'https://publickey@o0.ingest.de.sentry…'` (no env block at HEAD).

### GREEN after implementation

`npx vitest run` over the contract file, critical-regressions, phase-164-share-lane-headers and env-manifest: `Test Files  4 passed (4)`, `Tests  202 passed (202)`.

### N1: `withConfiguredSentryOrigin` returns `csp` as its first statement

Neuter: inserted `if (csp) return csp;` as the first line of the function body, from a fresh byte backup.

```
 × a DSN set at build: the CSP gains exactly its ingest origin and never the public key
 × a DSN set at build: env inlines the DSN and the build's environment, and the CSP admits that same origin
 × precedence: an explicit NEXT_PUBLIC_SENTRY_DSN wins over SENTRY_DSN, in the CSP and in the env block alike
 × an http DSN with a port: the origin keeps the port and drops the key and path
 × loopback Supabase lane plus a DSN: the Supabase origin and ws twin, then the Sentry origin, in that order
 Test Files  1 failed (1)
      Tests  5 failed | 21 passed (26)
```

The literal, unset/empty/unparseable, injection, ftp and anti-vacuity cases stayed GREEN, as the plan predicted. Restore: `cp <backup> next.config.ts` -> `cp exit 0`; `cmp <backup> next.config.ts` -> `cmp exit 0`. GREEN rerun: `Test Files  1 passed (1)`, `Tests  26 passed (26)`.

### N2: the env block's `NEXT_PUBLIC_SENTRY_DSN` value set to `undefined`

Neuter: replaced the DSN expression with `NEXT_PUBLIC_SENTRY_DSN: undefined,`, from a fresh byte backup.

```
 × a DSN set at build: env inlines the DSN and the build's environment, and the CSP admits that same origin
 × precedence: an explicit NEXT_PUBLIC_SENTRY_DSN wins over SENTRY_DSN, in the CSP and in the env block alike
 Test Files  1 failed (1)
      Tests  2 failed | 24 passed (26)
```

Restore: `cp exit 0`; `cmp exit 0`. GREEN rerun: `Test Files  1 passed (1)`, `Tests  26 passed (26)`. `git status` afterwards showed next.config.ts unmodified.

### Final gate

- `npx vitest run` over the contract file, contracts-registry, critical-regressions, phase-164-share-lane-headers, env-manifest: `Test Files  5 passed (5)`, `Tests  281 passed (281)`.
- `npm run typecheck`: exit 0.
- `npm run lint`: ESLint 0 errors (4 pre-existing warnings, none in touched files); the manifest checks pass; `check-planning-hygiene` reports 4 violations, all in other plans' summaries (see Deferred Issues).
- Acceptance greps: `function withConfiguredSentryOrigin` 1; `withConfiguredSentryOrigin(withConfiguredSupabaseOrigin(` 1; `NEXT_PUBLIC_SENTRY_ENVIRONMENT` in next.config.ts 1; `221 SCRB-02` in the contract file 6 (messages); `o1.ingest.de.sentry.io` and `221 SCRB-02 injection` present; `Phase 221` in REGISTRY.md present.

## Deviations from Plan

None in behaviour. One mechanical difference: the first implementation commit wrapped the chained call over several lines; a third commit (0182e8a0b) put it on one line so the plan's `grep -c "withConfiguredSentryOrigin(withConfiguredSupabaseOrigin("` acceptance criterion matches (it greps a single line). Behaviour is unchanged.

## Deferred Issues

`npm run lint` fails `check-planning-hygiene` on `221-01-SUMMARY.md:52` and `221-02-SUMMARY.md:48` (SCRATCH-HOME-PATH and LOCAL-USERNAME: a home-directory scratchpad path in the PROOF-01 backup lines). Those files belong to plans 01 and 02, so they are out of this plan's scope and were not edited. The orchestrator should replace the path with a placeholder before the phase ships.

## Known Stubs

None.

## Threat Flags

None. The new surface (a DSN-derived CSP source and a public DSN inline) is the one the plan's threat model already covers (T-221-08 to T-221-12).

## Self-Check: PASSED

- next.config.ts, the contract test file, REGISTRY.md: FOUND
- Commits fc4b14c09, a0ade80bf, 0182e8a0b, 7987bc878: FOUND in HEAD's history
