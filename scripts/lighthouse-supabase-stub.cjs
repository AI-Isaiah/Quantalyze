#!/usr/bin/env node
/**
 * Answers the public routes' Supabase reads in the lighthouse-mobile job (Phase 310).
 *
 * As a preload:   NODE_OPTIONS=--require=<this file> npm run start
 * After the run:  node scripts/lighthouse-supabase-stub.cjs --check <log>
 *
 * WHY A PRELOAD. The job runs the artifact `frontend-build` made, and `next build` inlines
 * NEXT_PUBLIC_SUPABASE_URL, so the job cannot point the server at a local port. Wrapping
 * `fetch` for that one host needs no DNS entry, certificate or open port.
 *
 * WHY --check. A read this file does not know is answered 501 at once and recorded, and a
 * run in which no read arrived means the preload was not active. Both would let the 7 s
 * retry wait come back as a slightly lower score instead of a named failure.
 */
"use strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports -- --require loads CommonJS
const fs = require("node:fs");

const HOST = "placeholder.supabase.co";
const ROWS = [
  { id: "00000000-0000-4000-8000-000000000001", aum: 2500000, discovery_categories: { slug: "crypto-sma" } },
  { id: "00000000-0000-4000-8000-000000000002", aum: 1500000, discovery_categories: { slug: "cfd" } },
];
/** Every table the four measured routes read, with its number of rows. */
const COUNTS = { strategies: ROWS.length, contact_requests: 3 };

function answer(url, method) {
  const table = /^\/rest\/v1\/([a-z_]+)$/.exec(url.pathname)?.[1];
  if (!Object.hasOwn(COUNTS, table ?? "")) return null;
  const headers = { "Content-Type": "application/json", "Content-Range": `*/${COUNTS[table]}` };
  if (method === "HEAD") return new Response(null, { status: 200, headers });
  if (method !== "GET" || table !== "strategies") return null;
  // The reader pages on `id` until it gets an empty page.
  const rows = url.searchParams.has("id") ? [] : ROWS;
  return new Response(JSON.stringify(rows), { status: 200, headers });
}

function install() {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async function stubbedFetch(input, init) {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (url.hostname !== HOST) return realFetch(input, init);
    const method = (init?.method ?? input.method ?? "GET").toUpperCase();
    const response = answer(url, method);
    fs.appendFileSync(process.env.LIGHTHOUSE_STUB_LOG, `${response ? "ok" : "UNKNOWN"} ${method} ${url.pathname}\n`);
    return response ?? new Response('{"message":"not stubbed"}', { status: 501 });
  };
}

function check(logFile) {
  const lines = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean) : [];
  const unknown = [...new Set(lines.filter((l) => !l.startsWith("ok ")))];
  if (lines.length === 0) {
    console.error("::error::no Supabase read reached the stub, so the pages were measured without it.");
  } else if (unknown.length > 0) {
    console.error(`::error::a public route reads something the stub does not answer: ${unknown.join(", ")}. Add it to scripts/lighthouse-supabase-stub.cjs.`);
  } else {
    console.log(`lighthouse stub: ${lines.length} Supabase read(s) answered, none unknown.`);
    return 0;
  }
  return 1;
}

if (require.main === module) {
  process.exit(process.argv[2] === "--check" ? check(process.argv[3]) : 2);
} else {
  install();
}
