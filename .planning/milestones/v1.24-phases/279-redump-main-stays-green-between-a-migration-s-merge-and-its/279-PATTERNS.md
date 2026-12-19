# Phase 279: REDUMP - Pattern Map

**Mapped:** 2026-12-09
**Files analyzed:** 6 modified (0 created), plus 2 vitest files that pin output shape and must stay valid
**Analogs found:** 6 / 6 (every file is its own best analog: each change extends an existing seam in the same file, so the "analog" is the in-file symbol to copy)

All paths below were verified tracked with `git ls-files`. Cite by symbol; line numbers drift (plan-anchor-verify re-resolves them). Line numbers given are today's, for orientation only.

## File Classification

| Modified file | Role | Data flow | Closest analog (in-file symbol, or sibling) | Match quality |
|---|---|---|---|---|
| `scripts/baseline-content-drift-check.mjs` | CI gate script (classifier + self-test) | transform (text in, verdict out) | its own `checkContentDrift` `!pinned` branch; `selfTest` arm layout; sibling `scripts/check-baseline-currency.mjs` for `EXPECTED_ASSERTIONS` | exact |
| `scripts/check-baseline-currency.mjs` | CI gate script (marker reader) | transform | its own `judgeReplaySet` (marker half) + `parseMarker`; `EXPECTED_ASSERTIONS = 49` | exact |
| `scripts/baseline-redump.mjs` (`judgeDriftLine`, `driftOut`, 3 pinned detail strings) | judge + self-test fixture | transform | `judgeDriftLine` itself, `judgeCurrencyLine` | exact |
| `scripts/baseline-redump.mjs` (`compose`, `judgeStagedSet`, composers: OPSA-03) | writer / git commit builder | file-I/O + request-response | `compose` full re-dump path; `judgeStagedSet`/`STAGED_PATHS`; `composeChangelogEntry`/`composeRegeneratedSection`/`composeCommitTitle` | exact |
| `scripts/baseline-redump.mjs` (`composeAndPush`: OPSA-04) | push orchestrator | event-driven (retry loop over a remote) | `composeAndPush` loop; 4f `racingPush`/`refusingPush`/`pushRun` harness | exact |
| `src/__tests__/baseline-content-drift-allowlist.test.ts`, `src/__tests__/baseline-redump-wiring.test.ts` | vitest pins | test | existing arms (read-only constraints, not edited unless a pin breaks) | constraint |

Wave/ownership note from CONTEXT: only one plan may edit `scripts/baseline-redump.mjs` at a time. `judgeDriftLine`/`driftOut` (LEFT-03 consumer), `compose` marker-only (OPSA-03) and `composeAndPush` (OPSA-04) all live there, and all three move the same `EXPECTED_ASSERTIONS` (201 today).

---

## Pattern Assignments

### `scripts/baseline-content-drift-check.mjs` (CI gate, transform) - LEFT-03

**Analog:** its own `checkContentDrift` / `selfTest`.

**Imports pattern** (top of file, Node built-ins and one sibling only; `sql-gate-lint` has no `npm ci`):
```js
import { readFileSync, readdirSync, existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { diffFunctionBodies } from "./sql-body-normalize.mjs";
```
New imports allowed: `createHash` from `node:crypto`; `extractFunctionDefs` from `./sql-body-normalize.mjs` (exported); the new marker function from `./check-baseline-currency.mjs` (import-safe, ends in `invokedDirectly()` guard; imports only built-ins). No second parser (CONTEXT).

**Core insertion point** - `checkContentDrift`, the `!pinned` branch. Classify only here, so an allowlisted function can never reach the verdict (fail closed by construction; an uncarried redefinition of an allowlisted function falls into the existing `allowlist-hash-moved` path):
```js
const pinned = byIdentity.get(identity(r));
if (!pinned) {
  findings.push({
    kind: "content-drift",
    file: fileFor(r),
    line: 0,
    message: `${describeRow(r)} — the committed ${SNAPSHOT_FILE} disagrees with the migration chain ` + ...
  });
  continue;
}
```
Target shape (from RESEARCH Code Examples): inside `if (!pinned)`, before the `findings.push`, `if ((r.status === "DRIFT" || r.status === "SNAPSHOT_MISSING") && src !== undefined && carried.ok && !carried.set.has(src)) { awaiting.push({ name, nargs, status, source }); continue; }`. SNAPSHOT_ONLY and UNCOMPARABLE never enter. A missing source (no header) stays a finding.

**Injectable inputs pattern** - `checkContentDrift({ snapshotSql, chainSql, allowlist = CONTENT_DRIFT_ALLOWLIST, chainIndex = new Map() })` already takes `chainIndex` as an injectable Map for the self-test. Copy that shape for two new injectables (`chainSources` Map keyed `"<name>/<nargs>"`, and `carried` = `{ ok:true, set }` or `{ ok:false, reason }`) so self-test arms need no temp dir. `checkRepo(opts)` already takes `snapshotFile`, `chainDir`, `allowlist`, `comparedFloor`; add `markerFile` the same way (default `join(REPO_ROOT, "supabase/schema/baseline-carried-migrations.txt")`).

**Lazy marker (Open Question 1 recommendation):** load and bind-check the marker only when a non-allowlisted DRIFT or SNAPSHOT_MISSING row needs classifying. Reason: three existing vitest arms in `src/__tests__/baseline-content-drift-allowlist.test.ts` (`checkRepo({ snapshotFile, chainDir, allowlist: [], comparedFloor: 0 })` etc., around lines 308, 332, 423) use synthetic corpora with no marker and no headers, and one asserts `measureFails` has length 1.

**Per-definition source map** - extend `buildChainSql(absDir)` (returns `{ sql, files, index }`; `index` maps `n.slice(0,-4)` to `${CHAIN_DIR}/${n}`). Add a `sources` Map: split each file text with `text.split(/^-- source migration: (.+)$/m)`, run `extractFunctionDefs` on each segment, record `${def.name}/${def.nargs}` to the header basename; record nothing when a segment does not yield exactly one definition. Header format, from `supabase/schema/functions/sanitize_user.sql`: `-- source migration: 20261201150000_sanitize_user_finite_ban.sql` (writer: `scripts/dump-sql-functions.ts` `emitFiles`).

**Result shape / output** - `summarize({ rows, counts, findings, measureFails, allowlist, ok })` must also return `awaiting: []` by default so every early return and `report()` stay valid. `ok` stays `findings.length === 0 && measureFails.length === 0` (awaiting never reds). Existing `report()` output lines, to which the awaiting lines are ADDED (plain `console.log`, never `::error`, no `file=`):
```js
console.log(`baseline-content-drift: findings ${result.findings.length}`);
console.log(`baseline-content-drift: ${SCOPE_SENTENCE}`);
```
Add one count line `baseline-content-drift: awaiting-redump N` (exactly one, matches `/^baseline-content-drift: awaiting-redump (\d+)$/`) and per-function lines with a DIFFERENT prefix, e.g. `baseline-content-drift: awaiting <name>/<nargs> — <status>, source migration <basename> is not carried by the dump yet`. `counts` stays a raw status census (document that awaiting is a disposition of some DRIFT/SNAPSHOT_MISSING rows). Do NOT add a `FINDING_KINDS` id: `src/__tests__/baseline-content-drift-allowlist.test.ts` test `pins the finding-kind id set EXACTLY` pins four.

**MEASURE_FAIL pattern** (copy the exact shape; no `file=` so it never inflates a findings count):
```js
measureFails.push({
  reason: `${r.name}/${r.nargs}: no dollar-quoted body on the ${r.side} side, so the two bodies were NOT compared. ...`,
});
// report():
console.error(`::error::MEASURE_FAIL — ${mf.reason}`);
```
For the marker: push one `measureFails` entry naming the shared reader's defect kind (`marker-unreadable`, `marker-sha-absent`, `marker-sha-mismatch`, ...) and keep the underlying rows as findings.

**Header/prose obligations (CONTEXT):** state in the file header (a) the masked-drift argument (compose runs this same gate and must print `findings 0` against its own marker; marker is sha-bound to the dump; so only a not-yet-carried migration can disagree), (b) the named limit: a re-dump that never lands is still red in `Supabase Migrate` (`apply-test`/`apply`/`redump-dump`/`redump-push`), the gate does not time-bound the window, (c) the marker-edit tampering limit from RESEARCH Security Domain, (d) verified against the six red merge shas from the CONTEXT attribution table. The existing header sections to extend are "EVERY STATUS IS DISPOSITIONED. NONE IS SILENTLY IGNORED" and the final `::error::baseline-content-drift FAILED` message in `report`.

**Self-test arm pattern** - `selfTest()` builds `checks` with `assert(cond, msg)`, a `fn(name, body, args)` fixture builder, a `measure(snapshotSql, chainSql, name)` helper, and an `ROW_TEMPLATE` for allowlist rows. Copy:
```js
const checks = [];
const assert = (cond, msg) => checks.push({ cond: Boolean(cond), msg });
const run = (snapshotSql, chainSql, allowlist) => checkContentDrift({ snapshotSql, chainSql, allowlist });
const kinds = (res) => res.findings.map((f) => f.kind);
// arm layout: a braced block per behaviour, e.g.
{
  const res = run(snapA, chainA, []);
  assert(!res.ok, "DRIFT: an unallowlisted drifting body must FAIL");
  assert(kinds(res).join() === "content-drift", "DRIFT: fires exactly `content-drift`");
}
```
Arms to add (CONTEXT minimum + RESEARCH): uncarried SNAPSHOT_MISSING goes green with `awaiting-redump` 1 and findings 0; uncarried DRIFT goes green; carried DRIFT stays red; one carried DRIFT beside one uncarried DRIFT is red naming only the carried one; uncarried redefinition of an allowlisted function is `allowlist-hash-moved`; marker bound to another sha is MEASURE_FAIL (needs a finding present because lazy); absent marker is MEASURE_FAIL; function with no header stays a finding; SNAPSHOT_ONLY with an uncarried source stays a finding; output carries no body text (same shape as the existing arm 9, which checks `!emitted.includes("PERFORM")`).

**Declared assertion count (new here; copy from the siblings).** Today `selfTest` ends with only a print (`${checks.length} assertions across ...`); nothing enforces 41. Copy the sibling enforcement text from `scripts/check-baseline-currency.mjs`:
```js
export const EXPECTED_ASSERTIONS = 49;
...
if (asserted !== EXPECTED_ASSERTIONS) {
  console.error(
    `=== SELF-TEST FAILED: ${asserted} assertion(s) ran, but this self-test declares ` +
      `${EXPECTED_ASSERTIONS}. An arm was deleted, skipped, or added without updating ` +
      `EXPECTED_ASSERTIONS. A shrinking self-test that still says PASSED is the defect. ===`,
  );
  return 1;
}
```
In the drift gate: `export const EXPECTED_ASSERTIONS = 41 + <new assert calls>`, checked against `checks.length`, failing with the same message. The OK sentence is not parsed by anything (classify-changed-paths `syntheticDriftLog` uses its own literal), so rewording it is safe. State the final number in the plan.

---

### `scripts/check-baseline-currency.mjs` (marker reader refactor) - LEFT-03

**Analog:** its own `judgeReplaySet` and `parseMarker`.

`parseMarker(text)` is NOT exported; `judgeReplaySet` is exported and the marker binding logic is inline in it. Do not call `judgeReplaySet` from the drift gate as-is: with a `migrations` listing it also emits `dump-ahead-of-checkout`, `replay-file-unreadable` and `replay-meta-command` (wrong blast radius for a drift gate).

**Core pattern to extract** (the marker half, from the `markerText === null` check through the duplicate loop), copy verbatim into one new exported pure function, e.g. `judgeCarriedMarker({ markerText, baselineSha, markerLabel, baselineLabel })` returning `{ carried, markerSha, defects }`, and have `judgeReplaySet` call it (preserve defect order: `refdata-allowlist-unreadable` and `migrations-dir-unreadable` are pushed first, then the spread marker defects):
```js
if (markerText === null || markerText === undefined) {
  push("marker-unreadable", `${markerLabel} could not be read. ...`);
  return { carried: [], replay: [], markerSha: "ABSENT", defects };
}
const parsed = parseMarker(markerText);
let markerSha = "ABSENT";
if (parsed.shas.length === 0 || !parsed.shas[0]) {
  push("marker-sha-absent", `${markerLabel} has no \`baseline-sha256: <hex>\` line, so nothing binds its list to the dump.`);
} else if (parsed.shas[0] !== String(baselineSha ?? "")) {
  markerSha = "MISMATCH";
  push("marker-sha-mismatch", `${markerLabel} is bound to baseline sha256 ${parsed.shas[0].slice(0, 12)}… but ${baselineLabel} hashes to ...`);
} else {
  markerSha = "match";
}
```
Plus the `marker-malformed-entry` (second sha line, bad line), `marker-empty`, `marker-duplicate-entry` pushes. Constants it uses: `SHA_LINE_RE = /^baseline-sha256:[ \t]*(\S*)[ \t]*$/` and `MIGRATION_BASENAME_RE = /^[0-9]+_[a-z0-9_]+\.sql$/`.

**Sha of the dump** - same as `sha256OrNull`: `createHash("sha256").update(readFileSync(path)).digest("hex")` over raw bytes. The drift gate currently reads the snapshot with `readFileSync(snapPath, "utf8")`; read once as a Buffer and hash the Buffer.

**Proof that the refactor is behaviour-neutral:** the 14 replay-set self-test sections (R3 to R7 cover unreadable, sha-absent, sha-mismatch, empty, malformed, duplicate) and `EXPECTED_ASSERTIONS = 49`, enforced by:
```js
if (asserted !== EXPECTED_ASSERTIONS) { ... return 1; }
```
Keep 49 unless a new arm is added; if one is, bump in the same change. Minimal fallback (RESEARCH): only `export parseMarker` and re-implement the 5-line sha comparison in the drift gate (weaker: duplicates the binding rule).

---

### `scripts/baseline-redump.mjs`: `judgeDriftLine` and `driftOut` (judge + fixture) - LEFT-03 consumer

**Analog:** `judgeDriftLine` itself and its sibling `judgeCurrencyLine` ("exactly 1 line" measure_fail rule).

**Core pattern (today):**
```js
export const DRIFT_FINDINGS_RE = /^baseline-content-drift: findings (\d+)$/;

export function judgeDriftLine(stdout) {
  const hits = String(stdout).split(/\r?\n/).filter((l) => DRIFT_FINDINGS_RE.test(l));
  if (hits.length !== 1) {
    return { verdict: "measure_fail", line: null,
      detail: `the content-drift gate printed ${hits.length} line(s) matching ${DRIFT_FINDINGS_RE}; exactly 1 is required` };
  }
  const [line] = hits;
  const n = Number(DRIFT_FINDINGS_RE.exec(line)[1]);
  if (n !== 0) {
    return { verdict: "refuse", line,
      detail: `the content-drift gate reports ${n} finding(s). Likely cause: main holds a migration that has not applied to PROD yet; ` +
        "the queued apply run will produce the right dump" };
  }
  return { verdict: "pass", line, detail: "" };
}
```
Change (RESEARCH recommendation): after `findings 0`, also require exactly one line matching a new `DRIFT_AWAITING_RE = /^baseline-content-drift: awaiting-redump (\d+)$/`; `measure_fail` when absent or repeated ("a gate that printed nothing is not a green gate"). Per-function awaiting lines carry a different prefix so the count regex stays unambiguous. Rewrite the refusal `detail` (after this phase `findings N > 0` means real drift, no longer "a migration has not applied yet"). `compose` captures lines by prefix via `captureLine(driftOut, "baseline-content-drift: functions compared", "the content-drift gate")`, which an awaiting line does not collide with. The awaiting line must NOT be copied into the CHANGELOG entry or BASELINE.md section.

**Fixture to update (one place, ~20 arms use it):**
```js
const driftOut = (findingsLines) =>
  [
    "baseline-content-drift: chain files 121 (supabase/schema/functions/*.sql, sorted)",
    "baseline-content-drift: functions compared 123 — MATCH 120, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0",
    "baseline-content-drift: allowlisted rows 3 — fixture_a/1, fixture_b/0, fixture_c/0",
    ...findingsLines,
    "baseline-content-drift: SCOPE — ... its findings count says nothing about tables or policies",
    "",
  ].join("\n");
const FINDINGS_0 = "baseline-content-drift: findings 0";
```
Add the awaiting count line to the default shape (and update the "FIVE `baseline-content-drift:` lines" comment on `DRIFT_FINDINGS_RE` and on the `driftOut` helper). `fakeRunner` returns `driftOut([FINDINGS_0])` for the drift gate call; `recordingRunner({ findingsOnDriftCall })` returns `driftOut(["baseline-content-drift: findings 2"])`.

**Three pinned detail strings that must change in ONE edit** (all contain `main holds a migration that has not applied to PROD yet; the queued apply run will produce the right dump`): the `judgeDriftLine` arm (`d2`), the 4a `driftRed` arm (`composeIn(... runnerWith({ drift: ... "findings 2" }))`), and the 4f `migMerge` arm.

**Existing arm layout to copy** (`jg` wraps the call so a throw is a failed arm):
```js
const dg = jg(() => judgeDriftLine(driftOut([FINDINGS_0])));
ok(dg?.verdict === "pass" && dg.line === FINDINGS_0, "judgeDriftLine passes the REAL five-line shape on its 'findings 0' line only ...");
ok(jg(() => judgeDriftLine(driftOut([])))?.verdict === "measure_fail", "judgeDriftLine: no findings line ... is MEASURE_FAIL, never a pass");
```
New arms: passes `findings 0` + awaiting N; MEASURE_FAIL when the awaiting line is absent or repeated; refuses `findings N>0` even when awaiting lines exist. Pin the "compose lands the re-dump for migration A while migration B is merged but not yet applied" behaviour change in a `composeAndPush`/`judgeDriftLine` arm (a runner returning `driftOut` with `awaiting-redump 1` and `findings 0` must commit).

---

### `scripts/baseline-redump.mjs`: `compose` marker-only branch, `judgeStagedSet`, composers - OPSA-03

**Analog:** `compose` full path; `STAGED_PATHS`/`judgeStagedSet`; `composeChangelogEntry`, `composeRegeneratedSection`, `composeCommitTitle`/`composeCommitMessage`.

**Why it fails today** (`gateDump` computes `const changed = !(dumpSha === committedDumpSha && marker === committedMarker);`; a DML-only migration moves the marker only, so `changed = true` and `redump-push` runs). In `compose`:
```js
if (oldSha === measured.dump_sha256 && oldMarker === newMarker) {
  console.log("::notice::baseline-redump: the gated pair is byte-identical ... — nothing to commit");
  emit("committed", "false");
  return { committed: false, staged: [], measured };
}
...
git(repoRoot, ["add", "--", ...STAGED_PATHS]);
const staged = git(repoRoot, ["diff", "--cached", "--name-only"]).split("\n").filter(Boolean).sort();
const stagedDefects = judgeStagedSet(staged);
if (stagedDefects.length > 0) refuseWriterDefects(stagedDefects, "nothing was committed");
```
`baseline.sql` has no diff, so it is absent from `staged`, and `judgeStagedSet` returns `staged-missing` -> throw.

**Marker-only detection (RESEARCH):** right after the no-op guard, `const markerOnly = oldSha === measured.dump_sha256;` (markers differ by construction there). In that branch do not `writeFileSync` the dump; write the marker; run the same gates and the same VERSION/package.json/CHANGELOG writers with marker-only composers; return a `markerOnly` flag from `compose` so an arm can assert it.

**Staged-set variant** - copy `STAGED_PATHS` (six, sorted) and give `judgeStagedSet` an optional second parameter that defaults to `STAGED_PATHS`, so every existing six-path arm (`judgeStagedSet([...STAGED_PATHS])`, the 4a/4a2/4e/4f `STAGED_PATHS.join(",")` assertions) is untouched:
```js
export const STAGED_PATHS = ["CHANGELOG.md","VERSION","package.json","supabase/schema/BASELINE.md","supabase/schema/baseline-carried-migrations.txt","supabase/schema/baseline.sql"];
export function judgeStagedSet(paths) {            // add: , expected = STAGED_PATHS
  const defects = []; const seen = new Set();
  for (const p of paths) { if (seen.has(p)) defects.push({ kind: "staged-duplicate", ... }); seen.add(p); }
  for (const p of seen) if (!STAGED_PATHS.includes(p)) defects.push({ kind: "staged-extra", detail: `'${showPath(p)}' is staged but is not one of the six paths` });
  for (const p of STAGED_PATHS) if (!seen.has(p)) defects.push({ kind: "staged-missing", detail: `'${p}' is one of the six paths but is not staged` });
  return defects;
}
```
Add `STAGED_PATHS_MARKER_ONLY` (the six minus `supabase/schema/baseline.sql`); in marker-only a staged `baseline.sql` is `staged-extra`. The `git add -- ...STAGED_PATHS` call and the `compose`-side "dirty" check (`git status --porcelain -- ...STAGED_PATHS`) must use the matching list. Update the detail wording ("one of the six paths") only where an arm does not pin it.

**Composers to copy for the marker-only text** (title must never say "baseline re-dump"; heading must still start `### Regenerated ` because `rewriteBaselineMd` requires it - see RESEARCH Open Question 2):
```js
export function composeCommitTitle(m) {
  return `chore(release): v${m.newVersion} — baseline re-dump after the PROD apply of ${short(m.merge)}`;
}
// CHANGELOG heading in composeChangelogEntry:
`## [${m.newVersion}] - ${m.date} — BASELINE: automated re-dump after the PROD apply of ${short(m.merge)}`,
// section heading in composeRegeneratedSection:
`### Regenerated ${m.date} — automated re-dump after Supabase Migrate run ${m.runId}`,
```
Marker-only variants say "carried-migrations marker advanced for a data-only migration, dump byte-equal". Keep sha text in prefix form (`short(sha)…`), never a second full 64-hex row (check-baseline-staleness ambiguity). Do not call `rewriteBaselineMd` with capture rows in marker-only (it would move `Taken`/`Shape`); either write only the new section or take the four-path variant without BASELINE.md (RESEARCH Open Question 2; plan must say which).

**Skip-token and version-mirror reuse (unchanged):**
```js
const tokenHits = [["the commit message", message], ["the CHANGELOG entry", entry], ["the Regenerated section", section]]
  .flatMap(([where, text]) => judgeSkipTokens(text).map((cls) => `${where} carries skip-token class ${cls} of 6`));
if (tokenHits.length > 0) { ... throw new Error(`refusing to commit: ${tokenHits.join("; ")}; nothing was committed`); }
const vd = judgeVersionBump({ baseVersion: oldVersion, headVersion: newVersion, packageVersion: JSON.parse(pkg.text).version, changelog: cl.text });
```
Reuse `nextVersion`, `bumpPackageJson`, `insertChangelogEntry`. Verdict line: print a named line analogous to `baseline-redump compose: VERSION a -> b sha256=... newly-carried=N staged=M`, e.g. `baseline-redump compose: marker-only (dump byte-equal) VERSION a -> b newly-carried=N staged=M`, plus a `::notice::`; keep `emit("committed", "true")`.

**Arm fixture (4f harness reuse, RESEARCH Q5):** `artVariant(name, { dump, measuredPatch })` copies `art2`'s three files and patches `measured.json`:
```js
const artVariant = (name, { dump, measuredPatch } = {}) => {
  const p = join(dir, name); mkdirSync(p, { recursive: true });
  for (const f of ["baseline.sql", "baseline-carried-migrations.txt", "measured.json"]) writeFileSync(join(p, f), readFileSync(join(dir, "art2", f)));
  const mm = JSON.parse(readFileSync(join(p, "measured.json"), "utf8"));
  if (dump) { writeFileSync(join(p, "baseline.sql"), dump); mm.dump_sha256 = sha256(dump); mm.dump_bytes = dump.length; }
  writeFileSync(join(p, "measured.json"), JSON.stringify({ ...mm, ...(measuredPatch ?? {}) }, null, 2) + "\n");
  return p;
};
```
Build the marker-only in-dir: `baseline.sql` = the clone's committed bytes (`git show HEAD:supabase/schema/baseline.sql`), marker = `buildMarker({ headerLines: markerHeaderLines(committedMarker), sha: <same sha>, basenames: [...committed, "20260104000000_dml_only.sql"] })` (strict basename regex is 14 digits; the file need not exist), `measured.json` patched with `dump_sha256`, `dump_bytes`, `marker_sha256` (sha256 of the marker text), `carried_count`, `merge` = the clone's HEAD. Run through `pushOrigin()` + `pushRun(o, { inDir })` (the `pushRun` helper hardcodes `inDir: join(dir, "art2")`; pass `inDir` through `extra`, which is spread last). Assert: `res.pushed === true`, attempts 1, bare tip equals clone HEAD, `git diff --name-only` equals the marker-only set (no `baseline.sql`), VERSION equals package.json's, log carries the marker-only verdict, `outputs` is `committed=true,pushed=true`. RED on today's code: `compose` throws `staged-missing`. Also add `judgeStagedSet` marker-only arms next to the existing ones (lines near `judgeStagedSet passes exactly STAGED_PATHS, in any order`) and a skip-token/wording arm for the marker-only text.

---

### `scripts/baseline-redump.mjs`: `composeAndPush` landed-push check - OPSA-04

**Analog:** `composeAndPush` loop + 4f harness.

**Core pattern (today), where to insert:**
```js
const { status } = push({ repoRoot, token });
if (status === 0) {
  console.log(`baseline-redump push: ${short(git(repoRoot, ["rev-parse", "HEAD"]).trim())} pushed to main on attempt ${attempt} of ${MAX_PUSH_ATTEMPTS}`);
  emit("committed", "true");
  emit("pushed", "true");
  return { pushed: true, attempts: attempt };
}
const fresh = fetchMain({ repoRoot, remote });
// INSERT HERE: const head = git(repoRoot, ["rev-parse", "HEAD"]).trim();
//   if (fresh === head) { console.log(`baseline-redump push: ${short(head)} pushed to main on attempt ${attempt} of ${MAX_PUSH_ATTEMPTS} (the push exited ${status} but origin/main's tip is this run's own commit)`);
//     emit("committed", "true"); emit("pushed", "true"); return { pushed: true, attempts: attempt }; }
if (fresh === base) { throw new Error(`the push to main was refused although origin/main did not move from ${short(base)}: not a race ...`); }
```
Trace that proves the bug: attempt 1 landed-but-non-zero -> `fresh !== base`, logs "refused because main moved", `reset --hard fresh` (no-op); attempt 2 composes `committed=false` -> `pushed=false, attempts 2` (reports nothing pushed); with two prior real races, attempt 3 throws "refused 3 time(s) and main moved each time".

**Wiring-test constraint (`src/__tests__/baseline-redump-wiring.test.ts`, `scriptPushOffenders`):** the production region (text before the line starting `// ── self-test` plus text from `// ── CLI` on) must contain exactly one quoted push literal (inside `PUSH_ARGV`) and exactly one spread of the argv constant. In production code AND comments never write the word push inside single quotes, double quotes or backticks, and never spread `PUSH_ARGV` again. The fix uses only `git rev-parse HEAD` and the existing `fetchMain` seam. The self-test region is exempt, so the arm's seam may call `pushToMain` freely.

**4f arm pattern to copy** (seam that really pushes, then lies about the status):
```js
const racingPush = (bare, kinds) => {
  const f = ({ repoRoot, token }) => { const i = f.calls; f.calls += 1; f.tokens.push(token);
    if (kinds[i] !== undefined) { raceCommit(bare, kinds[i]); f.raceTips.push(bareTip(bare)); }
    return pushToMain({ repoRoot, token }); };
  f.calls = 0; f.tokens = []; f.raceTips = []; return f;
};
const refusingPush = () => { const f = () => { f.calls += 1; return { status: 1 }; }; f.calls = 0; return f; };
const pushRun = (o, extra = {}) => { outputs.length = 0; let res = null;
  const cap = capture(() => { res = composeAndPush({ repoRoot: o.clone, inDir: join(dir, "art2"), runner: fakeRunner, emit, date: "2026-02-03", token: SENTINEL_TOKEN, ...extra }); });
  return { ...cap, res, outputs: [...outputs] }; };
```
New arm (exactly one new `ok()`): `const landed = pushOrigin(); const lp = (() => { const f = ({ repoRoot, token }) => { f.calls += 1; const r = pushToMain({ repoRoot, token }); return { status: r.status === 0 ? 1 : r.status }; }; f.calls = 0; return f; })(); const landedRun = pushRun(landed, { push: lp });` then one `ok(landedRun.threw === null && landedRun.res?.pushed === true && landedRun.res.attempts === 1 && lp.calls === 1 && bareTip(landed.bare) === g(["rev-parse","HEAD"],{cwd: landed.clone}).trim() && landedRun.outputs.join(",") === "committed=true,pushed=true" && <log names the non-zero exit>, "...")`. RED today: `pushed === false`, attempts 2. Place it in 4f before the `fetchMainTip refuses a remote that is an option string` arm (or after `still`). The sentence "grows by exactly one" applies to this arm alone; the plan states the final total.

**Assertion count mechanics** (copy; `ok` increments `asserted`, enforced at the end):
```js
export const EXPECTED_ASSERTIONS = 201;
const ok = (cond, msg) => { asserted += 1; console.log(`  ${cond ? "ok  " : "FAIL"} — ${msg}`); if (!cond) pass = false; return cond; };
...
const expected = EXPECTED_ASSERTIONS + (withGitleaks ? EXPECTED_GITLEAKS_ASSERTIONS : 0);
if (asserted !== expected) { ... return 1; }
```
Final value = 201 + 1 (OPSA-04) + LEFT-03 `judgeDriftLine`/awaiting arms + OPSA-03 arms (marker-only compose, `judgeStagedSet` marker-only arms, wording/skip-token arm). Each plan states its number; the SUMMARY records the measured one. Self-test runs about 10.6 s and the wiring test spawns it with a 110000 ms timeout, so reuse `pushOrigin()` fixtures rather than new heavy clones.

---

## Shared Patterns

### Declared assertion count (self-test cannot shrink silently)
**Source:** `scripts/check-baseline-currency.mjs` (`EXPECTED_ASSERTIONS = 49`, end of `selfTest`) and `scripts/baseline-redump.mjs` (`EXPECTED_ASSERTIONS = 201`).
**Apply to:** every new arm in all three scripts; the drift gate gains its first such constant.
Failure text to copy verbatim: `An arm was deleted, skipped, or added without updating EXPECTED_ASSERTIONS. A shrinking self-test that still says PASSED is the defect.`

### MEASURE_FAIL vs finding
**Source:** `baseline-content-drift-check.mjs` `report()`.
**Apply to:** marker absent/unreadable/sha-mismatch (MEASURE_FAIL, `::error::MEASURE_FAIL — ...`, no `file=`); real drift (`::error file=...,line=0::<kind> — ...`). Awaiting lines are plain stdout only. `classify-changed-paths.mjs` `parseBaselineDriftLog` reads only `##[error]` lines plus the `findings N` line (`TOLERATED_ROW_RE = /^##\[error\]content-drift — (DRIFT|SNAPSHOT_MISSING) (\S*)(?: |$)/`), so a mixed red (real finding plus awaiting) must still parse: `findings N` excludes awaiting rows. `tolerateBaselineDrift` stays unchanged.

### Output carries names, counts and hashes only (public repo)
**Source:** `baseline-content-drift-check.mjs` header "OUTPUT CONTRACT: NEVER BODY TEXT" and self-test arm 9. Apply to every new awaiting line, MEASURE_FAIL reason and arm fixture (no home paths, PROD ids, credential-shaped literals).

### Skip-token fence and no quoted push literal
**Source:** `judgeSkipTokens` (tokens assembled from fragments, so the file spells none) and `baseline-redump-wiring.test.ts`. Apply to all new composer text (title, CHANGELOG entry, section) and all production-region prose in `baseline-redump.mjs`.

### Neuter / RED / restore proof (PROOF-01 V-2)
**Source:** RESEARCH `### PROOF-01 (V-2)` table. Apply to every gate this phase relies on: write the arm first and run on unmodified code for RED; after the fix, `cp` the file to a scratch backup, apply a one-edit neuter, run the named command and paste the RED line, `cp` back, `cmp` (no output), re-run for GREEN. Never `git checkout`/`restore`/`stash` on uncommitted work.

### Vitest pins to re-verify after the change (not edited unless a pin breaks)
- `src/__tests__/baseline-content-drift-allowlist.test.ts`: `FINDING_KINDS` exact four, allowlist size 3, `COMPARED_FLOOR` equals the real corpus count (150), and the synthetic-corpus `checkRepo` arms (no marker, no headers) that force the lazy-marker design.
- `src/__tests__/baseline-redump-wiring.test.ts`: push-literal rules, one `PUSH_ARGV` spread, `--self-test` spawn with OK-line regex that does not pin the count.
- `src/__tests__/lint-migration-role-switch.test.ts`, `src/__tests__/contracts/ci-docs-path-filter.contract.test.ts`, `src/__tests__/local-stack-lane-wiring.test.ts`, `src/__tests__/baseline-wiring-claim.test.ts`: pin `ci.yml` run lines and comments; unchanged because no workflow is edited.

## No Analog Found

None. Every change extends an existing symbol. Two items are new mechanism with sibling precedent rather than an in-file analog:

| Item | Role | Data flow | Precedent |
|---|---|---|---|
| `EXPECTED_ASSERTIONS` in `baseline-content-drift-check.mjs` | self-test enforcement | transform | `check-baseline-currency.mjs` and `baseline-redump.mjs` (copy text above) |
| `judgeCarriedMarker` (shared marker function) | reader | transform | extracted from `judgeReplaySet`; behaviour-neutral, proven by the 49 existing assertions |

## Metadata

**Analog search scope:** `scripts/baseline-content-drift-check.mjs`, `scripts/check-baseline-currency.mjs`, `scripts/baseline-redump.mjs`, `scripts/sql-body-normalize.mjs` (grep), `supabase/schema/functions/*.sql` headers, `supabase/schema/baseline-carried-migrations.txt` (header), `src/__tests__/baseline-content-drift-allowlist.test.ts` (grep). All verified git-tracked (`git ls-files`); no gitignored mirror paths.
**Files scanned:** 3 scripts in full or by targeted ranges, 2 vitest files by grep, CONTEXT and RESEARCH read in full.
**Pattern extraction date:** 2026-12-09
