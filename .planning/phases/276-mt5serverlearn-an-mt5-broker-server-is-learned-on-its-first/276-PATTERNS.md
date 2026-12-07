# Phase 276 (was 164.6.6.3.6): MT5SERVERLEARN - Pattern Map

**Mapped:** 2026-10-15
**Scope:** plan 01 only (the gate, D-14). No committed code.
**Files analyzed:** 3 / **Analogs found:** 3 / 3

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `164.6.6.3.6-GATE-PROTOCOL.md` (phase dir, new) | founder-run live-gate protocol | manual / read-only readings | `docs/runbooks/mt5-go-live.md` Step 2c (`### L1`, `### L3`, `### L6`, Readings A/B) and Step 2d (lines 743-801) | role-match (no prior phase kept a protocol FILE in its phase dir; all kept it in the runbook) |
| `164.6.6.3.6-CONTEXT.md` `## Live verification` (edit, line 175) | recorded readings | append-only log | `164.6.6.3-CONTEXT.md` lines 212-218 (stub form, already mirrored) and `164.6.6.1-CONTEXT.md` line 344 / `164.6.6-CONTEXT.md` line 406 (filled form) | exact |
| `TODOS.md` `MT5-UNKNOWN-BROKER-SERVER-HANG-01` (edit at close, entry at line 1669) | dated verdict line | append paragraph | same entry's own `**Status 2026-10-06 ...**` (line 1685) and `**2026-10-06 (plan 07, D-03 / D-14): ...**` (line 1687) | exact |

Tracked-source check: `docs/runbooks/mt5-go-live.md`, `TODOS.md` and every phase CONTEXT named are git-tracked.

## Pattern Assignments

### GATE-PROTOCOL.md (protocol, founder-run)

**No phase-dir protocol analog exists.** `ls` of 164.6.5, 164.6.6, 164.6.6.1 shows only PLAN/SUMMARY/CONTEXT/RESEARCH/VALIDATION/REVIEW files. Their live checks lived in the runbook (Step 2c) and the plans pointed at it. Copy the runbook FORMAT into the new file.

**Preamble (Step 2c, `docs/runbooks/mt5-go-live.md` 489-496), copy the two warning bullets, adapted:**
```
⛔ **Every check here is a FOUNDER act after deploy.** No agent touches either gateway,
Railway, a broker, Sentry or the database for these checks.
⛔ **Paste counts, kinds, yes/no and timings only.** Never an account number, a broker
server, a host or service name, a key id, a password or a user name. The results go into
`164.6.6-CONTEXT.md` as `## Live verification <date>`, one bullet per check.
```
Step 2d adds (line ~757): `⛔ **Placeholders only.** The repo is public. Write `<Broker>-Live`, `<job-gateway>` and `<validation-gateway>` ...`. This phase's file is TRACKED in a public repo, so the same rule binds it (MEMORY: no secrets, PROD ids, home paths).

**Structure per step (`### L1` 545-566):** heading `### Sx — <what> (<criterion>)`, numbered procedure, then `- **Pass:** ...` and `- **Fail:** ...` bullets, with a `- **Record:**` bullet when the output is a count (`### L3`, 572-584: "Counts only").

**Cancel-not-OK guard (L3 580-582), reuse for any dialog step:** "Never press OK, and never double-click an account. Either one logs the job terminal into that account."

**Quiet-window precondition (Step 2d 762-770), reuse for every step that holds a GUI:** `compute_jobs` filtered `status = running` shows zero rows in the PRODUCTION dashboard Table Editor (a read, marker query not required), AND the Railway logs show no MT5 lease activity in the last few minutes. "Never open the job terminal's GUI while a job may be mid-login."

**Open-dialog-and-describe pattern (Step 2d procedure 1, 772-776), the closest analog to M2/M4:** "search for the broker, select the server, and **stop before creating an account**. Record what the dialog shows, in words (found / not found / needs a further step)." Also tear-down + re-read (step 3: remove port-forward/domain, then take L6's reading) — S9/park step should cite L6 (`### L6`, 596-606).

**Reading B (Step 2c, 514-530)** is the existing read-only yes/no "which account is a terminal on" probe via `railway ssh`; cite it for the "L6 after / park" and control steps rather than re-inventing it. Takes no lease: run only with no validation in flight.

**Pass criterion wording to copy (Step 2d 790-797):** "stated so it cannot be over-read ... a yes/no reading. A refusal that changes from X to some other card is NOT a pass: record the new card's name and route it as a finding."

**Record line (Step 2d 799-801):** `"Step 2d: <claim>: yes/no", with the date, in <phase>-CONTEXT.md under ## Live verification. Paste yes/no, counts and kinds only.`

### CONTEXT.md `## Live verification` (edit)

Already stubbed at line 175 with M1..M4, Park + L6, Gate verdict as `_not yet taken_`. That is the 164.6.6.3 stub idiom (`164.6.6.3-CONTEXT.md` 212-218: `- **SC1 (open, human_needed, owner: founder):** ... Result: _not yet taken_.`). Fill by replacing `_not yet taken_` in place.

**Filled form to copy (`164.6.6-CONTEXT.md` 406-420; `164.6.6.1-CONTEXT.md` 344-355):**
```
## Live verification 2026-10-04

Plan 08 Task 2, run on PRODUCTION at head `a56bc3ca` (analytics `/health` reported it), ...
Times are UTC. Counts, kinds, yes/no and timings only. The founder worked the VNC console and
the wizard; the agent read the database, the logs and both terminals ...

- **L1 PASS.** Wizard validation at 10:37 UTC ... (4) A Reading A row ... 
- **L2 moved to Phase 164.6.6.1 (not run here).**
- **L7 PASS on the Navigator reading, with a measured outage.** ...
  **Routed to Phase 164.6.6.1 (founder, 2026-10-04):** ...
```
Conventions: dated H2 (`## Live verification <date>`) with a one-paragraph preamble naming head SHA and who did what; one bold-id bullet per check beginning `**Lx PASS.` / `FAIL` / `RECORDED` / `moved to ... (not run here)`; failures end with a `**Routed to Phase X (founder, date):**` sentence; UTC timestamps; state "No-intervening-validation: no" style caveats explicitly (164.6.6.1 line 362). Note this phase's heading is currently undated; add the date when filling, as the two analogs do.

### TODOS.md `MT5-UNKNOWN-BROKER-SERVER-HANG-01` (verdict at close)

Entry structure (1669-1687): `### ID — title (booked date, source)`, `**Why it is open.**`, `**Owner: ...**`, `**What closing it means.**`, then dated paragraphs appended in order. Verdict lines are bold-led and dated, appended after the last one (line 1687), never rewriting earlier text:
```
**Status 2026-10-06 (Phase 164.6.6.3 plan 07): code half shipped, entry stays human_needed.** ...
**2026-10-06 (plan 07, D-03 / D-14): the optional founder-led `servers.dat` / headless-resolution measurement was deferred, not run.** ... Its research input is `.planning/phases/164.6.6.3.6-.../164.6.6.3.6-BROKER-SERVERS.md`.
```
Same idiom elsewhere: `**Status 2026-10-06 (Phase 164.6.6.3 plan 03): human_needed, NOT closed.**` (line 6113). Copy: `**Status <date> (Phase 164.6.6.3.6 plan 01): gate <PASSED|FAILED|PARKED>.** <one-sentence reading, yes/no only> ... Evidence: 164.6.6.3.6-CONTEXT.md ## Live verification.` State "stays human_needed / NOT closed" explicitly unless the entry's closing condition (Step 2d investor-key `read_only` yes/no) is met. TODOS.md is a ledger: per project CLAUDE.md never list it in `drift_subjects`.

## Shared Patterns

- **Public-repo hygiene:** placeholders `<Broker>-Live`, `<job-gateway>`, `<validation-gateway>`, `<analytics-service>`; no real server names, hosts, ids, home paths. Source: Step 2c/2d preambles.
- **Founder-only acts:** no agent drives VNC, Railway, a broker or PROD for gate steps (the agent may read DB/logs/Reading B, per 164.6.6 preamble).
- **PROD reads:** dashboard Table Editor reads need no marker query; any WRITE does (project CLAUDE.md, MEMORY).
- **Teardown then L6 re-read** after any VNC session.

## No Analog Found

| Item | Reason |
|---|---|
| A protocol file living in the phase dir | Prior MT5 phases kept live checks in the runbook. If the gate passes and the build ships, fold durable steps into `docs/runbooks/mt5-go-live.md` as a new `Step 2e`-style section; the GATE-PROTOCOL.md stays as phase evidence. |
| Steps M2 (host:port), M3 (startup config / CLI flags) | No prior measurement of terminal startup config or direct host:port connect exists; Step 2d procedure 1 notes RESEARCH A2 was "unmeasured". Use RESEARCH.md. |

## Metadata

**Search scope:** `.planning/phases/164.6.5*`, `164.6.6*`, `164.6.6.1*`, `164.6.6.3*`, `164.6.6.3.6*`; `docs/runbooks/mt5-go-live.md`; `TODOS.md`.
**Extraction date:** 2026-10-15
