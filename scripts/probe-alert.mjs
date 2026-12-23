/**
 * Founder alerts of the scheduled probes (Phase 310), used by nightly.yml and
 * prod-prober.yml from their issue step.
 *
 * One alert names every finding the founder was not alerted to yet. The state is one
 * hidden line in the open issue's body:
 *   seen     what the last run found; a run that finds the same set adds no comment
 *   alerted  what the founder was alerted to. A finding enters only after the
 *            analytics service answered 200 (Sentry took the event), so an alert that
 *            was not delivered is sent again by the next run. A finding that clears
 *            leaves the list and is new when it returns.
 */

const STATE_RE = /<!-- probe-state: (.*?) -->/;
const MAX_FINDINGS = 20; // the route's own limit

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
    return { seen: list(raw.seen), alerted: list(raw.alerted) };
  } catch {
    return { seen: [], alerted: [] };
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
 *
 * @returns {Promise<{state: {seen: string[], alerted: string[]}, changed: boolean, note: string}>}
 *   `changed`: the set differs from the last run's. `note`: what changed, for the issue.
 */
export async function settleFindings({ probe, findings, issueBody, runUrl, baseUrl, serviceKey, fetchImpl = fetch, warn }) {
  const current = [...new Set(findings.map(normaliseFinding))].sort();
  const before = readState(issueBody);
  const known = before.alerted.filter((f) => current.includes(f));
  const unsent = current.filter((f) => !known.includes(f));
  const delivered =
    unsent.length > 0 &&
    (await sendAlert({ probe, findings: unsent, runUrl, baseUrl, serviceKey, fetchImpl, warn }));

  const added = current.filter((f) => !before.seen.includes(f));
  const gone = before.seen.filter((f) => !current.includes(f));
  const note = [
    ...added.map((f) => `- New: \`${f}\``),
    ...gone.map((f) => `- No longer reported: \`${f}\``),
    ...(unsent.length > 0
      ? [delivered ? "The founder was alerted through Sentry." : "The founder alert was NOT delivered. The next run sends it again."]
      : []),
  ].join("\n");
  return {
    state: { seen: current, alerted: delivered ? current : known },
    changed: added.length > 0 || gone.length > 0,
    note,
  };
}
