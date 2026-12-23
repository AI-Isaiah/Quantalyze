/**
 * Founder alerts of the scheduled probes (Phase 310), used by nightly.yml and
 * prod-prober.yml from their issue step.
 *
 * One alert names every finding the founder was not alerted to yet. The state is one
 * hidden line in the open issue's body:
 *   seen     what the last run found; a run that finds the same set adds no comment
 *   alerted  what the founder was alerted to. A finding enters only after the
 *            analytics service answered 200 (Sentry took the event). A finding that
 *            clears leaves the list and is new when it returns.
 *   owed     what an alert that was not delivered named. The next run sends it again,
 *            also when the finding has cleared by then: an outage of the analytics
 *            service takes this very channel down, and is over when it works again.
 *
 * While alerts are owed, one separate issue says so (`reportChannel`). A new issue is the
 * one GitHub event that mails a human, and it does not need the analytics service.
 */

const STATE_RE = /<!-- probe-state: (.*?) -->/;
const MAX_FINDINGS = 20; // the route's own limit
const CHANNEL_LABEL = "probe-alert-undelivered";

/**
 * What the last run found and this run could not look at. It is still standing as far as
 * anyone knows: dropping it would alert again as new on the next reading.
 *
 * Only what the failure covers is held: everything for a run that died, the arm for an
 * arm that never got in, and the same subject for one failed reading. Holding more would
 * hide a defect that clears and returns, and a repeated alert is cheaper than a lost one.
 */
const RUN_UNMEASURED = /^(npm-audit-unreadable|no-defect-table) /;
const ARM_UNMEASURED = /^(?:(?:credential-absent|mt5-ssh-transport|mt5-probe-timeout) (\S+) .*|measure-fail (\S+) -)$/;

function stillStanding(measured, seen) {
  if (measured.some((f) => RUN_UNMEASURED.test(f))) return seen;
  const armAndSubject = (f) => f.slice(f.indexOf(" ") + 1);
  const arms = measured.map((f) => ARM_UNMEASURED.exec(f)).map((m) => m?.[1] ?? m?.[2]);
  const readings = measured.filter((f) => f.startsWith("measure-fail ")).map(armAndSubject);
  return seen.filter((f) => arms.includes(f.split(" ")[1]) || readings.includes(armAndSubject(f)));
}

/** The finding as the route and an HTML comment accept it. */
export function normaliseFinding(text) {
  return String(text)
    .replace(/[^A-Za-z0-9 ._:#@/-]+/g, "_")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 160)
    .trim();
}

/** The state in an issue body. A body without a readable one is "nothing known". */
export function readState(body) {
  const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  try {
    const raw = JSON.parse(STATE_RE.exec(String(body ?? ""))[1]);
    return { seen: list(raw.seen), alerted: list(raw.alerted), owed: list(raw.owed) };
  } catch {
    return { seen: [], alerted: [], owed: [] };
  }
}

export function writeState(body, state) {
  const text = String(body ?? "").replace(STATE_RE, "").trimEnd();
  return `${text}\n\n<!-- probe-state: ${JSON.stringify(state)} -->`;
}

/** True only when the analytics service says Sentry took the event. */
async function sendAlert({ probe, findings, runUrl, baseUrl, serviceKey, fetchImpl, warn }) {
  const listed =
    findings.length > MAX_FINDINGS
      ? [...findings.slice(0, MAX_FINDINGS - 1), `and ${findings.length - MAX_FINDINGS + 1} more`]
      : findings;
  try {
    const res = await fetchImpl(`${String(baseUrl).replace(/\/+$/, "")}/api/probe-alert`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Service-Key": serviceKey },
      body: JSON.stringify({ probe, findings: listed, run_url: runUrl }),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 200) return true;
    warn(`the founder alert was not delivered (HTTP ${res.status}); the next run sends it again`);
  } catch (err) {
    warn(`the founder alert was not delivered (${err?.name ?? "error"}); the next run sends it again`);
  }
  return false;
}

/**
 * Compare this run's findings with the open issue's state and alert on the new ones.
 * A clean run passes no findings, so that an owed alert still goes out.
 *
 * @returns {Promise<{
 *   state: {seen: string[], alerted: string[], owed: string[]},
 *   changed: boolean, delivery: "none" | "delivered" | "owed", note: string,
 * }>}
 *   `changed`: the set differs from the last run's. `note`: what changed, for the issue.
 */
export async function settleFindings({ probe, findings, issueBody, runUrl, baseUrl, serviceKey, fetchImpl = fetch, warn }) {
  const before = readState(issueBody);
  const measured = findings.map(normaliseFinding);
  const current = [...new Set([...measured, ...stillStanding(measured, before.seen)])].sort();
  const known = before.alerted.filter((f) => current.includes(f));
  const unsent = current.filter((f) => !known.includes(f));
  const cleared = before.owed.filter((f) => !current.includes(f));
  const toSend = [...unsent, ...cleared.map((f) => normaliseFinding(`${f.slice(0, 140)} - since cleared`))];
  let delivery = "none";
  if (toSend.length > 0) {
    const sent = await sendAlert({ probe, findings: toSend, runUrl, baseUrl, serviceKey, fetchImpl, warn });
    delivery = sent ? "delivered" : "owed";
  }

  const added = current.filter((f) => !before.seen.includes(f));
  const gone = before.seen.filter((f) => !current.includes(f));
  const note = [
    ...added.map((f) => `- New: \`${f}\``),
    ...gone.map((f) => `- Not in this run: \`${f}\``),
    ...(delivery === "delivered" ? ["The founder was alerted through Sentry."] : []),
    ...(delivery === "owed" ? ["The founder alert was NOT delivered. The next run sends it again."] : []),
  ].join("\n");
  return {
    state: {
      seen: current,
      alerted: delivery === "delivered" ? current : known,
      owed: delivery === "owed" ? [...unsent, ...cleared] : [],
    },
    changed: added.length > 0 || gone.length > 0,
    delivery,
    note,
  };
}

/** Keep one issue open while the alert channel does not deliver; close it when it does. */
export async function reportChannel({ github, repo, probe, delivery, state, runUrl }) {
  if (delivery === "none") return;
  const { data } = await github.rest.issues.listForRepo({ ...repo, state: "open", labels: CHANNEL_LABEL, per_page: 1 });
  const open = data[0];
  if (delivery === "owed" && !open) {
    await github.rest.issues.create({
      ...repo,
      title: "A founder alert could not be delivered through Sentry",
      body: [
        `The probe \`${probe}\` found something new and the analytics service did not pass the alert on. The service may be down, or it refuses the service key.`,
        "",
        ...state.owed.map((f) => `- \`${f}\``),
        "",
        `Workflow run: ${runUrl}`,
        "",
        "Every run sends the alert again. The first one that is delivered closes this issue.",
      ].join("\n"),
      labels: [CHANNEL_LABEL, "p1"],
    });
  }
  if (delivery === "delivered" && open) {
    await github.rest.issues.createComment({
      ...repo,
      issue_number: open.number,
      body: `Alerts are delivered again. Workflow run: ${runUrl}`,
    });
    await github.rest.issues.update({ ...repo, issue_number: open.number, state: "closed", state_reason: "completed" });
  }
}
