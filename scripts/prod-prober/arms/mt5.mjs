/**
 * prod-prober arm: MT5-WEDGE-OBS-01 — a real MT5 round-trip (phase 164.1 plan 04).
 *
 * ============================================================================
 * ⛔ READ-ONLY, AND DELIBERATELY SO — carried VERBATIM from `scripts/mt5-diag.sh:9-18`
 * ============================================================================
 *
 *   ⛔ READ-ONLY, and deliberately so: it calls initialize() + terminal_info() and
 *   NEVER login(). A login() is an "account change"; while `[Experts] Account=1` is
 *   armed, MT5 re-clears `Enabled` on every account change, so a probe that logged
 *   in would itself re-break what it measures (2026-08-13: each round re-disabled
 *   algo trading). Not armed when re-measured 2026-10-06: trade_allowed stayed true
 *   after real per-account logins. Re-check Tools -> Options -> Expert Advisors.
 *
 *   ⚠️ Do NOT "improve" this by reading Config/terminal.ini instead. MT5 only
 *   rewrites that file on a clean exit, so it can report `Enabled=0` while the
 *   running terminal is already correct. The live terminal_info() is the oracle.
 *
 * Those two paragraphs are the WHOLE reason this arm executes a COMMITTED
 * constant rather than anything assembled at run time (D-16, threat T-164.1-17).
 * `MT5_PROBE_PY` below is asserted by the self-test to contain no such call and
 * no interpolation marker, so the rule is machine-checked rather than trusted.
 *
 * ============================================================================
 * WHY THE PROBE RUNS *INSIDE* THE CONTAINER
 * ============================================================================
 * `deploy/mt5-gateway/railway-gateway.md:10-14` — HARD CONSTRAINT, PRIVATE
 * NETWORK ONLY: the RPyC bridge (`:8001`) is an UNAUTHENTICATED
 * ARBITRARY-REMOTE-CODE channel and must be reachable ONLY at
 * `gateway.railway.internal:8001` over Railway's internal mesh. NEVER attach a
 * public domain, NEVER expose `:8001` publicly, no exceptions. So the prober
 * cannot dial the bridge from a GitHub runner; it executes one command INSIDE
 * the container over `railway ssh` and reads the single line that comes back.
 *
 * ============================================================================
 * WHAT THIS ARM EXISTS FOR — AND WHY -10004 AND -10005 MUST NOT COLLAPSE
 * ============================================================================
 * The terminal wedged into a `-10005` IPC timeout THREE TIMES IN ONE DAY while
 * its Railway container was healthy, its `/health` was green and its log had no
 * ERROR line. The cause was a MODAL LOGIN DIALOG blocking the IPC bridge, and
 * that dialog SURVIVES A REDEPLOY because the Wine prefix lives on the
 * persistent volume. Meanwhile `-10004` — the bridge not attached at all — IS
 * fixed by a redeploy.
 *
 * The two codes therefore have OPPOSITE remedies. Reporting them as one failure
 * is not a shortcut; it is a wrong instruction to the operator, and it is the
 * exact confusion that produced "We could not find that broker server." for a
 * byte-for-byte correct server string (`analytics-service/services/
 * mt5_validation.py:71-83`). `REMEDIES` below keeps them apart, and the
 * self-test asserts the two strings differ.
 *
 * ⛔ D-09 (phase 164.6.5): the paragraph above is the ORIGINAL observation and
 * stays correct for its OWN cause, but it is not the ONLY cause of `-10005` —
 * a second, mechanically indistinguishable cause was measured 2026-09-21. The
 * decision record beside `REMEDIES` below states why the classifier was NOT
 * split to cover it; read that record before rewording either `-10005` string.
 *
 * ⚠️ FOUR STATES AROUND THEM, kept distinct on purpose:
 *   - `mt5-probe-timeout`  — the PROBER's own 120 s transport budget elapsed.
 *                            This is OUR instrument, NOT the terminal's -10005.
 *   - `mt5-ssh-transport`  — no `PROBE ` line came back at all (any ssh status),
 *                            or the line was unparsable.
 *   - `mt5-terminal-error` — the terminal answered with a non-IPC failure code,
 *                            or initialize succeeded and terminal_info() did not.
 *   - `measure-fail`       — the CLI was absent or could not be spawned.
 *
 * ⚠️ `connected` and `trade_allowed` are printed and NEVER JUDGED. A
 * logged-out terminal is harmless to this measurement (and `trade_allowed` is
 * the separate MT5GW-COPY-01 concern, whose own diagnostic is mt5-diag.sh); a
 * modal dialog is what is fatal, and that shows up as -10005.
 *
 * ⚠️ CONCURRENCY: the probe takes no lease and issues only reads, so a probe
 * overlapping a real validate call shares the terminal's IPC bridge and may
 * read -10005 while the terminal is legitimately busy. The remedy text names
 * that as a possible transient and the hourly cadence disambiguates on the next
 * tick — a SECOND consecutive hit is the confirmation.
 */

/**
 * The rpyc bridge coordinates, INSIDE the container. Exported for the
 * self-test, which asserts the constant below carries them as LITERALS — the
 * constant is not built from these, they are a restatement of what it contains,
 * and the self-test proving the two agree is what keeps the restatement honest.
 */
export const RPYC_HOST = "127.0.0.1";
export const RPYC_PORT = 8001;

/**
 * The PROBER's own transport budget. Exceeding it is `mt5-probe-timeout` — a
 * statement about this instrument, never about the terminal.
 */
export const SSH_TIMEOUT_MS = 120000;

/**
 * ⛔ THE COMMITTED PROBE BODY. A CONSTANT, base64-encoded at run time and
 * executed inside the gateway container.
 *
 * NOTHING is interpolated into it — not the host, not the port, not any
 * environment value. That is threat T-164.1-16's whole mitigation: the only
 * variables that reach the Railway CLI at all are the `-p` / `-e` / `-s` flags,
 * which the CLI consumes itself and never passes to the container. The
 * self-test asserts this string contains no `${` marker AND decodes the argv
 * the arm actually built to prove what was sent equals what is committed here.
 *
 * It is `scripts/mt5-diag.sh:30-41` ported unchanged IN WHAT IT CALLS:
 * `initialize()`, `last_error()`, `terminal_info()`. Nothing else.
 *
 * ⚠️ TWO DELIBERATE DIFFERENCES from mt5-diag.sh's output shape.
 *
 * (1) SHAPE — `terminal_info` is emitted in BOTH branches (an OBJECT / null)
 * rather than only when null. In mt5-diag.sh the healthy reading is the ABSENCE
 * of a key, which would make the classifier's OK test satisfiable by a
 * truncated or malformed line. A positive marker cannot be produced by
 * something going missing, and a JSON OBJECT is exactly such a marker. An
 * absent key is not one, and neither is a bare string — which is why
 * `classifyProbe` tests the TYPE of what came back rather than merely that it
 * is non-null.
 *
 * (2) FIELD SET (D-05, 2026-09-13) — this arm projects TWO fields where
 * mt5-diag.sh copies five. `docs/runbooks/mt5-go-live.md` Step 2 states the
 * verification as "`terminal_info()` must report `connected: true` AND
 * `trade_allowed: true`. Both, not either", so those two ARE the measurement
 * and `tradeapi_disabled`, `build` and `path` are not. Dropping `path` also
 * stops a production filesystem path reaching a PUBLIC Actions log.
 * ⛔ `scripts/mt5-diag.sh` is left byte-unchanged ON PURPOSE: its own
 * `Reading the result:` heredoc note interprets `tradeapi_disabled` for a
 * human operator, and phase 164.8.3 criterion 5 fences that file read-only.
 * The divergence is argued here rather than discovered later.
 *
 * ⛔ The two booleans are taken RAW via `d.get(...)`, never `bool(d.get(...))`.
 * `bool(None)` is `False`, which would render a MISSING key as a confident
 * measurement — the same "an absence produced a positive reading" failure that
 * (1) exists to prevent.
 */
export const MT5_PROBE_PY = [
  "import json",
  "from mt5linux import MetaTrader5",
  'mt5 = MetaTrader5(host="127.0.0.1", port=8001)',
  'out = {"initialize": bool(mt5.initialize()), "last_error": mt5.last_error()}',
  "ti = mt5.terminal_info()",
  "if ti is None:",
  '    out["terminal_info"] = None',
  "else:",
  "    d = ti._asdict()",
  '    out["terminal_info"] = {"connected": d.get("connected"), "trade_allowed": d.get("trade_allowed")}',
  'print("PROBE " + json.dumps(out))',
].join("\n");

/**
 * ⛔ D-09 DECISION RECORD (phase 164.6.5) — WHY `-10005` STAYS ONE KIND, ONE
 * REMEDY, BROADENED RATHER THAN SPLIT.
 *
 * `-10005` has AT LEAST TWO measured causes that read IDENTICALLY on this
 * arm's transcript: a PERSISTED modal-login-dialog wedge (the Wine prefix and
 * the dialog live on the named volume and survive a redeploy — the ORIGINAL
 * observation above) and a PROCESS-state wedge measured 2026-09-21 during an
 * account switch (the VNC console was clean and the Alerts tab was empty even
 * though the terminal was not answering; a process recycle cleared it in
 * 2.0 s). A classifier split — one kind per cause — was the FIRST option
 * considered and was REFUSED, for three measured reasons:
 *
 *   1. Both causes produce the IDENTICAL `initialize()` failure code, and the
 *      probe is READ-ONLY by hard constraint (see the file header above): a
 *      `login()` call is itself an account change, which would re-trip the
 *      D-15 landmine this phase pins. The probe cannot be widened to
 *      disambiguate.
 *   2. The alternative — correlating against external state, such as a
 *      recent validate from the session monitor's own episode log — would
 *      require this arm to READ something outside its own transcript. The
 *      arm is pinned IMPORT-FREE by the mutation harness idiom (the
 *      `withMutantArm` temp-directory copy in the wiring test depends on it);
 *      that correlation cannot live here.
 *   3. `run.mjs`'s own self-test requires every declared kind to carry a RED
 *      FIXTURE that fires it and nothing else. With no mechanical
 *      discriminator, no HONEST fixture exists for a second `-10005` kind —
 *      and a fabricated one would be exactly the vacuous gate this milestone
 *      exists to close.
 *
 * So `mt5-ipc-timeout` stays ONE kind, and its remedy is BROADENED to name
 * both causes, assert NEITHER as the cause of the reading in hand, and give
 * the ordered procedure that is correct under both. WHAT WOULD REOPEN THE
 * SPLIT: a read-only signal, IN THE COMMITTED PROBE BODY, that differs
 * between the two causes — nothing observed to date provides one.
 */

/**
 * ⛔ ONE REMEDY PER KIND, AND THE TWO IPC REMEDIES SAY OPPOSITE THINGS.
 *
 * `mt5-no-ipc` says redeploy fixes -10004. `mt5-ipc-timeout` still differs
 * from it and still names the VNC console — but since D-09 it no longer
 * claims a redeploy cannot help under EITHER of -10005's two causes, only
 * under the persisted-dialog one. If these two ever converge on one string,
 * the arm has stopped doing the one thing it was built for — the self-test
 * asserts they differ, that each carries its distinguishing word, and that
 * no two remedies in this table are the same string.
 */
export const REMEDIES = {
  "mt5-no-ipc":
    "The rpyc bridge is NOT ATTACHED (-10004): the gateway is down or mid-redeploy, so the terminal was never reached. Run `railway redeploy` on the mt5-gateway service, wait for the container to report healthy, then re-run this prober. This is the code a redeploy DOES fix.",
  "mt5-ipc-timeout":
    "The bridge IS ATTACHED but the terminal is NOT ANSWERING (-10005). Two known causes read identically on this transcript, and it cannot tell them apart: the modal-login-dialog wedge, PERSISTED with the Wine prefix on the named volume and unaffected by a redeploy; and the account-switch wedge measured 2026-09-21, a PROCESS state where the terminal's own console was clean and the Alerts tab was empty even though it was not answering. Do this in order: first, recycle the gateway's terminal process. The analytics service's MT5 session monitor attempts that recycle automatically when its own poll reads -10005 (`_escalate_ipc_fault` in analytics-service/services/mt5_relogin.py, polling every MT5_SESSION_POLL_INTERVAL_S), so read its log for the verdict before acting by hand. A recycle is unattended and cannot make the dialog cause worse, but it is not instant. Measured: 2.0 s to authorized for the 2026-09-21 manual restart; on the 2026-09-25 kill-and-relaunch spike, 86 s from the kill to logged in (run 1), and about 4m45s to a relaunched terminal when the relaunch waited for the next caller (run 2). If -10005 returns, open the gateway's VNC console and clear the MODAL LOGIN DIALOG by completing any login; a redeploy does NOT fix that cause, because the dialog and the Wine prefix live on the persistent volume and come straight back. See the -10005 differential-diagnosis section in docs/runbooks/mt5-go-live.md for the full procedure. A transient reading is possible while a real validate call holds the terminal's IPC bridge, so a SECOND consecutive hourly hit is the confirmation.",
  "mt5-ssh-transport":
    "railway ssh did not return a PROBE line, so the terminal was never reached and nothing about it was measured. If the row's stdout shows an error from python3 or the shell, the command ran inside the gateway container: fix that error, the token is fine. A connection banner alone proves nothing. Otherwise check, in order: the RAILWAY_API_TOKEN's scope (it must be the WORKSPACE/account slot — the CLI's project-slot token is refused by `railway ssh`), then the project / environment / service variables, then the gateway container's own state in Railway.",
  "mt5-probe-timeout":
    "The PROBER's own 120 s transport budget elapsed before railway ssh returned — this is our instrument's timeout, NOT the terminal's -10005 IPC timeout, and it says nothing about the terminal. Check the Railway relay and the gateway container, then re-run.",
  "mt5-not-authorized":
    'The bridge ANSWERED but NO ACCOUNT IS AUTHORIZED on the terminal (-6). Open the gateway\'s VNC console on the mt5-gateway service and read the terminal\'s Journal tab FIRST: it is the one place that separates a rejected account from a lost broker connection, and neither this prober nor `scripts/mt5-diag.sh` can tell those two apart. Then log the terminal back into the INVESTOR (read-only) account with the "Save password" box ticked, so the login survives a restart. Then re-check Tools → Options → Expert Advisors — a login is an ACCOUNT CHANGE, and MT5 switches algorithmic trading off on an account change only while "Disable algorithmic trading when the account has been changed" is ticked (founder-read UNCHECKED 2026-09-24); re-measured 2026-10-06, trade_allowed stayed true after real per-account logins. The 2026-08-13 investigation saw algo trading re-disabled on each diagnostic round and attributed it to this. ⛔ A redeploy does NOT fix this: the saved login lives on the persistent volume, so a terminal with no usable credential comes straight back with no usable credential. Confirmed fixed when terminal_info() reports BOTH connected true AND trade_allowed true — both, not either.',
  "mt5-terminal-error":
    "The terminal answered with a NON-IPC failure code, so the bridge is fine and the fault is inside MT5 itself. Read the reported code against the MT5 error table and the gateway container log for the same minute; neither IPC remedy applies here.",
};

// ---------------------------------------------------------------------------
// Classification (PURE — the whole reason fixtures can drive it)
// ---------------------------------------------------------------------------

/**
 * The first line of a stdout that carried no PROBE line, plus the last one when
 * it differs: a Python traceback names its error on the LAST line. Each is
 * capped at 200 characters. The seam has already redacted the token.
 */
function stdoutSummary(stdout) {
  const lines = String(stdout || "")
    .split("\n")
    .map((l) => l.trim().slice(0, 200))
    .filter(Boolean);
  if (lines.length === 0) return "<empty>";
  return lines.length === 1 ? lines[0] : `${lines[0]} … ${lines[lines.length - 1]}`;
}

/**
 * Classify one `railway ssh` result into at most one defect.
 *
 * ⛔ THE ORDER OF THESE BRANCHES IS THE ARM. Every one of them is reachable
 * from a committed fixture or a self-test seam override, and no two can fire on
 * the same input.
 *
 * @param {{status: number|null, stdout: string, stderr: string, timedOut: boolean, measureFail: string|null}} result
 * @returns {{kind: string|null, subject: string|null, detail: string|null, info: string|null}}
 */
export function classifyProbe(result) {
  const none = { kind: null, subject: null, detail: null, info: null };
  const r = result || {};

  // (1) OUR budget, not the terminal's. Kept ahead of everything because a
  //     timed-out spawn has no stdout to classify and must never be read as a
  //     statement about MT5.
  if (r.measureFail && r.timedOut === true) {
    return {
      kind: "mt5-probe-timeout",
      subject: "railway ssh",
      detail:
        `${r.measureFail}. This is the PROBER's own transport budget (${SSH_TIMEOUT_MS} ms), NOT the ` +
        "terminal's -10005 IPC timeout: no PROBE line was ever received, so nothing was measured about MT5.",
      info: null,
    };
  }

  // (2) The CLI was absent or unspawnable — the instrument, not production.
  if (r.measureFail) {
    return {
      kind: "measure-fail",
      subject: "railway ssh",
      detail: `${r.measureFail}. The probe never ran, so nothing this arm did or did not report is evidence.`,
      info: null,
    };
  }

  // (3) The PROBE line. Found by SCANNING, never by assuming line 1 — the CLI
  //     prints its own connection banner first, and `mt5-diag.sh` greps for the
  //     same reason.
  const line = String(r.stdout || "")
    .split("\n")
    .find((l) => l.startsWith("PROBE "));
  const exitPart = `railway ssh exit ${r.status === null || r.status === undefined ? "unknown" : r.status}`;
  const stderrLine = String(r.stderr || "").split("\n")[0].trim();
  const stderrPart = `stderr: ${stderrLine || "<empty>"}`;

  if (line === undefined) {
    return {
      kind: "mt5-ssh-transport",
      subject: "railway ssh",
      // ⚠️ The exit status is REPORTED, never used as the verdict. An exit 0
      // with no PROBE line is exactly as much of a failure as an exit 255 —
      // the difference mt5-diag.sh's `| grep` pipeline throws away.
      // With an empty stderr the cause is on STDOUT: the pinned CLI's relay
      // sends the remote command's stderr there too.
      detail: `${exitPart}, no PROBE line; ${stderrPart}${stderrLine ? "" : `; stdout: ${stdoutSummary(r.stdout)}`}`,
      info: null,
    };
  }

  let probe;
  try {
    probe = JSON.parse(line.slice("PROBE ".length));
  } catch (err) {
    return {
      kind: "mt5-ssh-transport",
      subject: "railway ssh",
      detail: `${exitPart}, a PROBE line came back but its JSON is unparsable (${err.message}); ${stderrPart}`,
      info: null,
    };
  }
  if (probe === null || typeof probe !== "object") {
    return {
      kind: "mt5-ssh-transport",
      subject: "railway ssh",
      detail: `${exitPart}, the PROBE line parsed to a ${probe === null ? "null" : typeof probe}, not an object; ${stderrPart}`,
      info: null,
    };
  }

  const code = Array.isArray(probe.last_error) ? probe.last_error[0] : null;
  // ⚠️ An OBJECT test, not a mere non-null test. The probe emits a dict on a
  //    healthy terminal, so anything that is not one — a bare string, a number,
  //    a truncated array — is NOT a reading. `typeof null === "object"` in
  //    JavaScript, so the null guard has to stay; `Array.isArray` closes the
  //    other JSON shape that satisfies `typeof`. This is what the retired
  //    "present" sentinel used to buy, now bought by the shape itself.
  const ti = probe.terminal_info;
  const terminalInfoPresent = ti !== null && typeof ti === "object" && !Array.isArray(ti);

  // (4) OK — and it needs BOTH halves. `initialize()` returning true while
  //     `terminal_info()` returns null is a real state (branch 7), not a pass.
  if (probe.initialize === true && terminalInfoPresent) {
    return {
      ...none,
      // ⛔ TWO BOOLEANS, RECORDED AND NEVER JUDGED (D-05; see this file's
      //    header paragraph "`connected` and `trade_allowed` are printed and
      //    NEVER JUDGED"). The
      //    runbook's Step 2 criterion is these two and only these two; the
      //    build number and the install path the arm used to print are fields
      //    the founder excluded, and `path` in particular was a production
      //    filesystem path in a PUBLIC log. A `connected:false` still raises
      //    NO defect here — that is MT5GW-COPY-01's concern, not this arm's.
      info:
        `initialize=true last_error=${code === null ? "none" : code} ` +
        `connected=${String(ti.connected)} trade_allowed=${String(ti.trade_allowed)}`,
    };
  }

  // (5) The bridge is not attached. A redeploy fixes this one.
  if (code === -10004) {
    return {
      kind: "mt5-no-ipc",
      subject: "-10004",
      detail:
        "MT5 initialize() failed with -10004 (No IPC connection): the rpyc bridge is not attached at all, " +
        "so the terminal was never reached. This is the code a redeploy fixes — it is NOT the modal-dialog state.",
      info: null,
    };
  }

  // (6) The bridge IS attached and the terminal is not answering. A redeploy
  //     does NOT fix this one, which is why it is a separate kind.
  if (code === -10005) {
    return {
      kind: "mt5-ipc-timeout",
      subject: "-10005",
      // ⛔ D-09: this describes ONLY what was READ — the bridge is attached
      // and the terminal is not answering. It does NOT name a cause: `-10005`
      // has at least two measured causes that read identically here (see the
      // D-09 decision record beside REMEDIES above), and a detail string that
      // narrated a cause it did not measure is this arm's own named defect
      // class (see the `-6` branch's comments below).
      detail:
        "MT5 initialize() failed with -10005 (IPC timeout): the rpyc bridge IS attached but the terminal " +
        "is NOT ANSWERING. This code alone does not say why — see the mt5-ipc-timeout remedy for the two " +
        "known causes and the ordered procedure that is correct under both.",
      info: null,
    };
  }

  // (6b) The bridge IS attached, the terminal IS up, and NO ACCOUNT IS
  //      AUTHORIZED on it. This is a THIRD state, and it is its own kind for
  //      the same reason -10004 and -10005 are not one kind: the remedy is
  //      different in kind, not in degree. -10004 says redeploy; -10005 says a
  //      redeploy will not help and names the VNC console; -6 says the terminal
  //      is healthy and a HUMAN must log it back in and re-arm the options that
  //      login clears.
  //
  //      ⛔ Reporting this as the residual `mt5-terminal-error` is not a
  //      rounding error, it is a WRONG INSTRUCTION: that remedy tells the
  //      operator to read the code against the MT5 error table, and -6 has
  //      exactly one cause and exactly one remedy, so the lookup IS the defect.
  //      That sentence cost two real investigations, 2026-09-09 and 2026-09-10.
  //
  //      ⛔ It must stay ABOVE branch (8). Branch (8) is the unguarded tail, so
  //      anything placed below it is dead code that nothing at review time
  //      would name.
  //      ⛔ THE GUARD AND THE DERIVED CLAUSE ARE THE SAME DOCTRINE AS (1):
  //      NOTHING UNMEASURED MAY BE CLAIMED. This row used to key on the code
  //      ALONE while its detail narrated two states it never read — that
  //      `initialize()` failed, and that `terminal_info()` came back null.
  //      Both are readable, so both are read:
  //        · `probe.initialize !== true` is now a CONDITION. A transcript with
  //          `initialize: true` and a stale `-6` falls through to branch (7),
  //          whose detail ("initialize ok but terminal_info() …") is true of
  //          that state, instead of being told its initialize failed.
  //        · the terminal_info sentence is SELECTED by `terminalInfoPresent`
  //          rather than asserted, so a -6 arriving beside a live
  //          terminal_info no longer contradicts its own transcript.
  //      Writing the wrong sentence to the operator IS this phase's defect
  //      class; it is the same defect one level down.
  if (code === -6 && probe.initialize !== true) {
    return {
      kind: "mt5-not-authorized",
      // The raw code, exactly as -10004/-10005 carry theirs, so the public log
      // stays greppable by the thing the operator actually saw.
      subject: "-6",
      detail:
        "MT5 initialize() failed with -6: the rpyc bridge ANSWERED, so the terminal is up and the IPC " +
        "transport is not implicated — but NO ACCOUNT IS AUTHORIZED on it. " +
        (terminalInfoPresent
          ? "terminal_info() DID come back on this run, so read connected and trade_allowed against the " +
            "terminal's Journal rather than as a verdict — an unauthorized terminal can still report them. "
          : "That is why terminal_info() came back null and neither connected nor trade_allowed could be read. ") +
        "One state, one cause — not a code to look up.",
      info: null,
    };
  }

  // (7) initialize() succeeded, terminal_info() did not. The bridge answered,
  //     so neither IPC remedy applies.
  //
  //     ⛔ THE DETAIL NAMES THE SHAPE IT READ, IT DOES NOT ASSERT ONE. This
  //     branch is reached whenever `terminalInfoPresent` is false, and that
  //     guard was deliberately tightened (see its own comment above) from a
  //     bare null check to `ti !== null && typeof ti === "object" &&
  //     !Array.isArray(ti)` — so a string, a number and an array all land
  //     here too. The detail said "returned null" for every one of them.
  //     Unreachable from the COMMITTED probe body, which emits only `None` or
  //     a dict — but the tightening's whole stated purpose is to survive a
  //     probe body that is NOT the committed one, and the retired `"present"`
  //     sentinel this arm used to emit is exactly such a string. A row that
  //     narrates a shape it did not read is this phase's own defect class.
  if (probe.initialize === true) {
    return {
      kind: "mt5-terminal-error",
      subject: "terminal_info",
      detail:
        `initialize ok but terminal_info() was not an object — got ` +
        `${ti === null ? "null" : Array.isArray(ti) ? "array" : typeof ti} ` +
        `(last_error ${code === null ? "none" : code}). ` +
        "The bridge answered, so this is the terminal itself, not the IPC transport.",
      info: null,
    };
  }

  // (8) initialize() failed with something that is not an IPC code.
  return {
    kind: "mt5-terminal-error",
    subject: code === null ? "no code" : String(code),
    detail:
      `MT5 initialize() failed with ${code === null ? "no last_error code" : `code ${code}`}, which is ` +
      "none of the three enumerated codes (-6, -10004, -10005) — the IPC transport is not implicated, " +
      "so neither IPC remedy applies, and no account-authorization verdict is warranted either.",
    info: null,
  };
}

// ---------------------------------------------------------------------------
// The arm
// ---------------------------------------------------------------------------

/**
 * Build the argv handed to the Railway CLI.
 *
 * Exported so the self-test can decode the `-c` payload and prove it is
 * byte-identical to `MT5_PROBE_PY` — the strongest available statement of
 * "no run-time interpolation reached the container" (T-164.1-16).
 *
 * ⚠️ The `-c` string is assembled by CONCATENATION rather than a template
 * literal, so the one place a `${` could appear in this file's source is the
 * one place the self-test's own no-interpolation grep would not be looking.
 *
 * @param {Record<string,string|undefined>} env
 */
export function buildProbeArgv(env) {
  const b64 = Buffer.from(MT5_PROBE_PY, "utf8").toString("base64");
  return [
    "ssh",
    "-p",
    env.RAILWAY_PROJECT_ID,
    "-e",
    env.RAILWAY_ENVIRONMENT,
    "-s",
    env.RAILWAY_MT5_SERVICE,
    "--",
    // ⛔ ONE word after `--`, not three. Railway CLI 4.36.1 JOINS the trailing
    // words with spaces and hands the result to `sh -c` in the container, so
    // `python3 -c import base64;exec(...)` reaches the shell UNQUOTED and dies
    // on the `(` before Python ever starts. MEASURED 2026-09-06:
    //   sh -c "python3 -c import base64;exec(base64.b64decode('<b64>'))"
    //   -> sh: -c: line 0: syntax error near unexpected token `base64.b64decode'
    // The only `railway ssh` this repo has ever seen succeed
    // (scripts/mt5-diag.sh:44-45) passes the whole command as ONE argument;
    // this now matches it. b64 is [A-Za-z0-9+/=] only, so it cannot break out
    // of either quote layer. Still assembled by CONCATENATION, never a template
    // literal, so the no-interpolation grep keeps working.
    //
    // ⛔ HOME=/config IS LOAD-BEARING. The gateway image installs `mt5linux` with
    // a user-level pip, so it lives in /config/.local/lib/python3.11/site-packages
    // and python3 finds it only when HOME is /config. The bare command worked
    // until 2026-10-20; on 2026-12-23 it died in the same image with
    // `ModuleNotFoundError: No module named 'mt5linux'`, and this one answered.
    "HOME=/config python3 -c \"import base64;exec(base64.b64decode('" + b64 + "'))\"",
  ];
}

async function run({ env, seams, log, addDefect }) {
  const result = await seams.ssh("mt5", buildProbeArgv(env), { timeoutMs: SSH_TIMEOUT_MS });
  const verdict = classifyProbe(result);

  if (verdict.kind === null) {
    // Informational ONLY. `connected` and `trade_allowed` are printed here and
    // judged NOWHERE — see the header.
    log(`mt5: ${verdict.info}`);
    return;
  }

  // `measure-fail` is harness-wide and has no arm remedy; every mt5 kind has one.
  addDefect(verdict.kind, "mt5", verdict.subject, verdict.detail, REMEDIES[verdict.kind] || null);
}

export const ARM = {
  name: "mt5",
  // ⚠️ The token is the WORKSPACE/account slot. The CLI's other, shorter
  // credential variable is the PROJECT slot, which `railway ssh` refuses; its
  // name appears nowhere under scripts/prod-prober/ and an acceptance grep pins
  // that absence. See `realSshRunner` in ../seams.mjs.
  requiredEnv: ["RAILWAY_API_TOKEN", "RAILWAY_PROJECT_ID", "RAILWAY_MT5_SERVICE", "RAILWAY_ENVIRONMENT"],
  run,
  REMEDIES,
};
