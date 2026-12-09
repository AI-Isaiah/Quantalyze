/**
 * Phase 277 plan 01 (DEBT-04): the unbounded-select census scanner. MECHANISM ONLY.
 *
 * This file holds the AST visitors and takes a `ScanPolicy`. Every set and number lives in
 * `policy.ts` and arrives through the `policy` argument (`policy.bound`, `policy.wrappers`, ...),
 * never from a literal here, and nothing in this directory imports from the app: it lives under
 * `scripts/`, so nothing the app bundles pulls `typescript` in (the `copy-census` header rule).
 *
 * WHAT IT FINDS. Every PostgREST read chain `<expr>.from(<table>)...select(...)` in a TS source.
 * A chain is a CANDIDATE when its methods include `select`; the scanner reports every candidate
 * as a `SelectSite`. Hosted PostgREST answers at most `policy.pageCap` rows to a read that names no
 * range, so a candidate bounded by none of `.limit`, `.range`, `.single`, `.maybeSingle`,
 * `select(_, { head: true })` or `.eq("id", ...)` is UNBOUNDED: its rows past the cap are silently
 * missing. A `.limit(N)` or `.range(a, b)` whose RESOLVED row count exceeds the cap is
 * LIMIT_OVER_CAP: the caller believes it asked for N rows and gets the cap.
 *
 * WHAT IT FOLLOWS. The chain through the `policy.wrappers` allowlist (`withPublishedOnly(...)`),
 * and a builder held in a variable: every method called on that VARIABLE is merged into the
 * chain, including through either branch of a conditional and through a second variable the
 * builder is assigned to. A variable is a binder symbol, not a name, so a same-named variable in
 * a nested function or a sibling block lends nothing; a closure that uses the same variable does.
 * A `.from(t)` call held in a variable with nothing chained on it is a TABLE HANDLE: each use of
 * the handle starts its own query, so a bounded `t.select().limit(3)` never excuses an unbounded
 * `t.select()` beside it. A builder that is returned or passed on is judged on its own methods
 * and carries the `escapes` annotation. A `.limit` / `.range` whose options name an embedded
 * resource (`referencedTable`, `foreignTable`), or are not an object literal, bounds nothing.
 *
 * WHAT IT CANNOT SEE, stated so a green gate is not read as more than it is:
 *   - a builder bounded in ANOTHER function or module (the `escapes` annotation marks the hand-off);
 *   - a client wrapped in a project helper that hides `.from`, `.rpc()` set returns, and a raw
 *     `fetch` to PostgREST;
 *   - whether an at-cap `.limit(1000)` has a reach check. CONTEXT accepts `.limit` and `.range`
 *     automatically, so an at-cap or unresolvable limit is ACCEPTED and reported as a residual
 *     (`limit-at-cap`, `limit-unresolved`, `paginator`), never silently dropped from the report;
 *   - a constant that is not a top-level `const NAME = <numeric literal>`. Constants resolve by
 *     NAME across the whole walked tree, so a name bound to two different values resolves to
 *     nothing, and a local that shadows a top-level constant's name resolves to the constant. The
 *     evaluator knows `+`, `-` and `*`; anything else (a function-local constant, `off + 4999`
 *     against an unresolved `off`) is `limit-unresolved`, which the live test pins by count;
 *   - flow: a builder variable is merged across the whole function, not along execution order.
 *
 * KEY. A site is keyed (file, table, enclosing function, ordinal). The ordinal counts every
 * select candidate on that table in that function, bounded or not, by source position, so fixing
 * one chain in place never shifts another chain's key.
 */
import ts from "typescript";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/** What the scanner reads from `policy.ts`. */
export interface ScanPolicy {
  /** Method names that bound a chain by syntax. */
  bound: ReadonlySet<string>;
  /** Helpers that take a builder as argument 0 and return it; the chain continues past them. */
  wrappers: ReadonlySet<string>;
  /** Helpers that drain a table through a page factory object. */
  paginators: ReadonlySet<string>;
  /** The properties of that object that hold the page factory. */
  pageFactoryProps: ReadonlySet<string>;
  /** The most rows one request returns. A resolved limit above it is LIMIT_OVER_CAP. */
  pageCap: number;
  /** Option keys that aim a `.limit` / `.range` at an EMBEDDED resource, not at the root rows. */
  embeddedOptionKeys: ReadonlySet<string>;
}

export type SiteKind = "UNBOUNDED" | "LIMIT_OVER_CAP" | "accepted";
export type Residual = "limit-at-cap" | "limit-unresolved" | "paginator";

export interface SelectSite {
  /** Repo-relative, forward slashes. */
  file: string;
  /** 1-based line of the `.from(` call. */
  line: number;
  /** The string literal, or `<dynamic:EXPR>` with EXPR's source text, whitespace removed. */
  table: string;
  /** The enclosing function name, or `<module>`. */
  fn: string;
  /** 1-based by source position among ALL select candidates on `table` inside `fn`. */
  ordinal: number;
  kind: SiteKind;
  /** Why an accepted chain is accepted (`syntax`, `head`, `pk`) plus `wrapper`, `var`, `escapes`. */
  via: string[];
  /** The resolved row count of the offending limit or range (LIMIT_OVER_CAP), or of an at-cap residual. */
  limitRows?: number;
  /** A limit the gate accepts but reports: at the cap, unresolvable, or a page size in a paginator. */
  residual?: Residual;
}

/** Top-level numeric constants by name; `null` marks a name bound to two different values. */
export type Consts = ReadonlyMap<string, number | null>;

function lineOf(sf: ts.SourceFile, n: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
}

function parse(file: string, source: string): ts.SourceFile {
  return ts.createSourceFile(
    file, source, ts.ScriptTarget.ESNext, true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function isTransparent(n: ts.Node): boolean {
  return (
    ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) ||
    ts.isTypeAssertionExpression(n) || ts.isSatisfiesExpression(n)
  );
}

/** `n` widened through the parentheses, casts and `!` that wrap it, so `n.parent` is a real use. */
function outer(n: ts.Node): ts.Node {
  let c = n;
  while (c.parent && isTransparent(c.parent)) c = c.parent;
  return c;
}

function isFunctionValue(n: ts.Node): boolean {
  return ts.isArrowFunction(n) || ts.isFunctionExpression(n);
}

function isFunctionScope(n: ts.Node): boolean {
  return (
    isFunctionValue(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) ||
    ts.isConstructorDeclaration(n) || ts.isGetAccessor(n) || ts.isSetAccessor(n)
  );
}

interface Method {
  name: string;
  args: readonly ts.Expression[];
  node: ts.CallExpression;
  /** Collected after a wrapper call in its walk. */
  viaWrapper: boolean;
  /** Collected from a reference to a builder variable. */
  viaVar: boolean;
  /** A `.limit` / `.range` aimed at an embedded resource: it bounds nothing about the root rows. */
  embedded: boolean;
}

interface Walk {
  methods: Method[];
  /** The builder is returned or handed to a call: judged on its own methods only. */
  escapes: boolean;
  /** The name the builder is assigned to, when it is. */
  assigned: ts.Identifier | undefined;
}

/**
 * `.limit(n, { referencedTable })` and `.range(a, b, { referencedTable })` cut the rows of an
 * EMBEDDED resource; the root select stays unbounded and PostgREST still stops it at the cap. An
 * options argument that is not an object literal, or that spreads, cannot be read, so it is
 * judged the same way: a gate fails closed on what it cannot see.
 */
function isEmbeddedBound(name: string, args: readonly ts.Expression[], policy: ScanPolicy): boolean {
  if (name !== "limit" && name !== "range") return false;
  const opts = args[name === "limit" ? 1 : 2];
  if (!opts) return false;
  const lit = unwrapInit(opts);
  if (!ts.isObjectLiteralExpression(lit)) return true;
  return lit.properties.some(
    (p) =>
      ts.isSpreadAssignment(p) ||
      ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && policy.embeddedOptionKeys.has(nameText(p.name))),
  );
}

/**
 * Walk up from the expression `start` (the `.from(...)` call, or a reference to a builder
 * variable): collect every method chained on it, continue past a wrapper call that takes it as
 * argument 0, step out of a conditional, and say what the builder ends up as.
 */
function walkFrom(start: ts.Node, policy: ScanPolicy, viaVar: boolean): Walk {
  const methods: Method[] = [];
  let wrapped = false;
  let cur = outer(start);
  for (;;) {
    const p = cur.parent;
    if (
      p && ts.isPropertyAccessExpression(p) && p.expression === cur &&
      p.parent && ts.isCallExpression(p.parent) && p.parent.expression === p
    ) {
      const name = p.name.text;
      const args = p.parent.arguments;
      methods.push({ name, args, node: p.parent, viaWrapper: wrapped, viaVar, embedded: isEmbeddedBound(name, args, policy) });
      cur = outer(p.parent);
      continue;
    }
    if (
      p && ts.isCallExpression(p) && p.arguments[0] === cur &&
      ts.isIdentifier(p.expression) && policy.wrappers.has(p.expression.text)
    ) {
      wrapped = true;
      cur = outer(p);
      continue;
    }
    break;
  }
  for (;;) {
    const p = cur.parent;
    if (p && ts.isConditionalExpression(p) && p.condition !== cur) {
      cur = outer(p);
      continue;
    }
    break;
  }
  const p = cur.parent;
  let assigned: ts.Identifier | undefined;
  let escapes = false;
  if (p) {
    if (ts.isVariableDeclaration(p) && p.initializer === cur && ts.isIdentifier(p.name)) {
      assigned = p.name;
    } else if (
      ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      p.right === cur && ts.isIdentifier(p.left)
    ) {
      assigned = p.left;
    } else if (
      ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === cur) ||
      (ts.isCallExpression(p) && p.arguments.includes(cur as ts.Expression)) ||
      ts.isShorthandPropertyAssignment(p) || (ts.isPropertyAssignment(p) && p.initializer === cur)
    ) {
      escapes = true;
    }
  }
  return { methods, escapes, assigned };
}

/** The nearest function-like ancestor, else the file: where a builder variable's uses are looked for. */
function scopeOf(n: ts.Node): ts.Node {
  let a: ts.Node = n;
  while (a.parent) {
    a = a.parent;
    if (isFunctionScope(a)) return a;
  }
  return a;
}

/**
 * A binder over the one file, built only when a builder is held in a variable: it resolves a name
 * to the variable it is DECLARED as, so a same-named variable in a nested function or a sibling
 * block is a different symbol and never lends its methods. No lib, no module resolution.
 */
function checkerOf(sf: ts.SourceFile): ts.TypeChecker {
  const host: ts.CompilerHost = {
    getSourceFile: (name) => (name === sf.fileName ? sf : undefined),
    getDefaultLibFileName: () => "lib.d.ts",
    writeFile: () => undefined,
    getCurrentDirectory: () => "",
    getDirectories: () => [],
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (f) => f === sf.fileName,
    readFile: () => undefined,
  };
  const options: ts.CompilerOptions = { noLib: true, noResolve: true, types: [], jsx: ts.JsxEmit.Preserve };
  return ts.createProgram([sf.fileName], options, host).getTypeChecker();
}

/** The variable `id` names: a shorthand `{ q }` names the variable, not the property. */
function variableOf(checker: ts.TypeChecker, id: ts.Identifier): ts.Symbol | string {
  const p = id.parent;
  const sym = p && ts.isShorthandPropertyAssignment(p) && p.name === id
    ? checker.getShorthandAssignmentValueSymbol(p)
    : checker.getSymbolAtLocation(id);
  return sym ?? id.text;
}

/** Do `a` and `b` sit in the `then` and the `else` of one `if`? Neither can see the other's assignment. */
function exclusiveBranches(a: ts.Node, b: ts.Node): boolean {
  const above = new Set<ts.Node>();
  for (let n: ts.Node | undefined = a; n; n = n.parent) above.add(n);
  let childB = b;
  while (childB.parent && !above.has(childB.parent)) childB = childB.parent;
  const common = childB.parent;
  if (!common || common === a || !ts.isIfStatement(common)) return false;
  let childA = a;
  while (childA.parent !== common) childA = childA.parent;
  return (
    (childA === common.thenStatement && childB === common.elseStatement) ||
    (childA === common.elseStatement && childB === common.thenStatement)
  );
}

/**
 * Every use, under `scope`, of the variable `id` names that is not a declaration, a property name
 * or an assignment target, and that `id`'s assignment can reach: not the other branch of an `if`.
 */
function referencesOf(scope: ts.Node, id: ts.Identifier, checker: ts.TypeChecker): ts.Identifier[] {
  const key = variableOf(checker, id);
  const out: ts.Identifier[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isIdentifier(n) && n.text === id.text && n.parent) {
      const p = n.parent;
      const named = (p as { name?: ts.Node }).name === n && !ts.isShorthandPropertyAssignment(p);
      const target = ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.left === n;
      if (!named && !target && variableOf(checker, n) === key && !exclusiveBranches(id, n)) out.push(n);
    }
    ts.forEachChild(n, visit);
  };
  visit(scope);
  return out;
}

function tableOf(arg: ts.Expression | undefined): string {
  if (arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) return arg.text;
  return `<dynamic:${arg ? arg.getText().replace(/\s+/g, "") : ""}>`;
}

function nameText(n: ts.PropertyName): string {
  return ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : n.getText();
}

/** Strip `await`, parentheses and casts off an initializer. */
function unwrapInit(e: ts.Expression): ts.Expression {
  let c = e;
  while (ts.isParenthesizedExpression(c) || ts.isAsExpression(c) || ts.isNonNullExpression(c) || ts.isAwaitExpression(c)) {
    c = c.expression;
  }
  return c;
}

/**
 * The enclosing function name: the nearest named function or method, else the nearest variable
 * whose initializer is a function (`const f = () =>`) or a call that takes the function we came
 * through as a direct argument (`export const GET = withAuth(async () => ...)`, `const loadData =
 * useCallback(async () => ..., [])`). A variable with any other initializer names nothing:
 * `const query = cond ? a : b`, and `const rows = await Promise.all(ids.map(async (i) => ...))`,
 * where the function is an argument of `map`, not of the initializer's own call. Else `<module>`.
 */
function fnOf(from: ts.Node): string {
  let lastFunction: ts.Node | undefined;
  for (let a = from.parent; a; a = a.parent) {
    if (ts.isFunctionDeclaration(a)) {
      if (a.name) return a.name.text;
      lastFunction = a;
      continue;
    }
    if (ts.isMethodDeclaration(a) || ts.isGetAccessor(a) || ts.isSetAccessor(a)) return nameText(a.name);
    if (ts.isConstructorDeclaration(a)) return "constructor";
    if (isFunctionValue(a)) {
      if (ts.isFunctionExpression(a) && a.name) return a.name.text;
      lastFunction = a;
      continue;
    }
    if (ts.isVariableDeclaration(a) && ts.isIdentifier(a.name) && a.initializer) {
      const init = unwrapInit(a.initializer);
      if (isFunctionValue(init)) return a.name.text;
      if (lastFunction && ts.isCallExpression(init) && init.arguments.some((arg) => unwrapInit(arg) === lastFunction)) {
        return a.name.text;
      }
    }
    if (ts.isPropertyDeclaration(a) && a.initializer && isFunctionValue(unwrapInit(a.initializer))) return nameText(a.name);
    if (ts.isExportAssignment(a) && lastFunction) return "default";
  }
  return "<module>";
}

/** The row count an argument resolves to: a numeric literal, a resolved constant, `X + n`, `X - n`, `X * n`, or parentheses. */
function evalNum(e: ts.Expression | undefined, consts: Consts): number | undefined {
  if (!e) return undefined;
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) {
    return evalNum(e.expression, consts);
  }
  if (ts.isNumericLiteral(e)) return Number(e.text.replace(/_/g, ""));
  if (ts.isIdentifier(e)) return consts.get(e.text) ?? undefined;
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind;
    if (op !== ts.SyntaxKind.PlusToken && op !== ts.SyntaxKind.MinusToken && op !== ts.SyntaxKind.AsteriskToken) return undefined;
    const l = evalNum(e.left, consts);
    const r = evalNum(e.right, consts);
    if (l === undefined || r === undefined) return undefined;
    return op === ts.SyntaxKind.PlusToken ? l + r : op === ts.SyntaxKind.MinusToken ? l - r : l * r;
  }
  return undefined;
}

function rowsOf(m: Method, consts: Consts): number | undefined {
  if (m.name === "limit") return evalNum(m.args[0], consts);
  const from = evalNum(m.args[0], consts);
  const to = evalNum(m.args[1], consts);
  return from !== undefined && to !== undefined ? to - from + 1 : undefined;
}

function calleeName(e: ts.Expression): string | undefined {
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return undefined;
}

/** Is `n` inside the `fetchPage` / `fetchRange` factory of an object handed to a paginator as argument 0? */
function inPageFactory(n: ts.Node, policy: ScanPolicy): boolean {
  for (let a = n.parent; a; a = a.parent) {
    let prop: string | undefined;
    let obj: ts.Node | undefined;
    if (ts.isMethodDeclaration(a)) {
      prop = nameText(a.name);
      obj = a.parent;
    } else if (isFunctionValue(a) && a.parent && ts.isPropertyAssignment(a.parent)) {
      prop = nameText(a.parent.name);
      obj = a.parent.parent;
    }
    if (prop === undefined || !obj || !policy.pageFactoryProps.has(prop) || !ts.isObjectLiteralExpression(obj)) continue;
    const call = obj.parent;
    if (call && ts.isCallExpression(call) && call.arguments[0] === obj) {
      const callee = calleeName(call.expression);
      if (callee !== undefined && policy.paginators.has(callee)) return true;
    }
  }
  return false;
}

const HEAD_TRUE = /\bhead\s*:\s*true\b/;

/** The method that bounds the chain, with why: `syntax`, `head` or `pk`. */
function acceptedBy(methods: readonly Method[], policy: ScanPolicy): { via: string; by: Method } | undefined {
  const syntax = methods.find((m) => policy.bound.has(m.name) && !m.embedded);
  if (syntax) return { via: "syntax", by: syntax };
  const head = methods.find((m) => m.name === "select" && m.args[1] !== undefined && HEAD_TRUE.test(m.args[1].getText()));
  if (head) return { via: "head", by: head };
  const pk = methods.find((m) => m.name === "eq" && m.args[0] && ts.isStringLiteral(m.args[0]) && m.args[0].text === "id");
  if (pk) return { via: "pk", by: pk };
  return undefined;
}

const RESIDUAL_RANK: Record<Residual, number> = { "limit-at-cap": 3, paginator: 2, "limit-unresolved": 1 };

/** One query: the methods chained on it, whether the builder leaves the function, and where it starts. */
interface Chain {
  methods: Method[];
  escapes: boolean;
  /** The `.from(...)` call, or the reference to a table handle that starts this query. */
  at: ts.Node;
}

/**
 * Every query that starts at the `.from(...)` call: the methods on its chain, through wrappers
 * and builder variables. A call whose result is held in a variable with nothing chained yet is a
 * TABLE HANDLE, and each use of the handle starts its own query: `t.select("*")` and
 * `t.select("*").limit(3)` on one handle are two reads, and the bounded one excuses nothing.
 */
function analyse(from: ts.CallExpression, policy: ScanPolicy, checker: () => ts.TypeChecker): Chain[] {
  const scope = scopeOf(from);
  const follow = (seed: Walk, seen: Set<ts.Symbol | string>, at: ts.Node): Chain => {
    const chain: Chain = { methods: [], escapes: false, at };
    const queue: ts.Identifier[] = [];
    const absorb = (w: Walk): void => {
      chain.methods.push(...w.methods);
      chain.escapes = chain.escapes || w.escapes;
      if (w.assigned !== undefined) {
        const key = variableOf(checker(), w.assigned);
        if (!seen.has(key)) {
          seen.add(key);
          queue.push(w.assigned);
        }
      }
    };
    absorb(seed);
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      for (const ref of referencesOf(scope, id, checker())) absorb(walkFrom(ref, policy, true));
    }
    return chain;
  };
  const first = walkFrom(from, policy, false);
  if (first.methods.length === 0 && first.assigned !== undefined) {
    const handle = variableOf(checker(), first.assigned);
    return referencesOf(scope, first.assigned, checker()).map((ref) => follow(walkFrom(ref, policy, true), new Set([handle]), ref));
  }
  return [follow(first, new Set(), from)];
}

/** Every select candidate in `source`, in source order, accepted or not. */
export function scanSource(
  file: string,
  source: string,
  policy: ScanPolicy,
  consts: Consts = new Map(),
): SelectSite[] {
  const sf = parse(file, source);
  let checker: ts.TypeChecker | undefined;
  const lazyChecker = (): ts.TypeChecker => (checker ??= checkerOf(sf));
  const found: Array<{ pos: number; site: Omit<SelectSite, "ordinal"> }> = [];
  const visit = (n: ts.Node): void => {
    if (
      ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) &&
      n.expression.name.text === "from" && n.arguments.length >= 1
    ) {
      for (const chain of analyse(n, policy, lazyChecker)) {
        if (chain.methods.some((m) => m.name === "select")) {
          found.push({ pos: chain.at.getStart(sf), site: judgeChain(sf, n, chain, policy, consts, file) });
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  found.sort((a, b) => a.pos - b.pos);
  const counts = new Map<string, number>();
  return found.map(({ site }) => {
    const key = `${site.table}\u0000${site.fn}`;
    const ordinal = (counts.get(key) ?? 0) + 1;
    counts.set(key, ordinal);
    return { ...site, ordinal };
  });
}

function judgeChain(
  sf: ts.SourceFile,
  from: ts.CallExpression,
  { methods, escapes, at }: Chain,
  policy: ScanPolicy,
  consts: Consts,
  file: string,
): Omit<SelectSite, "ordinal"> {
  const base = { file, line: lineOf(sf, at), table: tableOf(from.arguments[0]), fn: fnOf(from) };
  let over: number | undefined;
  let residual: Residual | undefined;
  let residualRows: number | undefined;
  for (const m of methods) {
    if ((m.name !== "limit" && m.name !== "range") || m.embedded) continue;
    const rows = rowsOf(m, consts);
    let r: Residual | undefined;
    if (rows === undefined) r = inPageFactory(m.node, policy) ? "paginator" : "limit-unresolved";
    else if (rows > policy.pageCap) over = Math.max(over ?? rows, rows);
    else if (rows === policy.pageCap) r = inPageFactory(m.node, policy) ? "paginator" : "limit-at-cap";
    if (r && (!residual || RESIDUAL_RANK[r] > RESIDUAL_RANK[residual])) {
      residual = r;
      residualRows = rows;
    }
  }
  const annotate = (via: string[]): string[] => (escapes ? [...via, "escapes"] : via);
  if (over !== undefined) return { ...base, kind: "LIMIT_OVER_CAP", via: annotate([]), limitRows: over };
  const hit = acceptedBy(methods, policy);
  if (!hit) return { ...base, kind: "UNBOUNDED", via: annotate([]) };
  const via = [hit.via];
  if (hit.by.viaWrapper) via.push("wrapper");
  if (hit.by.viaVar) via.push("var");
  return {
    ...base, kind: "accepted", via: annotate(via),
    ...(residual ? { residual, ...(residualRows !== undefined ? { limitRows: residualRows } : {}) } : {}),
  };
}

/**
 * Top-level `const NAME = <numeric literal>` (exported or not, `as const` allowed, `_` separators
 * stripped) across `sources`, by name. A name bound to two different values maps to `null` and
 * resolves to nothing: guessing either value would let a limit pass or fail on a coincidence.
 */
export function collectNumericConsts(sources: ReadonlyArray<{ file: string; source: string }>): Consts {
  const out = new Map<string, number | null>();
  for (const { file, source } of sources) {
    for (const st of parse(file, source).statements) {
      if (!ts.isVariableStatement(st) || !(st.declarationList.flags & ts.NodeFlags.Const)) continue;
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        let init = d.initializer;
        while (ts.isAsExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression;
        if (!ts.isNumericLiteral(init)) continue;
        const value = Number(init.text.replace(/_/g, ""));
        const prev = out.get(d.name.text);
        out.set(d.name.text, prev === undefined || prev === value ? value : null);
      }
    }
  }
  return out;
}

function isTestPath(rel: string): boolean {
  const parts = rel.split("/");
  return (
    /\.test\.[^/]+$/.test(rel) ||
    /\.spec\.[^/]+$/.test(rel) ||
    /\.test-utils\.[^/]+$/.test(rel) ||
    /\.d\.ts$/.test(rel) ||
    parts.includes("__tests__") ||
    parts.includes("__fixtures__")
  );
}

function walk(repoRoot: string, dir: string, out: string[]): void {
  for (const entry of readdirSync(dir).sort()) {
    const abs = join(dir, entry);
    if (statSync(abs).isDirectory()) {
      if (entry === "node_modules") continue;
      walk(repoRoot, abs, out);
      continue;
    }
    if (!/\.tsx?$/.test(entry)) continue;
    const rel = relative(repoRoot, abs).split("\\").join("/");
    if (!isTestPath(rel)) out.push(rel);
  }
}

/**
 * Every non-test `.ts` and `.tsx` file under `<repoRoot>/src`, in path order: the population
 * `scanTree` reads. Exported so the gate counts walked files from the walker itself rather than
 * from a second walker that could drift from it. A missing `src` is zero files, so the vacuity
 * fence names it instead of the walk throwing.
 */
export function listScannedFiles(repoRoot: string): string[] {
  const files: string[] = [];
  const root = join(repoRoot, "src");
  if (existsSync(root)) walk(repoRoot, root, files);
  return files.sort();
}

/** Scan every file `listScannedFiles` returns, constants resolved across the whole set. */
export function scanTree(repoRoot: string, policy: ScanPolicy): SelectSite[] {
  const files = listScannedFiles(repoRoot).map((file) => ({ file, source: readFileSync(join(repoRoot, file), "utf8") }));
  const consts = collectNumericConsts(files);
  return files.flatMap(({ file, source }) => scanSource(file, source, policy, consts));
}
