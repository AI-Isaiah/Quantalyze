/**
 * Phase 297 (DOLLARREAD) plan 10 - the shared select-argument scanner behind the two reader censuses
 * (`src/lib/anon-strategies-projection.test.ts` and `src/lib/signed-in-dollar-census.test.ts`).
 *
 * WHY IT EXISTS. After PR-3 neither `anon` nor `authenticated` holds SELECT on `strategies.aum` or on
 * the three dollar-valued `strategy_analytics` blobs (`trade_metrics`, `volume_metrics`,
 * `exposure_metrics`). PostgREST answers 42501 on the WHOLE read when a select names one, or names a
 * `*` that expands to one. The anonymous census used to compare an item's spelling (`aum` exactly), so
 * an aliased item, a cast item, a JSON path off a blob and a blob inside an embedded select all read
 * clean ([285.1-CENSUS-ALIAS-BLOB]). `resolveSelectLeaves` resolves each item to the column it READS.
 *
 * WHAT EACH EXPORT DEFENDS.
 *   selectArgAfter, stripComments, topLevelItems  moved here byte for byte from the anonymous census,
 *       so there is one copy of the scanner. They keep their old contract.
 *   resolveSelectLeaves(arg, table)  every leaf `{ table, column }` of a select argument plus an
 *       `empty` flag: alias prefix, `::cast`, `->` / `->>` JSON path, aggregate suffix and a leading
 *       `...` spread are stripped; an embed (`name(`, `name!hint(`, `alias:name!hint(`) is recursed
 *       into with the embed's table; the embed names come back in `embeds` so a caller can reject a name
 *       that is not a table (a foreign-key column spelling) or map it through `fkAliases`. The second
 *       argument of a select call (`{ count }`) is ignored.
 *   leafViolation(leaf)  the class-level reason a leaf is revoked, or null.
 *   filterColumns(chain)  the columns a chain filters or orders on, from the string-literal first
 *       argument of `.eq .neq .gt .gte .lt .lte .in .is .not .like .ilike .order .filter .match
 *       .contains .containedBy .overlaps .textSearch` and
 *       every clause of an `.or("...")` string (the dotted `table.column` form included).
 *   chainAfter, callArgsAt, substituteInterpolations, selectTextOf, isLiteralArgument  the helpers the signed-in census builds on.
 *
 * HONEST SCOPE. These helpers read SOURCE TEXT. A table name held in a variable, a column list
 * assembled at run time, a filter column that is not a string literal, and a read through a helper the
 * scanner does not follow are invisible to them. The live probes and the simulated revoke are the
 * behavioural backstop.
 */

/**
 * Returns the text between the parentheses of the `.select(` call that follows `fromEnd`, with
 * comments removed and strings kept verbatim, or null when no `.select(` appears before the next
 * `.from(` (that chain is not a select). The scanner tracks string, template-literal and comment
 * state so a `)` or an apostrophe inside either cannot end the argument early.
 */
export function selectArgAfter(src: string, fromEnd: number): string | null {
  const rest = src.slice(fromEnd);
  const nextFrom = rest.search(/\.from\s*\(/);
  const window = nextFrom === -1 ? rest : rest.slice(0, nextFrom);
  const m = /\.select\s*\(/.exec(window);
  if (!m) return null;
  const start = fromEnd + m.index + m[0].length;
  let depth = 1;
  let out = "";
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "/" && n === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && n === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      out += c;
      i++;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === "\\") {
          out += src[i];
          i++;
        }
        out += src[i];
        i++;
      }
      out += quote;
      continue;
    }
    if (c === "(") depth++;
    if (c === ")") {
      depth--;
      if (depth === 0) return out;
    }
    out += c;
  }
  return null; // unterminated: the caller treats null as "could not extract"
}

/** `src` with line and block comments removed and strings kept verbatim (the same skipping as selectArgAfter). */
export function stripComments(src: string): string {
  let out = "";
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "/" && n === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    if (c === "/" && n === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      out += c;
      i++;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === "\\") {
          out += src[i];
          i++;
        }
        out += src[i];
        i++;
      }
      out += quote;
      continue;
    }
    out += c;
  }
  return out;
}

/**
 * The top-level items of a select argument, split on commas outside brackets. Items are returned
 * raw (quotes and whitespace kept); `isWildcard` and the `aum` class rule both read them.
 */
export function topLevelItems(arg: string): string[] {
  let depth = 0;
  let item = "";
  const items: string[] = [];
  for (const c of arg.trim()) {
    if (c === "(" || c === "[" || c === "{") depth++;
    if (c === ")" || c === "]" || c === "}") depth--;
    if (c === "," && depth === 0) {
      items.push(item);
      item = "";
    } else {
      item += c;
    }
  }
  items.push(item);
  return items;
}

// ---------------------------------------------------------------- Phase 297: resolution

/** The columns whose read answers 42501 once PR-3 narrows the grants, by table. */
export const REVOKED_COLUMNS: Record<string, readonly string[]> = {
  strategies: ["aum"],
  strategy_analytics: ["trade_metrics", "volume_metrics", "exposure_metrics"],
};

export type SelectLeaf = { table: string; column: string };
/** `embeds` is every embed name as written (alias prefix and `!hint` removed), nested ones included. */
export type ResolvedSelect = { leaves: SelectLeaf[]; empty: boolean; embeds: string[] };

/** The text up to the first comma that is outside quotes and brackets (the first call argument). */
export function firstCallArgument(args: string): string {
  let depth = 0;
  let quote = "";
  let out = "";
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (quote) {
      out += c;
      if (c === "\\") {
        out += args[i + 1] ?? "";
        i++;
      } else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      out += c;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    if (c === ")" || c === "]" || c === "}") depth--;
    if (c === "," && depth === 0) break;
    out += c;
  }
  return out;
}

/** The inner text of a first argument that is ONE quoted literal, or null (a variable, a call, a concatenation). */
function literalInner(first: string): string | null {
  const t = first.trim();
  if (t.length < 2) return null;
  const q = t[0];
  if (!("\"'`".includes(q) && t[t.length - 1] === q)) return null;
  const inner = t.slice(1, -1);
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === "\\") {
      i++;
      continue;
    }
    if (inner[i] === q) return null; // a second literal or a concatenation
  }
  return inner;
}

/**
 * A first argument written as `"a" + EXPR + "b"` folded to template form (`a${EXPR}b`): a literal part
 * becomes its inner text, any other part becomes an interpolation. Null when the argument has no
 * top-level `+` outside quotes and brackets, or no quoted part at all (a bare arithmetic is not a select).
 */
function foldConcatenation(first: string): string | null {
  const parts: string[] = [];
  let cur = "";
  let depth = 0;
  let quote = "";
  for (let i = 0; i < first.length; i++) {
    const c = first[i];
    if (quote) {
      cur += c;
      if (c === "\\") {
        cur += first[i + 1] ?? "";
        i++;
      } else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    if (c === "(" || c === "[" || c === "{") depth++;
    if (c === ")" || c === "]" || c === "}") depth--;
    if (c === "+" && depth === 0) {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += c;
  }
  parts.push(cur);
  if (parts.length < 2) return null;
  let sawLiteral = false;
  const folded = parts.map((p) => {
    const lit = literalInner(p);
    if (lit !== null) {
      sawLiteral = true;
      return lit;
    }
    return "${" + p.trim() + "}";
  });
  return sawLiteral ? folded.join("") : null;
}

/**
 * The select text a first argument stands for when it is a quoted literal or a concatenation of
 * quoted literals and expressions (each expression becomes a `${...}` interpolation); null otherwise.
 */
export function selectTextOf(arg: string): string | null {
  const first = firstCallArgument(arg);
  return literalInner(first) ?? foldConcatenation(first);
}

/** True when the first call argument of `arg` is a quoted literal or a concatenation containing one. */
export function isLiteralArgument(arg: string): boolean {
  return selectTextOf(arg) !== null;
}

/** The `${expr}` interpolations of a text, in order. */
export function interpolationsOf(text: string): string[] {
  return [...text.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1].trim());
}

/**
 * Replaces each `${expr}` through `resolve`; an expression `resolve` answers null for is listed in
 * `unknown` (and left in place), so an unresolved interpolation can never read as clean.
 */
export function substituteInterpolations(
  text: string,
  resolve: (expr: string) => string | null,
): { text: string; unknown: string[] } {
  const unknown: string[] = [];
  const out = text.replace(/\$\{([^}]*)\}/g, (whole, expr: string) => {
    const r = resolve(expr.trim());
    if (r === null) {
      unknown.push(expr.trim());
      return whole;
    }
    return r;
  });
  return { text: out, unknown };
}

function embedBody(item: string, open: number): string {
  let depth = 0;
  for (let i = open; i < item.length; i++) {
    if (item[i] === "(") depth++;
    if (item[i] === ")") {
      depth--;
      if (depth === 0) return item.slice(open + 1, i);
    }
  }
  return item.slice(open + 1);
}

function resolveInto(text: string, table: string, out: SelectLeaf[], embeds: string[], fkAliases: Record<string, string>): void {
  for (const raw of topLevelItems(text)) {
    let item = raw.trim().replace(/^["'`]+|["'`]+$/g, "").trim();
    item = item.replace(/^\.\.\./, "").trim(); // a spread
    if (item === "") continue;
    item = item.replace(/^[A-Za-z_]\w*\s*:(?!:)\s*/, ""); // an alias prefix, never `::`
    const embed = /^([A-Za-z_]\w*)((?:![\w]+)*)\s*\(/.exec(item);
    if (embed) {
      embeds.push(embed[1]);
      resolveInto(embedBody(item, item.indexOf("(")), fkAliases[embed[1]] ?? embed[1], out, embeds, fkAliases);
      continue;
    }
    const agg = /^([A-Za-z_]\w*)\.(?:sum|avg|min|max|count)\(\s*\)/.exec(item);
    let column = agg ? agg[1] : item.split("->")[0]; // a path off a blob still reads the blob
    column = column.replace(/\s*::.*$/, "").trim(); // a cast
    if (column !== "") out.push({ table, column });
  }
}

/**
 * Every leaf `{ table, column }` a select argument reads, plus whether it is empty (`.select()`
 * returns every column). `arg` is the text `selectArgAfter` returns: quotes kept, a second argument
 * (`{ count: "exact" }`) tolerated. A concatenation of literals is folded (an expression part becomes a
 * `${...}` interpolation). A first argument that is not a literal is read as raw
 * select text, so a helper call or a variable shows up as an unresolved leaf for the caller to judge.
 * An embed written with a foreign-key column (`alias:strategy_id(...)`) is read as the table
 * `fkAliases` maps that column to; a caller that has no such map sees the column as the embed's table
 * and must reject it by name through `embeds`.
 */
export function resolveSelectLeaves(arg: string, table: string, fkAliases: Record<string, string> = {}): ResolvedSelect {
  const inner = selectTextOf(arg) ?? firstCallArgument(arg);
  const leaves: SelectLeaf[] = [];
  const embeds: string[] = [];
  resolveInto(inner, table, leaves, embeds, fkAliases);
  return { leaves, empty: inner.trim() === "", embeds };
}

/** The class-level reason a leaf is revoked after PR-3, or null. No request shape is named. */
export function leafViolation(leaf: SelectLeaf): string | null {
  if (leaf.column === "*" && (leaf.table === "strategies" || leaf.table === "strategy_analytics")) {
    return `a wildcard on ${leaf.table} expands to a column whose SELECT is revoked`;
  }
  if (REVOKED_COLUMNS[leaf.table]?.includes(leaf.column)) {
    return `${leaf.table}.${leaf.column} is a dollar-valued column whose SELECT is revoked`;
  }
  return null;
}

/** Every violation of a resolved select whose outer table is `outer`; an empty select on a target table counts. */
export function selectViolations(res: ResolvedSelect, outer: string): string[] {
  const out: string[] = [];
  if (res.empty && (outer === "strategies" || outer === "strategy_analytics")) {
    out.push(`an empty select on ${outer} returns every column`);
  }
  for (const leaf of res.leaves) {
    const v = leafViolation(leaf);
    if (v) out.push(v);
  }
  return out;
}

// ---------------------------------------------------------------- Phase 297: chains and filters

/**
 * The text of the call chain that follows `fromEnd`: it ends at the next `.from(`, at a `;` outside
 * brackets, or when the enclosing bracket closes, except that a closing bracket followed by `.` keeps
 * going (a wrapper such as `withPublishedOnly(chain).not(...)` continues the chain).
 */
export function chainAfter(src: string, fromEnd: number): string {
  let depth = 0;
  let quote = "";
  let i = fromEnd;
  for (; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth < 0) {
        if (/^\s*\./.test(src.slice(i + 1, i + 40))) {
          depth = 0;
          continue;
        }
        break;
      }
    } else if (c === ";" && depth === 0) break;
    else if (c === "." && depth === 0 && /^\.from\s*\(/.test(src.slice(i, i + 12))) break;
  }
  return src.slice(fromEnd, i);
}

export type FilterColumn = { table: string | null; column: string; via: string };

const FILTER_OPERATORS = new Set([
  "eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in", "cs", "cd", "ov", "sl", "sr", "nxl", "nxr", "adj", "fts", "plfts", "phfts", "wfts", "not", "match", "imatch", "isdistinct",
]);

function columnRef(ref: string, via: string, tableHint: string | null): FilterColumn | null {
  const base = ref.split("->")[0].replace(/\s*::.*$/, "").trim();
  if (base === "") return null;
  const parts = base.split(".");
  const column = parts[parts.length - 1];
  const table = parts.length > 1 ? parts[parts.length - 2] : tableHint;
  return column === "" ? null : { table, column, via };
}

function orClauses(text: string, via: string, out: FilterColumn[]): void {
  let depth = 0;
  let cur = "";
  const clauses: string[] = [];
  for (const c of text) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) {
      clauses.push(cur);
      cur = "";
    } else cur += c;
  }
  clauses.push(cur);
  for (const raw of clauses) {
    const clause = raw.trim();
    if (clause === "") continue;
    const group = /^(?:not\.)?(?:and|or)\((.*)\)$/.exec(clause);
    if (group) {
      orClauses(group[1], via, out);
      continue;
    }
    const tokens = clause.split(".");
    const k = tokens.findIndex((t, idx) => idx >= 1 && FILTER_OPERATORS.has(t));
    const ref = tokens.slice(0, k === -1 ? 1 : k).join(".");
    const fc = columnRef(ref, via, null);
    if (fc) out.push(fc);
  }
}

/** The text of a call's arguments: `open` is the index just AFTER the opening parenthesis; ends at its match, quote-aware. */
export function callArgsAt(chain: string, open: number): string {
  let depth = 1;
  let quote = "";
  for (let i = open; i < chain.length; i++) {
    const c = chain[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      continue;
    }
    if (c === "(") depth++;
    if (c === ")") {
      depth--;
      if (depth === 0) return chain.slice(open, i);
    }
  }
  return chain.slice(open);
}

/**
 * The columns a chain filters or orders on. Only a string-literal first argument is read (an
 * `.or("...")` string clause by clause; a `.match({...})` object by key); a column held in a variable
 * is outside this reader's scope.
 */
export function filterColumns(chain: string): FilterColumn[] {
  const out: FilterColumn[] = [];
  const call = /\.(eq|neq|gt|gte|lt|lte|in|is|not|like|ilike|order|filter|match|or|contains|containedBy|overlaps|textSearch)\s*\(/g;
  for (const m of chain.matchAll(call)) {
    const name = m[1];
    const args = callArgsAt(chain, (m.index ?? 0) + m[0].length);
    const hint = /(?:referencedTable|foreignTable)\s*:\s*["'`](\w+)["'`]/.exec(args)?.[1] ?? null;
    if (name === "match") {
      const obj = args.trim();
      if (obj.startsWith("{")) {
        for (const k of obj.matchAll(/[{,]\s*["'`]?([\w.]+)["'`]?\s*:/g)) {
          const fc = columnRef(k[1], name, null);
          if (fc) out.push(fc);
        }
      }
      continue;
    }
    const lit = literalInner(firstCallArgument(args));
    if (lit === null) continue;
    if (name === "or") {
      orClauses(lit, name, out);
      continue;
    }
    const fc = columnRef(lit, name, hint);
    if (fc) out.push(fc);
  }
  return out;
}
