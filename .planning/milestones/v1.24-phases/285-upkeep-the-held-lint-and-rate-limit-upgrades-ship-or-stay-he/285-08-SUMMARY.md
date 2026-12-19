---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
plan: 08
subsystem: lint
tags: [eslint-config-next, eslint-plugin-react-hooks-7.1, lockfile, severity-gate, suppression-gate, proof-01]
requires: [285-04, 285-05, 285-06, 285-07]
provides:
  - eslint-config-next pinned exactly at 16.5.0, resolving eslint-plugin-react-hooks 7.1.1 and @next/eslint-plugin-next 16.5.0
  - npm run lint exits 0 with 0 errors and the same 4 warnings as before the bump
  - the closed react-hooks 7.1 lint entry deleted from TODOS.md
affects: []
tech-stack:
  added: []
  patterns:
    - "devDependency bump behind a package-legitimacy checkpoint answered by an on-record founder ruling"
key-files:
  created: []
  modified:
    - package.json
    - package-lock.json
    - TODOS.md
key-decisions:
  - "Task 1 (blocking-human package gate) was already answered by the founder on 2026-12-07 (approve all three); the executor ran the read-only evidence, recorded it here and continued"
  - "Lockfile churn beyond the plan's expected set was attributed by a control run (npm 11.11 normalisation of the base lockfile with the OLD package.json), not by the bump"
requirements-completed: [LINT-01]
status: complete
duration: one session
completed: 2026-12-09
commits: 2
plan_head_before: 82a1c5b0a
plan_head_after: b4e6da81d7966f5ed1c9d7ffb383a6019ac037a0
actuals:
  tokens: 11500
  tasks: 3
  commits: 2
---

# Phase 285 Plan 08: LINT-01 final part, the eslint-config-next 16.5.0 bump Summary

`eslint-config-next` is pinned exactly at 16.5.0 (react-hooks 7.1.1, `@next/eslint-plugin-next` 16.5.0), the real `npm run lint` exits 0 with 0 errors and the same four warnings as before, `eslint.config.mjs` is byte-identical to the phase base, no suppression directive was added anywhere in the phase, and the `[DEPS-REACT-HOOKS-7.1-LINT]` entry is deleted from `TODOS.md`.

`actuals.tokens` is chars/4 over `git diff 82a1c5b0a HEAD` (45908 chars, dominated by the lockfile). The plan's estimate was 75000 on the harness-count scale, so the two are not comparable.

## Commits

| Task | Commit | Files |
|------|--------|-------|
| 1 (checkpoint) | none (evidence only, answered by the founder ruling) | none |
| 2 (tracer) | `a1086da90` | package.json, package-lock.json |
| 3 | `b4e6da81d` | TODOS.md |

PHASE_BASE = `7c636281957ce085854a38289a47e0f4424d5b89` (`git merge-base HEAD origin/main`). Branch `worktree-agent-p285-08`.

## Task 1: package legitimacy gate (answered, not skipped)

Founder ruling, read verbatim from `285-CONTEXT.md` section "Package-legitimacy ruling (founder, 2026-12-07)" before the install:

> The founder approved all three packages on 2026-12-07, via AskUserQuestion: "Approve all three (Recommended)". The coordinator relayed the ruling.
> - `@upstash/ratelimit@2.2.4`
> - `@upstash/redis@1.41.1`
> - `eslint-config-next@16.5.0`
> ... This ruling answers the blocking-human legitimacy checkpoints in Task 1 of 285-02 and Task 1 of 285-08. The executor still runs that task's read-only evidence commands and records them in its SUMMARY. It then treats the checkpoint as answered "approved" and installs exactly these versions. Any other version needs a new ruling.

Caveat: the ruling is a relay recorded by the coordinator in CONTEXT.md; this executor could not hear the founder directly. The checkpoint was treated as answered "approved" on that written record, per the dispatch. Only `eslint-config-next@16.5.0` was installed, as an exact pin; no `@upstash` package is touched by this plan. The installed `next` was measured at 16.5.0 (`node -p "require('./node_modules/next/package.json').version"` printed `16.5.0`), so the pin matches it.

Read-only evidence, run before any install (node_modules still held 16.3.8 and react-hooks 7.0.1 at that point):

```
$ npm view eslint-config-next@16.5.0 name version repository.url maintainers scripts dependencies
name = 'eslint-config-next'
version = '16.5.0'
repository.url = 'vercel/next.js'
maintainers = [ timneutkens (Vercel), timer, vercel-release-bot (Vercel) ]   (addresses omitted)
scripts = { dev: 'pnpm build', build: 'swc -d dist src && pnpm types', types: 'tsc ... --rootDir src',
            'pack-for-isolated-tests': 'pnpm pack --out ./packed.tgz' }
dependencies = { globals: '16.4.0', 'typescript-eslint': '^8.56.0', 'eslint-plugin-react': '^7.37.0',
  'eslint-plugin-import': '^2.32.0', 'eslint-plugin-jsx-a11y': '^6.10.0', '@next/eslint-plugin-next': '16.5.0',
  'eslint-plugin-react-hooks': '^7.1.0', 'eslint-import-resolver-node': '^0.3.6',
  'eslint-import-resolver-typescript': '^3.5.2' }

$ npm view eslint-plugin-react-hooks@7.1 version
eslint-plugin-react-hooks@7.1.0 '7.1.0'
eslint-plugin-react-hooks@7.1.1 '7.1.1'
$ npm view eslint-plugin-react-hooks@7.1.1 name version repository.url maintainers scripts
repository.url = 'git+https://github.com/facebook/react.git'
maintainers = 'react-bot' (Meta; address omitted)
scripts = { test, typecheck, 'build:compiler' }          (no install-time hook)

$ npm view @next/eslint-plugin-next@16.5.0 name version repository.url scripts
repository.url = 'vercel/next.js'
scripts = { dev, build, types, 'pack-for-isolated-tests' }   (no install-time hook)

$ npm pack eslint-config-next@16.5.0   (in a new empty scratch directory, then tar -xzf into its own subdirectory)
extracted package.json scripts: dev, build, types, pack-for-isolated-tests
-> no preinstall, install or postinstall
```

`time.16.5.0` was not printed by `npm view` in this registry response; the version resolved from the registry and the tarball was read directly, so this did not block the check.

## Task 2 (tracer): the bump

Pre-bump readings (16.3.8, react-hooks 7.0.1):
- `npx eslint --no-cache src/`: `4 problems (0 errors, 4 warnings)`, exit 0.
- The four warnings, all `@typescript-eslint/no-unused-vars`: `src/app/factsheet/[id]/v2/MetricsColumn.tsx` 14:35 `nativeUnitReason`; `src/lib/factsheet/composite-read-path.ts` 21:31 `isRankableAnalyticsRow`; `src/lib/queries.stale-analytics-detail.test.ts` 187:7 `WARNED_ROW` and 189:7 `COMPUTING_ROW`.
- `shasum -a 256 eslint.config.mjs`: `a6fbf6d05008f5c4195ad6e4b5691358ea54f75e7a8f5699fae7d59d65f114d8` (unchanged at the end of the plan; see the severity gate).

Install: `npm install --save-exact --no-audit --no-fund eslint-config-next@16.5.0` then `npm ci --no-audit --no-fund` (`added 988 packages`, clean). `npm ls`:

```
quantalyze@0.133.141.1
└─┬ eslint-config-next@16.5.0
  ├── @next/eslint-plugin-next@16.5.0
  └── eslint-plugin-react-hooks@7.1.1
```

`package.json` diff (read directly with `git show --format= a1086da90 -- package.json`; the plan's two-step scratch-file and `grep -v` check was replaced by reading the whole diff, which is one hunk): one line, `"eslint-config-next": "16.3.8"` to `"16.5.0"`. No `@upstash` line, no `version` change.

Post-bump:
- `npx eslint --no-cache src/`: `4 problems (0 errors, 4 warnings)`, exit 0, the same four warnings at the same four locations. No new warning, so no deviation fix was needed, and no react-hooks error appeared in any file outside plans 04 to 07 (the parallel-phases case in the objective did not occur).
- `npm run lint`: exit 0. Tail: `check-admin-route-manifest OK (20 admin routes)`, `check-route-contract OK (48 page routes)`, `check-planning-hygiene OK (13346 tracked files)`, ROADMAP-STRUCTURE (rule 6) OK, STATE-POSITION (rule 7) OK, `check-canonical-domain OK`, `check-demo-credential-digests OK (4 digest rows; 0 matches)`.
- `npx vitest run src/__tests__/check-banned-packages.test.ts src/__tests__/critical-regressions.test.ts src/__tests__/contracts/contracts-registry.test.ts`: `Test Files 3 passed (3)`, `Tests 282 passed (282)`.

### Lockfile change list (`package-lock.json`, 128 insertions, 395 deletions)

Compared package by package against the pre-bump lockfile with a scratch script (`CHG` version moved, `DEL` removed, `ADD` added, `META` flags only). There are zero `ADD` rows.

Expected set (RESEARCH Pitfall 5), all moved as predicted:
- 16 `@babel/*` patch moves: code-frame, compat-data, core, generator, helper-compilation-targets, helper-globals, helper-module-imports, helper-module-transforms, helper-string-parser, helper-validator-identifier, helper-validator-option, helpers, template 7.29.7 to 7.29.17; parser, traverse, types 7.29.7 to 7.29.18.
- browserslist data: `baseline-browser-mapping` 2.11.27 to 2.11.43, `browserslist` 4.29.3 to 4.29.6, `caniuse-lite` 1.0.30001814 to 1.0.30001832, `electron-to-chromium` 1.5.444 to 1.5.504, `node-releases` 2.0.57 to 2.0.67, `update-browserslist-db` 1.3.3 to 1.4.0.
- `@next/eslint-plugin-next` 16.3.8 to 16.5.0, `eslint-config-next` 16.3.8 to 16.5.0, `eslint-plugin-react-hooks` 7.0.1 to 7.1.1.
- Root `version` re-sync, `0.133.137.4` to `0.133.141.1`: npm copying `package.json`'s existing `version` into the lockfile root. Not a version bump; `package.json`'s `version` field is untouched.

Outside the expected set, so explained rather than waved through:
- 14 deletions: `node_modules/proxy-agent-negotiate`, `node_modules/quickjs-wasi` and twelve `node_modules/puppeteer-core/node_modules/*` entries (agent-base, data-uri-to-buffer, degenerator, get-uri, http-proxy-agent, https-proxy-agent, lru-cache, pac-proxy-agent, pac-resolver, proxy-agent, proxy-from-env, socks-proxy-agent). All 14 were checked against the pre-bump lockfile: each is `optional: true, peer: true` (no `dev` flag), hanging off an optional peer of the nested `@puppeteer/browsers` under `puppeteer-core`. They WERE installed in the pre-bump tree (npm printed `removed 14 packages` on the install, and the paths are absent from node_modules now), so the earlier reading "none was installed" is wrong; correcting it here. `puppeteer-core` is in `dependencies`, not `devDependencies`, so these were production-tree optional peers. They are proxy-support helpers that nothing in this plan's scope imports, but this plan did not measure whether the app's puppeteer use needs proxy support at runtime. Nothing was added in their place.
- 59 flag-only edits (`dev: true` dropped on 59 entries such as the esbuild, rolldown and lightningcss platform binaries, `devOptional: true` added on 6) with no version change. Dropping `dev` makes an `npm ci --omit=dev` pull more, not less (for example `vite` is now flagged as a non-dev peer); nothing becomes unavailable.
- Attribution, by control: in a scratch copy with the OLD `package.json` (16.3.8) and the OLD lockfile, `npm install --package-lock-only --ignore-scripts` reproduced exactly the same 1 root-version row, the same 14 deletions and the same 59 flag rows, and nothing else. So this churn is npm 11.11 normalising a lockfile last written by another npm, not an effect of this bump. RESEARCH Pitfall 5 already recorded the 26-package move and that a `--package-lock-only` run removed these same 14 entries (it said the real install was not diffed; this run diffed it and it does the same).
- This is a deviation from the dispatch's "the diff must show ONLY the eslint-config-next bump and its transitive dependencies". See Deviations.
- Gap in the `npm ci` proof: it ran on Node v25.8.1 with npm 11.11. CI uses `node-version: 22` (`grep -n 'node-version' .github/workflows/ci.yml` shows 22 on every hit), whose bundled npm is older. A lockfile written by npm 11 and consumed by `npm ci` on Node 22 was NOT proven here; the first CI run is the proof.

`EBADENGINE` warnings: the local Node is v25.8.1. In the tail of the install output I saw the entries for `vitest@5.0.5` and `w3c-xmlserializer@6.0.0` plus one more earlier in the tail (required `^22.22.2 || ^24.15.0 || >=26`); I did not capture the full list. RESEARCH Pitfall 6 measured five (`@asamuzakjp/css-color`, `@asamuzakjp/dom-selector`, `jsdom`, `vitest`, `w3c-xmlserializer`), already in the committed lockfile and identical on a plain `npm ci` at HEAD. Not acted on.

## Task 3: severity gate, suppression gate, TODOS, PROOF-01, full suite

### Severity gate (T-285-17)

```
$ git diff --quiet 7c636281957ce085854a38289a47e0f4424d5b89 HEAD -- eslint.config.mjs
SEVERITY-GATE-EXIT-0
$ shasum -a 256 eslint.config.mjs
a6fbf6d05008f5c4195ad6e4b5691358ea54f75e7a8f5699fae7d59d65f114d8   (equal to the pre-bump reading)
```

### Suppression gate, phase-wide

The scratch script `suppress-gate.sh BASE FILE...` was re-created to the 285-04 to 285-07 specification: it compares the sorted multiset of lines matching `(//|/\*)[[:space:]]*eslint-disable` at BASE against the tree, prints `NEW:` lines, flags a rise in the `setTimeout(` count, and exits 1 on any finding. Run over the 28 `src/` files the phase changed (`git diff --name-only 7c636281957ce085854a38289a47e0f4424d5b89 HEAD -- src`):

```
suppress-gate: files=28 new=0 timers=0
gate-exit=0
```

The phase diff adds no file-scoped block disable (no directive lacking a `-next-line` or `-line` suffix): `(none)`. Exactly one added line in the diff contains `eslint-disable`: the existing `// eslint-disable-next-line react-hooks/exhaustive-deps` above the `[sanitizedManualAum, liveHoldingsSum]` dependency array in `ScenarioComposer.tsx`, which moved with the code it guards (a `-` copy sits 20 lines earlier in the same diff). The multiset is unchanged, which is why the gate reports `new=0`. Nothing was newly suppressed.

### TODOS (CLAUDE.md TODOS rule b)

- `grep -a -c '^- \[ \]' TODOS.md`: 111 before, 110 after. Exactly one gone, plus its trailing blank line (`2 deletions(-)` in `git diff --stat`).
- `git grep -n -F -l 'DEPS-REACT-HOOKS-7.1-LINT'` now lists only `.planning/**` files and `CHANGELOG.md`; no other tracked file names it.
- Ship notes: the CHANGELOG entry for the shipping PR must name `[DEPS-REACT-HOOKS-7.1-LINT]` as closed. This plan does not write CHANGELOG, VERSION or the `version` field, by decision.

### PROOF-01 (each neuter restored from a byte backup with `cp`, checked with `cmp`, no git checkout, restore or stash)

N1, the real lint gate. Backup of `src/lib/storage/cross-tab.ts` taken to the session scratchpad; neuter: one render-time ref write `keyRef.current = key;` inserted right after `const sentryAreaRef = useRef(sentryArea);`.

Command as run: `npx eslint --no-cache src/lib/storage/cross-tab.ts 2>&1 | grep -a -v BABEL | sed 's#<worktree-root>/##'` (the filter drops a BABEL deopt note and the worktree path prefix). Output, verbatim:

```
src/lib/storage/cross-tab.ts
  239:3  error  Error: Cannot access refs during render

React refs are values that are not needed for rendering. Refs should only be accessed outside of render, such as in event handlers or effects. Accessing a ref value (the `current` property) during render can cause your component not to update as expected (https://react.dev/reference/react/useRef).

src/lib/storage/cross-tab.ts:239:3
  237 |   // and fire the flush-effect cleanup against the wrong key.
  238 |   const sentryAreaRef = useRef(sentryArea);
> 239 |   keyRef.current = key;
      |   ^^^^^^^^^^^^^^ Cannot update ref during render
  240 |   // Phase 285 / react-hooks 7.1 `refs`: the latest-value refs are written in an
  241 |   // effect, never in render. It is declared BEFORE every other effect in this
  242 |   // hook, and effects of one component run in declaration order, so each effect  react-hooks/refs

✖ 1 problem (1 error, 0 warnings)
```

RED, an error naming `react-hooks/refs`.

N2, the severity gate. Backup of `eslint.config.mjs` taken; neuter: `"react-hooks/refs": "warn",` added as the first entry of the first `rules` block, with N1 still in place.

Commands as run, output verbatim (the severity gate was run as `git diff --quiet BASE -- eslint.config.mjs && echo ...-0 || echo ...-1-RED`; the lint was run twice, once filtered with `grep -a -E 'warning|error|problem|react-hooks/refs'` and once with output sent to /dev/null to read the exit status):

```
N2-severity-gate-exit-1-RED
  239:3  warning  Error: Cannot access refs during render
  242 |   // hook, and effects of one component run in declaration order, so each effect  react-hooks/refs
✖ 1 problem (0 errors, 1 warning)
lint-with-N1+N2-exit=0
```

RED on the severity gate (exit 1), and the downgraded lint exits 0 with only a warning, which is exactly why the severity gate exists.

Restore of N1 and N2:

```
cp <session-scratchpad>/p285-08/cross-tab.ts.bak src/lib/storage/cross-tab.ts
cp <session-scratchpad>/p285-08/eslint.config.mjs.bak eslint.config.mjs
cmp <backup> <file>   (both)  -> cmp-both-silent-exit-0
N2-GREEN-severity-gate-exit-0
(eslint output empty) N1-GREEN-lint-exit=0
```

N3, the suppression gate. Backup of `src/components/mandate/MandateSlider.tsx` (a phase-touched file); neuter: `// eslint-disable-next-line react-hooks/refs` inserted above the first import.

`run-gate.sh BASE` is a scratch wrapper that lists the changed `src/` files and calls `suppress-gate.sh`. Output, verbatim:

```
NEW: src/components/mandate/MandateSlider.tsx: // eslint-disable-next-line react-hooks/refs
suppress-gate: files=28 new=1 timers=0
gate-exit=1
```

RED. Restore: `cp` from the backup, `cmp` silent (printed `cmp-silent-exit-0`), then `suppress-gate: files=28 new=0 timers=0` and `gate-exit=0` (GREEN).

After the last restore, `git status --porcelain -- eslint.config.mjs src/lib/storage/cross-tab.ts src/components/mandate/MandateSlider.tsx` printed nothing, and `git status --short` was clean.

### Phase gate (VALIDATION)

`npm run typecheck` (`tsc --noEmit`): exit 0, 0 `error TS` lines.

`npm test` (full suite, Node v25.8.1, 726 s): exit 1.

```
 Test Files  4 failed | 1313 passed | 20 skipped (1337)
      Tests  8 failed | 28746 passed | 313 skipped (29067)
```

**This is NOT a clean full-suite pass.** The 8 failures are in 4 files; none is in a file this plan touched or imports through the lint toolchain. They were isolated and re-run:

| File | Failures | Cause | Re-run |
|------|----------|-------|--------|
| `src/lib/factsheet/compute.conventions.test.ts` | 2 (fixtures B and C, inline snapshots) | last-digit float difference, e.g. `skew` expected `-0.11360716852722537`, received `-0.11360716852722538`. `compute.ts` imports only in-repo modules, so no npm dependency (and no lockfile change) can reach it; the likely cause is Node v25.8.1 floating-point against a snapshot written on CI's Node 22. | Fails deterministically alone (2 failed). NOT re-measured at PHASE_BASE, so "pre-existing" is an inference, not a measurement. |
| `src/__tests__/test-restore-workflow-wiring.test.ts` | 2 | `Test timed out in 5000ms`-class (executed subprocess arms took 5.7 to 7 s) | passes with `--testTimeout=120000` |
| `src/lib/return-stats.single-source.test.ts` | 3 | same, 5 to 6 s subprocess arms | passes with `--testTimeout=120000` |
| `src/__tests__/contracts/analytics-deploy-tree-compare.contract.test.ts` | 1 | same, 7.9 s | passes with `--testTimeout=120000` |

With the longer timeout, the three timeout files pass together: `Test Files 3 passed (3)`, `Tests 189 passed (189)`. So 6 of the 8 failures are slow subprocess spawns on this machine against the default 5 s timeout, and 2 are the float-digit snapshot failures. The three plan-specified guard files (`check-banned-packages`, `critical-regressions`, `contracts-registry`) passed 282/282 on the bumped tree. A CI run on Node 22 is the check that settles the two snapshot failures.

## Deviations from Plan

**1. [Lockfile scope, needs an orchestrator decision]** The dispatch required the `package-lock.json` diff to show only the eslint-config-next bump and its transitive dependencies. Commit `a1086da90` also carries, beyond the 26 packages RESEARCH Pitfall 5 predicted: 14 deleted optional-peer entries (nested under `puppeteer-core`, a production dependency, and they had been physically installed), 59 `dev` flag edits and the root `version` re-sync. A control run with the old `package.json` reproduces all three with no bump, so they come from npm 11.11 normalising the lockfile, not from the bump. The commit was not amended. Options for the orchestrator: accept as is (the three effects are deletions or flag edits, nothing is added), or regenerate the lockfile on the CI toolchain (Node 22) at ship time, which the Ship note already requires after a re-pick.
- **Found during:** Task 2, step 3 (`git diff --stat package-lock.json`).
- **Files:** package-lock.json. **Commit:** `a1086da90`.

**2. [Procedure] Task 1 checkpoint not returned.** Task 1 is `blocking-human`. It was not returned as a checkpoint because the founder's 2026-12-07 ruling (quoted above from CONTEXT.md) already answered it and the dispatch said to continue; the evidence it asks for is recorded above. The ruling is a coordinator-recorded relay.

**3. [Procedure] Two-step `package.json` check** replaced by reading the one-hunk diff (see Task 2).

No auto-fix rules 1 to 3 fired: no code was changed apart from `package.json`, `package-lock.json` and `TODOS.md`.

## Known Stubs

None. No code was created or modified apart from `package.json`, `package-lock.json` and `TODOS.md`.

## Threat Flags

None. No new network endpoint, auth path, file access or schema change.

## Ship notes for the orchestrator

- PR-B (285-02/03, ratelimit) and this PR-C both change `package.json` and `package-lock.json`. Whichever merges second is re-picked from `origin/main` and its lockfile is REGENERATED there, never textually merged. For PR-C: `npm install --save-exact eslint-config-next@16.5.0`, `npm ci`, `npx eslint --no-cache src/`, `npm run lint`.
- The lockfile will also carry the root `version` re-sync, the 14-entry optional-peer pruning and the 59 flag edits described above whenever it is regenerated with npm 11.11; re-check the diff after the re-pick. `npm ci` was proven only on Node 25.8.1 / npm 11.11; CI uses Node 22.
- The CHANGELOG entry must name `[DEPS-REACT-HOOKS-7.1-LINT]` as closed and must not quote any credential-shaped literal.
- Parallel phases keep merging code linted under the old plugin, so re-run `npx eslint --no-cache src/` after every re-pick.

## Self-Check: PASSED

- Commits `a1086da90` and `b4e6da81d` are ancestors of HEAD (`git merge-base --is-ancestor`).
- `"eslint-config-next": "16.5.0"` is in `package.json` at HEAD; the working tree was clean after the last PROOF-01 restore.
- `npx tsx scripts/check-planning-hygiene.ts`: rules 1, 6 and 7 OK on the final SUMMARY text.
- Not passed, stated plainly: the full `npm test` run was not green (8 failures in 4 files, see the Phase gate section). The package and lint acceptance criteria all hold; the suite gap needs a CI run on Node 22 to close.
