# Phase 276 MT5SERVERLEARN — criterion 1 gate protocol (founder-run)

**Date:** 2026-10-15. **Status:** measurement only; builds nothing (D-14); adds no remote verb (D-15).

The gate answers one question by measurement: can a headless MetaTrader 5 terminal authorize on a
broker server it has never seen? It runs on the VALIDATION terminal only (D-01, D-02, D-04).

⛔ **Every step is a FOUNDER act.** No agent touches either gateway, Railway, a broker or PROD for
these steps (D-01).
⛔ **Paste yes/no, seconds, counts, error codes and kinds only.** Never a server string, account
number, password, host or service name, key id or user name. The readings go to
`276-CONTEXT.md` under `## Live verification`.
⛔ **Placeholders only. The repo is public.**
⛔ **The jobs terminal is never used** (CONTEXT, Standing constraints).
⛔ **Do not validate any key in the wizard, and do not merge anything that redeploys the analytics
service, from S0 until S8 is done** (RESEARCH Pitfall 1).

## Placeholders

| Placeholder | Meaning |
|---|---|
| `<validation-gateway>` | The Railway service name of the validation gateway. Read it from the dashboard. Never paste it. |
| `<analytics-service>` | The Railway service name of the analytics service. Never paste it. |
| `<job-gateway>` | The jobs gateway. Named here only so it can be EXCLUDED. No step touches it. |
| `<Broker-1>-Demo` | Slot M1 (control, by name). A never-seen demo broker. |
| `<Broker-2>-Demo` | Slot M2 (route b, host:port, then retry by name). Its own help page must publish its demo server as a hostname or a `host:port`. |
| `<Broker-3>-Demo` | Slot M3 (route c, startup config). Prefer a broker whose page also publishes a `host:port`, so M3b can run. |
| `<Broker-4>-Demo` | Slot M4 (route a, broker search in VNC). |
| `<Broker-5>-Demo` | SPARE. Used only to repeat ONE reading voided by a mid-gate validation, or for a founder-approved extra variant under the S9 rule. A second void goes to the founder through AskUserQuestion. |
| `<demo-login>` | A demo account number. Typed at a script prompt only. |
| `<demo-host>[:<port>]` | A broker's published demo address. Typed at a script prompt only. |

**Slot mapping (D-02, literal).** Broker-1 is M1, Broker-2 is M2, Broker-3 is M3 and Broker-4 is M4.
Each slot is a different broker, and each is one the validation terminal has never seen.

**Exclusions (D-03, D-02).** Never use the house broker's own family, and never use the broker whose
key hung on 2026-10-05. The 2026-10-05 broker is treated as possibly known on either terminal. Do not
open a demo account at either.

**RESEARCH Open Question 1 is NOT adopted.** M1 and M2 do not share one broker. Any such founder
override must be recorded in CONTEXT and in the ROADMAP before it is used (global deviation policy).

## How this protocol is delivered and run

The orchestrator hands over ONE S-step at a time. Each S-step is self-contained: it repeats every
command it needs, and it reaches the Appendix A scripts only through their `/tmp/qz_*.py` names,
which its precondition checks exist.

**Three shells.**
- **Shell L** is the founder's laptop, at the repo root. It is needed for `scripts/mt5-diag.sh` and
  for `railway domain`. One-shot commands run from Shell L (Reading B, `mt5-diag.sh`) carry no secret
  in their argv.
- **Shell G** is an interactive `railway ssh --service <validation-gateway>` with no command
  argument.
- **Shell A** is an interactive `railway ssh --service <analytics-service>`.

The tmux-session option of `railway ssh` is never used, because it installs tmux on the gateway
(RESEARCH Pattern 3).

**History.** The first command in every Shell G and Shell A session is
`unset HISTFILE; set +o history 2>/dev/null`. The last is `history -c 2>/dev/null`. Reason: the base
image sets `HOME=/config`, a persistent volume (RESEARCH Pattern 3).

**Credentials** are typed only at script prompts: `input()` for the login and server, and `getpass`
for the investor password. They are never put in an argv, an env assignment on a command line, a file
on `/config`, or a pasted reading.

**Halt rules.** Each stops the gate and returns to the orchestrator:
- any Fail bullet;
- an identity mismatch in S1;
- M1 authorizing in S3 (the control did not reproduce);
- a failed M3 restore in S5;
- a validate-site or scrub line in the analytics logs, or a Reading A validate-site row, inside the
  gate window. The readings since the last clean check are void. ONE voided reading is repeated, on
  Broker-5 if its broker is already spent; a second void goes to the founder;
- the founder aborting at any point.

**On ANY halt, the orchestrator hands over `### Halt clean-up` FIRST**, before any AskUserQuestion.
Its Record line travels with the halt signal.

Every measured step's precondition includes "no validate-site or scrub line in the analytics logs
since the previous step's Record".

**Absence needs a control** (RESEARCH Pattern 2). A Journal count of 0 is a reading only if SOME
window read by the same reader shows `j_authorized_on >= 1`. That can be S2's control, or any later
window, such as the A4 switch-back from a demo account after S3, and it qualifies the earlier
absence readings retroactively. Record which control window qualified which reading. If no window
ever reads 1 or more, every Journal absence is "no observation". A 0 on S2's same-account control
alone does not void anything.

**Interpreter (a stated choice inside D-01).** Every script runs as the Linux `python3` mt5linux
client on loopback port 8001 of `<validation-gateway>`. That call executes inside the bridge's Wine
`python.exe` with its MetaTrader5 package, which is D-01's interpreter. A second MetaTrader5 client
launched directly under Wine is not used (RESEARCH Alternatives).

**Step timing.** Start each measured call about 60 s after a `mt5 validation liveness: state=` line
in the analytics logs, so the next liveness tick is more than 8 minutes away (RESEARCH Pitfall 2).
The cadence is read from the logs, not from a variable.

### S0 — preflight, off the gateway (D-01, D-02, D-03)

**Where:** Shell L, a browser, and the founder's own desktop MetaTrader 5. **Precondition:** none.

1. Open five DEMO accounts, one per slot (Broker-1 to Broker-4, plus spare Broker-5), at five
   different brokers picked from `.planning/milestones/v1.20-phases/164.6.6.3.6-mt5serverlearn-a-broker-server-the-terminals-can-reach-is-le/164.6.6.3.6-BROKER-SERVERS.md`:
   - Prefer brokers whose demo server is a single published name. Avoid brokers that assign
     numbered per-account servers.
   - Exclude the house broker family and the 2026-10-05 broker.
   - The Broker-2 slot (M2) must be a broker whose OWN help page publishes its demo server as a
     hostname or a `host:port`.
   - Prefer a Broker-3 slot (M3) whose own page also publishes a `host:port`, so M3b can run. If
     none is available, record "Broker-3 address: none".
   - Note each account's exact server NAME, login and investor (read-only) password privately,
     never in the repo.
   - Use the desktop terminal's demo dialog where it issues credentials at once; otherwise use the
     broker's website (RESEARCH Q8; assumption A7).
2. Confirm from memory that no key at any of the five brokers was ever validated in production.
   Record yes/no per slot. The byte check comes in S2.
3. Confirm `railway ssh` works with a registered key (`railway ssh keys` lists at least one), and
   read the validation gateway's and the analytics service's names from the Railway dashboard,
   without pasting them.
4. Quiet window, per the S-11 recipe (RESEARCH Q7):
   - the analytics logs show no validate-site lines in the last 10 minutes;
   - Reading A (copy the runbook's dashboard instructions verbatim: `docs/runbooks/mt5-go-live.md`,
     "Reading A, a handover row"; PRODUCTION; a read, so no marker query) shows no
     `validate_wizard` or `validate_worker` row in that window;
   - no MT5 validation job is open;
   - no analytics deploy is pending.
5. Note the UTC times of the last two `mt5 validation liveness: state=` lines, and record the
   cadence in seconds.

- **Pass:** 5/5 accounts, every slot never-seen yes, quiet window yes.
- **Fail:** fewer than five distinct eligible brokers. Halt; the orchestrator asks the founder. Never
  reuse a broker silently.
- **Record:** accounts sourced N/5, Broker-3 address yes/no, never-seen per slot yes/no, quiet window
  yes/no, tick cadence in seconds, gate window start in UTC.

### S1 — read-only inventory (Shell G, then Shell A)

**Where:** Shell G, then Shell A. **Precondition:** S0 passed. Every command is read-only.

1. Open Shell G (`railway ssh --service <validation-gateway>`) and run the history-off line:
   ```sh
   unset HISTFILE; set +o history 2>/dev/null
   ```
2. Shell kind and user. Read both; paste only the shell kind and root yes/no:
   ```sh
   echo "$0"; id -un
   ```
3. Tool presence:
   ```sh
   for t in python3 wine s6-setuidgid pgrep ss base64 xdotool xte ydotool wmctrl; do
     if command -v "$t" >/dev/null 2>&1; then echo "$t yes"; else echo "$t no"; fi
   done
   ```
4. Process counts. Use the `ps -eo args` form only, because a `comm` match never sees a Wine process
   (RESEARCH Pitfall 6):
   ```sh
   ps -eo args | grep -c '[t]erminal64.exe'
   ps -eo args | grep -cE '[m]t5linux|[s]erver.py'
   ps -eo args | grep '[t]erminal64.exe' | grep -c 'config:'
   ```
   The first is the terminal count, expected 1. The second is the bridge count, expected at least 1.
   The third is the BASELINE config-argument count. Record it. Every later restore compares against
   this baseline, not against a hard-coded 0.
5. Paths, existence only, and the `servers.dat` size in bytes:
   ```sh
   I="/config/.wine/drive_c/Program Files/MetaTrader 5"
   ls -d "$I" >/dev/null 2>&1 && echo "install dir yes" || echo "install dir no"
   ls -d "$I"/[Ll]ogs >/dev/null 2>&1 && echo "logs dir yes" || echo "logs dir no"
   ls -d "$I"/[Cc]onfig >/dev/null 2>&1 && echo "config dir yes" || echo "config dir no"
   wc -c "$I"/[Cc]onfig/servers.dat 2>/dev/null || echo "servers.dat no"
   ```
   Paste the byte count only, not the path.
6. Bridge port:
   ```sh
   ss -tln | grep -c ':8001'
   ```
   If `ss` is absent, use a socket connect instead:
   ```sh
   python3 -c 'import socket; s=socket.socket(); s.settimeout(3); print("open", "yes" if s.connect_ex(("127.0.0.1", 8001)) == 0 else "no")'
   ```
7. Client versions (rpyc major only; mt5linux expected 0.1.9):
   ```sh
   python3 -c 'import importlib.metadata as m; print("rpyc major", m.version("rpyc").split(".")[0]); print("mt5linux", m.version("mt5linux"))'
   ```
8. Identity guard, so the gate never runs on the jobs terminal. In Shell G, print the first 8 hex
   digits of the sha256 of `RAILWAY_PRIVATE_DOMAIN`:
   ```sh
   python3 -c 'import hashlib,os; v=os.environ.get("RAILWAY_PRIVATE_DOMAIN",""); print("gateway digest", hashlib.sha256(v.encode()).hexdigest()[:8] if v else "empty")'
   ```
   Then close Shell G with `history -c 2>/dev/null` and `exit`. Open Shell A
   (`railway ssh --service <analytics-service>`), run the history-off line, and print the same digest
   prefix for `MT5_VALIDATION_GATEWAY_HOST` and for `MT5_GATEWAY_HOST`:
   ```sh
   unset HISTFILE; set +o history 2>/dev/null
   python3 -c 'import hashlib,os; [print(k, hashlib.sha256(os.environ[k].encode()).hexdigest()[:8] if os.environ.get(k) else "empty") for k in ("MT5_VALIDATION_GATEWAY_HOST", "MT5_GATEWAY_HOST")]'
   history -c 2>/dev/null
   ```
   The founder compares the prefixes by eye and records "validation match: yes/no" and "jobs match:
   yes/no". That `RAILWAY_PRIVATE_DOMAIN` equals the host the analytics service dials is an
   ASSUMPTION. If it is empty, record "no observation" and confirm the service by its dashboard name
   instead. Never paste a digest, only the two yes/no readings.
9. Input-tool inventory for route (a): the `xdotool`, `xte`, `ydotool` and `wmctrl` lines from item 3,
   plus a Python X11 binding check, run in a Shell G session (reopen it and run the history-off line
   first if it was closed):
   ```sh
   python3 -c 'import Xlib' 2>/dev/null && echo "Xlib yes" || echo "Xlib no"
   ```
   State plainly: nothing is installed to make route (a) work. Installing anything is an image change
   (164.6.5 D-05) and a posture change (D-15).
10. Close every open shell with `history -c 2>/dev/null` and `exit`.

- **Pass:** one terminal process, bridge up, the install, logs and Config dirs present, validation
  match yes, jobs match no.
- **Fail:** anything else, with the halt rule. An identity mismatch halts the gate.
- **Record:** every item above as yes/no or counts, including the baseline config count.

### S2 — baseline and positive controls (Shell G and Shell A)

**Where:** Shell G, Shell A and Shell L. **Precondition:**
- S1 passed, and no validate-site or scrub line is in the analytics logs since S1's Record;
- Reading B (item 3) prints `house: yes` before any measured call. This step is where the baseline
  is first taken;
- the Appendix A scripts are pasted in item 2, and their `ls` check in item 2 shows all five.

1. Open Shell G (`railway ssh --service <validation-gateway>`) and Shell A
   (`railway ssh --service <analytics-service>`). In each, run the history-off line first:
   ```sh
   unset HISTFILE; set +o history 2>/dev/null
   ```
2. Paste the scripts and compile-check each, using the paste recipe in `## Appendix A — scripts`.
   A1, A2, A3 and A5 go into Shell G. A4 goes into Shell A. Then check they exist:
   ```sh
   ls /tmp/qz_*.py
   ```
   Shell G lists `qz_gate.py`, `qz_seen.py`, `qz_watch.py` and `qz_m3.py`. Shell A lists
   `qz_park.py`.
3. Reading B against the validation terminal, in Shell L. It is read-only, takes no lease, and prints
   yes/no only:
   ```sh
   railway ssh --service <analytics-service> "python3 -c 'import os; \
     from mt5linux import MetaTrader5; \
     m=MetaTrader5(host=os.environ[\"MT5_VALIDATION_GATEWAY_HOST\"], port=int(os.environ[\"MT5_VALIDATION_GATEWAY_PORT\"])); \
     ok=m.initialize(); a=m.account_info(); \
     print(\"initialize:\", bool(ok), \"authorized:\", a is not None, \
           \"house:\", \"yes\" if a is not None and str(a.login) == os.environ.get(\"MT5_LOGIN\", \"\").strip() else \"no\")'"
   ```
   Expect `house: yes`. If it prints a traceback instead, record "read failed" and halt. Never paste
   the traceback.
4. Positive control for the Journal reader. Wait for a `mt5 validation liveness: state=` line in the
   analytics logs and start about 60 s after it. In Shell G run `python3 /tmp/qz_watch.py`. When it
   prints `marked`, go to Shell A and run `python3 /tmp/qz_park.py` (a house re-login). Once it prints
   its `PARK` line, press Enter in Shell G. Record `j_authorized_on`. A 0 here does not void anything
   by itself: per the delivery rules, a later window that reads 1 or more qualifies the earlier
   absence readings.
5. Positive control for the `servers.dat` reader. In Shell G run `python3 /tmp/qz_seen.py`. At the
   hidden prompt type the house server's name, taken from the analytics service's variables in the
   Railway dashboard and never pasted. Expected: `found: yes`. If it reads no, the file is not
   byte-searchable, and every never-seen check in this gate is "no observation" (RESEARCH A5).
6. In the same script run, type a made-up name. Expected: `found: no`.
7. In the same script run, type the server NAMES of Broker-1 to Broker-4 in turn. Expected: `found:
   no` for each. A yes disqualifies that slot, and the gate halts to source another broker. Then
   press Enter on an empty prompt to finish.
8. Close both shells with `history -c 2>/dev/null` and `exit`.

- **Pass:** Reading B `house: yes`, and the control reads in items 5 and 6 as expected (house yes,
  made-up no), and slots 1 to 4 read no.
- **Fail:** Reading B is not `house: yes`, or any slot reads yes. Halt.
- **Record:** Reading B yes/no, park seconds, control count (`j_authorized_on`), house found yes/no,
  made-up found yes/no, and slot 1 to 4 found yes/no.

### S3 — M1 control: login() by NAME at a never-seen broker (D-04)

**Where:** Shell G and Shell A. **Precondition:**
- the previous step's Record shows `house: yes` (Reading B or a park);
- the scripts this step uses exist. In Shell G: `ls /tmp/qz_gate.py /tmp/qz_seen.py /tmp/qz_watch.py`.
  In Shell A: `ls /tmp/qz_park.py`;
- no validate-site or scrub line in the analytics logs since the previous step's Record.

1. Open Shell G and Shell A, and run the history-off line in each:
   ```sh
   unset HISTFILE; set +o history 2>/dev/null
   ```
2. Wait for a `mt5 validation liveness: state=` line in the analytics logs. Start item 3 about 60 s
   after it.
3. In Shell G run `python3 /tmp/qz_gate.py`. Type the Broker-1 demo login, the Broker-1 server NAME,
   the investor password at the hidden prompt, and press Enter on the IPC default (45000). Wait for
   its `RESULT` line.
   - Expected: the 2026-10-05 signature. A hang of about 45 s, not authorized, and
     `j_mentions_server` 0.
4. Run `python3 /tmp/qz_seen.py` in Shell G and type the Broker-1 name at the hidden prompt. Record
   found yes/no. Press Enter on an empty prompt to finish.
5. Switch back and take a control window. In Shell G run `python3 /tmp/qz_watch.py`. When it prints
   `marked`, run `python3 /tmp/qz_park.py` in Shell A. When it prints its `PARK` line, press Enter in
   Shell G. Record `house: yes` and the park seconds. The `j_authorized_on` of this switch-back is a
   control window: record whether it read 1 or more, and which absence readings it qualifies.
6. Close both shells with `history -c 2>/dev/null` and `exit`.

- **Pass:** M1 read as expected (not authorized), and the park read `house: yes`.
- **Fail / halt rule:** if M1 authorizes (`authorized_for_typed_login` true), the control did not
  reproduce. Stop. The orchestrator takes it to the founder (AskUserQuestion) before any further
  step. Record it as a finding. A park that does not read `house: yes` also halts.
- **Record:** M1 `authorized_for_typed_login`, `connected`, `elapsed_s`, `ended_by`,
  `last_error_code`, `raised`, the four Journal counts, `log_rolled`; found yes/no for Broker-1; park
  `house` and seconds; control-window `j_authorized_on` and which readings it qualifies.

### S4 — M2 route (b): login() with host:port, then a retry by NAME (D-04, D-05)

**Where:** Shell G and Shell A. **Precondition:**
- the previous step's Record shows `house: yes`;
- the scripts exist. In Shell G: `ls /tmp/qz_gate.py /tmp/qz_seen.py`. In Shell A:
  `ls /tmp/qz_park.py`;
- no validate-site or scrub line in the analytics logs since the previous step's Record.

1. Open Shell G and Shell A, and run the history-off line in each:
   ```sh
   unset HISTFILE; set +o history 2>/dev/null
   ```
2. Wait for a `mt5 validation liveness: state=` line. Start item 3 about 60 s after it. The calls in
   this step must finish within about 8 minutes of that line. If they will not, stop at a Record
   boundary and wait for the next liveness line.
3. In Shell G run `python3 /tmp/qz_seen.py`, type the Broker-2 NAME, and expect no. Press Enter on an
   empty prompt.
4. In Shell G run `python3 /tmp/qz_gate.py` with the Broker-2 demo login and the broker's published
   address form as the server (`<demo-host>[:<port>]`), IPC 45000. If it is not authorized, and the
   published form carried no port, run it once more with `<demo-host>:443`. Record the two forms as
   separate readings.
5. In Shell G run `python3 /tmp/qz_seen.py` and type the Broker-2 NAME. Record whether the address
   login taught the name (found yes/no). Press Enter on an empty prompt.
6. In Shell A run `python3 /tmp/qz_park.py`. Expect `house: yes`.
7. In Shell G run `python3 /tmp/qz_gate.py` again with the SAME account, this time by NAME. This
   measures the retry from the house state, not from the demo session.
8. In Shell A run `python3 /tmp/qz_park.py`. Expect `house: yes`.
9. Close both shells with `history -c 2>/dev/null` and `exit`.

- **Pass:** both parks read `house: yes`.
- **Fail:** a park does not read `house: yes`. Halt.
- **Record:** each reading's `authorized_for_typed_login`, `connected`, `elapsed_s`, `ended_by`,
  `last_error_code`, and Journal counts (published form, `:443` form if run, by-name retry); found
  yes/no before and after; both park seconds.

### S5 — M3 route (c): startup config with Server= (D-04, D-15)

**Where:** Shell G (as root), Shell A and Shell L. **Precondition:**
- the previous step's Record shows `house: yes`, and S1 recorded root yes;
- the scripts exist. In Shell G: `ls /tmp/qz_m3.py /tmp/qz_seen.py /tmp/qz_gate.py`. In Shell A:
  `ls /tmp/qz_park.py`;
- no validate-site or scrub line in the analytics logs since the previous step's Record;
- the S1 baseline config-argument count is at hand.

Two separate readings on Broker-3.
- **M3a:** `Server=<Broker-3 NAME>`. This is the third-party lead and is undocumented.
- **M3b:** `Server=<demo-host>:<port>`, the documented `[Common] Server` form. Run it only if M3a did
  not authorize AND A2 still reads the Broker-3 name as not found. Otherwise record "M3b not run" and
  why.

1. Open Shell G and Shell A, and run the history-off line in each:
   ```sh
   unset HISTFILE; set +o history 2>/dev/null
   ```
2. In Shell G run `python3 /tmp/qz_seen.py`, type the Broker-3 NAME, and expect no. Press Enter on
   an empty prompt.
3. **M3a.** Wait for a `mt5 validation liveness: state=` line. About 60 s after it, run
   `python3 /tmp/qz_m3.py` in Shell G. Type the Broker-3 demo login, the Broker-3 server NAME as the
   `Server=` value, the investor password at the hidden prompt, and `ascii` for the encoding. When it
   prints that the ini is written, press Enter. Wait for its `RESULT` line (up to about two minutes).
4. **Restore, now, before anything else.** Run the MANDATORY RESTORE below. It is needed even when the
   reading authorized.
5. If ascii was refused with `j_mentions_server` 0, allow ONE retry with `utf-16` for the encoding:
   run item 3 again with that encoding, then the MANDATORY RESTORE again. Record the encoding used.
6. **M3b**, only if the conditions above hold. Run item 3 with the `Server=` value
   `<demo-host>:<port>`, then the MANDATORY RESTORE again.
7. Follow-up, only if an M3 reading authorized. In Shell G run `python3 /tmp/qz_seen.py` and type the
   Broker-3 NAME: did the success teach the name (found yes/no). Then, in the tick window, run
   `python3 /tmp/qz_gate.py` with the same account by NAME and record the reading, then run the park
   in Shell A.
8. Close both shells with `history -c 2>/dev/null` and `exit`.

**MANDATORY RESTORE after M3, every time, including a failed or aborted M3.** Run these in order:
1. Kill the config-launched terminal. In Shell G:
   ```sh
   kill $(ps -eo pid,args | grep '[t]erminal64.exe' | sed 's/^ *\([0-9][0-9]*\) .*/\1/')
   ```
2. Immediately run the park in Shell A. Its credentialed `initialize()` relaunches
   `terminal64.exe /portable` on the default config:
   ```sh
   python3 /tmp/qz_park.py
   ```
3. Check there is still one terminal process, and that the config count equals the S1 baseline. In
   Shell G:
   ```sh
   ps -eo args | grep -c '[t]erminal64.exe'
   ps -eo args | grep '[t]erminal64.exe' | grep -c 'config:'
   ```
4. In Shell L, from the repo root, read the capabilities back:
   ```sh
   MT5_DIAG_SERVICE=<validation-gateway> ./scripts/mt5-diag.sh
   ```
   Pass needs `connected` true, `trade_allowed` true and `tradeapi_disabled` false (the `[Experts]`
   keys are back; RESEARCH Pitfall 3).
5. In Shell G, `ls /tmp/qz_gate.ini` must fail (no such file).

A failed restore halts the gate until it is fixed. Never leave the validation terminal on the gate's
ini.

- **Pass:** every M3 run is followed by a restore that reads `house: yes`, one terminal process, config
  count at the S1 baseline, `connected` true, `trade_allowed` true, `tradeapi_disabled` false, and no
  ini.
- **Fail:** a failed restore. Halt, and hand over `### Halt clean-up`.
- **Record:** for M3a and M3b (and the utf-16 retry if run): `authorized_for_typed_login`,
  `connected`, `seconds_from_launch`, `last_error_code`, `raised`, the Journal counts,
  `terminal_processes`, `ini_removed`, the encoding used, "M3b not run" with the reason if so;
  found yes/no after; the restore read-back (house, config count, the three capability values, ini
  gone); "flags variant: not run".

### S6 — M4 route (a): broker search in VNC, stop before creating an account (D-04)

**Where:** Shell L, the founder's browser, Shell G and Shell A. **Precondition:**
- the previous step's Record shows `house: yes`;
- the scripts exist. In Shell G: `ls /tmp/qz_seen.py /tmp/qz_gate.py`. In Shell A:
  `ls /tmp/qz_park.py`;
- no validate-site or scrub line in the analytics logs since the previous step's Record.

1. In Shell L, record the domain count on the validation gateway:
   ```sh
   railway domain list --service <validation-gateway>
   ```
   If your CLI has no list subcommand, read the count in the dashboard's networking settings for the
   service. This count is the S6 pre-count.
2. Create the temporary domain:
   ```sh
   railway domain --service <validation-gateway> --port 3000
   ```
3. Open it in the founder's browser, behind the gateway's own VNC password.
4. In the terminal GUI, open File → Open an Account. Type the Broker-4 company name and press "Find
   your broker". Time the search with a stopwatch. Record whether the dialog found the broker (found
   / not found / needs a further step, in words).
5. Select the server, then press Cancel BEFORE any account step. Never press OK, and never
   double-click an account. Either one logs the validation terminal into that account (runbook L3
   guard).
6. Open Shell G, run the history-off line, and run `python3 /tmp/qz_seen.py`. Type the Broker-4 NAME:
   did the search alone write `servers.dat`, yes/no. This is RESEARCH assumption A2. Press Enter on an
   empty prompt.
7. Wait for a `mt5 validation liveness: state=` line. About 60 s after it, in Shell G run
   `python3 /tmp/qz_gate.py` with the Broker-4 demo login and the Broker-4 server NAME, IPC 45000.
   Then, in Shell A (history-off line first), run `python3 /tmp/qz_park.py`.
8. Record the input-tool inventory from S1. State "can run with no human". The answer is "no, not
   with the image as shipped" when no input tool is present. If one IS present, a scripted try is a
   founder decision through the orchestrator, at a fifth never-seen broker. It is never in the default
   run, and nothing is installed.
9. Leave the domain up only until S7. Close Shell G and Shell A with `history -c 2>/dev/null` and
   `exit`.

- **Pass:** the dialog was described, no account was created, and the park read `house: yes`.
- **Fail:** an account was created, or the park does not read `house: yes`. Halt, and hand over
  `### Halt clean-up`.
- **Record:** dialog result in words, search seconds, account created (must be no), servers.dat
  written by the search yes/no, the by-name login `authorized_for_typed_login`, `connected`,
  `elapsed_s`, `ended_by`, `last_error_code`, Journal counts, park seconds, "can run with no human"
  yes/no and the input-tool inventory.

### S7 — VNC teardown and L6

**Where:** Shell L and the founder's browser. **Precondition:** S6 ran, or a temporary domain exists.

1. Delete the temporary domain (use the generated domain name, never paste it):
   ```sh
   railway domain delete <the generated domain> --service <validation-gateway>
   ```
2. List the domains again. The count is back to the S6 pre-count:
   ```sh
   railway domain list --service <validation-gateway>
   ```
3. The domain URL no longer loads in the browser.
4. Record L6 in the runbook's terms (`docs/runbooks/mt5-go-live.md`, "L6 — VNC port 3000 on BOTH
   gateways"): reachable publicly, torn down, or port-forward only.

- **Pass:** not publicly reachable.
- **Fail:** the domain still loads, or the count is above the pre-count. Repeat items 1 to 3. Do not
  continue to S8 until it passes.
- **Record:** domain count at the pre-count yes/no, URL loads yes/no, L6 reading.

### S8 — final park and clean-up

**Where:** Shell A, Shell G and Shell L. **Precondition:** S7 passed. Any shell opened here starts
with the history-off line.

1. In Shell A run the park:
   ```sh
   python3 /tmp/qz_park.py
   ```
   Expect `house: yes`, and note the park seconds.
2. Take Reading B (the command in S2 item 3, from Shell L). In Shell L run:
   ```sh
   MT5_DIAG_SERVICE=<validation-gateway> ./scripts/mt5-diag.sh
   ```
   Read `connected`, `trade_allowed` and `tradeapi_disabled`. In Shell G check the terminal process
   count is 1 and the config count equals the S1 baseline:
   ```sh
   ps -eo args | grep -c '[t]erminal64.exe'
   ps -eo args | grep '[t]erminal64.exe' | grep -c 'config:'
   ```
3. Reading A over the whole gate window (the runbook's "Reading A, a handover row"): zero validate-site
   rows, and the analytics logs show no validate-site or scrub line. Otherwise the affected readings
   are void.
4. Remove the throwaway files in Shell G and Shell A, then count what is left (expect 0):
   ```sh
   rm -f /tmp/qz_*.py /tmp/qz_gate.ini /tmp/__pycache__/qz_*
   ls /tmp/qz_* 2>/dev/null | wc -l
   ```
5. Run `history -c 2>/dev/null` and `exit` in both shells.

- **Pass:** `house: yes`, `connected` true, `trade_allowed` true, `tradeapi_disabled` false, terminal
  processes 1, config count equal to the S1 baseline, validate-site rows in the window 0, and `/tmp`
  count 0 on both shells.
- **Fail:** any of these is not met. Repeat the failing item. A voided reading is repeated per the
  halt rules.
- **Record:** yes/no and counts: park `house` and seconds, the three capability values, terminal
  processes, config count at baseline yes/no, validate-site rows in the window, `/tmp` count per
  shell.

### S9 — verdict (criterion 1)

**Where:** the orchestrator, from the pasted Record lines. **Precondition:** S0 to S8 have Record
lines, and S8 passed.

Derivation rules, stated so they cannot be over-read:
- **Route b** exists when an M2 address reading has `authorized_for_typed_login` and `connected` both
  true. Its seconds are that reading's `elapsed_s`.
- **Route c** exists when M3a or M3b authorized. Its seconds are `seconds_from_launch`, and the record
  names which form did it.
- **Route a** is headless ONLY if the search found the broker, the by-name login then authorized, AND
  the search was driven with no human. A human-only success is recorded as `a: human-only`, which is
  NOT a headless route. It is the Step 2d manual remedy.
- The verdict is exactly one line from a closed set:
  - `headless route exists: <route> (<seconds> s)`, with further routes separated by `; ` in the order
    b, c, a;
  - `no headless route`.
- Supporting readings that feed the re-plan (D-11 bound, D-10 trigger, D-05/D-06 identity) are listed
  under the verdict, not folded into it: M1's failure signature, M2's by-name retry, and each route's
  park seconds.
- **No under-measured negative.** If no route authorized AND M3b or the flags variant was not run,
  `no headless route` is NOT emitted. The orchestrator brings it to the founder through
  AskUserQuestion with two options:
  - run the missing variant at a fresh never-seen demo (Broker-5 or a new one). The flags variant puts
    the demo password briefly into a process argv, a risk the founder accepts or not;
  - accept the gap. That is recorded in CONTEXT and the ROADMAP, and named in the verdict's supporting
    readings.

  Only after that decision is the verdict line written.
- A halted gate has no verdict. `### Halt clean-up` runs first, and its Record goes back with the halt
  signal.

- **Pass:** the verdict is one line from the closed set, with the supporting readings listed under it.
- **Fail:** a halted gate, an unresolved under-measured negative, or a verdict outside the closed set.
- **Record:** the verdict line and its supporting readings, in the `Gate verdict` line of the
  template.

### Halt clean-up

**Where:** Shell L, Shell G and Shell A. If a shell is closed, reopen it and run the history-off line
first. **Precondition:** none. It must be runnable from any point, including mid-S5 and mid-S6. It is
handed over FIRST on any halt, before any question to the founder.

1. Shell G: if the config count differs from the S1 baseline, kill the config-launched terminal. The
   park in item 2 relaunches it on the default config:
   ```sh
   ps -eo args | grep '[t]erminal64.exe' | grep -c 'config:'
   kill $(ps -eo pid,args | grep '[t]erminal64.exe' | grep 'config:' | sed 's/^ *\([0-9][0-9]*\) .*/\1/')
   ```
2. Shell A: run the park (`house: yes`, park seconds). If `qz_park.py` is not yet pasted, paste it first
   (`## Appendix A — scripts`, A4):
   ```sh
   python3 /tmp/qz_park.py
   ```
3. Shell G: there is one terminal process, and the `config:` count equals the S1 baseline:
   ```sh
   ps -eo args | grep -c '[t]erminal64.exe'
   ps -eo args | grep '[t]erminal64.exe' | grep -c 'config:'
   ```
   Shell L: read the capabilities back and expect `connected` true, `trade_allowed` true and
   `tradeapi_disabled` false:
   ```sh
   MT5_DIAG_SERVICE=<validation-gateway> ./scripts/mt5-diag.sh
   ```
4. Shell L: compare `railway domain list --service <validation-gateway>` against the S6 pre-count. If
   S6 never ran, use the count at the start of this clean-up. Delete every temporary domain, re-list,
   and confirm the URL no longer loads (L6):
   ```sh
   railway domain delete <domain> --service <validation-gateway>
   ```
5. Shells G and A: remove the throwaway files and count what is left (expect 0). Then `history -c`
   and exit:
   ```sh
   rm -f /tmp/qz_*.py /tmp/qz_gate.ini /tmp/__pycache__/qz_*
   ls /tmp/qz_* 2>/dev/null | wc -l
   history -c 2>/dev/null
   ```

- **Pass:** house yes, config count at baseline, trade_allowed true, tradeapi_disabled false, domain
  count at the pre-count, not publicly reachable, and the `/tmp` count 0 on both shells.
- **Fail:** any of these is not met. Repeat the failing item. The orchestrator raises it to the founder
  as the first question, ahead of the halt's own decision.
- **Record:** `clean-up: house yes/no, park s, config at baseline yes/no, trade_allowed yes/no,
  tradeapi_disabled no/yes, domains at pre-count yes/no, L6 not reachable yes/no, tmp files 0 yes/no`.

## Appendix A — scripts

Five scripts. None holds a secret, and none prints a login, server, host, password or exception text.
On an exception each records only `type(exc).__name__`, because mt5linux evaluates `login()`
arguments, including the password, inside remote source (T-134-01).

**Paste recipe, the same for each script.** In the target shell, type the first line shown for the
script (the `cat` line), paste the whole Python block below it exactly, then type `QZ` on a line by
itself and press Enter. Then compile-check it on the target:
```sh
python3 -I -m py_compile /tmp/qz_<name>.py && echo compile ok
```

### A1 — `/tmp/qz_gate.py` (Shell G; the M1, M2, M3 by-name retry and M4 login)

First line: `cat > /tmp/qz_gate.py <<'QZ'`

```python
# /tmp/qz_gate.py  (Shell G)  M1 control, M2 route (b), the by-name retry, M4 login.
# Holds no secret. Prints booleans, integer codes, seconds, counts and exception TYPE names only.
import getpass
import glob
import os
import re
import time

from mt5linux import MetaTrader5

PORT = 8001
INSTALL = "/config/.wine/drive_c/Program Files/MetaTrader 5"


def newest_log():
    hits = sorted(glob.glob(os.path.join(INSTALL, "[Ll]ogs", "*.log")))
    return hits[-1] if hits else None


def mark():
    path = newest_log()
    return (path, os.path.getsize(path)) if path else (None, 0)


def journal_counts(base, needles, login):
    path, offset = base
    cur = newest_log()
    if cur is None:
        # -1 means no observation: there is no Journal file to read.
        return {"j_authorized_on": -1, "j_auth_failed": -1, "j_mentions_server": -1,
                "j_mentions_login": -1, "log_rolled": False}
    rolled = cur != path
    with open(cur, "rb") as f:
        f.seek(0 if rolled else offset)
        raw = f.read()
    lines = [s.casefold() for s in raw.replace(b"\x00", b"").decode("latin-1").splitlines()]
    keys = [n.casefold() for n in needles if n]
    return {
        "j_authorized_on": sum("authorized on" in s for s in lines),
        "j_auth_failed": sum(bool(re.search(r"authorization on .* failed", s)) for s in lines),
        "j_mentions_server": sum(any(k in s for k in keys) for s in lines),
        "j_mentions_login": sum(str(login) in s for s in lines),
        "log_rolled": rolled,
    }


try:
    login = int(input("demo login: ").strip())
    server = input("server (name or host[:port]): ").strip()
    secret = getpass.getpass("investor password: ")
    ipc_raw = input("ipc timeout ms [45000]: ").strip()
    ipc_ms = int(ipc_raw) if ipc_raw else 45000
except ValueError:
    raise SystemExit("bad input: the login and the timeout must be whole numbers")

base = mark()
out = {}
t0 = time.monotonic()
try:
    m = MetaTrader5(host="localhost", port=PORT)
    # Production precedent (mt5_client.py, the private-connection raise). Without it the call
    # raises at rpyc's 30 s default, before MT5's own 45 s ceiling.
    m._MetaTrader5__conn._config["sync_request_timeout"] = ipc_ms / 1000 + 25
    out["init_ok"] = bool(m.initialize(timeout=20000))
    out["login_returned"] = bool(m.login(login, password=secret, server=server, timeout=ipc_ms))
except Exception as exc:
    out["raised"] = type(exc).__name__  # the type only, never the text
out["elapsed_s"] = round(time.monotonic() - t0, 1)

try:
    err = m.last_error()
    out["last_error_code"] = int(err[0]) if err else None
    acct = m.account_info()
    out["authorized_for_typed_login"] = acct is not None and acct.login == login
    info = m.terminal_info()
    out["connected"] = bool(info is not None and info.connected)
except Exception as exc:
    out.setdefault("raised", type(exc).__name__)

if "login_returned" in out:
    out["ended_by"] = "mt5"
elif "timeout" in str(out.get("raised", "")).lower():
    out["ended_by"] = "rpyc"
else:
    out["ended_by"] = "other"

time.sleep(10)
out.update(journal_counts(base, [server, server.split(":")[0]], login))
print("RESULT", out)
secret = None
```

### A2 — `/tmp/qz_seen.py` (Shell G; the never-seen byte check)

First line: `cat > /tmp/qz_seen.py <<'QZ'`

```python
# /tmp/qz_seen.py  (Shell G)  never-seen byte check on servers.dat.
# The name is typed at a hidden prompt and is never printed.
import getpass
import glob
import os

INSTALL = "/config/.wine/drive_c/Program Files/MetaTrader 5"

while True:
    name = getpass.getpass("server name to check (empty to finish): ").strip()
    if not name:
        break
    hits = glob.glob(os.path.join(INSTALL, "[Cc]onfig", "servers.dat"))
    if not hits:
        print("SEEN found: no file_absent: True")
        continue
    with open(hits[0], "rb") as f:
        data = f.read().lower()
    ascii_hit = name.isascii() and name.lower().encode("ascii") in data
    utf16_hit = name.lower().encode("utf-16-le") in data
    print("SEEN found:", "yes" if (ascii_hit or utf16_hit) else "no",
          "ascii:", ascii_hit, "utf16:", utf16_hit, "size_bytes:", len(data))
```

### A3 — `/tmp/qz_watch.py` (Shell G; the Journal positive control)

First line: `cat > /tmp/qz_watch.py <<'QZ'`

```python
# /tmp/qz_watch.py  (Shell G)  Journal positive control: does the reader see a fresh authorization?
import glob
import os
import re
import time

INSTALL = "/config/.wine/drive_c/Program Files/MetaTrader 5"


def newest_log():
    hits = sorted(glob.glob(os.path.join(INSTALL, "[Ll]ogs", "*.log")))
    return hits[-1] if hits else None


path = newest_log()
offset = os.path.getsize(path) if path else 0
input("marked. Run the other shell's step now, then press Enter here: ")
time.sleep(10)
cur = newest_log()
if cur is None:
    print("WATCH j_authorized_on: -1 j_auth_failed: -1 log_rolled: False")
else:
    rolled = cur != path
    with open(cur, "rb") as f:
        f.seek(0 if rolled else offset)
        raw = f.read()
    lines = [s.casefold() for s in raw.replace(b"\x00", b"").decode("latin-1").splitlines()]
    authorized = sum("authorized on" in s for s in lines)
    failed = sum(bool(re.search(r"authorization on .* failed", s)) for s in lines)
    print("WATCH j_authorized_on:", authorized, "j_auth_failed:", failed, "log_rolled:", rolled)
```

### A4 — `/tmp/qz_park.py` (Shell A; the house park, with Reading B folded in)

First line: `cat > /tmp/qz_park.py <<'QZ'`

It runs only in Shell A, never on a gateway: house credentials never sit on a gateway (D-00).

```python
# /tmp/qz_park.py  (Shell A, the analytics service)  house park, with Reading B folded in.
# Reads the house login, password and server from the environment and never prints them.
# House credentials never sit on a gateway (D-00): run this in Shell A only.
import os
import time

from mt5linux import MetaTrader5

t0 = time.monotonic()
ini = False
ok = False
house = False
raised = None
try:
    host = os.environ["MT5_VALIDATION_GATEWAY_HOST"]
    port = int(os.environ["MT5_VALIDATION_GATEWAY_PORT"])
    login = int(os.environ["MT5_LOGIN"].strip())
    m = MetaTrader5(host, port)
    m._MetaTrader5__conn._config["sync_request_timeout"] = 55
    ini = bool(m.initialize(timeout=20000))
    ok = bool(m.login(login, password=os.environ["MT5_PASSWORD"],
                      server=os.environ["MT5_SERVER"].strip(), timeout=20000))
    acct = m.account_info()
    house = acct is not None and acct.login == login
except Exception as exc:
    raised = type(exc).__name__  # the type only, never the text
print("PARK initialize:", ini, "login:", ok, "house:", "yes" if house else "no",
      "elapsed_s:", round(time.monotonic() - t0, 1), "raised:", raised)
```

### A5 — `/tmp/qz_m3.py` (Shell G, as root; M3 route c)

First line: `cat > /tmp/qz_m3.py <<'QZ'`

This is the RESEARCH M3 sequence as one script, so the gap between kill and relaunch is milliseconds
(RESEARCH Pitfall 2). The Wine path mapping (`Z:`) and the ini encoding are assumptions (RESEARCH A8).
The undocumented command-line variant, which passes the account password and server as terminal keys,
is NOT run by default. It is undocumented (RESEARCH Q4) and would put the demo password into a process
argv for a short time. It runs only if the founder chooses it under the S9 rule, at a fresh never-seen
broker. Otherwise record "flags variant: not run".

```python
# /tmp/qz_m3.py  (Shell G, as root)  M3 route (c): restart the terminal on a startup config.
# Kill and relaunch happen in this one process, so the gap is milliseconds.
# ASSUMPTIONS (RESEARCH A8): Wine maps /tmp/x to Z:\tmp\x, and the ini encoding is ascii or utf-16.
import getpass
import glob
import os
import pwd
import re
import signal
import subprocess
import time

from mt5linux import MetaTrader5

PORT = 8001
INSTALL = "/config/.wine/drive_c/Program Files/MetaTrader 5"
INI = "/tmp/qz_gate.ini"


def newest_log():
    hits = sorted(glob.glob(os.path.join(INSTALL, "[Ll]ogs", "*.log")))
    return hits[-1] if hits else None


def mark():
    path = newest_log()
    return (path, os.path.getsize(path)) if path else (None, 0)


def journal_counts(base, needles, login):
    path, offset = base
    cur = newest_log()
    if cur is None:
        return {"j_authorized_on": -1, "j_auth_failed": -1, "j_mentions_server": -1,
                "j_mentions_login": -1, "log_rolled": False}
    rolled = cur != path
    with open(cur, "rb") as f:
        f.seek(0 if rolled else offset)
        raw = f.read()
    lines = [s.casefold() for s in raw.replace(b"\x00", b"").decode("latin-1").splitlines()]
    keys = [n.casefold() for n in needles if n]
    return {
        "j_authorized_on": sum("authorized on" in s for s in lines),
        "j_auth_failed": sum(bool(re.search(r"authorization on .* failed", s)) for s in lines),
        "j_mentions_server": sum(any(k in s for k in keys) for s in lines),
        "j_mentions_login": sum(str(login) in s for s in lines),
        "log_rolled": rolled,
    }


def terminal_pids():
    listing = subprocess.run(["ps", "-eo", "pid,args"], capture_output=True, text=True).stdout
    pids = []
    for line in listing.splitlines():
        parts = line.strip().split(None, 1)
        if len(parts) == 2 and parts[0].isdigit() and "terminal64.exe" in parts[1]:
            if int(parts[0]) != os.getpid():
                pids.append(int(parts[0]))
    return pids


def remove_ini():
    try:
        os.remove(INI)
    except FileNotFoundError:
        pass


if os.geteuid() != 0:
    raise SystemExit("not root: stop here, nothing was changed")
try:
    wine_user = pwd.getpwnam("abc")
except KeyError:
    raise SystemExit("wine user abc: absent: stop here, nothing was changed")

try:
    login = int(input("demo login: ").strip())
    server_value = input("value for Server= (name or host:port): ").strip()
    secret = getpass.getpass("investor password: ")
    enc = (input("ini encoding, ascii or utf-16 [ascii]: ").strip() or "ascii")
    if enc not in ("ascii", "utf-16"):
        raise ValueError
except ValueError:
    raise SystemExit("bad input: stop here, nothing was changed")

body = "[Common]\r\nLogin=%d\r\nPassword=%s\r\nServer=%s\r\nKeepPrivate=0\r\n" % (
    login, secret, server_value)
secret = None
remove_ini()
fd = os.open(INI, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
try:
    os.fchown(fd, wine_user.pw_uid, wine_user.pw_gid)
    os.write(fd, body.encode(enc))
finally:
    os.close(fd)
body = None

out = {}
launched = False
try:
    base = mark()
    input("ini written (mode 0600, /tmp only). Press Enter to kill and relaunch the terminal: ")
    for pid in terminal_pids():
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    t_launch = time.monotonic()
    subprocess.Popen(
        ["s6-setuidgid", "abc", "env", "WINEPREFIX=/config/.wine", "WINEDEBUG=-all",
         "DISPLAY=:1", "wine", "C:\\Program Files\\MetaTrader 5\\terminal64.exe",
         "/portable", "/config:Z:\\tmp\\qz_gate.ini"],
        start_new_session=True, stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    launched = True
    time.sleep(4)  # let the process come up before the first poll (a bare initialize can relaunch)
    m = None
    authorized = False
    seconds = None
    while time.monotonic() - t_launch < 90:
        try:
            if m is None:
                m = MetaTrader5(host="localhost", port=PORT)
                m._MetaTrader5__conn._config["sync_request_timeout"] = 30
            answered = bool(m.initialize(timeout=10000))
            if answered:
                remove_ini()
                acct = m.account_info()
                if acct is not None and acct.login == login:
                    authorized = True
                    seconds = round(time.monotonic() - t_launch, 1)
                    break
        except Exception as exc:
            out["raised"] = type(exc).__name__  # the type only, never the text
            m = None
        time.sleep(3)
    out["authorized_for_typed_login"] = authorized
    out["seconds_from_launch"] = seconds if authorized else round(time.monotonic() - t_launch, 1)
    try:
        if m is None:
            m = MetaTrader5(host="localhost", port=PORT)
            m._MetaTrader5__conn._config["sync_request_timeout"] = 30
        err = m.last_error()
        out["last_error_code"] = int(err[0]) if err else None
        info = m.terminal_info()
        out["connected"] = bool(info is not None and info.connected)
    except Exception as exc:
        out.setdefault("raised", type(exc).__name__)
finally:
    remove_ini()

time.sleep(10)
out.update(journal_counts(base, [server_value, server_value.split(":")[0]], login))
out["terminal_processes"] = len(terminal_pids())
out["ini_removed"] = not os.path.exists(INI)
print("RESULT", out)
print("NOW RUN THE MANDATORY RESTORE (S5). The terminal is still on the gate's ini.")
```

## Readings to paste back

Fill every field. Each is typed: yes/no, seconds, an integer count, an error code or a kind. Never a
server string, login, password, host, service name, key id or user name.

```text
Gate window (UTC): <start> to <end>     Analytics head SHA (from /health, short hex): <sha>
S0:  accounts sourced N/5; Broker-3 address yes/no; never-seen per slot 1..5 yes/no;
     quiet window yes/no; tick cadence <s>
S1:  shell kind <kind>; root yes/no; one terminal process yes/no; bridge up yes/no;
     baseline config count <n>; servers.dat bytes <n>; validation match yes/no; jobs match yes/no;
     input tools present <list of tool names or none>
S2:  Reading B house yes/no; park <s>; control j_authorized_on <n>; house found yes/no;
     made-up found yes/no; slots 1..4 found yes/no
Control windows: <which window (S2 / S3 switch-back / other) read j_authorized_on >= 1, and which
     absence readings it qualifies; or "none read 1 or more: every Journal absence is no observation">
M1 control (name only): authorized yes/no; connected yes/no; elapsed <s>; ended_by mt5/rpyc/other;
     last_error_code <n>; raised <type or none>; j_authorized_on <n>; j_auth_failed <n>;
     j_mentions_server <n>; j_mentions_login <n>; log_rolled yes/no; found after yes/no; park <s>
M2 route (b) host:port, then retry by name: published form: authorized yes/no; connected yes/no;
     elapsed <s>; ended_by; last_error_code <n>; Journal counts <4 ints>. :443 form: <same, or not run>.
     name found after yes/no. Retry by name: authorized yes/no; connected yes/no; elapsed <s>;
     ended_by; last_error_code <n>; Journal counts <4 ints>. parks <s>, <s>
M3 route (c) startup config / CLI flags: M3a: authorized yes/no; connected yes/no;
     seconds_from_launch <s>; last_error_code <n>; raised; Journal counts <4 ints>; encoding
     ascii/utf-16; terminal_processes <n>; ini_removed yes/no. M3b: <same, or "not run" and why>.
     name found after yes/no; by-name retry after (if any) <authorized yes/no, elapsed s>.
     Restore: house yes/no; config count at baseline yes/no; connected; trade_allowed;
     tradeapi_disabled; ini gone yes/no. flags variant: not run / run
M4 route (a) broker search, and whether it can run without a human: dialog found/not found/needs a
     further step; search <s>; account created yes/no; servers.dat written by the search yes/no;
     by-name login: authorized yes/no; connected yes/no; elapsed <s>; ended_by; last_error_code <n>;
     Journal counts <4 ints>; park <s>; can run with no human yes/no; input tools present <list or
     none>
Park + L6 after: S7: domains at pre-count yes/no; URL loads yes/no; L6 <not publicly reachable /
     reachable publicly / port-forward only>. S8: house yes/no; park <s>; connected; trade_allowed;
     tradeapi_disabled; terminal processes <n>; config count at baseline yes/no; validate-site rows
     in window <n>; /tmp count G <n>, A <n>
Gate verdict: `<headless route exists: <route> (<s> s) | no headless route>`; supporting readings:
     M1 failure signature <short>; M2 by-name retry <yes/no>; park seconds per route <s, s, s>;
     under-measured negative resolved: <not applicable / ran the missing variant / gap accepted>
Halt clean-up (only on a halt): clean-up: house yes/no, park s, config at baseline yes/no,
     trade_allowed yes/no, tradeapi_disabled no/yes, domains at pre-count yes/no,
     L6 not reachable yes/no, tmp files 0 yes/no
```
