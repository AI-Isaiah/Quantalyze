#!/usr/bin/env node
/**
 * Name the advisories behind a red `npm audit --json` (Phase 310, nightly.yml).
 *
 * Usage: node scripts/npm-audit-findings.mjs <audit.json>
 * Prints a JSON array such as ["GHSA-xxxx-xxxx-xxxx vite critical"].
 *
 * A red audit that names no advisory (the registry did not answer, the file is not
 * JSON) is one finding of its own: "could not measure" must not read as clean.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const GATED = new Set(["high", "critical"]);

export function auditFindings(text) {
  let report;
  try {
    report = JSON.parse(text);
  } catch {
    report = null;
  }
  const found = new Set();
  for (const vuln of Object.values(report?.vulnerabilities ?? {})) {
    // A string in `via` names another package, which has an entry of its own.
    for (const via of vuln.via ?? []) {
      if (typeof via !== "object" || !GATED.has(via.severity)) continue;
      const id = /GHSA(?:-[0-9a-z]{4}){3}/.exec(String(via.url))?.[0] ?? `advisory-${via.source}`;
      found.add(`${id} ${via.name} ${via.severity}`);
    }
  }
  return found.size > 0 ? [...found].sort() : ["npm-audit-unreadable the audit failed and named no advisory"];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let text = "";
  try {
    text = readFileSync(process.argv[2], "utf8");
  } catch {
    // auditFindings answers an empty text with the unreadable finding.
  }
  console.log(JSON.stringify(auditFindings(text)));
}
