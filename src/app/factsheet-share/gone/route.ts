// SECURITY BOUNDARY:
// This handler is the ONLY thing every miss on the `/factsheet-share/[token]`
// lane resolves to — unknown token, malformed token and revoked token all land
// here. (A FAILED share read does not: it throws to the error page, because
// nobody knows then whether the link is dead. Phase 314 D-06.) It therefore must
// be CONTENT-FREE: no strategy name, no metrics, no id, no owner identity,
// nothing that would let the holder of a dead link learn anything about what it
// used to point at.
//
// WHY A ROUTE HANDLER RATHER THAN A PAGE (ruling D-08). App Router pages cannot
// emit HTTP 410 — the only status-setting escape hatches available to a page
// are `notFound()` (404), `forbidden()` (403) and `unauthorized()` (401),
// verified against the bundled Next 16 docs. So the token page `redirect()`s
// here and this handler returns the genuine 410.
//
// ⚠️ The recipient sees ONE EXTRA HOP in the URL bar (`/factsheet-share/gone`).
// That is the accepted cost of an honest status line, not a bug — flagged for
// UAT so a reviewer does not report it as one. The rejected alternative was
// rendering the dead-link page with HTTP 200, i.e. a status line that says
// "fine" about a link that is not.
//
// WHY 410 HERE BUT 404 ON THE BARE-ID LANE. Telling a token holder their token
// is dead leaks nothing — they already held it. Telling an ID holder that an id
// EXISTS is an existence oracle, which is why `/factsheet/[id]` keeps its
// uniform 404 for every miss class and MUST NOT adopt this status.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The entire body. Deliberately short, deliberately clear about the REMEDY (ask
 * for a new one), and deliberately silent about everything else. Extracted so
 * the test can pin the exact copy rather than a paraphrase of it.
 *
 * ⚠️ AMENDED phase 164 / SHARE-04 (the class-honesty sweep). The original body
 * read "The person who shared it turned it off." — a specific CAUSE, asserted
 * as fact. Read against the SECURITY BOUNDARY note above, that sentence is
 * false in most of the states that reach this handler: an unknown token and a
 * malformed token land here too, and in neither did anyone turn anything off
 * (a failed share read also did, until Phase 314). It is the same defect class this phase
 * exists to close — an interface stating something it does not know — and it
 * was hiding in the page whose whole job is to be trustworthy to a stranger.
 *
 * The replacement names the two possibilities WITHOUT distinguishing them, so
 * it stays true across every miss class while disclosing exactly as little as
 * before: the reader still cannot tell whether the token was ever valid. That
 * indistinguishability is the point, not a side effect — it is what keeps this
 * response free of an existence oracle.
 */
export const GONE_HEADING = "This link is no longer active";
export const GONE_BODY =
  "It may have been turned off by the person who shared it, or it may never " +
  "have been valid. Ask them for a new link.";

/**
 * The page is drawn by hand because a route handler has no layout and no
 * stylesheet. The colours, sizes and measures are DESIGN.md's, copied from
 * `globals.css`; the header and footer mirror `VisitorHeader` and `LegalFooter`.
 *
 * It requests nothing from another host: a dead link must not tell a third party
 * that someone opened it. The two fonts are Latin subsets in
 * `public/factsheet-share/fonts` (Next's own font files have no stable address),
 * and that path is public for the signed-out reader. Until they load, or if they
 * do not, a system serif and sans stand in. `<main>` stays a bare tag and styling
 * goes by element, because `route.test.ts` reads the words between those tags.
 */
const BODY_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Link no longer active</title>
<style>
@font-face{font-family:"Instrument Serif";src:url(/factsheet-share/fonts/InstrumentSerif-Regular.woff);font-display:swap}
@font-face{font-family:"DM Sans";src:url(/factsheet-share/fonts/DMSans-Regular.woff);font-display:swap}
*{box-sizing:border-box;margin:0}
html{height:100%}
body{min-height:100%;display:flex;flex-direction:column;background:#F8F9FA;color:#1A1A2E;font:clamp(.875rem,.85rem + .125vw,1rem)/1.625 "DM Sans",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
header,main,footer{padding-inline:max(1.5rem,calc(50% - 36rem + 1.5rem))}
header,footer{background:#FFFFFF}
header{display:flex;border-bottom:1px solid #E2E8F0;padding-block:10px}
footer{border-top:1px solid #E2E8F0;padding-block:1rem}
main{flex:1;padding-block:clamp(3rem,2rem + 4vw,5rem)}
a{display:inline-flex;align-items:center;min-height:44px;color:inherit;text-decoration:none}
a:focus-visible{outline:2px solid #1B6B5A;outline-offset:2px}
header a{font:400 clamp(1rem,.95rem + .25vw,1.125rem)/1.5 "Instrument Serif",Georgia,serif;letter-spacing:-.025em}
h1{font:400 clamp(1.5rem,1.2rem + 1.5vw,2rem)/1.25 "Instrument Serif",Georgia,serif;letter-spacing:-.025em}
h1+p{margin-top:1rem;max-width:36rem;color:#4A5568}
main a{margin-top:2rem;padding:0 1rem;border-radius:6px;background:#1B6B5A;color:#FFFFFF;font-weight:500}
main a:hover{background:#155A4B}
nav{display:flex;flex-wrap:wrap;column-gap:1.5rem;font-size:.75rem;color:#64748B}
nav a:hover{color:#1A1A2E}
</style>
</head>
<body>
<header><a href="/">Quantalyze</a></header>
<main>
<h1>${GONE_HEADING}</h1>
<p>${GONE_BODY}</p>
<a href="/">Go to Quantalyze</a>
</main>
<footer>
<nav aria-label="Legal">
<a href="/legal/privacy">Privacy</a>
<a href="/legal/terms">Terms</a>
<a href="/legal/disclaimer">Risk disclaimer</a>
<a href="/contact">Contact</a>
</nav>
</footer>
</body>
</html>
`;

/**
 * ⚠️ NO LOGGING HERE, ON PURPOSE. This handler takes no input, reads nothing,
 * and cannot fail, so there is no error to track. The DIAGNOSTIC value lives
 * one hop upstream: `/factsheet-share/[token]` logs each miss class (malformed
 * / no match) server-side with the detail redacted before it redirects here. Logging again at this endpoint would only count scraper hits
 * on a public URL, and the token is not in this URL to log anyway.
 */
export async function GET(): Promise<Response> {
  return new Response(BODY_HTML, {
    status: 410,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      // A shared cache is keyed on the URL, not on any token's revocation
      // state. This response must never be stored and replayed — and equally,
      // a previously-cached 200 for a token URL must never be what a recipient
      // sees after revocation (the token page carries the same discipline).
      "Cache-Control": "no-store, no-cache, must-revalidate",
      // Belt-and-braces with the <meta> above: a crawler that ignores the meta
      // still sees the header, and a 410 body is exactly what should never be
      // indexed under a share URL.
      "X-Robots-Tag": "noindex, nofollow",
      // The token arrived as a PATH segment, so `Referrer-Policy` on the origin
      // does not strip it. Suppress the referrer entirely on this hop so the
      // dead-link page cannot forward the token anywhere.
      "Referrer-Policy": "no-referrer",
    },
  });
}
