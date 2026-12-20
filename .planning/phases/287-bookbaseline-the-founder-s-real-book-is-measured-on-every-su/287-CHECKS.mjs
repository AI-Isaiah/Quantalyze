#!/usr/bin/env node
/**
 * Phase 287 BOOKBASELINE: the checks that judge the capture and the tables.
 *
 * One tracked script, so Plans 03 to 07, the verifier and Phase 298 all run the
 * SAME seven checks against the contract in 287-CAPTURE-PROTOCOL.md (sections 2
 * to 5 and 10). A check that cannot fail is not a check, so `--self-test`
 * builds a synthetic capture and turns every arm RED on a planted defect.
 *
 *   node 287-CHECKS.mjs [--require-capture] [--files a,b] [--protocol p] <n>...|all
 *   node 287-CHECKS.mjs --self-test
 *
 * The capture directory comes from the environment variable CAPDIR. The phase
 * directory is this script's own directory. Exit codes:
 *   0 every requested check passed
 *   1 any FAIL (with --require-capture, any NOT RUNNABLE counts as a FAIL)
 *   3 NOT RUNNABLE with no FAIL
 *   2 usage error, an unreadable protocol contract, or CAPDIR that is no directory
 *
 * Output discipline: negative-control output is pasted into tracked files, so
 * no line ever carries the value of CAPDIR, a sha256, the matched text of a
 * leak hit or a user key name. A hit prints file, line and class.
 *
 * COULD NOT MEASURE and MEASURED ZERO are different answers: a check that
 * cannot run says NOT RUNNABLE under its own exit code and never PASS.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(import.meta.url);
const HERE = path.dirname(SCRIPT);
const DEFAULT_PROTOCOL = path.join(HERE, '287-CAPTURE-PROTOCOL.md');

// ───────────────────────────── small helpers ─────────────────────────────

class ContractError extends Error {}
class UsageError extends Error {}

const SL = String.fromCharCode(47);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function rp(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    const parent = path.dirname(p);
    if (parent === p) return path.resolve(p);
    return path.join(rp(parent), path.basename(p));
  }
}

function under(child, parent) {
  const c = rp(child);
  const pa = rp(parent);
  return c === pa || c.startsWith(pa + path.sep);
}

/** Display path: capture dir first, then repo-relative, else scratch. */
function dp(ctx, p) {
  if (ctx.capDir && under(p, ctx.capDir)) {
    const rel = path.relative(rp(ctx.capDir), rp(p)).split(path.sep).join('/');
    return rel ? '<capture-dir>/' + rel : '<capture-dir>';
  }
  if (ctx.repoRoot && under(p, ctx.repoRoot)) {
    return path.relative(rp(ctx.repoRoot), rp(p)).split(path.sep).join('/');
  }
  return '<scratch>/' + path.basename(p);
}

function readText(p) {
  return fs.readFileSync(p, 'utf8');
}

// ───────────────────────────── table and cell parsers ─────────────────────────────

/** Split one markdown table row on unescaped pipes. Returns null for a non-row. */
function splitRow(line) {
  let t = line.trim();
  if (!t.startsWith('|')) return null;
  t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  const cells = [];
  let cur = '';
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '\\' && t[i + 1] === '|') {
      cur += '\\|';
      i++;
    } else if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

const isSep = (cells) => cells.every((c) => /^:?-{3,}:?$/.test(c));

/** A table is a header row, a separator row and the run of rows below it. */
function parseTables(text) {
  const lines = text.split(/\r?\n/);
  const tables = [];
  let heading = '';
  for (let i = 0; i < lines.length; i++) {
    const hm = /^#{1,6}\s+(.*)$/.exec(lines[i]);
    if (hm) heading = hm[1].trim();
    if (i + 1 >= lines.length) continue;
    const h = splitRow(lines[i]);
    const s = splitRow(lines[i + 1]);
    if (h && s && isSep(s) && !isSep(h)) {
      const t = { heading, headerLine: i + 1, header: h, rows: [] };
      let j = i + 2;
      while (j < lines.length) {
        const r = splitRow(lines[j]);
        if (!r) break;
        t.rows.push({ line: j + 1, cells: r });
        j++;
      }
      tables.push(t);
      i = j - 1;
    }
  }
  return tables;
}

const CITE_FULL = /^\[c:([a-z0-9-]+)#([^\s.\]\[]+)\.([A-Za-z0-9_-]+)\]$/;
const CITE_IN = /c:([a-z0-9-]+)#([^\s.\]\[]+)\.([A-Za-z0-9_-]+)/g;

function citesIn(text) {
  const out = [];
  let m;
  CITE_IN.lastIndex = 0;
  while ((m = CITE_IN.exec(text))) out.push({ raw: m[0], stem: m[1], row: m[2], field: m[3] });
  return out;
}

/**
 * Split a cell into its bracket spans and the plain text left over.
 * cites: top-level [c:...] citations; comps: [d:...] computed cells with the
 * citations they take as inputs; bad: malformed [c:...] spans.
 */
function parseCell(text) {
  const out = { plain: '', cites: [], comps: [], bad: [] };
  let plain = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '[') {
      let depth = 0;
      let j = i;
      for (; j < text.length; j++) {
        if (text[j] === '[') depth++;
        else if (text[j] === ']') {
          depth--;
          if (depth === 0) break;
        }
      }
      if (j < text.length) {
        const span = text.slice(i, j + 1);
        if (span.startsWith('[c:')) {
          const m = CITE_FULL.exec(span);
          if (m) out.cites.push({ raw: span, stem: m[1], row: m[2], field: m[3] });
          else out.bad.push(span);
        } else if (span.startsWith('[d:')) {
          out.comps.push({ raw: span, inputs: citesIn(span), cols: /col:/.test(span) });
        }
        plain += ' ';
        i = j + 1;
        continue;
      }
    }
    plain += text[i];
    i++;
  }
  out.plain = plain;
  return out;
}

const ISO_RE = /\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}Z?)?/g;

/** Number tokens of a text, with the precision each was written at. */
function numTokens(s) {
  const t = s.replace(ISO_RE, ' ').replace(/\\\|/g, '|');
  const out = [];
  const re = /(?<![A-Za-z0-9_.-])(-?)\$?(-?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?/g;
  let m;
  while ((m = re.exec(t))) {
    const neg = m[1] === '-' || m[2] === '-';
    const int = m[3].replace(/,/g, '');
    const frac = m[4] ? m[4].slice(1) : '';
    out.push({ val: (neg ? -1 : 1) * Number(int + (frac ? '.' + frac : '')), p: frac.length, text: m[0] });
  }
  return out;
}

function roundHalfAway(v, p) {
  const k = Math.pow(10, p);
  return (Math.sign(v) * Math.floor(Math.abs(v) * k + 0.5 + 1e-9)) / k;
}

const norm = (s) => s.replace(/\\\|/g, '|').replace(/\s+/g, ' ').trim();

// ───────────────────────────── protocol contract ─────────────────────────────

function readProtocol(ctx) {
  if (!fs.existsSync(ctx.protocolPath)) throw new ContractError('protocol file not found');
  return readText(ctx.protocolPath);
}

/** The closed non-values of protocol section 4, in order. */
function getNonValues(ctx) {
  const lines = readProtocol(ctx).split(/\r?\n/);
  const i = lines.findIndex((l) => l.startsWith('The closed non-values'));
  if (i < 0) throw new ContractError('closed non-value list not found');
  const out = [];
  for (let j = i + 1; j < lines.length; j++) {
    const m = /^\d+\.\s+`(.+)`\s*$/.exec(lines[j]);
    if (m) out.push(m[1]);
    else if (out.length > 0) break;
  }
  if (out.length < 10) throw new ContractError('closed non-value list not found');
  return out;
}

/** The label-column headers of protocol section 5, exempt from check 1. */
function getLabelHeaders(ctx) {
  const line = readProtocol(ctx)
    .split(/\r?\n/)
    .find((l) => l.includes('Their headers are exactly:'));
  if (!line) throw new ContractError('label-column header list not found');
  const tail = line.slice(line.indexOf('Their headers are exactly:'));
  const out = [...tail.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  if (out.length < 10) throw new ContractError('label-column header list not found');
  return new Set(out);
}

/** Every header row the protocol's table contract (section 5) gives. */
function getContractHeaders(ctx) {
  const set = new Set();
  for (const t of parseTables(readProtocol(ctx))) for (const h of t.header) set.add(h);
  if (set.size === 0) throw new ContractError('table contract not found');
  return set;
}

/** The census-class table of protocol section 4: the name-binding rule's field list. */
function getCensusTable(ctx) {
  const want = ['Stem', 'Applies to', 'Census-class fields', 'Exempt fields'];
  const t = parseTables(readProtocol(ctx)).find((x) => x.header.length === 4 && want.every((h, i) => x.header[i] === h));
  const tick = (c) => c.split(',').map((x) => x.trim().replace(/^`|`$/g, '')).filter(Boolean);
  const rows = t ? t.rows.map((r) => ({ stem: tick(r.cells[0])[0], applies: tick(r.cells[1])[0], fields: tick(r.cells[2]), exempt: tick(r.cells[3]).filter((x) => x !== 'none') })) : [];
  if (rows.length < 4 || rows.some((r) => !r.stem || !r.applies || r.fields.length === 0)) throw new ContractError('census-class table not found');
  return rows;
}

/** The field names no raw file may carry (protocol section 7). */
function getForbiddenFields(ctx) {
  const line = readProtocol(ctx)
    .split(/\r?\n/)
    .find((l) => l.startsWith('No final projection selects any of these fields:'));
  if (!line) throw new ContractError('forbidden-field list not found');
  const tail = line.slice(line.indexOf(':') + 1).replace(/\([^)]*\)/g, '');
  const out = [...tail.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  if (out.length < 15) throw new ContractError('forbidden-field list not found');
  return out;
}

function requireColumns(ctx, names) {
  const have = getContractHeaders(ctx);
  for (const n of names) {
    if (!have.has(n)) throw new ContractError(`column "${n}" is not in the protocol table contract`);
  }
}

// ───────────────────────────── check plumbing ─────────────────────────────

const PHASE_DELIVERABLE_NAMES = ['287-BASELINE.md', '287-BASE03.md'];

/** Targets of checks 1 to 3: BASELINE and BASE03 when they exist, or --files. */
function tableTargets(ctx, baselineOnly = false) {
  if (ctx.files) return ctx.files.map((f) => path.resolve(f));
  const names = baselineOnly ? ['287-BASELINE.md'] : PHASE_DELIVERABLE_NAMES;
  return names.map((n) => path.join(ctx.phaseDir, n)).filter((p) => fs.existsSync(p));
}

function result(n, fails, counts, notRunnable) {
  if (notRunnable) {
    return { n, status: 'NOT RUNNABLE', summary: `check ${n}: NOT RUNNABLE (${notRunnable})`, details: [] };
  }
  const status = fails.length === 0 ? 'PASS' : 'FAIL';
  const tail = counts ? ` (${counts})` : '';
  const head = status === 'FAIL' ? `check ${n}: FAIL${tail}, ${fails.length} problem(s)` : `check ${n}: PASS${tail}`;
  return { n, status, summary: head, details: fails };
}

// ───────────────────────────── labels and raw rows ─────────────────────────────

/** A tracked label to the ordinal the raw files carry. Null when the book has no ordinal. */
function toOrdinal(label, labels) {
  const m = /^(book-)?(id-\d+)(-.+)?$/.exec(label);
  if (!m) return label;
  const book = Object.keys(labels.books).find((b) => labels.books[b] === m[2]);
  if (!book) return null;
  return (m[1] || '') + book + (m[3] || '');
}

const ORDINAL_RE = /^(b\d+)(-[A-Z0-9]+(?:-\d+)?)?$/;

/** A raw value that is an ordinal label (or a comma list of them), as tracked labels. */
function translateOrdinals(str, labels) {
  const toks = str.split(/,\s*/);
  if (!toks.every((t) => ORDINAL_RE.test(t))) return str;
  return toks
    .map((t) => {
      const m = ORDINAL_RE.exec(t);
      const lab = labels.books[m[1]];
      return lab ? lab + (m[2] || '') : t;
    })
    .join(', ');
}

const rowLabel = (r) => (Object.prototype.hasOwnProperty.call(r, 'key') ? r.key : r.book);

/** Check 2's comparison rule (protocol section 4). */
function cellHolds(plain, value, labels) {
  if (value === null || value === undefined) return /(^|[^A-Za-z0-9_])null([^A-Za-z0-9_]|$)/.test(plain);
  if (typeof value === 'boolean') return new RegExp(`(^|[^A-Za-z0-9_])${value}([^A-Za-z0-9_]|$)`).test(plain);
  const numeric = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)));
  if (numeric) {
    const v = Number(value);
    return numTokens(plain).some((t) => Math.abs(roundHalfAway(v, t.p) - t.val) < 0.5 * Math.pow(10, -t.p) * 1e-6);
  }
  if (typeof value === 'string') return norm(plain).includes(norm(translateOrdinals(value, labels)));
  return norm(plain).includes(norm(JSON.stringify(value)));
}

// ───────────────────────────── checks 1 to 4 ─────────────────────────────

/** Check 1: every cell outside the label columns carries a citation or a closed non-value. */
function check1(ctx) {
  const nonValues = getNonValues(ctx);
  const labelHeaders = getLabelHeaders(ctx);
  const targets = tableTargets(ctx);
  const fails = [];
  let total = 0;
  if (targets.length === 0) fails.push('  - (no files) empty-scan: no target file exists');
  for (const f of targets) {
    if (!fs.existsSync(f)) {
      fails.push(`  - ${dp(ctx, f)}:1 empty-scan: file not found`);
      continue;
    }
    let cells = 0;
    for (const t of parseTables(readText(f))) {
      for (const row of t.rows) {
        for (let c = 0; c < t.header.length; c++) {
          const h = t.header[c];
          if (labelHeaders.has(h)) continue;
          cells++;
          const raw = row.cells[c] ?? '';
          const pc = parseCell(raw);
          const ok = pc.cites.length > 0 || pc.comps.some((d) => d.inputs.length > 0 || d.cols) || nonValues.some((nv) => raw.includes(nv));
          if (!ok) fails.push(`  - ${dp(ctx, f)}:${row.line} no-citation: column "${h}" holds neither a citation nor a closed non-value`);
        }
      }
    }
    if (cells === 0) fails.push(`  - ${dp(ctx, f)}:1 empty-scan: the file has no table data cell`);
    total += cells;
  }
  return result(1, fails, `cells ${total}, files ${targets.length}`);
}

/** Check 2: every cited cell reproduces from the sealed capture, at its written precision. */
function check2(ctx) {
  if (!ctx.capDir) return result(2, [], null, 'capture absent');
  const fails = [];
  const labelsPath = path.join(ctx.capDir, 'labels.json');
  if (!fs.existsSync(labelsPath)) return result(2, [`  - ${dp(ctx, labelsPath)}:1 capture-incomplete: labels.json is absent`], null);
  const labels = JSON.parse(readText(labelsPath));
  const cache = new Map();
  const loadRaw = (stem) => {
    if (!cache.has(stem)) {
      const f = path.join(ctx.capDir, 'raw', `${stem}.json`);
      cache.set(stem, fs.existsSync(f) ? JSON.parse(readText(f)) : null);
    }
    return cache.get(stem);
  };
  const targets = tableTargets(ctx);
  let seen = 0;
  let resolved = 0;
  for (const f of targets) {
    if (!fs.existsSync(f)) continue;
    for (const t of parseTables(readText(f))) {
      for (const row of t.rows) {
        for (let c = 0; c < t.header.length; c++) {
          const pc = parseCell(row.cells[c] ?? '');
          for (const ct of pc.cites) {
            seen++;
            const where = `${dp(ctx, f)}:${row.line}`;
            const rawFile = dp(ctx, path.join(ctx.capDir, 'raw', `${ct.stem}.json`));
            const rows = loadRaw(ct.stem);
            if (!rows) {
              fails.push(`  - ${where} row-missing: ${ct.raw} names a capture file that is absent (${rawFile})`);
              continue;
            }
            const ord = ct.row === '_' ? '_' : toOrdinal(ct.row, labels);
            const hits = ct.row === '_' ? rows : ord === null ? [] : rows.filter((r) => rowLabel(r) === ord);
            if (hits.length === 0) {
              fails.push(`  - ${where} row-missing: ${ct.raw} resolves to no row (${rawFile})`);
              continue;
            }
            if (hits.length > 1) {
              fails.push(`  - ${where} row-duplicated: ${ct.raw} resolves to ${hits.length} rows (${rawFile})`);
              continue;
            }
            if (!Object.prototype.hasOwnProperty.call(hits[0], ct.field)) {
              fails.push(`  - ${where} field-missing: ${ct.raw} names a field the row does not carry (${rawFile})`);
              continue;
            }
            resolved++;
            if (!cellHolds(pc.plain, hits[0][ct.field], labels)) {
              fails.push(`  - ${where} value-mismatch: column "${t.header[c]}" does not reproduce ${ct.raw} (${rawFile})`);
            }
          }
        }
      }
    }
  }
  if (resolved === 0) fails.unshift('  - (no cell) empty-scan: zero citations resolved');
  return result(2, fails, `citations ${seen}, resolved ${resolved}`);
}

const TIME_HEADER = /read time|computed_at|Fetched|\(UTC\)/;
const TIME_FIELD = /(_at|asof|_day|_date)$/;
const NOT_DATED = 'not dated';
const PER_REQUEST = 'no stored computed_at (computed per request)';
const SCREEN_NOT_READ = 'screen not read';

/** Check 3: every figure's read time is a cited time field or an explicit non-value. */
function check3(ctx) {
  requireColumns(ctx, ['Key-list balance read time', 'Source read time', 'Surface · cell']);
  const fails = [];
  let seen = 0;
  for (const f of tableTargets(ctx)) {
    if (!fs.existsSync(f)) continue;
    for (const t of parseTables(readText(f))) {
      const partD = t.header.includes('Surface · cell') && t.header.includes('Source read time');
      const srcCol = t.header.indexOf('Source read time');
      for (const row of t.rows) {
        const where = `${dp(ctx, f)}:${row.line}`;
        for (let c = 0; c < t.header.length; c++) {
          const h = t.header[c];
          if (!TIME_HEADER.test(h)) continue;
          seen++;
          const raw = row.cells[c] ?? '';
          const pc = parseCell(raw);
          if (h === 'Key-list balance read time') {
            if (!raw.includes(NOT_DATED)) fails.push(`  - ${where} balance-not-dated: "${h}" must read "${NOT_DATED}"`);
            continue;
          }
          const all = [...pc.cites, ...pc.comps.flatMap((d) => d.inputs)];
          const ok = all.some((x) => TIME_FIELD.test(x.field)) || raw.includes(NOT_DATED) || raw.includes(PER_REQUEST) || raw.includes(SCREEN_NOT_READ);
          if (!ok) fails.push(`  - ${where} no-time-field: column "${h}" cites no time field and holds no explicit non-value`);
        }
        if (partD) {
          const surface = row.cells[t.header.indexOf('Surface · cell')] ?? '';
          const perRequest = surface.startsWith('Holdings · ') || /^Overview · (glance-|factsheet-)/.test(surface);
          if (perRequest && !(row.cells[srcCol] ?? '').includes(PER_REQUEST)) {
            fails.push(`  - ${where} per-request-undated: a per-request row must read "${PER_REQUEST}" in "Source read time"`);
          }
        }
      }
    }
  }
  if (seen === 0) fails.unshift('  - (no cell) empty-scan: no read-time column was scanned');
  return result(3, fails, `read-time cells ${seen}`);
}

const firstNumber = (plain) => {
  const t = numTokens(plain);
  return t.length ? t[0].val : null;
};
const within = (a, b, tol) => Math.abs(a - b) <= tol + 1e-9;

/** Check 4: the arithmetic a reader can redo from the table alone. */
function check4(ctx) {
  requireColumns(ctx, ['Counted in curve', 'Counted keys', 'anchor_usd (USD)', 'Σ anchor_usd, counted (USD)', 'Curve last point (USD)', 'Curve minus Σ anchors (USD)', 'Allocation equity (USD)', 'Holdings contribution (USD)']);
  const fails = [];
  const b1 = [];
  const b2 = [];
  const pc = [];
  for (const f of tableTargets(ctx, true)) {
    if (!fs.existsSync(f)) continue;
    for (const t of parseTables(readText(f))) {
      const col = (h) => t.header.indexOf(h);
      if (col('Σ anchor_usd, counted (USD)') >= 0) pc.push({ f, t });
      else if (col('Counted in curve') >= 0) b2.push({ f, t });
      else if (col('Holdings contribution (USD)') >= 0 && col('Key') >= 0) b1.push({ f, t });
    }
  }
  const rowsOf = (list, book) =>
    list.flatMap(({ f, t }) =>
      t.rows
        .filter((r) => (r.cells[t.header.indexOf('Key')] ?? '').startsWith(book + '-'))
        .map((r) => ({ f, t, r, cell: (h) => r.cells[t.header.indexOf(h)] ?? '' })),
    );
  let books = 0;
  for (const { f, t } of pc) {
    for (const r of t.rows) {
      books++;
      const cell = (h) => r.cells[t.header.indexOf(h)] ?? '';
      const where = `${dp(ctx, f)}:${r.line}`;
      const book = parseCell(cell('Book')).plain.trim().split(/\s+/)[0];
      const yes = rowsOf(b2, book).filter((x) => x.cell('Counted in curve').trim().startsWith('yes'));
      const counted = firstNumber(parseCell(cell('Counted keys')).plain);
      if (counted === null || counted !== yes.length) {
        fails.push(`  - ${where} count-mismatch: "Counted keys" does not equal the ${yes.length} yes row(s) of Part B2 for this book`);
      }
      let sum = 0;
      let nullAnchor = false;
      for (const y of yes) {
        const a = firstNumber(parseCell(y.cell('anchor_usd (USD)')).plain);
        if (a === null) {
          nullAnchor = true;
          fails.push(`  - ${dp(ctx, y.f)}:${y.r.line} null-anchor: a Part B2 row counted in the curve carries no anchor amount`);
        } else sum += a;
      }
      const sigma = firstNumber(parseCell(cell('Σ anchor_usd, counted (USD)')).plain);
      if (sigma === null || (!nullAnchor && !within(sum, sigma, 0.5 * yes.length))) {
        fails.push(`  - ${where} sigma-off: "Σ anchor_usd, counted (USD)" is not the sum of the counted anchors, within the rounding allowance`);
      }
      const last = firstNumber(parseCell(cell('Curve last point (USD)')).plain);
      const diff = firstNumber(parseCell(cell('Curve minus Σ anchors (USD)')).plain);
      if (last === null || sigma === null || diff === null || !within(last - sigma, diff, 1)) {
        fails.push(`  - ${where} diff-off: "Curve minus Σ anchors (USD)" is not the curve last point minus the Σ cell, within 1`);
      }
      const alloc = parseCell(cell('Allocation equity (USD)')).plain;
      const am = /approx\s+(-?\$?-?[\d,]+(?:\.\d+)?)/.exec(alloc);
      const approx = am ? firstNumber(am[1]) : null;
      if (approx === null) {
        fails.push(`  - ${where} holdings-off: "Allocation equity (USD)" carries no "approx" amount`);
      } else {
        let hsum = 0;
        let n = 0;
        for (const h of rowsOf(b1, book)) {
          const v = firstNumber(parseCell(h.cell('Holdings contribution (USD)')).plain);
          if (v !== null) {
            hsum += v;
            n++;
          }
        }
        if (!within(hsum, approx, 0.5 * n)) fails.push(`  - ${where} holdings-off: the Part B1 holdings contributions do not sum to the approx amount, within the rounding allowance`);
      }
    }
  }
  if (books === 0) fails.push('  - (no row) no-part-c: no Part C row exists to check');
  return result(4, fails, `books ${books}`);
}

// ───────────────────────────── checks 5 to 7 ─────────────────────────────

const manifestPath = (ctx) => path.join(ctx.phaseDir, '287-CAPTURE-MANIFEST.md');

/** Check 5: the bracket. The screen book's witnesses must not move; other books must say so. */
function check5(ctx) {
  if (!ctx.capDir) return result(5, [], null, 'capture absent');
  const fails = [];
  const bf = path.join(ctx.capDir, 'raw', 'bind-before.json');
  const af = path.join(ctx.capDir, 'raw', 'bind-after.json');
  const lf = path.join(ctx.capDir, 'labels.json');
  for (const f of [bf, af, lf]) if (!fs.existsSync(f)) fails.push(`  - ${dp(ctx, f)} capture-incomplete: the file is absent`);
  if (fails.length) return result(5, fails, null);
  const before = JSON.parse(readText(bf));
  const after = JSON.parse(readText(af));
  const labels = JSON.parse(readText(lf));
  const books = [...new Set([...before, ...after].map((r) => r.book))].sort();
  const manifest = fs.existsSync(manifestPath(ctx)) ? readText(manifestPath(ctx)).split(/\r?\n/) : [];
  let moved = 0;
  for (const b of books) {
    const rowsOf = (all) => new Map(all.filter((r) => r.book === b).map((r) => [r.key, r]));
    const x = rowsOf(before);
    const y = rowsOf(after);
    const fields = new Set();
    for (const k of new Set([...x.keys(), ...y.keys()])) {
      const p = x.get(k);
      const q = y.get(k);
      if (!p || !q) {
        fields.add('(a witness row)');
        continue;
      }
      for (const fld of new Set([...Object.keys(p), ...Object.keys(q)])) if (JSON.stringify(p[fld]) !== JSON.stringify(q[fld])) fields.add(fld);
    }
    if (fields.size === 0) continue;
    moved++;
    const label = labels.books[b] || b;
    const list = [...fields].sort().join(', ');
    if (b === labels.screen_book) {
      fails.push(`  - ${dp(ctx, af)} screen-book-moved: the screen book ${label} moved during the screen pass (${list})`);
    } else {
      const re = new RegExp(`(^|[^A-Za-z0-9-])${esc(label)}(?![A-Za-z0-9]|-[A-Za-z0-9])`);
      const said = manifest.some((l) => l.includes('moved during capture') && re.test(l));
      if (!said) fails.push(`  - ${dp(ctx, af)} other-book-moved: book ${label} moved and the manifest has no "moved during capture" line for it (${list})`);
    }
  }
  return result(5, fails, `books ${books.length}, moved ${moved}`);
}

const UUID_SHAPE = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;

/** Check 6: the seal. The manifest lists every sealed file with its row count and sha256. */
function check6(ctx) {
  if (!ctx.capDir) return result(6, [], null, 'capture absent');
  const forbidden = new Set(getForbiddenFields(ctx));
  const fails = [];
  const mp = manifestPath(ctx);
  if (!fs.existsSync(mp)) return result(6, [`  - ${dp(ctx, mp)}:1 manifest-missing: the manifest is absent`], null);
  const tables = parseTables(readText(mp));
  const sealedT = tables.find((t) => t.header.includes('Stem') && t.header.includes('sha256') && t.header.includes('Rows'));
  if (!sealedT) return result(6, [`  - ${dp(ctx, mp)}:1 manifest-missing: no "Sealed files" table`], null);
  const iS = sealedT.header.indexOf('Stem');
  const iR = sealedT.header.indexOf('Rows');
  const iH = sealedT.header.indexOf('sha256');
  const listed = new Map();
  for (const r of sealedT.rows) listed.set((r.cells[iS] ?? '').replace(/`/g, ''), r);
  const rawDir = path.join(ctx.capDir, 'raw');
  const fileOf = new Map();
  if (fs.existsSync(rawDir)) {
    for (const n of fs.readdirSync(rawDir).sort()) if (n.endsWith('.json')) fileOf.set(n.slice(0, -5), path.join(rawDir, n));
  }
  for (const stem of ['labels', 'names']) {
    const f = path.join(ctx.capDir, `${stem}.json`);
    if (fs.existsSync(f)) fileOf.set(stem, f);
  }
  for (const stem of fileOf.keys()) if (!listed.has(stem)) fails.push(`  - ${dp(ctx, mp)}:${sealedT.headerLine} unlisted-file: a sealed file "${stem}" is not listed in the manifest`);
  for (const [stem, r] of listed) {
    if (!fileOf.has(stem)) {
      fails.push(`  - ${dp(ctx, mp)}:${r.line} extra-entry: the manifest lists "${stem}", which is not in the capture`);
      continue;
    }
    const f = fileOf.get(stem);
    const buf = fs.readFileSync(f);
    if ((r.cells[iH] ?? '').trim().toLowerCase() !== sha256(buf)) fails.push(`  - ${dp(ctx, mp)}:${r.line} seal-mismatch: "${stem}" no longer matches its sealed sha256`);
    let rows;
    try {
      const j = JSON.parse(buf.toString('utf8'));
      rows = stem === 'labels' ? Object.keys(j.books || {}).length : stem === 'names' ? Object.keys(j.names || {}).length : Array.isArray(j) ? j.length : -1;
    } catch {
      rows = -1;
    }
    const written = Number((r.cells[iR] ?? '').replace(/,/g, ''));
    if (rows !== written) fails.push(`  - ${dp(ctx, mp)}:${r.line} rows-mismatch: "${stem}" Rows is not the count section 10 defines`);
  }
  // the marker answer
  const mf = fileOf.get('marker');
  if (mf) {
    const mrows = JSON.parse(readText(mf));
    const answer = mrows.length === 1 ? String(mrows[0].which_database ?? '') : '';
    const cellRow = tables.flatMap((t) => t.rows.map((r) => ({ t, r }))).find(({ r }) => /^Marker answer$/i.test((r.cells[0] ?? '').replace(/[`*]/g, '').trim()));
    const text = cellRow ? cellRow.r.cells.slice(1).join(' | ') : '';
    if (!answer || !cellRow || !norm(text).includes(norm(answer))) fails.push(`  - ${dp(ctx, mp)}:${cellRow ? cellRow.r.line : 1} marker-answer: the "Marker answer" row does not carry the marker's answer verbatim`);
    if (!/prod/i.test(answer)) fails.push(`  - ${dp(ctx, mf)}:1 marker-not-prod: the marker's answer does not name production`);
  } else fails.push(`  - ${dp(ctx, rawDir)} marker-answer: raw/marker.json is absent`);
  // 6b: no forbidden field name at any depth, no UUID-shaped value
  const walk = (v, f, trail) => {
    if (Array.isArray(v)) v.forEach((x) => walk(x, f, trail));
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (forbidden.has(k)) fails.push(`  - ${dp(ctx, f)}:1 forbidden-field: a row carries the forbidden field name "${k}"`);
        walk(x, f, trail);
      }
    } else if (typeof v === 'string' && UUID_SHAPE.test(v)) fails.push(`  - ${dp(ctx, f)}:1 uuid-value: a raw value is UUID-shaped`);
  };
  for (const [stem, f] of fileOf) {
    if (stem === 'labels' || stem === 'names') continue;
    try {
      walk(JSON.parse(readText(f)), f, '');
    } catch {
      fails.push(`  - ${dp(ctx, f)}:1 bad-json: the file does not parse`);
    }
  }
  return result(6, [...new Set(fails)], `files ${fileOf.size}`);
}

/** Hard leak classes, built at runtime so this source matches none of them. */
function hardClasses(ctx) {
  const S = SL;
  const AT = String.fromCharCode(64);
  const list = [
    ['uuid', UUID_SHAPE],
    ['account-symbol', new RegExp('ACCOUNT' + '-[0-9a-f]{8}')],
    ['home-path', new RegExp(esc(S + 'Users' + S))],
    ['home-path-mangled', new RegExp(esc('-' + 'Users' + '-') + '[A-Za-z0-9]')],
    ['linux-home', new RegExp(esc(S + 'home' + S))],
    ['private-path', new RegExp(esc(S + 'private' + S))],
    ['temp-folder', new RegExp(esc(S + 'var' + S + 'folders' + S))],
    ['tmp-path', new RegExp(esc(S + 'tmp' + S))],
    ['scratch-dir', new RegExp('scratchpad' + esc(S))],
    ['claude-temp', new RegExp(esc(S + 'claude-') + '\\d+')],
    ['email', new RegExp('[A-Za-z0-9._%+-]+' + AT + '[A-Za-z0-9.-]+\\.[A-Za-z]{2,}')],
  ];
  const notes = [];
  let user = ctx.userName;
  if (user === undefined) {
    try {
      user = os.userInfo().username;
    } catch {
      user = '';
    }
  }
  if (user && user.length >= 4) list.push(['local-user', new RegExp(`(?<![A-Za-z0-9])${esc(user)}(?![A-Za-z0-9])`)]);
  else notes.push('  - local-user scan: skipped (the local username is shorter than 4 characters)');
  return { list, notes };
}

const parityNames = () => ['MM' + '2', 'MM' + '3', 'FX-AI' + '_V'];

function stripShas(line) {
  return line
    .replace(/\b[0-9a-fA-F]{64}\b/g, ' ')
    .replace(/\b[0-9a-fA-F]{40}\b/g, ' ')
    .replace(/\bhead [0-9a-fA-F]{7,40}\b/g, ' ')
    .replace(/\b(?=[0-9a-fA-F]*[a-fA-F])[0-9a-fA-F]{7,12}\b/g, ' ');
}

const DIGIT_RUN = /(?<![A-Za-z0-9.,$:+-])\d{5,}/;
const hasDigitRun = (line) => DIGIT_RUN.test(stripShas(line));

const KEY_LABEL = /^id-\d+-[A-Z0-9]+-\d+$/;
const MT5_KEY_LABEL = /^id-\d+-MT5-\d+$/;

function coveredBy(census, stem, label, field) {
  return census.some((r) => {
    if (r.stem !== stem) return false;
    const rowOk = r.applies === 'MT5 key' ? MT5_KEY_LABEL.test(label) : KEY_LABEL.test(label);
    if (!rowOk) return false;
    if (r.exempt.includes(field)) return false;
    return r.fields.includes('*') || r.fields.includes(field);
  });
}

function listFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p));
    else out.push(p);
  }
  return out;
}

function git(ctx, args) {
  return execFileSync('git', args, { cwd: ctx.repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

/** 7b: every commit of the phase branch is records only. */
function diffScope(ctx, fails, notes) {
  let base;
  try {
    base = git(ctx, ['merge-base', 'HEAD', 'origin/main']).trim();
  } catch {
    fails.push('  - 7b diff-scope-unmeasured: the merge base with origin/main could not be resolved');
    return;
  }
  let raw;
  try {
    raw = git(ctx, ['log', '--format=%x01%s', '--name-only', `${base}..HEAD`]);
  } catch {
    fails.push('  - 7b diff-scope-unmeasured: the commit log could not be read');
    return;
  }
  const phaseRel = path.relative(rp(ctx.repoRoot), rp(ctx.phaseDir)).split(path.sep).join('/') + '/';
  const nonRelease = new Set();
  const planCommits = new Set();
  for (const chunk of raw.split('\x01').filter((x) => x.trim())) {
    const lines = chunk.split('\n');
    const subject = lines[0];
    const paths = lines.slice(1).filter((l) => l.trim());
    if (!subject.startsWith('chore(release)')) paths.forEach((p) => nonRelease.add(p));
    if (/^[a-z]+\(287-[0-9]{2}\)/.test(subject)) paths.forEach((p) => planCommits.add(p));
  }
  const A = [...nonRelease].sort();
  const B = [...planCommits].sort();
  for (const p of A) if (!p.startsWith('.planning/')) fails.push(`  - 7b diff-scope: a non-release commit changes ${p}, outside .planning/`);
  for (const p of B) if (!p.startsWith(phaseRel)) fails.push(`  - 7b diff-scope: a 287 plan commit changes ${p}, outside the phase directory`);
  notes.push(`  - 7b paths changed by non-release commits since the merge base: ${A.length}`);
  for (const p of A) notes.push(`  - 7b list A: ${p}`);
  notes.push(`  - 7b paths changed by 287 plan commits: ${B.length}`);
  for (const p of B) notes.push(`  - 7b list B: ${p}`);
}

/** Check 7: leak scan and diff scope. */
function check7(ctx) {
  const census = getCensusTable(ctx);
  const fails = [];
  const notes = [];
  const hard = hardClasses(ctx);
  notes.push(...hard.notes);
  let hardFiles;
  let deliverables;
  let review = [];
  if (ctx.files) {
    hardFiles = ctx.files.map((f) => path.resolve(f));
    deliverables = hardFiles;
  } else {
    hardFiles = listFiles(ctx.phaseDir);
    const names = fs.readdirSync(ctx.phaseDir);
    const pick = (re) => names.filter((n) => re.test(n)).map((n) => path.join(ctx.phaseDir, n));
    deliverables = [...pick(/^287-(BASELINE|BASE03|FINDINGS|CAPTURE-MANIFEST|CAPTURE-PROTOCOL)\.md$/), ...pick(/^287-0.*-SUMMARY\.md$/)];
    review = [...pick(/^287-(CONTEXT|DISCUSSION-LOG|RESEARCH|VALIDATION)\.md$/), ...pick(/^287-.*-PLAN\.md$/)];
  }
  // capture-dependent sub-scans
  let capPaths = null;
  let names = null;
  if (ctx.capDir) {
    const abs = new Set([path.resolve(ctx.capDir), rp(ctx.capDir)]);
    const last2 = rp(ctx.capDir).split(path.sep).filter(Boolean).slice(-2).join('/');
    capPaths = [...abs, last2].filter((x) => x.length >= 4);
    const nf = path.join(ctx.capDir, 'names.json');
    if (fs.existsSync(nf)) {
      const j = JSON.parse(readText(nf));
      const skip = new Set(j.collisions || []);
      names = Object.entries(j.names || {})
        .filter(([k, v]) => !skip.has(k) && typeof v === 'string' && v.length >= 4)
        .map(([, v]) => v);
    } else fails.push(`  - ${dp(ctx, nf)} names-scan-absent: names.json is absent, so the names scan cannot run`);
  } else if (ctx.requireCapture) {
    fails.push('  - names-scan-absent: --require-capture is set and the capture is absent, so the names scan and the capture-path scan cannot run');
  } else {
    notes.push('  - names scan: NOT RUNNABLE (capture absent)');
    notes.push('  - capture-path scan: NOT RUNNABLE (CAPDIR unset)');
  }
  // hard classes over every file
  for (const f of hardFiles) {
    const lines = readText(f).split(/\r?\n/);
    lines.forEach((line, i) => {
      const hits = new Set();
      for (const [cls, re] of hard.list) if (re.test(line)) hits.add(cls);
      if (capPaths && capPaths.some((c) => line.includes(c))) hits.add('capture-path');
      for (const cls of hits) fails.push(`  - ${dp(ctx, f)}:${i + 1} leak-${cls}: a hard leak class matched`);
    });
  }
  // deliverable classes
  const parity = parityNames().map((n) => new RegExp(`(?<![A-Za-z0-9_])${esc(n)}(?![A-Za-z0-9_])`));
  for (const f of deliverables) {
    if (!fs.existsSync(f)) continue;
    const lines = readText(f).split(/\r?\n/);
    lines.forEach((line, i) => {
      const where = `${dp(ctx, f)}:${i + 1}`;
      if (parity.some((re) => re.test(line))) fails.push(`  - ${where} parity-name: a parity account name appears`);
      if (hasDigitRun(line)) fails.push(`  - ${where} digit-run: a bare run of 5 or more digits appears`);
      if (names) {
        for (const nm of names) {
          let at = line.indexOf(nm);
          while (at >= 0) {
            const b = at === 0 || !/[\p{L}\p{N}]/u.test(line[at - 1]);
            const a = at + nm.length >= line.length || !/[\p{L}\p{N}]/u.test(line[at + nm.length]);
            if (b && a) {
              fails.push(`  - ${where} names-scan: a user key name appears; replace it with its key label`);
              break;
            }
            at = line.indexOf(nm, at + 1);
          }
        }
      }
      const pc = parseCell(line);
      for (const ct of pc.cites) {
        if (coveredBy(census, ct.stem, ct.row, ct.field)) fails.push(`  - ${where} name-binding: a census-class value of a single key is cited (${ct.stem}, ${ct.field})`);
      }
      for (const d of pc.comps) {
        const labels = new Set(d.inputs.map((x) => x.row).filter((r) => KEY_LABEL.test(r)));
        if (labels.size === 1) {
          const [only] = labels;
          if (d.inputs.some((x) => x.row === only && coveredBy(census, x.stem, x.row, x.field))) {
            fails.push(`  - ${where} name-binding: a computed cell rests on one key and a census-class field`);
          }
        }
      }
    });
  }
  // REVIEW over the non-deliverable files: read by the verifier, never a failure
  for (const f of review) {
    readText(f).split(/\r?\n/).forEach((line, i) => {
      if (hasDigitRun(line)) notes.push(`  - REVIEW ${dp(ctx, f)}:${i + 1} digit-run`);
    });
  }
  if (!ctx.skip7b) diffScope(ctx, fails, notes);
  else notes.push('  - 7b diff scope: skipped (--files)');
  const r = result(7, [...new Set(fails)], `files ${hardFiles.length}, deliverables ${deliverables.filter((f) => fs.existsSync(f)).length}`);
  r.details = [...r.details, ...notes];
  return r;
}

const CHECKS = { 1: check1, 2: check2, 3: check3, 4: check4, 5: check5, 6: check6, 7: check7 };

function runCheck(n, ctx) {
  const fn = CHECKS[n];
  if (!fn) throw new UsageError(`no such check: ${n}`);
  const r = fn(ctx);
  if (ctx.requireCapture && r.status === 'NOT RUNNABLE') {
    return { n, status: 'FAIL', summary: `check ${n}: FAIL (capture required, and it is absent)`, details: [] };
  }
  return r;
}

// ───────────────────────────── command line ─────────────────────────────

function parseArgs(argv) {
  const opts = { requireCapture: false, files: null, protocol: null, selfTest: false, checks: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--require-capture') opts.requireCapture = true;
    else if (a === '--self-test') opts.selfTest = true;
    else if (a === '--files') {
      const v = argv[++i];
      if (!v) throw new UsageError('--files needs a comma-separated list');
      opts.files = v.split(',').filter(Boolean);
    } else if (a === '--protocol') {
      const v = argv[++i];
      if (!v) throw new UsageError('--protocol needs a path');
      opts.protocol = path.resolve(v);
    } else if (a === 'all') opts.checks.push(...Object.keys(CHECKS).map(Number));
    else if (/^[1-7]$/.test(a)) opts.checks.push(Number(a));
    else throw new UsageError(`unknown argument: ${a}`);
  }
  if (!opts.selfTest && opts.checks.length === 0) throw new UsageError('name at least one check (1 to 7) or all');
  opts.checks = [...new Set(opts.checks)].sort((a, b) => a - b);
  return opts;
}

function repoRootOf(dir) {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return process.cwd();
  }
}

function buildCtx(opts) {
  let capDir = process.env.CAPDIR && process.env.CAPDIR.length > 0 ? process.env.CAPDIR : null;
  if (capDir) {
    let st = null;
    try {
      st = fs.statSync(capDir);
    } catch {
      st = null;
    }
    if (!st || !st.isDirectory()) throw new UsageError('CAPDIR is set but is not a directory');
    capDir = path.resolve(capDir);
  }
  return {
    phaseDir: HERE,
    repoRoot: repoRootOf(HERE),
    capDir,
    protocolPath: opts.protocol || DEFAULT_PROTOCOL,
    files: opts.files,
    requireCapture: opts.requireCapture,
    skip7b: Boolean(opts.files),
  };
}

function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`usage error: ${e.message}`);
      console.error('usage: node 287-CHECKS.mjs [--require-capture] [--files a,b] <n>...|all   |   node 287-CHECKS.mjs --self-test');
      return 2;
    }
    throw e;
  }
  if (opts.selfTest) return selfTest();
  let ctx;
  try {
    ctx = buildCtx(opts);
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`usage error: ${e.message}`);
      return 2;
    }
    throw e;
  }
  let anyFail = false;
  let anyNr = false;
  for (const n of opts.checks) {
    let r;
    try {
      r = runCheck(n, ctx);
    } catch (e) {
      if (e instanceof ContractError) {
        console.log(`check ${n}: ${e.message}`);
        return 2;
      }
      throw e;
    }
    console.log(r.summary);
    for (const d of r.details) console.log(d);
    if (r.status === 'FAIL') anyFail = true;
    if (r.status === 'NOT RUNNABLE') anyNr = true;
  }
  if (anyFail) return 1;
  if (anyNr) return 3;
  return 0;
}

// ───────────────────────────── self-test: the synthetic capture ─────────────────────────────

const usd = (v) => (v < 0 ? '-' : '') + '$' + Math.floor(Math.abs(v) + 0.5).toLocaleString('en-US');
const cite = (stem, row, field) => `[c:${stem}#${row}.${field}]`;

const RAW_STEMS = [
  'marker', 'drain', 'drain-jobs', 'bind-before', 'bind-after', 'census', 'roster', 'holdings', 'supersession',
  'marks', 'anchors', 'curve', 'returns', 'mt5-credit', 'identity', 'scr-exchanges', 'scr-overview', 'scr-risk',
  'scr-holdings', 'docs', 'broker-credit', 'context',
];

function bindRows() {
  const w = (n) => ({
    equity_curve_computed_at: '2026-12-01 03:30:00.123456+00',
    holdings_max_updated_at: `2026-12-01 03:0${n}:00.500000+00`,
    returns_max_updated_at: `2026-12-01 02:0${n}:00.250000+00`,
    marks_max_created_at: `2026-12-01 01:0${n}:00.125000+00`,
    key_inputs_computed_at: `2026-12-01 03:1${n}:00.750000+00`,
    last_sync_at: `2026-12-01 02:5${n}:00.000000+00`,
    sync_status: 'ok',
  });
  return [
    { key: 'b1-MT5-1', book: 'b1', ...w(2), keys_n: null },
    { key: 'b1-OKX-1', book: 'b1', ...w(1), keys_n: null },
    { key: 'b2-OKX-1', book: 'b2', ...w(3), keys_n: null },
    { key: 'book-b1', book: 'b1', ...w(4), sync_status: null, keys_n: 2 },
    { key: 'book-b2', book: 'b2', ...w(5), sync_status: null, keys_n: 1 },
  ];
}

function buildRaw() {
  const raw = {};
  raw.marker = [{ which_database: 'PRODUCTION (synthetic fixture)' }];
  raw.drain = [{ key: 'gate-open', kind: null, status: null, n: 0, oldest_next_attempt: null, newest_update: null }];
  raw['drain-jobs'] = [
    { key: 'j1', target: 'b1-OKX-1', kind: 'poll_allocator_positions', status: 'done', attempts: 2, error_kind: null, updated_at: '2026-12-01T03:10:00Z', next_attempt_at: null, jobs_n: null },
    { key: 'jobs-total', target: null, kind: null, status: null, attempts: null, error_kind: null, updated_at: null, next_attempt_at: null, jobs_n: 1 },
  ];
  raw['bind-before'] = bindRows();
  raw['bind-after'] = bindRows();
  const cen = (key, venue, unit, total, live) => ({ key, venue, unit, keys_total: total, live_keys: live, owners: total ? 1 : 0, books: total ? 1 : 0, prod_keys_total: 3, keys_other_exchange: 0 });
  raw.census = [cen('okx', 'OKX', 'any', 2, 2), cen('mt5-usd', 'MT5', 'USD', 1, 1), cen('binance', 'BINANCE', 'any', 0, 0), cen('eur-any', 'ANY', 'EUR', 0, 0)];
  const ros = (key, book, venue, unit, bal, created) => ({
    key, book, venue, unit, is_active: true, sync_status: 'ok', last_sync_at: '2026-12-01T02:50:00Z', created_at: created,
    disconnected_at: null, id_stamped: true, account_share_kind: 'none', share_holder_key: null, same_account_live_keys: 1,
    backs_strategy: false, strategy_links: 0, account_balance_usdt: bal, account_balance_native: null,
    account_balance_usdt_close_date: '2026-11-30', history_inclusion: 'included',
  });
  raw.roster = [
    ros('b1-OKX-1', 'b1', 'OKX', 'USDT', 1000.2, '2026-06-01T08:00:00Z'),
    ros('b1-MT5-1', 'b1', 'MT5', 'USD', 2300.2, '2026-06-02T08:00:00Z'),
    ros('b2-OKX-1', 'b2', 'OKX', 'USDT', 500.1, '2026-06-03T08:00:00Z'),
  ];
  const hol = (key, contrib, equity) => ({
    key, latest_asof: '2026-12-01', spot_rows: 2, derivative_rows: 0, null_pnl_rows: 0, spot_value_usd: contrib,
    derivative_pnl_usd: null, holdings_contribution_usd: contrib, newest_updated_at: '2026-12-01T03:00:00Z',
    mt5_equity: equity, mt5_balance: equity, mt5_currency: equity === null ? null : 'USD', coins: equity === null ? 'BTC, ETH' : null,
  });
  raw.holdings = [hol('b1-OKX-1', 1500.4, null), hol('b1-MT5-1', 2300.4, 2300.4), hol('b2-OKX-1', 500.4, null)];
  raw.supersession = [
    { key: 'b1-OKX-1', last_event_at: '2026-12-01T03:00:00Z', last_event_final_status: 'complete', last_event_row_count: 2, last_event_asof: '2026-12-01', clean_event_at: '2026-12-01T03:00:00Z', clean_event_row_count: 2, clean_event_asof: '2026-12-01', native_unpriced_asof: null, latest_asof: '2026-12-01', step2_applies: false, step34_applies: false, could_supersede: false },
  ];
  const mk = (key, nav, zero) => ({
    key, mark_day: '2026-11-30', latest_marked_at: '2026-11-30T23:59:59Z', nav_usd: nav, open_pnl_usd: 12.5, nav_native: null,
    open_pnl_native: null, native_unit: null, price_day: '2026-11-30', open_pnl_zero_marks: zero, open_pnl_zero_latest_day: '2026-11-15',
  });
  raw.marks = [mk('b1-OKX-1', 1500.3, 0), mk('b1-MT5-1', 2300.3, 3)];
  const anc = (key, venue, usd) => ({
    key, computed_at: '2026-12-01T03:05:00Z', anchor_usd: usd, anchor_null_reason: null, anchor_asof: '2026-11-30', venue,
    nav_mark_mark_day: '2026-11-30', nav_mark_nav_usd: usd, nav_mark_open_pnl_usd: 12.5, nav_mark_marked_at: '2026-11-30T23:59:59Z',
    nav_mark_refusal: null, flow_count: 0, marks_trailing_since: null, native_unit: null, priced_through: '2026-11-30', unpriced_days: 0,
  });
  raw.anchors = [anc('b1-OKX-1', 'OKX', 1500.2), anc('b1-MT5-1', 'MT5', 2300.3)];
  raw.curve = [
    {
      book: 'b1', computed_at: '2026-12-01T03:30:00Z', version: 3, is_trustworthy: true, degrade_reasons: '', flags: '', refusal: null,
      n_keys: 2, inputs_anchor_asof: '2026-11-30', composed_at: '2026-12-01T03:30:00Z', curve_len: 90, first_date: '2026-09-01',
      first_equity_usd: 3000.1, last_date: '2026-12-01', last_equity_usd: 3800.4, last_return_date: '2026-12-01', last_return_r: 0.01,
      unpriced_native_n: 0, no_capital_exited_n: 0, failing_key_exits_n: 0, unpriced_native_keys: '', no_capital_exited_keys: '', failing_key_exits: '',
    },
  ];
  const ret = (key) => ({ key, row_count: 90, min_date: '2026-09-01', max_date: '2026-12-01', max_updated_at: '2026-12-01T02:00:00Z' });
  raw.returns = [ret('b1-OKX-1'), ret('b1-MT5-1')];
  raw['mt5-credit'] = [
    { key: 'b1-MT5-1', unit: 'USD', stored_days: 10, equal_days: 4, latest_equal_day: '2026-11-28', open_pnl_zero_marks: 3, mt5_keys: null, keys_with_equal_day: null },
    { key: 'all-mt5', unit: null, stored_days: null, equal_days: null, latest_equal_day: null, open_pnl_zero_marks: 3, mt5_keys: 1, keys_with_equal_day: 1 },
  ];
  raw.identity = [
    { key: 'b1-OKX-1', row_kind: 'key', book_venue: 'b1-OKX', created_at: '2026-06-01T08:00:00Z', id_stamped: true, disconnected: false, account_share_kind: 'none', share_holder_key: null, same_account_live_keys: 1, keys_n: null, stamped_n: null, live_n: null, stamp_order: null, identity_reasons: null, events: null, first_day: null, last_day: null },
    { key: 'b1-OKX', row_kind: 'book_venue', book_venue: 'b1-OKX', created_at: null, id_stamped: null, disconnected: null, account_share_kind: null, share_holder_key: null, same_account_live_keys: null, keys_n: 1, stamped_n: 1, live_n: 1, stamp_order: 'Y', identity_reasons: '', events: null, first_day: null, last_day: null },
  ];
  raw['scr-exchanges'] = [
    { key: 'b1-OKX-1', section: 'live', venue_text: 'OKX', balance_text: 'Balance $1,000', shown_elsewhere_on: null, read_at: '2026-12-01T03:41:00Z' },
    { key: 'b1-MT5-1', section: 'live', venue_text: 'MT5', balance_text: 'Balance $2,300', shown_elsewhere_on: 'b1-OKX-1', read_at: '2026-12-01T03:41:00Z' },
    { key: 'book', counts: 'OKX 1; MT5 1', screen_book_confirmed: true, read_at: '2026-12-01T03:41:00Z' },
  ];
  raw['scr-overview'] = [{ state: 'ready', 'glance-ytd': '4.2%', 'glance-sharpe': '1.1', 'equity-provenance': 'Computed from stored readings', read_at: '2026-12-01T03:40:00Z' }];
  raw['scr-risk'] = [{ 'risk-state': 'ready', read_at: '2026-12-01T03:42:00Z' }];
  raw['scr-holdings'] = [
    { key: 'book', 'positions-book-equity': '$3,801', 'kpi-gross': '$3,801', read_at: '2026-12-01T03:43:00Z' },
    { key: 'h1', held_by: 'b1-OKX-1', table: 'spot', instrument: 'BTC', value_text: '$1,500', pnl_text: '$0', read_at: '2026-12-01T03:43:00Z' },
  ];
  raw.docs = [{ key: 'mql5-account-double', url: 'https://example.test/account-double', fetched_at: '2026-12-01T04:00:00Z', quote: 'Credit | balance quote' }];
  raw['broker-credit'] = [
    { key: 'b1-MT5-1', verdict: 'zero' },
    { key: 'summary', reports: 1, zero: 1, nonzero: 0 },
    { key: 'r1', report_date: '2026-11-20', credit_facility_verbatim: 'Credit Facility: 0.00' },
  ];
  const ctxRows = [
    { key: 'capture', capture_day: '2026-12-01', started_at: '2026-12-01T02:00:00Z', ended_at: '2026-12-01T05:00:00Z', origin_main_head: 'head abc1234', v125_fix_merges: 'none', retakes: 0, moved_books: 'none', amendments: 0, broker_reports_found: 1, names_collisions: 1 },
  ];
  for (const s of RAW_STEMS) if (s !== 'context') ctxRows.push({ key: `file-${s}`, read_at: '2026-12-01T05:00:00Z' });
  raw.context = ctxRows;
  return raw;
}

function buildDocs() {
  const c = cite;
  const tbl = (header, rows) => `| ${header.join(' | ')} |\n|${header.map(() => '---').join('|')}|\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n`;
  const k1 = 'id-0-OKX-1';
  const k2 = 'id-0-MT5-1';
  let b = '# Synthetic baseline\n\n## Part 0 — Capture night\n\n';
  b += tbl(['Item', 'Value'], [
    ['Marker answer', `PRODUCTION (synthetic fixture) ${c('marker', '_', 'which_database')}`],
    ['Capture day', `2026-12-01 ${c('context', 'capture', 'capture_day')}`],
  ]) + '\n';
  b += tbl(['Item', 'Count', 'Oldest next attempt', 'Newest update'], [
    ['gate-open', `0 ${c('drain', 'gate-open', 'n')}`, 'not dated', 'not dated'],
  ]) + '\n';
  b += tbl(['Job', 'Target', 'Kind', 'Status', 'Attempts', 'error_kind', 'updated_at', 'Outcome'], [
    ['j1', `${k1} ${c('drain-jobs', 'j1', 'target')}`, `poll_allocator_positions ${c('drain-jobs', 'j1', 'kind')}`, `done ${c('drain-jobs', 'j1', 'status')}`, `2 ${c('drain-jobs', 'j1', 'attempts')}`, `null ${c('drain-jobs', 'j1', 'error_kind')}`, `2026-12-01T03:10:00Z ${c('drain-jobs', 'j1', 'updated_at')}`, `retry landed [d:compare ${c('drain-jobs', 'j1', 'status')} ${c('drain-jobs', 'j1', 'attempts')}]`],
  ]) + '\n## Part A — Roster and BASE-01\n\n';
  const rosterRow = (k, v) => [k, `${v} ${c('roster', k, 'venue')}`, `${v === 'OKX' ? 'USDT' : 'USD'} ${c('roster', k, 'unit')}`, `true ${c('roster', k, 'is_active')}`, `2026-06-01T08:00:00Z ${c('roster', k, 'created_at')}`, `true ${c('roster', k, 'id_stamped')}`, `false ${c('roster', k, 'backs_strategy')}`, `included ${c('roster', k, 'history_inclusion')}`];
  const r1 = rosterRow(k1, 'OKX');
  const r2 = rosterRow(k2, 'MT5');
  r2[4] = `2026-06-02T08:00:00Z ${c('roster', k2, 'created_at')}`;
  b += tbl(['Key', 'Venue', 'Unit', 'State', 'Created (UTC)', 'id stamped', 'Strategy link', 'Scope'], [r1, r2]) + '\n';
  b += tbl(['Venue · unit', 'Keys held', 'Live keys', 'Books'], [
    ['OKX · any', `2 ${c('census', 'okx', 'keys_total')}`, `2 ${c('census', 'okx', 'live_keys')}`, `1 ${c('census', 'okx', 'books')}`],
    ['Binance · any', `0 ${c('census', 'binance', 'keys_total')}`, `0 ${c('census', 'binance', 'live_keys')}`, `0 ${c('census', 'binance', 'books')}`],
  ]) + '\n';
  b += tbl(['Item', 'Value'], [['PROD keys total', `3 ${c('census', 'eur-any', 'prod_keys_total')}`]]) + '\n';
  b += '## Part B1 — Key list and holdings, per key\n\n';
  b += tbl(['Key', 'Key-list balance, DB (USD)', 'Key-list balance read time', 'Key-list screen', 'Holdings contribution (USD)', 'Holdings read time', 'Holdings rows'], [
    [k1, `$1,000 ${c('roster', k1, 'account_balance_usdt')}`, 'not dated', `Balance $1,000 ${c('scr-exchanges', k1, 'balance_text')}`, `$1,500 ${c('holdings', k1, 'holdings_contribution_usd')}`, `2026-12-01T03:00:00Z ${c('holdings', k1, 'newest_updated_at')}`, `2 ${c('holdings', k1, 'spot_rows')}`],
    [k2, `$2,300 ${c('roster', k2, 'account_balance_usdt')}`, 'not dated', `Balance $2,300 ${c('scr-exchanges', k2, 'balance_text')}`, `$2,300 ${c('holdings', k2, 'holdings_contribution_usd')}`, `2026-12-01T03:00:00Z ${c('holdings', k2, 'newest_updated_at')}`, `2 ${c('holdings', k2, 'spot_rows')}`],
  ]) + '\n## Part B2 — Venue\'s last reading as stored, mark and anchor, per key\n\n';
  const b2row = (k, bal, nav, anc, venue) => [
    k, `${bal} ${c('roster', k, 'account_balance_usdt')}`, 'not dated', `${nav} ${c('marks', k, 'nav_usd')}`, `2026-11-30T23:59:59Z ${c('marks', k, 'latest_marked_at')}`,
    `${anc} ${c('anchors', k, 'anchor_usd')}`, `2026-12-01T03:05:00Z ${c('anchors', k, 'computed_at')}`, `${venue} ${c('anchors', k, 'venue')}`,
    `yes [d:compare ${c('curve', 'id-0', 'n_keys')} col:Key]`, `consistent with [d:compare col:Mark nav_usd (USD) col:anchor_usd (USD)]`,
  ];
  b += tbl(['Key', "Venue's last reading as stored", 'Venue reading read time', 'Mark nav_usd (USD)', 'Mark read time', 'anchor_usd (USD)', 'Anchor read time', 'Anchor basis', 'Counted in curve', 'Agreement'], [
    b2row(k1, '$1,000', '$1,500', '$1,500', 'OKX'),
    b2row(k2, '$2,300', '$2,300', '$2,300', 'MT5'),
  ]) + '\n## Part C — Per book\n\n';
  b += tbl(['Book', 'Descriptor', 'equity_curve computed_at', 'Trust verdict', 'Curve last point (USD)', 'Counted keys', 'Σ anchor_usd, counted (USD)', 'Curve minus Σ anchors (USD)', 'Allocation equity (USD)', 'Approximation notes'], [
    ['id-0', `2 keys ${c('curve', 'id-0', 'n_keys')}`, `2026-12-01T03:30:00Z ${c('curve', 'id-0', 'computed_at')}`, `true ${c('curve', 'id-0', 'is_trustworthy')}`, `$3,800 2026-12-01 ${c('curve', 'id-0', 'last_equity_usd')} ${c('curve', 'id-0', 'last_date')}`, `2 ${c('curve', 'id-0', 'n_keys')}`, `$3,800 [d:sum ${c('anchors', k1, 'anchor_usd')} ${c('anchors', k2, 'anchor_usd')}]`, `$0 [d:diff ${c('curve', 'id-0', 'last_equity_usd')} col:Σ anchor_usd, counted (USD)]`, `screen $3,801 ${c('scr-holdings', 'book', 'positions-book-equity')}; approx $3,800 [d:sum col:Holdings contribution (USD)]`, `approximated [d:compare ${c('scr-holdings', 'book', 'positions-book-equity')} col:Allocation equity (USD)]`],
  ]) + '\n## Part D — Screen book, per surface\n\n';
  b += tbl(['Surface · cell', 'Screen text', 'Screen read time', 'Bound source column', 'Source read time', 'Stored value'], [
    ['Overview · glance-ytd', `4.2% ${c('scr-overview', '_', 'glance-ytd')}`, `2026-12-01T03:40:00Z ${c('scr-overview', '_', 'read_at')}`, 'glance_ytd', 'no stored computed_at (computed per request)', 'not measurable from stored readings'],
    ['Overview · equity-provenance', `Computed from stored readings ${c('scr-overview', '_', 'equity-provenance')}`, `2026-12-01T03:40:00Z ${c('scr-overview', '_', 'read_at')}`, 'equity_curve payload', `2026-12-01T03:30:00Z ${c('curve', 'id-0', 'computed_at')}`, `true ${c('curve', 'id-0', 'is_trustworthy')}`],
    ['Holdings · positions-book-equity', `$3,801 ${c('scr-holdings', 'book', 'positions-book-equity')}`, `2026-12-01T03:43:00Z ${c('scr-holdings', 'book', 'read_at')}`, 'allocator_holdings', 'no stored computed_at (computed per request)', 'not measurable from stored readings'],
    [`Key list · ${k1}`, `Balance $1,000 ${c('scr-exchanges', k1, 'balance_text')}`, `2026-12-01T03:41:00Z ${c('scr-exchanges', k1, 'read_at')}`, 'api_keys.account_balance_usdt', 'not dated', `$1,000 ${c('roster', k1, 'account_balance_usdt')}`],
    [`Key list · ${k2}`, `${k1} ${c('scr-exchanges', k2, 'shown_elsewhere_on')}`, `2026-12-01T03:41:00Z ${c('scr-exchanges', k2, 'read_at')}`, 'api_keys.share_holder_key', 'not dated', `not measurable from stored readings`],
  ]);

  let s = '# Synthetic BASE03\n\n## Part 1 — MT5 broker credit, per MT5 key\n\n';
  s += tbl(['Key', 'Unit', 'Stored days with equity and balance', 'Days equity equals balance', 'Latest such day', 'Credit verdict', 'Source class'], [
    [k2, `USD ${c('mt5-credit', k2, 'unit')}`, `10 ${c('mt5-credit', k2, 'stored_days')}`, `4 ${c('mt5-credit', k2, 'equal_days')}`, `2026-11-28 ${c('mt5-credit', k2, 'latest_equal_day')}`, 'not measurable from stored readings', 'not measurable from stored readings'],
  ]) + '\n## Part 1 aggregate — stored readings, all MT5 keys\n\n';
  s += tbl(['Item', 'Value'], [
    ['MT5 keys', `1 ${c('mt5-credit', 'all-mt5', 'mt5_keys')}`],
    ['Marks with open P&L 0', `3 ${c('mt5-credit', 'all-mt5', 'open_pnl_zero_marks')}`],
  ]) + '\n## Broker-report coverage (aggregate)\n\n';
  s += tbl(['Item', 'Value'], [['Reports read', `1 ${c('broker-credit', 'summary', 'reports')}`]]) + '\n## Broker-report readings\n\n';
  s += tbl(['Report', 'Report date', 'Credit Facility line (verbatim)'], [['r1', `2026-11-20 ${c('broker-credit', 'r1', 'report_date')}`, `Credit Facility: 0.00 ${c('broker-credit', 'r1', 'credit_facility_verbatim')}`]]) + '\n## Venue documents read\n\n';
  s += tbl(['Doc', 'URL', 'Fetched (UTC)', 'Quote (verbatim)'], [['mql5-account-double', `https://example.test/account-double ${c('docs', 'mql5-account-double', 'url')}`, `2026-12-01T04:00:00Z ${c('docs', 'mql5-account-double', 'fetched_at')}`, `Credit \\| balance quote ${c('docs', 'mql5-account-double', 'quote')}`]]) + '\n## Part 2 — Funded wallets, per OKX and Bybit key\n\n';
  s += tbl(['Key', 'Stored reading covers', 'Cannot see', 'Coins in the stored reading', 'Balance in unseen wallets', 'Refusal or mode note'], [
    [k1, `2 ${c('holdings', k1, 'spot_rows')}`, 'not measurable from stored readings', `BTC, ETH ${c('holdings', k1, 'coins')}`, 'not measurable from stored readings', `null ${c('curve', 'id-0', 'refusal')}`],
  ]) + '\n## Part 3 — Identity stamping, per book and venue\n\n';
  s += tbl(['Book · venue', 'Keys in created_at order', 'id stamped', 'Share markers', 'Same-account live keys', 'audit_log api_key events', 'Identity degrade reasons', 'Verdict'], [
    ['id-0 · OKX', `Y ${c('identity', 'id-0-OKX', 'stamp_order')}`, `1 ${c('identity', 'id-0-OKX', 'stamped_n')}`, 'not measurable from stored readings', `1 ${c('identity', k1, 'same_account_live_keys')}`, 'not measurable from stored readings', `null ${c('identity', 'id-0-OKX', 'events')}`, `1 ${c('identity', 'id-0-OKX', 'keys_n')}`],
  ]);

  return {
    '287-BASELINE.md': b,
    '287-BASE03.md': s,
    '287-FINDINGS.md': '# Synthetic findings\n\nNothing to report in the fixture.\n',
    '287-01-SUMMARY.md': '# Synthetic summary\n\nThe fixture plan ran.\n',
  };
}

function buildFixture() {
  return {
    cap: {
      raw: buildRaw(),
      labels: { books: { b1: 'id-0', b2: 'id-02' }, screen_book: 'b1', basis: { b1: 'OKX and MT5, allocator', b2: 'OKX only' } },
      names: { names: { 'b1-OKX-1': 'Quartzfield', 'b1-MT5-1': 'Bluewater', 'b2-OKX-1': 'Main' }, collisions: ['b2-OKX-1'] },
    },
    docs: buildDocs(),
  };
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Write a fixture to disk and return the context the checks run against. */
function materialize(fx, dir, opts = {}) {
  const repo = path.join(dir, 'fxrepo');
  const phase = path.join(repo, '.planning', 'phases', '287-fx');
  const cap = path.join(repo, 'fxcap');
  fs.mkdirSync(path.join(cap, 'raw'), { recursive: true });
  fs.mkdirSync(phase, { recursive: true });
  const sealed = [];
  for (const [stem, rows] of Object.entries(fx.cap.raw)) {
    const f = path.join(cap, 'raw', `${stem}.json`);
    fs.writeFileSync(f, JSON.stringify(rows, null, 1));
    sealed.push({ stem, file: f, rows: rows.length });
  }
  const lf = path.join(cap, 'labels.json');
  const nf = path.join(cap, 'names.json');
  fs.writeFileSync(lf, JSON.stringify(fx.cap.labels, null, 1));
  fs.writeFileSync(nf, JSON.stringify(fx.cap.names, null, 1));
  sealed.push({ stem: 'labels', file: lf, rows: Object.keys(fx.cap.labels.books).length });
  sealed.push({ stem: 'names', file: nf, rows: Object.keys(fx.cap.names.names).length });
  for (const [name, text] of Object.entries(fx.docs)) fs.writeFileSync(path.join(phase, name), text);
  // manifest
  const omit = new Set(opts.omit || []);
  const rowsOver = opts.rows || {};
  let m = '# Synthetic manifest\n\n## Capture\n\n| Item | Value |\n|---|---|\n';
  m += `| Marker answer | ${opts.markerAnswer ?? fx.cap.raw.marker[0].which_database} |\n`;
  m += `| Moved books | ${(opts.movedBooks || []).map((b) => `${b} moved during capture`).join('; ') || 'none'} |\n\n`;
  m += '## Sealed files\n\n| Stem | Query | Read (UTC) | Rows | sha256 |\n|---|---|---|---|---|\n';
  for (const s of sealed) {
    if (omit.has(s.stem)) continue;
    m += `| ${s.stem} | q:${s.stem} | 2026-12-01T05:00:00Z | ${rowsOver[s.stem] ?? s.rows} | ${sha256(fs.readFileSync(s.file))} |\n`;
  }
  for (const x of opts.extra || []) m += `| ${x} | q:${x} | 2026-12-01T05:00:00Z | 1 | ${sha256(Buffer.from(x))} |\n`;
  m += '\n## Witness and completeness checks\n\nSynthetic.\n';
  fs.writeFileSync(path.join(phase, '287-CAPTURE-MANIFEST.md'), m);
  return {
    dir,
    paths: { repo, phase, cap },
    ctx: {
      phaseDir: phase,
      repoRoot: repo,
      capDir: opts.noCap ? null : cap,
      protocolPath: DEFAULT_PROTOCOL,
      files: null,
      requireCapture: false,
      skip7b: true,
    },
  };
}

// ───────────────────────────── self-test: arms ─────────────────────────────

const arms = [];
const arm = (name, fn) => arms.push({ name, fn });
const expectPass = (r) => (r.status === 'PASS' ? null : `expected PASS, got ${r.status}: ${r.details[0] || r.summary}`);
const expectFail = (r, slug) =>
  r.status === 'FAIL' && r.details.some((d) => d.includes(`${slug}:`)) ? null : `expected FAIL with ${slug}, got ${r.status}: ${r.details[0] || r.summary}`;

let BASE = null;
let seq = 0;

/** Build a scenario: mutate the fixture, write it, run in-process. */
function scenario(mut = {}) {
  const fx = buildFixture();
  if (mut.pre) mut.pre(fx);
  const env = materialize(fx, path.join(BASE, `s${++seq}`), mut.opts || {});
  if (mut.post) mut.post(env);
  if (mut.ctx) Object.assign(env.ctx, mut.ctx);
  return env;
}

/** Replace text in a fixture document; throws when the text is absent, so no arm is vacuous. */
function sub(fx, file, from, to) {
  const t = fx.docs[file];
  if (!t.includes(from)) throw new Error(`arm setup: text not found in ${file}: ${from.slice(0, 40)}`);
  fx.docs[file] = t.replace(from, to);
}

function runChild(args, extraEnv = {}) {
  const env = { ...process.env };
  delete env.CAPDIR;
  Object.assign(env, extraEnv);
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env });
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

function defineTask1Arms() {
  const B = '287-BASELINE.md';
  const S3 = '287-BASE03.md';
  const clean = () => scenario();
  for (const n of [1, 2, 3, 4]) arm(`clean-check-${n}`, () => expectPass(runCheck(n, clean().ctx)));

  // check 1
  arm('c1-no-citation', () => {
    const env = scenario({ pre: (fx) => sub(fx, B, '| OKX · any | 2 [c:census#okx.keys_total]', '| OKX · any | 2') });
    const r = runCheck(1, env.ctx);
    return expectFail(r, 'no-citation') || (r.details.some((d) => d.includes('Keys held') && d.includes('287-BASELINE.md:')) ? null : 'failure does not name file, line and column header');
  });
  arm('c1-empty-scan', () => {
    const env = scenario({ pre: (fx) => { fx.docs[B] = '# nothing here\n'; fx.docs[S3] = '# nothing here\n'; } });
    return expectFail(runCheck(1, env.ctx), 'empty-scan');
  });

  // check 2
  arm('c2-digit-changed', () => expectFail(runCheck(2, scenario({ pre: (fx) => sub(fx, B, '$1,000 [c:roster#id-0-OKX-1.account_balance_usdt]', '$1,001 [c:roster#id-0-OKX-1.account_balance_usdt]') }).ctx), 'value-mismatch'));
  arm('c2-row-missing', () => expectFail(runCheck(2, scenario({ pre: (fx) => sub(fx, B, '[c:roster#id-0-OKX-1.venue]', '[c:roster#id-0-OKX-9.venue]') }).ctx), 'row-missing'));
  arm('c2-row-duplicated', () => expectFail(runCheck(2, scenario({ pre: (fx) => fx.cap.raw.roster.push({ ...fx.cap.raw.roster[0] }) }).ctx), 'row-duplicated'));
  arm('c2-ordinal-translation-passes', () => {
    const env = scenario();
    const raw = JSON.parse(fs.readFileSync(path.join(env.paths.cap, 'raw', 'scr-exchanges.json'), 'utf8'));
    if (raw.find((r) => r.key === 'b1-MT5-1').shown_elsewhere_on !== 'b1-OKX-1') return 'arm setup: the raw value is not an ordinal';
    return expectPass(runCheck(2, env.ctx));
  });
  arm('c2-ordinal-wrong-label-fails', () => expectFail(runCheck(2, scenario({ pre: (fx) => sub(fx, B, `| id-0-OKX-1 ${cite('scr-exchanges', 'id-0-MT5-1', 'shown_elsewhere_on')}`, `| id-0-MT5-1 ${cite('scr-exchanges', 'id-0-MT5-1', 'shown_elsewhere_on')}`) }).ctx), 'value-mismatch'));
  arm('c2-label-prefix-not-confused', () => {
    // id-02 must not be read as id-0 plus a suffix: a citation on the second book resolves to its own row
    const env = scenario({ pre: (fx) => sub(fx, S3, '| Reports read |', '| Reports read | $500 [c:roster#id-02-OKX-1.account_balance_usdt] |') });
    return runCheck(2, env.ctx).status === 'PASS' ? null : 'second-book citation did not resolve';
  });
  arm('c2-empty-scan', () => expectFail(runCheck(2, scenario({ pre: (fx) => { fx.docs[B] = '# nothing\n'; fx.docs[S3] = '# nothing\n'; } }).ctx), 'empty-scan'));

  // check 3
  arm('c3-read-time-no-field', () => expectFail(runCheck(3, scenario({ pre: (fx) => sub(fx, B, `2026-12-01T03:00:00Z ${cite('holdings', 'id-0-OKX-1', 'newest_updated_at')}`, `2026-12-01T03:00:00Z ${cite('holdings', 'id-0-OKX-1', 'spot_rows')}`) }).ctx), 'no-time-field'));
  arm('c3-key-list-balance-not-dated', () => expectFail(runCheck(3, scenario({ pre: (fx) => sub(fx, B, '| not dated | Balance $1,000', `| 2026-12-01T03:00:00Z ${cite('holdings', 'id-0-OKX-1', 'newest_updated_at')} | Balance $1,000`) }).ctx), 'balance-not-dated'));
  arm('c3-per-request-row', () => expectFail(runCheck(3, scenario({ pre: (fx) => sub(fx, B, '| allocator_holdings | no stored computed_at (computed per request) |', '| allocator_holdings | not dated |') }).ctx), 'per-request-undated'));

  // check 4
  arm('c4-sigma-off', () => expectFail(runCheck(4, scenario({ pre: (fx) => sub(fx, B, '$3,800 [d:sum', '$3,790 [d:sum') }).ctx), 'sigma-off'));
  arm('c4-count-mismatch', () => expectFail(runCheck(4, scenario({ pre: (fx) => sub(fx, B, `| 2 ${cite('curve', 'id-0', 'n_keys')} | $3,800 [d:sum`, `| 3 ${cite('curve', 'id-0', 'n_keys')} | $3,800 [d:sum`) }).ctx), 'count-mismatch'));
  arm('c4-null-anchor', () => expectFail(runCheck(4, scenario({ pre: (fx) => sub(fx, B, `$1,500 ${cite('anchors', 'id-0-OKX-1', 'anchor_usd')}`, `null ${cite('anchors', 'id-0-OKX-1', 'anchor_usd')}`) }).ctx), 'null-anchor'));
  arm('c4-curve-minus-sigma-off', () => expectFail(runCheck(4, scenario({ pre: (fx) => sub(fx, B, '| $0 [d:diff', '| $7 [d:diff') }).ctx), 'diff-off'));
  arm('c4-holdings-sum-off', () => expectFail(runCheck(4, scenario({ pre: (fx) => sub(fx, B, 'approx $3,800', 'approx $3,900') }).ctx), 'holdings-off'));
  arm('c4-no-part-c', () => expectFail(runCheck(4, scenario({ pre: (fx) => { fx.docs[B] = '# nothing\n'; } }).ctx), 'no-part-c'));

  // exit codes
  arm('exit-3-capdir-unset', () => {
    const r = runChild(['2']);
    return r.status === 3 && /^check 2: NOT RUNNABLE/m.test(r.out) ? null : `expected exit 3 with NOT RUNNABLE, got ${r.status}`;
  });
  arm('exit-1-require-capture', () => {
    const r = runChild(['--require-capture', '2']);
    return r.status === 1 ? null : `expected exit 1, got ${r.status}`;
  });
  arm('exit-2-capdir-not-a-directory', () => {
    const r = runChild(['2'], { CAPDIR: path.join(BASE, 'no-such-directory') });
    return r.status === 2 ? null : `expected exit 2, got ${r.status}`;
  });
  arm('contract-parse', () => {
    const ctx = { protocolPath: DEFAULT_PROTOCOL };
    const nv = getNonValues(ctx);
    const lh = getLabelHeaders(ctx);
    return nv.length === 10 && lh.size === 10 && lh.has('Surface · cell') && nv.includes('not dated') ? null : `contract parse: ${nv.length} non-values, ${lh.size} label headers`;
  });
}

function defineExtraArms() {
  const FINDINGS = '287-FINDINGS.md';
  const fieldNameStem = (stem) => ({ returns: 'min_date', 'broker-credit': 'verdict' })[stem] || 'x_field';
  // planted strings are built at runtime, so this source matches none of the hard classes
  const planted = {
    uuid: ['aaaaaaaa', 'bbbb', 'cccc', 'dddd', 'eeeeeeeeeeee'].join('-'),
    accountSymbol: 'ACCOUNT' + '-' + 'deadbeef',
    home: SL + 'Users' + SL + 'someone',
    homeMangled: '-' + 'Users' + '-' + 'someone',
    linuxHome: SL + 'home' + SL + 'someone',
    priv: SL + 'private' + SL + 'x',
    folders: SL + 'var' + SL + 'folders' + SL + 'x',
    tmp: SL + 'tmp' + SL + 'x',
    scratch: 'scratchpad' + SL + 'x',
    claude: SL + 'claude-' + '501' + SL + 'x',
    email: 'someone' + String.fromCharCode(64) + 'example.test',
    parity: ['M', 'M', '2'].join(''),
  };
  const plant = (text, ctx, opts) =>
    scenario({
      pre: (fx) => {
        fx.docs[FINDINGS] += `\n${text}\n`;
      },
      ctx,
      opts,
    });
  const check7With = (text, ctx, opts) => runCheck(7, plant(text, ctx, opts).ctx);
  const failClass = (name, text, slug, ctx) => arm(name, () => expectFail(check7With(text, ctx), slug));
  const passText = (name, text, ctx) => arm(name, () => expectPass(check7With(text, ctx)));

  // ── checks 5 to 7 on the clean fixture
  for (const n of [5, 6, 7]) arm(`clean-check-${n}`, () => expectPass(runCheck(n, scenario().ctx)));

  // ── check 5: bracket
  const moveAfter = (key, field) => (fx) => {
    const row = fx.cap.raw['bind-after'].find((r) => r.key === key);
    row[field] = row[field] + '9';
  };
  arm('c5-screen-book-moved', () => expectFail(runCheck(5, scenario({ pre: moveAfter('b1-OKX-1', 'holdings_max_updated_at') }).ctx), 'screen-book-moved'));
  arm('c5-screen-book-row-count', () => expectFail(runCheck(5, scenario({ pre: (fx) => { fx.cap.raw['bind-after'] = fx.cap.raw['bind-after'].filter((r) => r.key !== 'b1-MT5-1'); } }).ctx), 'screen-book-moved'));
  arm('c5-other-book-moved-unexplained', () => expectFail(runCheck(5, scenario({ pre: moveAfter('b2-OKX-1', 'returns_max_updated_at') }).ctx), 'other-book-moved'));
  arm('c5-other-book-moved-explained-passes', () => expectPass(runCheck(5, scenario({ pre: moveAfter('b2-OKX-1', 'returns_max_updated_at'), opts: { movedBooks: ['id-02'] } }).ctx)));
  arm('c5-explained-for-another-book-still-fails', () => expectFail(runCheck(5, scenario({ pre: moveAfter('b2-OKX-1', 'returns_max_updated_at'), opts: { movedBooks: ['id-0'] } }).ctx), 'other-book-moved'));
  arm('c5-screen-book-never-excused', () => expectFail(runCheck(5, scenario({ pre: moveAfter('b1-OKX-1', 'marks_max_created_at'), opts: { movedBooks: ['id-0'] } }).ctx), 'screen-book-moved'));

  // ── check 6: seal
  const flip = (file) => (env) => {
    const f = path.join(env.paths.cap, file);
    const t = fs.readFileSync(f, 'utf8');
    if (!t.includes('1')) throw new Error('arm setup: nothing to flip');
    fs.writeFileSync(f, t.replace('1', '2'));
  };
  arm('c6-one-byte-changed', () => expectFail(runCheck(6, scenario({ post: flip(path.join('raw', 'holdings.json')) }).ctx), 'seal-mismatch'));
  arm('c6-labels-byte-changed', () => expectFail(runCheck(6, scenario({ post: flip('labels.json') }).ctx), 'seal-mismatch'));
  arm('c6-raw-file-unlisted', () => expectFail(runCheck(6, scenario({ opts: { omit: ['census'] } }).ctx), 'unlisted-file'));
  arm('c6-extra-manifest-entry', () => expectFail(runCheck(6, scenario({ opts: { extra: ['ghost'] } }).ctx), 'extra-entry'));
  arm('c6-rows-wrong-raw', () => expectFail(runCheck(6, scenario({ opts: { rows: { holdings: 99 } } }).ctx), 'rows-mismatch'));
  arm('c6-rows-wrong-labels', () => expectFail(runCheck(6, scenario({ opts: { rows: { labels: 99 } } }).ctx), 'rows-mismatch'));
  arm('c6-rows-wrong-names', () => expectFail(runCheck(6, scenario({ opts: { rows: { names: 99 } } }).ctx), 'rows-mismatch'));
  arm('c6-forbidden-field-in-sql-file', () => expectFail(runCheck(6, scenario({ pre: (fx) => { fx.cap.raw.holdings[0].user_id = 'x'; } }).ctx), 'forbidden-field'));
  arm('c6-forbidden-field-in-screen-file', () =>
    expectFail(
      runCheck(6, scenario({ pre: (fx) => { const r = fx.cap.raw['scr-holdings'][1]; r.symbol = r.instrument; delete r.instrument; } }).ctx),
      'forbidden-field',
    ));
  arm('c6-forbidden-field-nested', () => expectFail(runCheck(6, scenario({ pre: (fx) => { fx.cap.raw.holdings[0].coins = [{ asset: 'BTC', id: 'x' }]; } }).ctx), 'forbidden-field'));
  arm('c6-uuid-shaped-value', () => expectFail(runCheck(6, scenario({ pre: (fx) => { fx.cap.raw.holdings[0].coins = planted.uuid; } }).ctx), 'uuid-value'));
  arm('c6-marker-answer-missing', () => expectFail(runCheck(6, scenario({ opts: { markerAnswer: 'something else' } }).ctx), 'marker-answer'));
  arm('c6-marker-not-production', () =>
    expectFail(runCheck(6, scenario({ pre: (fx) => { fx.cap.raw.marker[0].which_database = 'TEST (synthetic fixture)'; } }).ctx), 'marker-not-prod'));
  arm('c6-forbidden-list-parse', () => {
    const f = getForbiddenFields({ protocolPath: DEFAULT_PROTOCOL });
    return f.length >= 15 && f.includes('user_id') && f.includes('venue_account_id') && !f.includes('names') ? null : `forbidden list parsed ${f.length} names`;
  });

  // ── check 7: hard classes (every file of the phase directory)
  failClass('c7-uuid', `see ${planted.uuid}`, 'leak-uuid');
  failClass('c7-account-symbol', `see ${planted.accountSymbol}`, 'leak-account-symbol');
  failClass('c7-home-prefix', `see ${planted.home}`, 'leak-home-path');
  failClass('c7-home-prefix-mangled', `see ${planted.homeMangled}`, 'leak-home-path-mangled');
  failClass('c7-linux-home', `see ${planted.linuxHome}`, 'leak-linux-home');
  failClass('c7-private-prefix', `see ${planted.priv}`, 'leak-private-path');
  failClass('c7-temp-folder', `see ${planted.folders}`, 'leak-temp-folder');
  failClass('c7-tmp-prefix', `see ${planted.tmp}`, 'leak-tmp-path');
  failClass('c7-scratch-dir', `see ${planted.scratch}`, 'leak-scratch-dir');
  failClass('c7-claude-temp-segment', `see ${planted.claude}`, 'leak-claude-temp');
  failClass('c7-email', `write to ${planted.email}`, 'leak-email');
  failClass('c7-local-username', 'run by zzfixtureuser today', 'leak-local-user', { userName: 'zzfixtureuser' });
  arm('c7-short-username-skipped', () => {
    const r = check7With('run by abc today', { userName: 'abc' });
    return r.status === 'PASS' && r.details.some((d) => d.includes('local-user scan: skipped')) ? null : `expected a skip detail, got ${r.status}`;
  });
  arm('c7-capture-path-in-tracked-file', () => expectFail(check7With(`kept in fxrepo${SL}fxcap for now`), 'leak-capture-path'));
  arm('c7-hard-class-in-non-md-file', () =>
    expectFail(runCheck(7, scenario({ pre: (fx) => { fx.docs['287-extra.txt'] = `see ${planted.uuid}\n`; } }).ctx), 'leak-uuid'));

  // ── check 7: deliverable classes
  failClass('c7-parity-name', `Account ${planted.parity} holds a key`, 'parity-name');
  failClass('c7-bare-five-digit-run', 'The balance is 48213 in the file', 'digit-run');
  failClass('c7-unlabelled-all-digit-seven-sha', 'The commit was 1234567 on main', 'digit-run');
  failClass('c7-whole-token-name', 'Key Quartzfield was read', 'names-scan');
  arm('c7-name-hit-does-not-print-the-name', () => {
    const r = check7With('Key Quartzfield was read');
    return r.details.some((d) => d.includes('Quartzfield')) ? 'the name appeared in the output' : null;
  });
  passText('c7-name-inside-longer-word-passes', 'Quartzfields and xQuartzfieldx are other words');
  passText('c7-collision-name-passes', 'Main is a plain word here');
  passText('c7-forty-hex-sha-passes', `commit ${'1234567890'.repeat(4)} landed`);
  passText('c7-abbreviated-sha-with-a-letter-passes', 'commit 12345a7 landed');
  passText('c7-labelled-all-digit-sha-passes', 'commit head 1234567 landed');
  arm('c7-review-only-on-non-deliverable-files', () => {
    // a deliverable class does not apply to a non-deliverable file: RESEARCH-like notes are REVIEW only
    const env = scenario({ pre: (fx) => { fx.docs['287-RESEARCH.md'] = 'migration 20261201 and 48213 are benign\n'; } });
    const r = runCheck(7, env.ctx);
    return r.status === 'PASS' && r.details.some((d) => d.startsWith('  - REVIEW ') && d.includes('digit-run')) ? null : `expected PASS with a REVIEW line, got ${r.status}`;
  });
  arm('c7-escaped-spellings-stay-quiet', () => {
    const esc1 = ['\\', SL, 'Users', '\\', SL].join('');
    return expectPass(check7With(`the escaped form ${esc1} is how prose spells it`));
  });

  // ── check 7: the name-binding rule, built from the table parsed out of the real protocol
  let census = [];
  try {
    census = getCensusTable({ protocolPath: DEFAULT_PROTOCOL });
  } catch (e) {
    census = [];
  }
  arm('census-table', () => (census.length >= 4 ? null : `the census-class table parsed ${census.length} rows`));
  const keyLabel = (applies) => (applies === 'MT5 key' ? 'id-0-MT5-1' : 'id-0-OKX-1');
  for (const row of census) {
    const fields = row.fields.includes('*') ? [fieldNameStem(row.stem)] : row.fields;
    for (const field of fields) {
      failClass(`c7-census-${row.stem}-${field}`, `see ${cite(row.stem, keyLabel(row.applies), field)}`, 'name-binding');
    }
  }
  failClass('c7-d-single-mt5-key-label', `computed [d:sum ${cite('mt5-credit', 'id-0-MT5-1', 'open_pnl_zero_marks')} ${cite('mt5-credit', 'all-mt5', 'open_pnl_zero_marks')}]`, 'name-binding');
  passText('c7-d-two-key-labels-passes', `computed [d:sum ${cite('returns', 'id-0-OKX-1', 'min_date')} ${cite('returns', 'id-0-MT5-1', 'min_date')}]`);
  passText('c7-mt5-credit-uncovered-fields-pass', `see ${cite('mt5-credit', 'id-0-MT5-1', 'equal_days')} and ${cite('mt5-credit', 'id-0-MT5-1', 'latest_equal_day')}`);
  passText('c7-all-mt5-row-any-field-passes', `see ${cite('mt5-credit', 'all-mt5', 'open_pnl_zero_marks')} and ${cite('mt5-credit', 'all-mt5', 'keys_with_equal_day')}`);
  passText('c7-marks-latest-marked-at-passes', `see ${cite('marks', 'id-0-MT5-1', 'latest_marked_at')}`);
  passText('c7-returns-max-updated-at-passes', `see ${cite('returns', 'id-0-OKX-1', 'max_updated_at')} and ${cite('returns', 'id-0-MT5-1', 'max_updated_at')}`);
  passText('c7-marks-census-field-on-non-mt5-key-passes', `see ${cite('marks', 'id-0-OKX-1', 'open_pnl_zero_marks')}`);
  passText('c7-d-single-key-uncovered-input-passes', `computed [d:sum ${cite('mt5-credit', 'id-0-MT5-1', 'equal_days')} ${cite('mt5-credit', 'all-mt5', 'open_pnl_zero_marks')}]`);

  // ── check 7: NOT RUNNABLE without a capture, and the exits
  arm('c7-names-scan-not-runnable-without-capture', () => {
    const r = runCheck(7, scenario({ opts: { noCap: true } }).ctx);
    return r.status === 'PASS' && r.details.some((d) => d.includes('names scan: NOT RUNNABLE')) && r.details.some((d) => d.includes('capture-path scan: NOT RUNNABLE')) ? null : `got ${r.status}`;
  });
  arm('c7-require-capture-fails-without-capture', () => {
    const env = scenario({ opts: { noCap: true } });
    return expectFail(runCheck(7, { ...env.ctx, requireCapture: true }), 'names-scan-absent');
  });
  arm('c5-c6-not-runnable-without-capture', () => {
    const env = scenario({ opts: { noCap: true } });
    const a = runCheck(5, env.ctx);
    const b = runCheck(6, env.ctx);
    return a.status === 'NOT RUNNABLE' && b.status === 'NOT RUNNABLE' ? null : `got ${a.status} and ${b.status}`;
  });
  arm('c5-c6-require-capture-fail', () => {
    const env = scenario({ opts: { noCap: true } });
    const a = runCheck(5, { ...env.ctx, requireCapture: true });
    const b = runCheck(6, { ...env.ctx, requireCapture: true });
    return a.status === 'FAIL' && b.status === 'FAIL' ? null : `got ${a.status} and ${b.status}`;
  });
  arm('exit-3-checks-5-6-7-without-capture', () => {
    const env = scenario();
    const r = runChild(['--files', path.join(env.paths.phase, FINDINGS), '5', '6', '7']);
    return r.status === 3 && /^check 5: NOT RUNNABLE/m.test(r.out) && /^check 6: NOT RUNNABLE/m.test(r.out) && /names scan: NOT RUNNABLE/.test(r.out) && /^check 7: PASS/m.test(r.out)
      ? null
      : `expected exit 3, got ${r.status}`;
  });
  arm('exit-1-checks-5-6-7-require-capture', () => {
    const env = scenario();
    const r = runChild(['--require-capture', '--files', path.join(env.paths.phase, FINDINGS), '5', '6', '7']);
    return r.status === 1 && /^check 7: FAIL/m.test(r.out) ? null : `expected exit 1 with check 7 FAIL, got ${r.status}`;
  });
  arm('c7-census-table-missing-exits-2', () => {
    const text = fs.readFileSync(DEFAULT_PROTOCOL, 'utf8');
    const lines = text.split(/\r?\n/);
    const i = lines.findIndex((l) => l.trim() === '| Stem | Applies to | Census-class fields | Exempt fields |');
    if (i < 0) return 'arm setup: the census header row is absent from the real protocol';
    let j = i;
    while (j < lines.length && lines[j].trim().startsWith('|')) j++;
    lines.splice(i, j - i);
    const copy = path.join(BASE, 'protocol-without-census.md');
    fs.writeFileSync(copy, lines.join('\n'));
    const env = scenario();
    const r = runChild(['--protocol', copy, '--files', path.join(env.paths.phase, FINDINGS), '7']);
    return r.status === 2 && r.out.includes('census-class table not found') ? null : `expected exit 2 with the census message, got ${r.status}`;
  });
  arm('c2-failure-names-raw-file-as-capture-dir-inside-repo-root', () => {
    const env = scenario({ pre: (fx) => sub(fx, '287-BASELINE.md', '$1,000 [c:roster#id-0-OKX-1.account_balance_usdt]', '$1,001 [c:roster#id-0-OKX-1.account_balance_usdt]') });
    const r = runCheck(2, env.ctx);
    const line = r.details.find((d) => d.includes('value-mismatch:')) || '';
    return line.includes('<capture-dir>/raw/roster.json') && !line.includes('fxcap') && !line.includes('fxrepo') ? null : `raw file not shown as the capture directory: ${line.slice(0, 120)}`;
  });
  arm('output-never-carries-the-capture-path-or-a-sha', () => {
    const env = scenario({ post: flip(path.join('raw', 'holdings.json')) });
    const r = runCheck(6, env.ctx);
    const out = r.summary + '\n' + r.details.join('\n');
    return out.includes('fxcap') || out.includes('fxrepo') || /[0-9a-f]{64}/.test(out) ? 'the output carried a path or a sha' : null;
  });
  passText('c7-name-in-another-case-passes', 'quartzfield and QUARTZFIELD are matched case-sensitively');

  // ── check 7b: diff scope, against a throwaway git repository
  const AT = String.fromCharCode(64);
  const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 'fixture', GIT_COMMITTER_NAME: 'fixture', GIT_AUTHOR_EMAIL: `fixture${AT}example.test`, GIT_COMMITTER_EMAIL: `fixture${AT}example.test` };
  const gitIn = (dir, args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=none', ...args], { cwd: dir, env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const commitFile = (dir, rel, subject) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), `${subject}\n`);
    gitIn(dir, ['add', rel]);
    gitIn(dir, ['commit', '-q', '-m', subject]);
  };
  const gitScope = (steps) => {
    const dir = path.join(BASE, `git${++seq}`);
    fs.mkdirSync(dir, { recursive: true });
    gitIn(dir, ['init', '-q', '-b', 'main']);
    commitFile(dir, 'README.md', 'chore: base');
    gitIn(dir, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    const phase = path.join(dir, '.planning', 'phases', '287-fx');
    fs.mkdirSync(phase, { recursive: true });
    for (const [rel, subject] of steps) commitFile(dir, rel, subject);
    return { phaseDir: phase, repoRoot: dir, capDir: null, protocolPath: DEFAULT_PROTOCOL, files: null, requireCapture: false, skip7b: false, userName: '' };
  };
  const phaseRel = '.planning/phases/287-fx';
  arm('c7b-records-only-passes', () => expectPass(runCheck(7, gitScope([[`${phaseRel}/a.md`, 'docs(287-02): note']]))));
  arm('c7b-source-file-outside-planning-fails', () => expectFail(runCheck(7, gitScope([['src/x.ts', 'feat(other): change']])), 'diff-scope'));
  arm('c7b-plan-commit-outside-phase-directory-fails', () => expectFail(runCheck(7, gitScope([['.planning/other.md', 'docs(287-03): note']])), 'diff-scope'));
  arm('c7b-release-commit-is-excluded', () => expectPass(runCheck(7, gitScope([['VERSION', 'chore(release): v1']]))));
  arm('c7b-unmeasurable-fails-loud', () => {
    const dir = path.join(BASE, `nogit${++seq}`);
    fs.mkdirSync(path.join(dir, 'p'), { recursive: true });
    return expectFail(runCheck(7, { phaseDir: path.join(dir, 'p'), repoRoot: dir, capDir: null, protocolPath: DEFAULT_PROTOCOL, files: null, requireCapture: false, skip7b: false, userName: '' }), 'diff-scope-unmeasured');
  });
}


function selfTest() {
  BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'b287-checks-'));
  const failed = [];
  try {
    defineTask1Arms();
    defineExtraArms();
    for (const a of arms) {
      let why;
      try {
        why = a.fn();
      } catch (e) {
        why = `arm threw: ${e.message}`;
      }
      if (why) {
        failed.push(a.name);
        console.log(`self-test: FAIL ${a.name}  (${why})`);
      }
    }
  } finally {
    fs.rmSync(BASE, { recursive: true, force: true });
  }
  if (failed.length > 0) {
    console.log(`self-test: FAILED ${failed.length} of ${arms.length} arms`);
    return 1;
  }
  console.log(`self-test: ${arms.length}/${arms.length} arms bite`);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
