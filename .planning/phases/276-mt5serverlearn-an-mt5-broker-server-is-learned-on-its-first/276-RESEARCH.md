# Phase 276 (was 164.6.6.3.6): MT5SERVERLEARN (plan 01 only: the criterion 1 GATE) - Research

**Researched:** 2026-10-15 (repo HEAD `3c9651ab5`)
**Domain:** founder-run, step-by-step live measurement of whether a headless MetaTrader 5 terminal (the VALIDATION gateway, Wine, rpyc bridge) can authorize on a broker server it has never seen
**Confidence:** MEDIUM (repo mechanics HIGH; every MetaTrader behaviour the gate exists to measure is unmeasured by definition; several gateway-shell facts are ASSUMED until the protocol's own read-only inventory step confirms them)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

All decisions below are the founder's, taken on 2026-10-15 by AskUserQuestion on the smart-discuss
proposals. A1+A2+A3 were answered as one: "You, railway ssh + demos (Recommended)". The Step 2d
question was answered "Not sure". A4 was answered "Accept it (Recommended)". B1–B3, C1–C4 and
D1–D2 were answered "Take all recommendations (Recommended)".

#### Area A — the criterion 1 gate measurement
- **D-01 (A1). The founder runs it.** The session is a `railway ssh` into the VALIDATION gateway.
  It uses the bridge's own Wine `python.exe` with its MetaTrader5 package (the interpreter the rpyc
  channel executes in), plus VNC for route (a). It is the same method as the 164.6.5 spike, and no
  agent touches the gateway.
  - The protocol is written one founder step at a time, with placeholders only (`<Broker>-Demo`,
    `<validation-gateway>`, `<demo-login>`). It never names a real server, account, host or key id.
  - Nothing is deployed for the gate.
  - The founder types credentials. They never go into a tracked file, an argv the shell history
    keeps, or a pasted reading.
- **D-02 (A2). Demo accounts only.** Each route gets a fresh DEMO account at a DIFFERENT broker the
  validation terminal has never seen. The reason: a route that succeeds probably writes the broker
  into that terminal's `servers.dat`, which would contaminate the next route.
- **D-03 (Step 2d question, answered "Not sure").** The founder could not say whether Step 2d was run
  for the 2026-10-05 broker, so that broker is treated as possibly KNOWN on either terminal.
  - Its key is NOT used as a test case.
  - No demo account is opened at that broker.
- **D-04 (A3). Measure ALL routes, in this order.** For every route record: authorized yes/no,
  elapsed seconds, and whether the Journal shows an authorization attempt on the requested server.
  - **M1, control.** `login()` with the server NAME only, at a never-seen broker. It is expected
    to reproduce the 2026-10-05 reading: an about 45 s hang and no authorization attempt in the
    Journal.
  - **M2, route (b).** `login(server="host:port")`. Then retry the same account by NAME, to see
    whether the success taught the terminal the name.
  - **M3, route (c).** A startup config with `Server=`, or `terminal64.exe /portable /login
    /password /server` command-line flags. This route restarts the validation terminal.
  - **M4, route (a).** *File → Open an Account* broker search in VNC, stopping before an account
    is created, then `login()` by NAME. The run also records whether the search can be driven
    with no human (for example, keystrokes sent to the container display).
  - **Afterwards.** Park the validation terminal back on the house server and take the runbook's
    L6 reading (VNC torn down). The park itself is confirmed by Reading B against the validation
    terminal reading `house: yes`, as in L-H3b.
- **D-05 (A4). A pasted `host:port` is a valid server entry** if the gate shows route (b) works.
  Users type a NAME, and only the broker search turns a name into an address, so route (b) helps
  only when the user supplies the address (Pepperstone's own FAQ tells users to).

#### Area B — the learned-server store (built only if the gate passes)
- **D-06 (B1).** The store is a new service-role-only table, with one row per normalised server per
  terminal role. It records when the server was resolved on the VALIDATION terminal and when on the
  JOBS terminal, because each terminal's store is its own (criterion 4).
  - `MT5_KNOWN_SERVERS` plus `MT5_SERVER` become the SEED.
  - The known set is the union of seed and table, computed at read time, at both pre-check sites.
- **D-07 (B2).** If the table read fails, the service falls back to the env seed only and logs ERROR.
  An unknown name then takes the bounded resolve path. It is never admitted blind.
- **D-08 (B3).** Nothing is forgotten automatically. An operator removes a row by hand.

#### Area C — the unknown-server flow (founder direction 2026-10-06, (i)–(v))
- **D-09 (C1).** Direction (i) is followed literally. A validation on an unseen name enqueues a resolve
  job on the VALIDATION terminal, and the wizard says "checking a new broker server" and polls. It
  never logs in blind. The job's exact shape is fixed in the re-plan, from the gate's timings.
- **D-10 (C2).** A name no broker knows gets a NEW named, recoverable wire code. It is distinct from
  `MT5_SERVER_UNKNOWN` and is never `KEY_SIGN_IN_FAILED` (direction (v)).
- **D-11 (C3).** The resolve's bound is derived from the gate's measured route time, never
  hand-picked. A house park ALWAYS follows, so an unknown server never holds the shared validation
  terminal for the full 45 s or leaves it off the house server (criterion 3).
- **D-12 (C4).** The same resolve step runs under the JOBS-terminal lease before such a key's first
  sync. If it fails, the sync is refused by name, never by hanging (criterion 4).
- **D-13.** A server is learned only from an authorized session (`connected` true), never from a
  failed or timed-out attempt (criterion 3, restated so the re-plan cannot drop it).

#### Area D — phase shape
- **D-14 (D1).** Plan ONLY plan 01 now: the gate protocol and its founder checkpoint. The build
  (criteria 2–5) is re-planned from the measured verdict ("if a spike disproves a plan set, replan,
  don't patch"). If no headless route exists, the phase closes with the verdict and builds nothing.
- **D-15 (D2).** Any new committed remote literal is a T-134-03 posture change. That covers a
  scripted GUI search (route a) and a config write or launch (route c). The founder ratifies each
  route's verb AFTER the gate shows that route works. Route (b) needs no new verb.

#### Standing constraints carried in
- 164.6.6.3 D-14 stands: the SERVICE never reads or parses `servers.dat`. The terminal writes its
  own store through its own search. A founder looking at the file during the gate is measurement,
  not a service read.
- The jobs terminal is never used for the gate.
- Paste yes/no, counts, seconds and kinds only: never a server string, an account number, a
  password, a host or a key id. The repo is public.

### Claude's Discretion
- The exact command text in the protocol, how its steps are split, and how the readings are
  recorded (inside the D-01 to D-04 envelope).

### Deferred Ideas (OUT OF SCOPE)
- The build for criteria 2–5 (the table, the union read, the resolve job, the new wire code and
  wizard copy, the jobs-terminal resolve, RED-once guards). It is re-planned after the gate (D-14).
</user_constraints>

<phase_requirements>
## Phase Requirements

No requirement IDs were provided (ROADMAP: "Requirements: TBD (no v1.20 requirement IDs)"). The planner maps plan 01 to ROADMAP success criterion 1 (the GATE) only.
</phase_requirements>

## Summary

Plan 01 is a measurement, not a build. The research below gives the planner (1) the exact, evidence-backed shape of a one-off MetaTrader5 call on the validation gateway, (2) how the founder types credentials without argv or history exposure, (3) what MetaQuotes documents (and does not) for `host:port`, startup config and command-line keys, (4) how to read yes/no Journal evidence from inside the container, and (5) the safety envelope on the shared validation terminal, which changed since the 164.6.6 docs were written.

**Four findings change how plan 01 should be written.**
1. **The validation terminal is no longer "dark".** Since Phase 164.6.8 plan 06, the analytics session monitor runs a credential-free liveness probe against it on every tick (default 600 s), plus a scrub-row reader. `deploy/mt5-gateway/railway-gateway.md` step 11 still says it is dark; that text is stale. The probe does a bare `initialize()` (which RELAUNCHES a missing terminal as `terminal64.exe /portable`) under a bounded in-process lease the founder cannot hold. The founder-held gate therefore runs unlocked against a probe on a ~10 min cadence, and a scrub-owing validation would wreck it. There is no no-deploy pause; the mitigation is a quiet window plus timing each step between tick log lines.
2. **`mt5linux` 0.1.9 has a 30 s default rpyc sync timeout and `login()` interpolates the password into remote-evaluated source.** A naive one-off call times out at 30 s (before MT5's 45 s IPC ceiling) and would turn M1 into an artifact; a printed exception can carry the password. The protocol's script must set `sync_request_timeout` as `_default_connect` does, call `initialize()` before `login()` as `Mt5Client.login` does, and print only types, booleans and counts.
3. **MetaQuotes documents only `/login:`, `/config:`, `/profile:` and `/portable` as terminal command-line keys.** `/password` and `/server` are not documented (they come from one third-party README). The documented way to supply `Server=` is a `/config:` file whose `[Common]` section takes `Login`, `Password`, `Server` ("address and port number ... separated with a colon"). A custom config is read-only and replaces `common.ini`, so a terminal left running on it would lose the four `[Experts]` options the validation terminal needs (every validation would then be refused as undetermined). M3 must end with a kill and a credentialed house relaunch on the default config, then a `terminal_info()` read-back.
4. **The park must come from the analytics service container, not the gateway.** House credentials live only in the analytics service environment (D-00); the 164.6.6.1 S-04/S-11 precedent is a credentialed house `initialize` run from there with values read from the environment and never printed.

**Primary recommendation:** write plan 01 as (a) one protocol file in the phase directory (placeholders only) with steps S0–S9 below, (b) a founder checkpoint that is `human_needed` until the readings are pasted into CONTEXT `## Live verification`, and (c) a verdict line plus a `TODOS.md` `MT5-UNKNOWN-BROKER-SERVER-HANG-01` update. Build nothing. Keep the founder's session on the VALIDATION gateway via the bridge on loopback (Linux `python3` + `mt5linux` client, executing in the Wine `python.exe`), with the house park run from the analytics service container.

## Project Constraints (from CLAUDE.md)

Extracted directives that bind plan 01 (global `~/.claude/CLAUDE.md`, project `CLAUDE.md`, memory):

- **Which database am I on?** Plan 01 writes nothing to Supabase. Reading A (a `cron_runs` read on PROD) is read-only; the runbook says the marker query is not required for a read (`docs/runbooks/mt5-go-live.md` Reading A). Never read the TEST project for a quiet window (its tables hold only CI rows).
- **Public repo, `.planning/` tracked:** no secrets, PROD ids, home paths, account numbers or real server strings in tracked text. `scripts/check-planning-hygiene.ts` fails any tracked file carrying a local home-path prefix (no path allowlist). Public demo hostnames from vendor FAQs and `164.6.6.3.6-BROKER-SERVERS.md` are allowed as research input; the protocol itself uses placeholders only.
- **Never write the CI-skip tokens** (any of the bracketed skip phrases) in a commit message or PR body, not even to deny them.
- **Completion is historical; drift is a separate signal:** the plan's VERIFICATION uses `verified_at_sha` + `drift_subjects`, never `covered_digest`/`covered_files`; never list `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` in `drift_subjects`.
- **Ship planning guard / CHANGELOG discipline:** a ship branch must change nothing under `.planning/`; plan 01 as scoped changes only `.planning/` and `TODOS.md`, so there is nothing to ship to `main` through a code PR. If the planner adds a runbook edit, the CHANGELOG rule applies.
- **GSD orchestration:** never hand-dispatch a `gsd-*` agent; hand-edit `STATE.md`/`ROADMAP.md` or `git diff` any handler result.
- **Deviation policy (global):** deviate from a locked decision only on an explicit user override, recorded in CONTEXT and the ROADMAP. Relevant to the M1/M2 broker-sharing question below, and to memory's "PROD writes are always authorized" versus D-01 (the founder's later, specific decision for this phase wins: no agent touches the gateway).
- **Fail loud (Rule 12):** an unobserved reading is "no observation", never "absent" (see Assumptions and the positive-control design below).
- **Founder step cadence (memory):** manual procedures are given one founder step at a time. Real decisions go through AskUserQuestion with a recommendation. Never mention context budget.
- Not applicable here: DESIGN.md, AGENTS.md (Next.js), banned-package list (no package is installed).

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Typing credentials; running the protocol | Founder's laptop (`railway` CLI 5.64.1, local shell) | Remote shell on a gateway | D-01: founder-run; no agent touches the gateway |
| The one-off `login()` / `initialize()` calls | Validation gateway container: Linux `python3` + `mt5linux` 0.1.9 client on loopback | Wine `python.exe` bridge (executes `MetaTrader5` in-process) | The rpyc bridge is the interpreter the channel executes in (D-01); `scripts/mt5-diag.sh` fallback is the same loopback shape |
| Journal and `servers.dat` readings | Validation gateway container filesystem (install dir under `/config`) | None | The only place the terminal's own record lives; read-only |
| Terminal restart with a config file (M3) | Validation gateway container (Wine launch as the Wine user) | Bridge `initialize()` as the relaunch path afterwards | A restart is a Wine-side act; the bridge's next credentialed `initialize()` is the proven return path |
| Route (a) broker search | KasmVNC display on the validation gateway (temporary VNC domain) | Founder's browser | The dialog is GUI-only; no documented command-line key opens it |
| Park on the house account | Analytics service container (holds `MT5_LOGIN/PASSWORD/SERVER` in env) | Reading B (same container) | D-00: house credentials never on a gateway; S-04/S-11 precedent |
| Quiet-window evidence | PROD Supabase dashboard (Reading A, read-only) and analytics Railway logs | None | Validations and scrubs run only in the analytics process; its lease is in-process |
| Recording readings, verdict | Repo `.planning/` (CONTEXT `## Live verification`) and `TODOS.md` | None | House format (164.6.6.3) |

## Standard Stack

No package is installed by this plan. Everything the gate needs already exists on the gateway or the analytics image.

### Core
| Component | Version | Purpose | Evidence |
|-----------|---------|---------|----------|
| `railway` CLI | 5.64.1 (local) | `railway ssh --service <name>` (interactive shell or one command), `railway domain --service <name> --port 3000` (temporary VNC), `railway domain delete` | [VERIFIED: `railway --version` and `railway ssh --help` / `railway domain --help` run locally this session; no gateway touched] |
| `mt5linux` (Linux client on the gateway) | 0.1.9 (pinned) | The loopback client that drives the bridge | [VERIFIED: `deploy/mt5-gateway/mt5linux-constraint.txt` line `mt5linux==0.1.9`; `deploy/mt5-gateway/railway-gateway.md:306-307` runs `python3 -c 'from mt5linux import MetaTrader5; ...'` on the gateway] |
| `rpyc` | 5.x both ends (`rpyc==5.0.1` in the constraint file) | Wire | [VERIFIED: constraint file] |
| `MetaTrader5` (Wine side) | 5.0.36 | The package the bridge executes | [VERIFIED: `164.6.6.1-RESEARCH.md:146`, "`metatrader_version="5.0.36"` in the image's `start.sh`"] |
| `scripts/mt5-diag.sh` | repo | Read-only `terminal_info()` read-back (`connected`, `trade_allowed`, `tradeapi_disabled`) after M3 | [VERIFIED: file read this session; usage `MT5_DIAG_SERVICE=<validation-gateway> ./scripts/mt5-diag.sh`] |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Loopback `mt5linux` client on the validation gateway (recommended) | Wine `python.exe` invoked directly over `railway ssh` (`s6-setuidgid abc ... wine python ...`) | A second `MetaTrader5` client process attached to the same terminal, beside the bridge's. Concurrent-client behaviour is unmeasured; no `mt5linux` 30 s sync timeout and no password interpolation into rpyc source. Use only if the bridge path shows an rpyc artifact. [ASSUMED] |
| Calls from the analytics service container to the validation host | Founder session on the validation gateway | The analytics container has house credentials (needed for the park) and the `mt5linux` client, and its call crosses the private network like production. D-01 names a session on the validation gateway, so keep M1–M4 there; use the analytics container for the park only. |
| Temporary public VNC domain (practice) | `railway ssh config` OpenSSH block plus `ssh -L 3000:localhost:3000` | A private tunnel with no public exposure if Railway's SSH server permits local forwarding. [ASSUMED]; changes the founder's `~/.ssh/config`. Default to the domain, the precedent in `164.6.6-CONTEXT.md` (Stand-up findings, override item 4). |

**Installation:** none. **Version verification:** `railway --version` and `--help` output read locally; `mt5linux` 0.1.9 wheel source read this session (downloaded to a scratch directory outside the repo to read `__init__.py`; nothing installed).

## Package Legitimacy Audit

No external package is installed or recommended. `mt5linux` 0.1.9, `rpyc` and `MetaTrader5` are already pinned in the repo and on the gateway image. Packages removed: none. Packages flagged: none. (`xdotool` is mentioned only as something to detect with `command -v`; the protocol must not install it: see route (a).)

## Architecture Patterns

### System Architecture Diagram

```
 Founder laptop
   |  railway ssh --service <validation-gateway>   (interactive PTY, no --session, history off)
   v
 +--------------------- validation gateway container (Debian, KasmVNC base, DISPLAY=:1) ----------+
 |  shell                                                                                       |
 |   |-- python3 /tmp/qz_gate.py  (prompts: login, server, password via tty; prints booleans)   |
 |   |        |  mt5linux 0.1.9 client  --rpyc 127.0.0.1:8001-->  python.exe /tmp/mt5linux/      |
 |   |        |                                                   server.py (Wine, ThreadedServer)|
 |   |        |                                                        | import MetaTrader5      |
 |   |        |                                                        v  IPC pipe               |
 |   |        |                                       terminal64.exe (Wine, install dir = data)  |
 |   |        |                                          |-- Config/servers.dat  (read only)    |
 |   |        |                                          '-- logs/yyyymmdd.log   (Journal)      |
 |   |-- python3 (same script) reads the Journal byte-offset delta -> counts only                |
 |   '-- M3 only: kill terminal64.exe -> relaunch with /portable /config:<ini> -> restore later  |
 +---------------------------------------------------------------------------------------------+
        ^  private network only (no public rpyc port ever)
        |
 analytics service container  <-- railway ssh --service <analytics-service>
   |  house park + Reading B: env MT5_LOGIN/PASSWORD/SERVER, MT5_VALIDATION_GATEWAY_HOST/PORT
   |  runs on a ~600 s cadence in-process (NOT touched by the founder):
   |     session monitor tick -> probe_validation_terminal (bare initialize(), bounded lease)
   |                           -> read_unscrubbed_validation_terminal (DB read only)
 Route (a) only: Railway temporary domain :3000 -> KasmVNC -> File > Open an Account  (torn down, L6)
```

### Recommended protocol shape (steps S0–S9, one founder step at a time)

| Step | Where | What it records (yes/no, counts, seconds, kinds only) |
|------|-------|-------------------------------------------------------|
| S0 Preflight, off the gateway | Founder laptop + dashboards | Four demo accounts sourced (see Demo sourcing); each broker "never seen" check; quiet window; next-tick phase read from analytics logs |
| S1 Read-only inventory | Gateway shell | Shell identity and history setting; `python3`, `wine`, `pgrep`, `ss`, `xdotool` present (yes/no each); install dir and `[Ll]ogs` dir exist; bridge listening; one `terminal64.exe` process; counts only |
| S2 Baseline and positive controls | Gateway shell + analytics shell | Reading B `house: yes` on the validation terminal; Journal reader sees a fresh `authorized on` line after a house re-login (control); `servers.dat` contains the house server name as bytes (control) |
| S3 M1 control | Gateway shell, `qz_gate.py` | authorized y/n, elapsed s, Journal counts |
| S4 M2 route (b) | Gateway shell | `host:port` call; then same account by NAME; each y/n, s, Journal counts |
| S5 M3 route (c) | Gateway shell | config relaunch; authorized y/n; s from launch; Journal counts; flags' undocumented status; then RESTORE (kill, credentialed house relaunch, `mt5-diag.sh` read-back) |
| S6 M4 route (a) | VNC + gateway shell | dialog finds broker y/n; account created n (must be n); name login y/n, s, Journal counts; `xdotool`/driveability inventory y/n |
| S7 VNC teardown + L6 | Railway + founder browser | VNC reachable publicly y/n |
| S8 Park + verification | Analytics shell + `mt5-diag.sh` | Reading B `house: yes`; `connected`/`trade_allowed`/`tradeapi_disabled` |
| S9 Verdict | Repo | Fill CONTEXT `## Live verification`; write the verdict; update `TODOS.md` |

### Pattern 1: the one-off call (the evidenced shape)

**What:** an interactive `railway ssh --service <validation-gateway>`; inside it, write `/tmp/qz_gate.py` (no secrets inside; the container root filesystem, never `/config`), run it with `python3 /tmp/qz_gate.py`, then `rm` it. The script prompts for login, server and password on the tty and prints only a dict of booleans, a code, seconds and counts.

**Why this and not `python3 - <<EOF` or a one-liner:** with a heredoc on `python3 -`, stdin is the script, so `input()` reads EOF; writing the file first keeps stdin on the tty so `input()` and `getpass.getpass()` work. A one-liner puts the values in argv of the local shell history and the remote `ps`.

**Evidence the shape is right:**
- Bridge process tree and interpreter [VERIFIED: `deploy/mt5-gateway/railway-gateway.md:62-68`, from the 164.6.5 spike]: Linux side `python3 -m mt5linux --host 0.0.0.0 -p 8001 -w wine python.exe`; Wine side `python.exe /tmp/mt5linux/server.py --host 0.0.0.0 -p 8001`, "the interpreter the rpyc channel executes in"; terminal `C:\Program Files\MetaTrader 5\terminal64.exe`, `WINEPREFIX=/config/.wine`.
- A client on the gateway reaching the bridge on loopback [VERIFIED: `railway-gateway.md:304-307` `m=MetaTrader5(host="localhost",port=8001)`; `scripts/mt5-diag.sh` uses `MT5_DIAG_SERVICE=<gateway>` with host `127.0.0.1` as its fallback].
- Server is threaded: `mt5linux` 0.1.9 `__main__.py` default `--mode threaded` (`ThreadedServer`) [VERIFIED: wheel source read this session]. The `MetaTrader5` module is process-global inside that one Wine python, so a second connection shares the same IPC session. That is why the lease exists, and why a concurrent liveness-probe `initialize()` can interfere (see Safety envelope).
- Wine-prefix command form, if the direct-Wine alternative is ever needed [VERIFIED: `railway-gateway.md:295-297`]: `railway ssh --service <gateway> "s6-setuidgid abc bash -lc 'export WINEPREFIX=/config/.wine WINEDEBUG=-all ...; wine python -m pip ...'"`. `start.sh` itself runs `wine python --version` and `wine python -m pip install` [CITED: upstream `Metatrader/start.sh`; the running container's own copy at `/Metatrader/start.sh` was read by the 164.6.5 spike, `164.6.5-02-SUMMARY.md:73`].
- **No recorded evidence** that the 164.6.5 or 164.6.6.1 spikes ran a one-off MetaTrader5 call by launching `wine python` directly. The 164.6.6.1 spike drove the terminal from the analytics service over the private network (credentialed `initialize`, Reading B) and used Linux-side `kill`/`ps`/`ls` over `railway ssh` for the filesystem and process readings [VERIFIED: `164.6.6.1-CONTEXT.md:227-342`, S-02..S-11]. Say so in the protocol.

**What the script must do (each point is a measured trap):**
1. Build the client, then set the rpyc timeout on the private connection exactly as production does: `m._MetaTrader5__conn._config["sync_request_timeout"] = <seconds>` [VERIFIED: `analytics-service/services/mt5_client.py:1253-1257`]. mt5linux 0.1.9 has no `timeout=` constructor knob and rpyc's own default is 30 s [VERIFIED: `mt5_client.py:255-262`, `1231-1240`]. Without it, the call raises at 30 s, before MT5's 45 s IPC ceiling, and M1 reads as a different timeout than the 2026-10-05 one. Use `ipc_timeout_ms / 1000 + 25`.
2. Call `initialize(timeout=20000)` first, then `login(..., timeout=<ms>)`, as `Mt5Client.login` does [VERIFIED: `mt5_client.py:2702-2706, 2719-2746`: a bare `login()` without `initialize()` returns `-10004 'No IPC connection'`]. Record `init_ok` separately. Use `timeout=45000` for M1 to mirror the production validate ceiling [VERIFIED: `mt5_client.py:271-275`: "55s carries a 45 000ms IPC ceiling"].
3. Print only: `type(exc).__name__` on a raise, booleans, `last_error()[0]` (the code, never the text), seconds, and Journal counts. `mt5linux` builds `code=f'mt5.login(*{args},**{kwargs})'` and `eval`s it remotely, so a remote traceback can carry the password [VERIFIED: `mt5linux` 0.1.9 `__init__.py`, `login()`; repo corroboration `mt5_client.py:2691-2694` and `services/mt5_probe.py:857-859`, "mt5linux interpolates the password into the source it evaluates remotely (T-134-01)"].
4. "Authorized" means `account_info().login == <typed login>`, not `login()` returning True alone; after a failed login `account_info()` can still show the previous (house) account.

### Pattern 2: Journal evidence as counts (no server strings pasted)

**Where:** the install directory is the only data directory on the validation terminal under both launch modes [VERIFIED: `164.6.6.1-CONTEXT.md:252-254`, "The per-user profile directory ... holds only `origin.txt` and `portable.txt`: no account data, so the install directory is the ONLY data directory"]. The Journal is `<install dir>/logs/yyyymmdd.log` (MetaQuotes: "The Logs directory contains log files ... yyyymmdd.log", [CITED: https://www.metatrader5.com/en/terminal/help/start_advanced/structure]); the directory name on this gateway is lowercase `logs` [VERIFIED: `164.6.6.1-CONTEXT.md:305-306`, "Bases, Config, logs, MQL5, Profiles, Tester"]. Full path on the gateway: `/config/.wine/drive_c/Program Files/MetaTrader 5/` + `logs/` [VERIFIED path pieces: `railway-gateway.md:68`, `164.6.5-02-SUMMARY.md:73` "the terminal under `/config/.wine/drive_c/Program Files/MetaTrader 5/`"]. Use a case-insensitive glob (`[Ll]ogs`).

**Line formats seen in this repo** (as the founder read them in the GUI Journal):
- failure: `2026.09.07 04:05:08  '<key A>': authorization on VantageMarkets-Live 14 failed (Invalid account)` [VERIFIED: `.planning/ROADMAP.md:1923`]
- success: `authorized on VantageMarkets-Live 14 through AS05 (ping: 6.97 ms)`, then `terminal synchronized ...`, `trading has been disabled - investor mode` [VERIFIED: `ROADMAP.md:1927`, `164.6.4-UAT.md:150-158`]
- switch: `'<account A>': disconnected` then `'<account B>': authorized` [VERIFIED: `docs/runbooks/mt5-go-live.md:367`]
- the 2026-10-05 control reading: "the disconnect from the house server and then no authorization attempt on the requested server at all" [VERIFIED: `TODOS.md:1673-1674`]

**Method:** record `(path, byte size)` of the newest log before the step, run the step, wait about 10 s, then read only the delta and count: lines containing `authorized on`; lines matching `authorization on .* failed`; lines containing the requested server string (the script holds it in memory; counted, never printed); lines containing the typed login. Strip NUL bytes then decode latin-1: that works whether the file is UTF-16LE or ASCII, so it needs no encoding assumption (MetaTrader logs are widely reported as UTF-16LE; [ASSUMED], and the control makes the reader self-checking). Do not run across 00:00 of the log's clock (a new file starts).

**The positive control is mandatory.** "No authorization attempt in the Journal" is an absence claim. It only means something if the same reader demonstrably sees a fresh `authorized on` line within the same ~10 s window on a known-good event. S2 therefore performs a house re-login (the park procedure, from the analytics container) and requires `j_authorized_on >= 1`. If the control reads 0, every "no attempt" reading is void (report "no observation", never "absent").

### Pattern 3: credential handling (answers Q2)

- Interactive session only: `railway ssh --service <validation-gateway>` with no command. Do not use `--session` (it runs inside tmux and "Installs tmux if not present", a change on the gateway) [VERIFIED: `railway ssh --help` locally; [CITED: https://docs.railway.com/cli/ssh]]. Piped stdin runs without a PTY [CITED: same page], so `getpass` would fail; keep the session interactive.
- Railway itself keeps no shell history for `railway ssh`; the REMOTE shell does what it does. The base image sets `HOME=/config` [CITED: linuxserver `docker-baseimage-kasmvnc` Dockerfile `ENV ... HOME=/config`; consistent with `/config` holding the usual home folders, `164.6.6-CONTEXT.md` S-07], so a bash history file written on exit would land on the PERSISTENT volume. First command in the remote shell: `unset HISTFILE; set +o history 2>/dev/null`; last: `history -c 2>/dev/null`. The shell identity (bash vs ash) and the user are [ASSUMED]; S1 reads them (`echo "$0"; id -un`).
- Secrets enter only through `input()` / `getpass.getpass()` on the tty. Never `argv`, never an env var set on the command line, never a file on `/config`. `getpass` does not echo; `input()` echoes, so the demo login and server are visible on the founder's own screen only.
- The script file holds no secret, so recording it in shell history is harmless. Remove it afterwards.
- The demo investor password transits the rpyc channel inside an `eval` string. The same exposure exists on every production validation and is accepted (T-134-01); the gate adds no new surface. Whether the Wine-side rpyc server logs the eval source is [ASSUMED] not to happen; the founder should check the gateway's own log for the run window only if a leak is suspected.
- M3 writes a config file that contains the demo password. Create it under the Wine user (`s6-setuidgid abc`) with `umask 077` in `/tmp` (the Wine process must be able to read it, so a root-owned 0600 file will not work), delete it as soon as the terminal has started, and never place it on `/config`. A demo password is low-value, which is why the risk is accepted, but D-01 still forbids any tracked or argv exposure.

### Pattern 4: park and restore (answers Q7 return path)

- No automatic path returns the validation terminal to the house server. The jobs heal reads only the job pair; the liveness probe "NEVER LOGS IN" [VERIFIED: `analytics-service/services/mt5_validation_liveness.py:35-37`]; boot heal and `ipc_fault` recycle are deliberately not extended to this terminal ("a second recycler on it would race the scrub", same file `:15-18`). The only automatic return is the park inside a real validation (`mt5_probe.park_on_house_account`, `client.login(*house)`).
- So the founder parks by hand from the analytics service container: `initialize(timeout=20000)` then `login(<house>, timeout=20000)` with values read from `MT5_LOGIN`, `MT5_PASSWORD`, `MT5_SERVER` and the endpoint from `MT5_VALIDATION_GATEWAY_HOST/PORT` (names verified at `services/mt5_relogin.py:205-206, 220-223`), then Reading B. Same precedent as S-04: "a credentialed house `initialize` (values read from the analytics env, never printed) returned True in 3.4 s" [VERIFIED: `164.6.6.1-CONTEXT.md:273-276`]. A compile-checked skeleton is in Code Examples.
- Do the park from a shell that reads the environment; do not paste the house triple anywhere (D-00: house credentials never on a gateway, `railway-gateway.md` step 10, `mt5-go-live.md:249-251`).

### Anti-Patterns to Avoid
- **Reaching for `python3 -c` with the password in the argument,** or a `railway ssh "<command with secret>"`. Argv leaks to local history and remote `ps`.
- **Printing `str(exc)` / a traceback / `last_error()` text.** The text can echo the server or the password.
- **Counting "no Journal line" without the positive control.** See Pattern 2.
- **Leaving the terminal on a `/config:` custom ini.** It runs that file read-only and bypasses `common.ini`'s `[Experts]` keys (see Pitfall 3).
- **Using the 2026-10-05 broker, any Vantage-family server (the house broker's family appears in `ROADMAP.md` Journal quotes), or the house broker as a "never seen" test.** D-03 and D-02.
- **Pausing anything by changing a Railway variable.** Every variable change redeploys the service (`mt5-go-live.md` Step 2d item 4), and the first validation after a deploy pays an owed scrub on this terminal.
- **Installing `xdotool` (or anything) on the gateway to make route (a) "work".** That is an image change; 164.6.5 D-05 rejected owning the image, and D-15 makes any new verb a posture decision after the gate.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Which account is the terminal on | A new probe | Reading B (`mt5-go-live.md` Reading B) | Already prints only yes/no and compares as strings inside the container |
| Capability read-back after M3 | A new script | `scripts/mt5-diag.sh` with `MT5_DIAG_SERVICE=<validation-gateway>` | Read-only, never `login()`; prints `connected`, `trade_allowed`, `tradeapi_disabled` |
| The park | A committed verb | The same two calls `park_on_house_account` makes, typed once from the analytics container | D-15: no new committed remote literal for a one-off |
| Quiet-window proof | An agent DB command | Reading A (dashboard read), analytics logs, S-11's recipe | Founder act; read-only |
| Reading the Journal | Parsing with the GUI | Byte-offset delta + counts (Pattern 2) | Yes/no without pasting server strings |
| VNC teardown proof | A new check | L6 (`mt5-go-live.md` L6) | Existing format |

**Key insight:** plan 01 should add no committed code at all. Its only artifacts are a protocol document, recorded readings and a verdict; anything scripted into the repo before the verdict would be the posture change D-15 reserves for the founder after the gate.

## Common Pitfalls

### Pitfall 1: a validation (or its owed scrub) lands mid-gate
**What goes wrong:** the analytics process's scrub kills `terminal64.exe` and deletes `accounts.dat` and the `trades` caches, and a validation switches the account. The founder's measurement is clobbered. **Why:** the terminal lease is an in-process `asyncio.Lock` registry that "does not cross processes"; a founder session cannot hold it [VERIFIED: `services/mt5_concurrency.py:357-368`; `services/mt5_terminal_scrub.py` boot-mark docstring, "the lease and the probe-event registry do not cross processes"]. Scrub triggers are validations only (wizard `validate_wizard`, worker `validate_worker`), plus a boot mark that makes the FIRST validation after each analytics deploy pay an owed scrub [VERIFIED: `mt5_terminal_scrub.py:631-663`]. **Avoid:** quiet-window evidence in S0 (S-11's recipe: zero validate-site log lines for 10 min, zero open MT5 validation jobs, Reading A shows no validate-site row in the window) and do not let an analytics deploy happen during the gate. **Warning sign:** a `terminal64.exe` start time later than the step began; Reading A validate-site row.

### Pitfall 2: the liveness probe races the founder
**What goes wrong:** every tick, `probe_validation_terminal` does a bare `initialize()` on this terminal (credential-free, bounded lease, then `account_info`). The `MetaTrader5` module is one process-global session inside the Wine python, so a probe `initialize()` can land inside a 45 s M1 `login()`. Worse, with the terminal killed for M3, a probe `initialize()` RELAUNCHES `terminal64.exe /portable` with no `/config`, racing the founder's relaunch (two instances on one data directory). **Evidence:** probe is wired in the tick after the jobs heal [VERIFIED: `services/mt5_session_monitor.py:350-383`]; its probe is `assert_session_authorized` = `initialize(timeout=...)` [VERIFIED: `mt5_client.py:2781-2837`, `mt5_validation_liveness.py:133-157`]; `initialize()` launches a not-running terminal [VERIFIED: `railway-gateway.md:78-83`, "a recycle is: terminate the process, then call `initialize()`"; MetaQuotes [CITED: https://www.mql5.com/en/docs/python_metatrader5/mt5initialize_py]: "If required, the MetaTrader 5 terminal is launched"]. **Consequences are bounded:** readings only count toward an outage run; the page threshold is `ceil(3600 / interval)` consecutive not-measured readings, 6 at the default 600 s [VERIFIED: `mt5_session_episodes.py:502, 524-537`; `mt5_session_monitor.py:172`], and an `authorized` reading ends the run. A founder hold of a few minutes cannot page. **Avoid:** (a) read the tick phase from analytics logs (the probe writes `mt5 validation liveness: state=%s kind=%s code=%s` at INFO each tick [VERIFIED: `mt5_validation_liveness.py:201-206`]) and start each measured call about 60 s after a tick line, so the next tick is more than 8 minutes away; (b) do M3's kill-and-relaunch as ONE shell line so the relaunch gap is seconds; (c) there is no no-deploy pause (the kill switch `MT5_ENABLED` and `MT5_SESSION_POLL_INTERVAL_S` are Railway variables, so changing them redeploys). The actual production interval is [ASSUMED] to be the 600 s default (variables were not read).

### Pitfall 3: M3 leaves the validation terminal on a config with no `[Experts]` keys
**What goes wrong:** a terminal started with `/config:<file>` uses that file read-only and not `common.ini` [CITED: https://www.metatrader5.com/en/terminal/help/start_advanced/start: "Custom configuration files are used in the 'read only' mode"; the default configuration file is `common.ini`]. The validation terminal's four `[Experts]` options (Enabled, Account, Profile, Api) live in `common.ini` [VERIFIED: `164.6.6-CONTEXT.md` override item 8, "Enabled=1, Account=0, Profile=0, Api=0"; `railway-gateway.md:399-415` step 4a]. A terminal left on the gate's ini would answer every validation as undetermined (D-31) and `trade_allowed` would read false. **Avoid:** S5 ends with kill, credentialed house relaunch (the bridge's `initialize()` relaunches `terminal64.exe /portable` with no config, S-11: 2.1 s), then `mt5-diag.sh` read-back `connected: true`, `trade_allowed: true`, `tradeapi_disabled: false` (the Step 5 GATE-CHECK row `TERM`, `mt5-go-live.md:212-215`).

### Pitfall 4: a succeeding route teaches the terminal and contaminates the next
This is D-02's reason. Also: the broker search in M4 and a success in M2/M3 write `servers.dat`, and the production scrub never names `servers.dat` [VERIFIED: `railway-gateway.md:134-137`], so learned entries persist on the production validation terminal after the gate. That is harmless to production and is also the reason a broker can only be a first-contact test once. Run the never-seen check (S0) per broker.

### Pitfall 5: the rpyc sync timeout masquerades as the MT5 timeout
See Pattern 1 point 1. Record both `elapsed_s` and which side ended the call (`raised` type vs `login_returned`).

### Pitfall 6: a second `terminal64.exe` or a wrong process check
Under Wine the process name is the full Windows path, so `ps -eo comm | grep -cx terminal64.exe` can never match; the working form is `ps -eo args | grep -c '[t]erminal64.exe'` [VERIFIED: `164.6.6.1-CONTEXT.md:237-241`]. BusyBox `sed` is not case-insensitive [VERIFIED: `164.6.6.1-CONTEXT.md:367`]. The shell and userland on the gateway are therefore [ASSUMED] minimal until S1 inventories them.

### Pitfall 7: VNC left open
The only VNC access this repo has used is a temporary password-gated Railway domain, removed the same day [VERIFIED: `164.6.6-CONTEXT.md` S-08 / override item 4]. `railway-gateway.md:518-521` says "Preferred: `railway run` / port-forward ... [ASSUMED: exact Railway port-forward invocation]"; Railway CLI 5.64.1 has no port-forward command (full `railway --help` read locally), so that line is stale. Create with `railway domain --service <validation-gateway> --port 3000`, delete with `railway domain delete` (both from `railway domain --help`), then take L6.

## Q&A: the nine research questions

### 1. One-off MetaTrader5 call in the gateway's Wine interpreter
Answered in Pattern 1. Summary: through the bridge, from the Linux `python3` on the validation gateway over loopback `127.0.0.1:8001` (the port is the gateway's `mt5server_port`, default 8001 [VERIFIED: `start.sh` variable `mt5server_port="8001"`, upstream; `railway-gateway.md:358-359`]). The call executes in the Wine `python.exe` bridge. Direct `wine python` over `railway ssh` is a documented command form for pip only; running a second MetaTrader5 client beside the bridge is unmeasured and not recommended. S1 confirms every path with read-only commands first: `echo "$0"; id -un`; `command -v python3 wine pgrep ss xdotool`; `ps -eo args | grep -E '[t]erminal64.exe|[m]t5linux|[s]erver.py' | wc -l`; `ls -d "/config/.wine/drive_c/Program Files/MetaTrader 5"`; `ls -d "/config/.wine/drive_c/Program Files/MetaTrader 5"/[Ll]ogs`; `ss -tln | grep -c ':8001'`; `python3 -c 'import mt5linux, rpyc; print(rpyc.__version__)'` (expect a 5.x; paste the major only). Counts and yes/no only.

### 2. Credentials without shell history or argv
Pattern 3. `railway ssh` itself keeps no history (it keeps a tmux session only with `--session`); the remote shell's history is the exposure, and `HOME=/config` makes a history file persistent. Mitigation: `unset HISTFILE`, tty prompts, script file with no secrets.

### 3. Route (b): does an address work?
- **GUI accepts an address:** "Also you can indicate a server manually. Enter its IP address and port number as [server number]:[port number], for example, 192.168.0.1:443." [CITED: https://www.metatrader5.com/en/terminal/help/startworking/authorization]. Pepperstone's own FAQ says not to use the dropdown and to type a hostname (`MT5-2.pepperstone.com` live, `MT5-demo02.pepperstone.com` demo) [CITED, page fetched this session: https://pepperstone.com/en-eu/help-and-support/trading-platforms/how-do-i-login-to-mt4-5-on-a-pc-mac/]. Note the Pepperstone form carries no port; the MetaQuotes form carries one. Measure both forms (M2 as published, then `host:443` if refused).
- **Python `login()` documents a NAME only:** `server` is "Trade server name"; the signature comment says "server name as it is specified in the terminal"; timeout default 60 000 ms, "the call is forcibly terminated and the exception is generated" [CITED: https://www.mql5.com/en/docs/python_metatrader5/mt5login_py]. Nothing documents an address. `mt5linux` passes the string through verbatim [VERIFIED: wheel source; `Mt5Client.login` passes `server` straight to `mt5.login`, `mt5_client.py:2739-2746`; CONTEXT "needs no new remote verb"]. Whether the terminal resolves a `host:port` string given through the Python IPC is exactly M2. No source found says yes; forum thread 478716 says the API "times out" on an unknown server and offers only the GUI as a workaround, with no host:port discussion [CITED, LOW: https://www.mql5.com/en/forum/478716]. Treat as unknown.
- **Brokers that publish demo ADDRESSES:** Pepperstone (confirmed above). Search snippets claim IG (`mt5.ig.com:443`) and HFM (`mt5-europe1.dcglobalfarm.com:1950`) publish addresses; both pages returned 404/403 to fetch, so [ASSUMED]/LOW. `access.metatrader5.com:443` is MetaQuotes' own demo address [CITED, snippet only, LOW]. `164.6.6.3.6-BROKER-SERVERS.md` confirms only Pepperstone's hostname form. So M2 realistically means Pepperstone, as CONTEXT already says.

### 4. Route (c): startup config and flags
- **Documented keys (complete list on the page):** `/login:<number>`, `/config:<path>`, `/profile:<name>`, `/portable` [CITED: https://www.metatrader5.com/en/terminal/help/start_advanced/start, fetched twice this session]. Example `terminal64.exe /config:c:\myconfiguration.ini`. `/password` and `/server` do NOT appear; they come from one third-party README (a Ukrainian-language line stating that a backend launches `terminal64.exe /portable /login /password /server`; [CITED, LOW: https://github.com/TradeTrack-Journal/tradetrack-mt5-server]). Treat the `/server` and `/password` flag form as undocumented; D-04's "CLI flags" alternative is therefore a measurement of an undocumented behaviour.
- **Config file format:** `[Common]` keys `Login` ("account number. The platform tries to read additional authorization information from a configuration file (server, password and certificate password ...)"), `Server` ("address and port number of a trade server separated with a colon"), `Password`, `CertPassword`, `KeepPrivate` ("saving the password between connections: 1 to save, 0 not"); `[Experts]` keys `AllowLiveTrading`, `AllowDllImport`, `Enabled`, `Account`, `Profile` [CITED, same page]. "Create your own configuration file based on the default common.ini" and custom files are read-only during the run [CITED, same page]. So a documented-usage M3 is `Server=<host>:<port>` (M3b); M3a (`Server=<NAME>`) is the third-party lead and is not documented. Both are one reading each; M3b needs an address, so give M3a priority when only one broker slot is free.
- **Path syntax under Wine:** the Linux `/tmp/x.ini` is `Z:\tmp\x.ini` in Wine [ASSUMED: standard Wine `Z:` mapping]; the Wine launch needs the Wine user (`s6-setuidgid abc`, `railway-gateway.md:295`), `WINEPREFIX=/config/.wine`, `WINEDEBUG=-all` and `DISPLAY=:1` [CITED: base image `ENV DISPLAY=:1`].
- **Implications of the restart:**
  - Kill by PID, never `comm` matching (Pitfall 6). The 164.6.5/164.6.6.1 precedent is a Linux `kill` of the Wine `terminal64.exe` PID.
  - `/portable` versus the image's `start.sh` launch: the image launches `$wine_executable "$mt5file" $MT5_CMD_OPTIONS &` with no `/portable`; an `initialize()` relaunch launches `terminal64.exe /portable`; the data directory is the install directory either way [VERIFIED: `railway-gateway.md:70, 89-94, 146-149`]. A founder relaunch WITH `/portable` matches the bridge's. A container restart (never part of the gate) returns to the non-portable launch. The upstream image also reads a `MT5_CMD_OPTIONS` env var for `/config:`, but that is a Railway variable and a redeploy, so it is not a one-off [CITED: upstream README/`start.sh`].
  - Relaunch debt: the analytics-side per-terminal debt marker is set only by the scrub verb, in-process [VERIFIED: `railway-gateway.md:142-145`]; a manual kill sets none, and none is needed.
  - Relogin heal: the jobs heal and boot heal act only on the job pair; the validation terminal gets the credential-free probe only. The one thing that "fights" a manual restart is the probe's relaunching `initialize()` (Pitfall 2).
  - After M3 the bridge's Wine python still holds an old IPC session; its next `initialize()` re-attaches (S-09/S-11 show the bridge's next call attaches to or launches the terminal).

### 5. Route (a): what *File → Open an Account* does
- **Network:** MetaQuotes registers broker servers "on its global server list ... This is what allows traders to find your brokerage by name when they set up their terminal" [CITED, MEDIUM: https://brokeree.com/articles/set-up-a-new-trader-server-for-brokers/ (a vendor article, not MetaQuotes)]. The terminal help describes the first demo step: "If the desired company is not shown in the list, please type its name and click 'Find your broker'" [CITED: https://www.metatrader5.com/en/terminal/help/startworking/acc_open]. So the search queries a MetaQuotes-side directory over the network; the container must be able to egress [ASSUMED: the stand-up downloaded MT5 and Python, so egress exists, `start.sh`].
- **Writes `servers.dat` without an account being created?** NOT documented. `servers.dat` is "Trade server settings for connection" [CITED: .../structure]. Forum advice: "you have to search for your broker first, then mt5 will download the server info, then the python script will work" [CITED, LOW: https://www.mql5.com/en/forum/443248]. The MetaQuotes page says an account is created only after the personal-details and parameters steps and the terms are accepted [CITED: acc_open], so stopping at the first dialog creates none. That a stop at the search step still persists the server is the repo's own `[ASSUMED]` A2 (`164.6.6.3-RESEARCH.md` A2). M4 measures it: stop BEFORE the account steps, then `login()` by name.
- **Headless driving:** no command-line key opens that dialog (the documented key list above is complete); the MQL5/Python APIs have no broker-search call [CITED via `153-EVIDENCE` B8, per `164.6.6.3-RESEARCH.md:315`]. A synthetic-input route needs `xdotool` or similar on the container's X display. The base image's Dockerfile apt list does not name it [CITED: linuxserver `docker-baseimage-kasmvnc` Dockerfile, no `xdotool` match; the gateway image adds only python3, wine and download tools, upstream Dockerfile], so it is probably absent [ASSUMED]; S1 reads `command -v xdotool` (yes/no). Do not install it. The answer to "can it run with no human" is then: not with the image as shipped; adding input-automation software is an image change (164.6.5 D-05 rejected owning the image) and a posture change (D-15). If `xdotool` IS present, an optional scripted try is the founder's call; keep it out of the default protocol.
- **VNC:** KasmVNC on `DISPLAY=:1`, web client on port 3000 (`railway-gateway.md`; [CITED: base image]); access via the temporary domain (Pitfall 7). The repo recorded only the first dialog step at the 2026-10-03 stand-up; "the dialog's later screens were not recorded" [VERIFIED: `mt5-go-live.md:191-192`], so M4 must describe the dialog in words.

### 6. Journal evidence from the container
Pattern 2. Counts of four line classes since a byte offset, with a positive control. Lines never pasted.

### 7. Safety envelope on the shared validation terminal
- **Who touches this terminal in the analytics code (re-measured at HEAD):** `read_env_validation_gateway_endpoint` is called by exactly four production sites: `routers/exchange.py` (wizard validate), `services/ingestion/mt5.py` (worker validate), `services/mt5_terminal_scrub.py` (boot mark only), `services/mt5_validation_liveness.py` (probe) [VERIFIED: grep this session, non-test code]. The session monitor loop is started from `main.py:352`.
- **Machinery that can interfere with a founder holding it for minutes:** the liveness probe (Pitfall 2); a validation or its owed scrub (Pitfall 1). The jobs heal, boot heal, `ipc_fault` recycle and the prod-prober mt5 arm do not touch it [VERIFIED: `mt5_validation_liveness.py:11-18`].
- **Quiet window without a deploy:** there is no pause switch. Evidence to take in S0: (1) analytics logs show no validate-site lines in the last ~10 min (S-11 recipe, `164.6.6.1-CONTEXT.md:315-318`); (2) Reading A shows no `validate_wizard` / `validate_worker` row in that window; (3) no open MT5 validation job (dashboard read); (4) the last tick line, to place steps between ticks. Wizard validations are rare ("no clients yet", memory), so the practical risk is the founder's own wizard use; the protocol should say "do not validate a key during the gate".
- **Return to house:** founder park from the analytics container (Pattern 4) plus Reading B. A validation that arrives later also parks itself, but the gate must not rely on that.
- **Stale documents to flag (Rule 7):** `railway-gateway.md:509-512` ("leaves this terminal dark to all four") is superseded by the 164.6.8 probe for the probe half; the boot heal, recycle and prober half is still true.

### 8. Demo-account sourcing
- **Immediate credentials:** the MetaTrader 5 desktop dialog creates a demo and shows login, password and investor password at once ("the account will be created ... details will be shown in the dialog window") [CITED: acc_open]. Do this on the FOUNDER'S OWN desktop MetaTrader 5 (not a gateway), which also shows each broker's exact server NAME for the retry-by-name steps. A native macOS MT5 app exists [ASSUMED]. Not every broker permits in-terminal demo creation; Pepperstone's own flow emails credentials after submit with no stated delay [CITED, LOW: Pepperstone help search result], so Pepperstone is the likely slow one. Whether each candidate delivers instantly is [ASSUMED] until the founder tries it (a five-minute off-gateway step in S0).
- **Candidate pool** (names are public research input from `164.6.6.3.6-BROKER-SERVERS.md`; confirm each by the S0 desktop attempt): `<IC Markets>-Demo` family, Pepperstone (`Pepperstone-Demo`; published demo hostname form), Tickmill (`Tickmill-Demo`), Admirals (`AdmiralsGroup-Demo`), FxPro (`FxPro-MT5 Demo`, a name with a space: also exercises quoting), CMC Markets (`CMCMarkets-MT5-DEMO`), FundedNext (`FundedNext-Server 3`, confirmed free-trial server on the broker's own page), Dukascopy (`Dukascopy-demo-mt5-1`). Avoid numbered-per-account brokers (Exness, XM, Vantage, HFM) because the exact string comes only from the welcome email. Exclude the Vantage family (the house broker appears to be Vantage-family per Journal quotes in `ROADMAP.md`; the founder confirms) and the 2026-10-05 broker (D-03).
- **Suggested mapping, D-02 literal (four brokers):** M1 = a name-only broker (A); M2 = Pepperstone (B, the only confirmed published address); M3 = broker C (needs an address only if M3b is run; M3a is name-only); M4 = broker D.
- **M1/M2 sharing (a reasoned recommendation; do NOT adopt without a founder override recorded per the deviation policy):** D-02's stated reason is that a succeeding route contaminates the next. M1 is the control and is expected to fail without writing anything. If M1 and M2 shared broker B on the SAME account, M2's "retry by NAME" would have a clean same-account before (M1 name-only failed) and after (name works after the address succeeded), which is a stronger design than a different broker per route, and it saves a demo account. The cost is one confound: if M1 unexpectedly succeeds, B is contaminated and M2 needs a fresh broker (the control would then itself be the finding). Default to D-02 literal; offer this as an AskUserQuestion with the recommendation if the founder wants to cut accounts.
- **"Never seen" check per broker (S0/S2, yes/no):** search the bytes of `Config/servers.dat` for the candidate server name in both ASCII and UTF-16LE. Control: the house server name (typed at the prompt, never printed) must be found; if the control is not found, the file is not byte-searchable (encryption is disputed in the forum, `164.6.6.3-RESEARCH.md:316`) and the check is "no observation"; fall back to the founder's Navigator in VNC (M4's session) and the founder's knowledge of past validations. This is the optional measurement `164.6.6.3` D-03/D-14 deferred ("`servers.dat` readable, house server found as a positive control, a made-up name absent"), taken by the founder, not a service read (D-14 holds).

### 9. Validation Architecture
See the section below.

## Code Examples

Skeletons only. The planner finalizes the text, runs `python3 -I -m py_compile` on each fenced block, and keeps every value a placeholder. Both blocks below compiled cleanly in a scratch directory this session.

### The gate call (`/tmp/qz_gate.py` on the validation gateway; no secret in the file)
```python
# Source: shape of Mt5Client.login (analytics-service/services/mt5_client.py:2688-2747)
#         + _default_connect timeout (mt5_client.py:1253-1257); mt5linux 0.1.9 login/eval.
import getpass, glob, os, re, time
from mt5linux import MetaTrader5

PORT = 8001
LOGDIR = glob.glob("/config/.wine/drive_c/Program Files/MetaTrader 5/[Ll]ogs")[0]

def newest_log():
    return sorted(glob.glob(os.path.join(LOGDIR, "*.log")))[-1]

def mark():
    p = newest_log()
    return p, os.path.getsize(p)

def journal_counts(base, server, login):
    p, off = base
    with open(p, "rb") as f:
        f.seek(off)
        text = f.read().replace(b"\x00", b"").decode("latin-1")
    lines = text.splitlines()
    return {
        "j_authorized_on": sum("authorized on" in s for s in lines),
        "j_auth_failed": sum(bool(re.search(r"authorization on .* failed", s)) for s in lines),
        "j_mentions_server": sum(server in s for s in lines),
        "j_mentions_login": sum(str(login) in s for s in lines),
    }

login = int(input("demo login: "))
server = input("server (name or host:port): ")
pw = getpass.getpass("investor password: ")
ipc_ms = int(input("ipc timeout ms [45000]: ") or "45000")

m = MetaTrader5(host="localhost", port=PORT)
m._MetaTrader5__conn._config["sync_request_timeout"] = ipc_ms / 1000 + 25
base = mark()
t0 = time.monotonic()
out = {}
try:
    out["init_ok"] = bool(m.initialize(timeout=20000))
    out["login_returned"] = bool(m.login(login, password=pw, server=server, timeout=ipc_ms))
    out["last_error_code"] = m.last_error()[0]
    a = m.account_info()
    out["authorized_for_typed_login"] = a is not None and a.login == login
except Exception as exc:
    out["raised"] = type(exc).__name__          # the type only, never the text
out["elapsed_s"] = round(time.monotonic() - t0, 1)
time.sleep(10)
out.update(journal_counts(base, server, login))
print("RESULT", out)
pw = None
```

### The house park and Reading B (run from the ANALYTICS service container; reads env, prints three words)
```python
# Source: Mt5Client.login (initialize then login) as used by park_on_house_account
#         (services/mt5_probe.py:794-869); env names services/mt5_relogin.py:205-206, 220-223.
import os
from mt5linux import MetaTrader5

host = os.environ["MT5_VALIDATION_GATEWAY_HOST"]
port = int(os.environ["MT5_VALIDATION_GATEWAY_PORT"])
login = int(os.environ["MT5_LOGIN"].strip())
m = MetaTrader5(host, port)
m._MetaTrader5__conn._config["sync_request_timeout"] = 55
ini = bool(m.initialize(timeout=20000))
ok = bool(m.login(login, password=os.environ["MT5_PASSWORD"],
                  server=os.environ["MT5_SERVER"].strip(), timeout=20000))
a = m.account_info()
print("initialize:", ini, "login:", ok, "house:", "yes" if a is not None and a.login == login else "no")
```
Deliver it the way `scripts/mt5-diag.sh` does (base64 into `python3 -c "import base64;exec(...)"`), since it holds no secret, so the argv is safe.

### M3 sequence (shape; planner writes the exact lines and compile-checks any Python)
1. Under the Wine user, `umask 077`, write `/tmp/<ini>` from tty prompts: `[Common]` then `Login=`, `Password=`, `Server=`, `KeepPrivate=0`.
2. One shell line: collect the PIDs with `pgrep -f '[t]erminal64.exe'` (or the `ps -eo args` form), `kill` them, then launch `s6-setuidgid abc env WINEPREFIX=/config/.wine WINEDEBUG=-all DISPLAY=:1 wine 'C:\Program Files\MetaTrader 5\terminal64.exe' /portable '/config:Z:\tmp\<ini>' &`.
3. Poll the bridge (`initialize()` then `account_info()`) for up to ~60 s; record authorized for the typed login, seconds from launch, Journal counts.
4. `rm -f /tmp/<ini>` as soon as the terminal has started (after the first poll).
5. Restore: kill the config-launched terminal; run the park (Pattern 4), whose credentialed `initialize` relaunches `terminal64.exe /portable` with no config; then Reading B and `mt5-diag.sh` read-back.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Validation terminal "dark" to monitoring (`railway-gateway.md` step 11) | Credential-free liveness probe + scrub-row reader each session-monitor tick | Phase 164.6.8 plan 06 | A founder hold now meets a probe every ~10 min |
| Jobs terminal keeps `trades` caches | `delete_trades=1` on every `ipc_fault` scrub | Phase 164.6.6.3 plan 03 | Not relevant to the gate (validation scrub already passed 1) |
| Port-forward to VNC (`railway-gateway.md:518`, ASSUMED) | Temporary public Railway domain, then delete | 2026-10-03 stand-up | Add L6 after M4 |

**Deprecated/outdated:** `164.6.6-CONTEXT.md` S-07 "Portable mode: NO" is corrected by `164.6.6.1-CONTEXT.md` S-07 (the install directory is the data directory under both launch modes). The `ps -eo comm` terminal check is void under Wine.

## Runtime State Inventory

Not a rename/refactor/migration phase. The gate nonetheless changes runtime state on the production validation gateway, which the protocol must name so each item is cleaned or accepted.

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | Demo accounts in `Config/accounts.dat`; servers learned into `Config/servers.dat` by successful routes; demo-account lines in Journal `logs` | `accounts.dat` entries are removed by the next validation's scrub; `servers.dat` entries and Journal lines persist and are accepted (L-4 already accepts account numbers in the Journal). Record as accepted residue |
| Live service config | Temporary VNC domain on the validation gateway (M4) | Delete it and take L6 |
| OS-registered state | A config-launched `terminal64.exe` (M3); `/tmp` script and ini on the container | Kill and park (restore); `rm` both files. The container FS is ephemeral anyway |
| Secrets/env vars | Demo credentials typed on the tty only; house triple read from analytics env, never printed | None to rotate; nothing recorded |
| Build artifacts | None | None |

## Environment Availability

All probes below are for the founder's S1; this research did not touch any gateway or read any variable.

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| `railway` CLI + registered SSH key | every founder step | yes (CLI) / unknown (key) | 5.64.1 | Railway MCP is out of scope (agent-run is forbidden by D-01) |
| `python3` + `mt5linux` 0.1.9 on the gateway | Pattern 1 | yes | pinned | Run the same client from the analytics container to the validation host (different from D-01's literal; note as a deviation if used) |
| `wine`, `s6-setuidgid` | M3 launch | yes (used in the runbook commands) | n/a | none |
| `pgrep`/`pkill`, `ss`, `base64` | M3, S1 | unknown | n/a | `ps -eo args`; `kill` by PID |
| `xdotool` (or any X input tool) | route (a) headless | probably no | n/a | record "absent"; headless route (a) not available without an image change |
| Desktop MetaTrader 5 on the founder's machine | demo sourcing | assumed | n/a | each broker's website demo form |
| PROD Supabase dashboard (read) | Reading A, quiet window | yes (founder) | n/a | analytics Railway logs |
| Railway log retention | tick-phase read | current deployment only | n/a | wait for two tick lines |

**Missing with no fallback:** none found. **Missing with fallback:** `xdotool` (expected), `pgrep` (unverified).

## Validation Architecture

> `workflow.nyquist_validation` is `true` in `.planning/config.json`.

Plan 01 is a manual founder gate. Honest statement: **no automated check can show that the measurement is right or that any route works.** The founder's run is the only test of the phase's question. What can exist is cheap protection against the failure modes this repo has actually had: a leaked string in a public file, a protocol script that cannot run, and a checkpoint closed without readings.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | none for the measurement. Existing repo gates for tracked text: `scripts/check-planning-hygiene.ts` (home paths), gitleaks (`.gitleaks.toml`), `plan-anchor-verify` (`node scripts/verify-plan-anchors.mjs`) |
| Config file | none new; no new committed test |
| Quick run command | `npm run check:planning-hygiene` |
| Full suite command | not applicable: plan 01 changes no code, so no vitest or pytest run is owed |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| criterion 1 (gate) | Protocol contains no real server string, host, account number or home path | one-time grep lint (not committed) | extract the backticked server tokens from `164.6.6.3.6-BROKER-SERVERS.md` into a temp list; `grep -nFf <list> <protocol>` expects 0 hits; `npm run check:planning-hygiene` expects exit 0 | protocol file is Wave 0 |
| criterion 1 | Embedded Python snippets are syntactically valid and never print a secret-bearing name | one-time lint (not committed) | extract each fenced `python` block; `python3 -I -m py_compile` each; `grep -nE 'print\(.*(pw|password)|str\(exc|repr\(exc|traceback' <protocol>` expects 0 hits | Wave 0 |
| criterion 1 | Plan anchors resolve | existing gate | `node scripts/verify-plan-anchors.mjs <plan-path>` (CI runs `--pending`) | exists |
| criterion 1 | The checkpoint closes only with readings | manual, with a grep at close | `grep -c '_not yet taken_'` over the CONTEXT `## Live verification` block expects 0; the verdict line is present; `TODOS.md` `MT5-UNKNOWN-BROKER-SERVER-HANG-01` carries the verdict | founder act |
| criterion 1 | Gate verdict is one of a closed set | manual | verdict is exactly one of: `headless route exists: <b|c|a>` (with its measured seconds), `no headless route` | founder act |

### Sampling Rate
- **Per task commit:** `npm run check:planning-hygiene` and the one-time greps above.
- **Per wave merge:** same; there is one wave.
- **Phase gate:** VERIFICATION is `human_needed` until the readings are pasted, then `passed` with `verified_at_sha` and `drift_subjects` (project rule; never `covered_digest`).

### Wave 0 Gaps
- [ ] `164.6.6.3.6-GATE-PROTOCOL.md` (name is the planner's) in the phase directory: the protocol itself. Recommend it live in the phase directory, not in `docs/runbooks/mt5-go-live.md`, until the verdict says which route (if any) becomes a runbook step; this keeps plan 01 free of a code or runbook PR and of the CHANGELOG rule.
- [ ] No test framework install; none needed.

**What readings the gate must capture so the re-plan can derive its bounds (D-11), per route:** authorized y/n; `elapsed_s` and which side ended the call (MT5 returned versus an rpyc raise type); `last_error_code`; the four Journal counts; for M2 the by-name retry; for M3 seconds from launch to authorized and whether the by-name retry works after it; for M4 whether the dialog found the broker, whether an account was created (must be no), seconds for the search itself, and the by-name login; the `xdotool`/input-tool inventory; and for every route the park time (seconds to `house: yes`). The re-plan derives the resolve bound from the slowest success plus margin (D-11), and the new wire code's trigger from M1's failure signature.

## Security Domain

`security_enforcement` is absent in config, so it is treated as enabled. ASVS levels are not set; the relevant controls are credential handling and exposure of an unauthenticated code channel, not an application surface.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (no app auth) | n/a |
| V3 Session Management | no | n/a |
| V4 Access Control | yes (operational) | Founder-only; private network only; VNC behind its password and torn down; L6 |
| V5 Input Validation | no (no code shipped) | n/a |
| V6 Cryptography | no | Do not hand-roll; no crypto introduced |
| V7 Error handling and logging | yes | Print types, codes, booleans and counts; never exception text |
| V8 Data protection | yes | No secret in argv, tracked files, `/config`, shell history, or pasted readings |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Password in shell history or `ps` argv | Information disclosure | tty prompts only; `unset HISTFILE`; no `--session`; script file with no secret |
| Remote traceback carries the interpolated password (T-134-01) | Information disclosure | print `type(exc).__name__` only |
| Config file with a password on the container | Information disclosure | `/tmp` only, 0600, owner = Wine user, `rm` right after start |
| Public VNC left open | Elevation of privilege | temporary domain with the gateway's own VNC password; delete; L6 |
| Unauthenticated rpyc channel (T-134-03) | Elevation of privilege | unchanged: private network only; the gate adds no committed verb (D-15) |
| Public-repo leak of a server, account, host, key id or home path | Information disclosure | placeholders only; planning-hygiene and gitleaks gates; paste yes/no only |
| Concurrent client switches or scrubs the terminal mid-gate | Tampering | quiet window; tick-phase timing; no analytics deploy during the gate |
| Terminal left on a custom config or a demo account | Denial of service (validations refused) | S5 restore and S8 park with `mt5-diag.sh` read-back |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | MetaTrader Journal files are UTF-16LE (the reader is NUL-strip + latin-1, so it does not depend on it) | Pattern 2 | Control step catches it; counts would be 0 and readings void |
| A2 | `login(server="host:port")` is accepted by the Python IPC path | Q3 | That is M2, the point of the gate; no plan decision rests on it |
| A3 | `railway ssh` lands as root with a bash or ash shell whose history, if any, goes under `HOME=/config` | Pattern 3 | A history file persists on the volume; S1 reads the shell and user, step 1 unsets `HISTFILE` regardless |
| A4 | `xdotool` is absent from the gateway | Q5 | If present, route (a) could in principle be scripted; still a D-15 decision |
| A5 | `Config/servers.dat` is byte-searchable by server name | Q8 | Never-seen check becomes "no observation"; fall back to the Navigator and founder knowledge |
| A6 | `pgrep`, `ss` exist in the gateway | S1 | Use `ps -eo args` and `kill` by PID |
| A7 | Each candidate broker issues a demo account immediately in the desktop terminal | Q8 | Some brokers email credentials; add time to S0 |
| A8 | Wine maps `/tmp/x` to `Z:\tmp\x` and the terminal reads the config once at start | Q4 | M3 launch fails to find the ini; observe and adjust |
| A9 | The Open an Account search needs MetaQuotes-directory egress, which the container has | Q5 | M4 finds nothing; record it |
| A10 | The probe's `initialize()` during a founder step is harmless beyond one counted reading | Pitfall 2 | A reading is voided; repeat the step |
| A11 | The Wine-side rpyc server does not log the eval source | Pattern 3 | Demo password in gateway logs (low value) |
| A12 | The production session-monitor interval is the 600 s default | Pitfall 2 | Tick-phase timing windows shift; the log lines show the real cadence |
| A13 | A native macOS MetaTrader 5 exists for demo sourcing | Q8 | Use broker websites |
| A14 | Railway's SSH server permits `-L` forwarding via `railway ssh config` | Alternatives | Use the temporary domain |

## Open Questions

1. **Should M1 and M2 share one broker and account (a stronger before/after), or stay four brokers per D-02 literal?**
   - Known: D-02's reason is contamination by a succeeding route; M1 is expected to fail and write nothing.
   - Unclear: whether the founder wants to trade a possible confound for one fewer demo account.
   - Recommendation: keep D-02 literal; ask once through AskUserQuestion with the sharing option as the recommended alternative only if account sourcing is slow. Record any override in CONTEXT and the ROADMAP.
2. **Does the founder's gateway shell offer `pgrep`, `ss` and a Python 3 with `mt5linux`?** S1 answers it; the protocol must branch on the answer (fallbacks above).
3. **Should the verdict also record which of M3a (name) and M3b (address) was run?** Recommend yes: they are different claims (undocumented name-only versus documented address).
4. **Is the validation gateway's existing `servers.dat` byte-searchable?** S2's control answers it. If not, the never-seen check for brokers C and D falls to VNC (M4's session) and memory.
5. **Which interval does production's session monitor actually use?** Read from the log cadence in S0, not from a variable.

## Sources

### Primary (HIGH confidence)
- Repo files read this session: `deploy/mt5-gateway/railway-gateway.md` (bridge process tree, posture caveats, VNC section, step 4a, step 10-11), `docs/runbooks/mt5-go-live.md` (Step 2, 2a, 2c, Reading A/B, L1-L7, L-H3b, Step 2d), `scripts/mt5-diag.sh`, `analytics-service/services/mt5_client.py` (`login`, `_default_connect`, `assert_session_authorized`, timeouts), `services/mt5_probe.py` (`park_on_house_account`), `services/mt5_validation_liveness.py`, `services/mt5_session_monitor.py`, `services/mt5_outage_alert.py`, `services/mt5_session_episodes.py` (threshold), `services/mt5_concurrency.py` (lease), `services/mt5_terminal_scrub.py` (boot mark, scrub triggers), `services/mt5_relogin.py` (env names), `.planning/phases/164.6.6.1-*/164.6.6.1-CONTEXT.md` (spike S-02..S-11), `164.6.5-02-SUMMARY.md`, `164.6.6-CONTEXT.md` (stand-up S-01..S-08), `164.6.6.3-RESEARCH.md` (item 9), `TODOS.md` `MT5-UNKNOWN-BROKER-SERVER-HANG-01`.
- `mt5linux` 0.1.9 wheel source (`__init__.py`, `__main__.py`), read in a scratch directory.
- `railway --version`, `railway --help`, `railway ssh --help`, `railway domain --help`, run locally (no network to Railway, no gateway touched).
- MetaQuotes: https://www.metatrader5.com/en/terminal/help/start_advanced/start (command-line keys and config file), https://www.metatrader5.com/en/terminal/help/startworking/authorization (manual server `[address]:[port]`), https://www.metatrader5.com/en/terminal/help/startworking/acc_open (demo steps), https://www.metatrader5.com/en/terminal/help/start_advanced/structure (Config/Logs layout), https://www.mql5.com/en/docs/python_metatrader5/mt5login_py, https://www.mql5.com/en/docs/python_metatrader5/mt5initialize_py.

### Secondary (MEDIUM confidence)
- https://pepperstone.com/en-eu/help-and-support/trading-platforms/how-do-i-login-to-mt4-5-on-a-pc-mac/ (hostname form, fetched this session).
- https://docs.railway.com/cli/ssh (interactive vs piped, `--session` tmux).
- https://brokeree.com/articles/set-up-a-new-trader-server-for-brokers/ (global server list).
- linuxserver `docker-baseimage-kasmvnc` Dockerfile (`DISPLAY=:1`, `HOME=/config`, no `xdotool` in its apt list); upstream gateway image Dockerfile and `start.sh` (`gmag11/MetaTrader5-Docker-Image`, main branch, may differ from image 2.3).

### Tertiary (LOW confidence)
- https://www.mql5.com/en/forum/478716 and https://www.mql5.com/en/forum/443248 (unknown server times out; search broker first; copy `servers.dat`).
- https://github.com/TradeTrack-Journal/tradetrack-mt5-server (the `/portable /login /password /server` line).
- Search-snippet claims for IG and HFM hostnames and Pepperstone's emailed demo credentials; none verified by a successful page fetch.

## Metadata

**Confidence breakdown:**
- Standard stack / call shape: HIGH. Every element is read from the repo or the wheel source; the one gap (no recorded direct-Wine one-off call) is stated.
- Safety envelope: HIGH for what the analytics code does; MEDIUM for how the probe's `initialize()` interacts with an in-flight `login()` (inferred from process-global module state, not measured).
- MetaQuotes behaviour for routes (a), (b), (c): LOW by design; the documented facts are listed and the rest is the gate's output.
- Pitfalls: MEDIUM-HIGH; each cites its repo measurement.
- Demo sourcing: MEDIUM-LOW; instant-credential delivery per broker is unverified.

**Research date:** 2026-10-15
**Valid until:** 2026-10-29 (broker pages, the gateway image digest and Railway CLI move quickly); re-measure the liveness-probe and scrub symbols at plan time, since this repo's citations drift.
