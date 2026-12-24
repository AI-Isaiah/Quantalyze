import type { Metadata } from "next";
import Link from "next/link";
import { isSfoxEnabledServer, isMt5EnabledServer } from "@/lib/closed-sets";
import { contactHref } from "@/lib/contact";
import { formatDay } from "@/lib/utils";

/**
 * `/security` — public security practices page.
 *
 * Structure:
 *   1. Editorial 3-block hero (Data Handling / Key Handling / Compliance
 *      Posture) + security-packet PDF CTA. Meeting-hero layout per
 *      DESIGN.md: hairline dividers, no cards, left-aligned prose,
 *      ~640px max reading width.
 *   2. Operational Reference — the Binance/OKX/Bybit walkthroughs plus
 *      sync-timing / draft-resume / thresholds sections. Wizard error
 *      `docsHref` values and `ConnectKeyStep` deep-link here; the
 *      anchors must stay stable (#readonly-key, #binance-readonly,
 *      #okx-readonly, #bybit-readonly, #regenerate-key, #egress-ips,
 *      #sync-timing, #draft-resume, #thresholds). #egress-ips is static
 *      copy saying no static egress address exists yet (F-12); the wizard hint
 *      and two wizard errors link it as "egress IP status".
 *   3. Security contact + RFC 9116 pointer.
 *
 * Plain Server Component — no auth state, no PostHog, no client JS.
 * Must render for scrapers and researchers following /.well-known/security.txt.
 */

export const metadata: Metadata = {
  title: "Security",
  description:
    "How Quantalyze handles your exchange API keys, allocation data, and compliance posture.",
  alternates: {
    canonical: "/security",
  },
  robots: { index: true, follow: true },
  openGraph: {
    title: "Security — Quantalyze",
    description:
      "How Quantalyze handles your exchange API keys, allocation data, and compliance posture.",
    url: "/security",
    type: "article",
  },
};

/** Every "reach us" pointer on this page goes to the security topic of the contact form (D-01). */
const SECURITY_CONTACT_HREF = contactHref({ topic: "security" });

export default function SecurityPage() {
  // The shared (marketing)/layout.tsx supplies the header + LegalFooter chrome
  // (NAV-04). This page keeps its own metadata (canonical/robots/openGraph above)
  // and owns the single <main>/<h1> — exactly one <main> and one <h1>.
  return (
    <main className="mx-auto max-w-[1100px] px-6 py-16 md:py-20">
        {/* --- 1. Editorial hero: 3-block credibility document --- */}
        <article className="max-w-[640px]">
          <h1 className="font-display text-page-title leading-tight tracking-tight text-text-primary">
            Security practices
          </h1>
          <p className="mt-4 text-body leading-relaxed text-text-secondary">
            Quantalyze is a data-analytics platform, not a custodian. We read
            your trade history from your exchange via a read-only API key and
            compute verified performance metrics. We never hold funds, never
            place trades, and never move tokens.
          </p>

          <section
            aria-labelledby="data-handling"
            className="mt-12 border-t border-border pt-12"
          >
            <h2
              id="data-handling"
              className="font-display text-h2 tracking-tight text-text-primary"
            >
              Data handling
            </h2>
            <div className="mt-4 space-y-4 text-body leading-relaxed text-text-primary">
              <p>
                The data we persist is: read-only exchange API credentials
                (encrypted), raw trade fills, and aggregate analytics
                (Sharpe, Sortino, drawdown, daily returns). We run no
                scheduled deletion on fills or aggregates: they are kept for
                as long as the strategy they belong to exists, so factsheet
                and historical breakdowns stay reproducible. Deleting a
                strategy removes its fills and aggregates. Disconnecting an
                exchange key does not by itself remove them. Closing your
                account deletes your stored API keys and blanks identifying
                fields on fills.
              </p>
              <p>
                Tenant isolation is enforced at the database. Row-Level
                Security policies gate every read path, and a BEFORE INSERT
                trigger on{" "}
                <code className="rounded bg-page px-1 py-0.5 font-mono text-caption">
                  strategies
                </code>{" "}
                refuses any attempt to link an{" "}
                <code className="rounded bg-page px-1 py-0.5 font-mono text-caption">
                  api_key_id
                </code>{" "}
                owned by a different user. The check runs with SECURITY
                DEFINER, so even a client bypassing application-layer RLS
                cannot cross tenants.
              </p>
              <p>
                You can delete an exchange key from your dashboard. That
                removes its encrypted credential row, and the analytics
                service loses its decryption path immediately. The strategy,
                its fills and its listing stay; archiving the strategy
                removes the listing from discovery. A key used by a published
                composite cannot be deleted: use the contact form to change
                that composite&apos;s keys.
              </p>
              <p>
                Traffic between your browser and{" "}
                <code className="rounded bg-page px-1 py-0.5 font-mono text-caption">
                  quantalyze.xyz
                </code>{" "}
                is encrypted with TLS 1.3 or TLS 1.2. The edge refuses TLS
                1.0 and 1.1. Certificates are issued by a public CA and
                rotated automatically before expiry. HSTS is enabled for{" "}
                <code className="rounded bg-page px-1 py-0.5 font-mono text-caption">
                  quantalyze.xyz
                </code>{" "}
                with a one-year max-age.
              </p>
            </div>
          </section>

          <section
            aria-labelledby="key-handling"
            className="mt-12 border-t border-border pt-12"
          >
            <h2
              id="key-handling"
              className="font-display text-h2 tracking-tight text-text-primary"
            >
              Key handling
            </h2>
            <div className="mt-4 space-y-4 text-body leading-relaxed text-text-primary">
              <p>
                API keys are stored read-only, enforced at submission. Every
                key is validated against the exchange the moment you paste it
                — if it carries any trading or withdrawal permission, the
                submission is rejected before the ciphertext is written. The
                check and the encrypt are a single atomic round-trip.
              </p>
              <p>
                We encrypt credential payloads at rest with Fernet (AES-128
                in CBC mode, authenticated with HMAC-SHA256). Each credential
                row gets its own data encryption key (DEK), generated when
                the key is saved. A platform key encryption key (KEK), held
                only by the Python analytics service, wraps the DEK, and each
                row records which KEK version wrapped it so the KEK can be
                rotated. The Next.js web tier cannot unwrap a DEK, and
                neither can your own dashboard: the encrypted columns are
                revoked at the column-grant level from the{" "}
                <code className="rounded bg-page px-1 py-0.5 font-mono text-caption">
                  anon
                </code>{" "}
                and{" "}
                <code className="rounded bg-page px-1 py-0.5 font-mono text-caption">
                  authenticated
                </code>{" "}
                Postgres roles.
              </p>
              <p>
                We list detected scopes back to you in the wizard — Read,
                Trade, Withdraw — so you can see what the exchange actually
                granted. Any key with Trade or Withdraw is refused; no
                exceptions, no admin override.
              </p>
            </div>
          </section>

          <section
            aria-labelledby="compliance-posture"
            className="mt-12 border-t border-border pt-12"
          >
            <h2
              id="compliance-posture"
              className="font-display text-h2 tracking-tight text-text-primary"
            >
              Compliance posture
            </h2>
            {/* Phase 11 / S4a / D-06 — SOC-2 status banner. Verbatim
                CONTEXT D-06 phrasing; LOCKED. Inserted near top of section,
                BEFORE the existing pre-audit-company paragraph. */}
            <div
              role="status"
              aria-live="polite"
              className="mt-6 mb-6 rounded-md border border-warning/30 bg-warning/5 px-4 py-3"
            >
              <p className="text-body leading-relaxed text-text-primary">
                <span className="font-semibold">
                  SOC 2 status: pre-audit, preparing for SOC 2 Type 1.
                </span>{" "}
                <span className="text-text-secondary">
                  Allocators evaluating us under diligence —{" "}
                  <Link
                    href={SECURITY_CONTACT_HREF}
                    className="text-accent underline underline-offset-4"
                  >
                    request a posture letter
                  </Link>
                  .
                </span>
              </p>
            </div>
            <div className="mt-4 space-y-4 text-body leading-relaxed text-text-primary">
              <p>
                We are a pre-audit company. Preparing for SOC 2 Type 1;
                internal controls — access reviews, change management,
                vendor management, incident response — are documented and
                followed today, with the formal attestation to follow.
                Allocators evaluating us under diligence should engage our
                security contact for a current posture letter under NDA.
              </p>
              <p>
                The downloadable security packet below restates the
                encryption spec, data retention, exchange scopes, and
                incident-response contact on one page — suitable for
                forwarding to a risk team.
              </p>
              <p>
                For coordinated vulnerability disclosure, our{" "}
                <a
                  href="/.well-known/security.txt"
                  className="text-accent underline underline-offset-4"
                >
                  security.txt
                </a>{" "}
                follows RFC 9116.
              </p>
            </div>
          </section>

          <section
            aria-labelledby="data-handling-summary"
            className="mt-12 border-t border-border pt-12"
          >
            <h2
              id="data-handling-summary"
              className="font-display text-h2 tracking-tight text-text-primary"
            >
              Data handling at a glance
            </h2>
            <p className="mt-4 text-body leading-relaxed text-text-secondary">
              The three control surfaces a risk team checks first — transport,
              storage, and authorization — summarized on one line each.
            </p>
            <table className="mt-6 w-full border-collapse text-left text-body">
              <caption className="sr-only">
                Quantalyze data-handling matrix — transport, storage, and
                access controls.
              </caption>
              <thead>
                <tr className="border-b border-border">
                  <th
                    scope="col"
                    className="py-2 pr-4 text-caption font-medium uppercase tracking-wider text-text-muted"
                  >
                    Surface
                  </th>
                  <th
                    scope="col"
                    className="py-2 pr-4 text-caption font-medium uppercase tracking-wider text-text-muted"
                  >
                    Control
                  </th>
                  <th
                    scope="col"
                    className="py-2 text-caption font-medium uppercase tracking-wider text-text-muted"
                  >
                    Detail
                  </th>
                </tr>
              </thead>
              <tbody className="font-mono text-caption tabular-nums text-text-primary">
                <tr className="border-b border-border">
                  <th
                    scope="row"
                    className="py-3 pr-4 font-medium text-text-primary"
                  >
                    In Transit
                  </th>
                  <td className="py-3 pr-4">TLS 1.3, TLS 1.2</td>
                  <td className="py-3 text-text-secondary">
                    TLS 1.0 and 1.1 refused at the edge; HSTS enabled
                  </td>
                </tr>
                <tr className="border-b border-border">
                  <th
                    scope="row"
                    className="py-3 pr-4 font-medium text-text-primary"
                  >
                    At Rest
                  </th>
                  <td className="py-3 pr-4">
                    Fernet (AES-128-CBC + HMAC-SHA256)
                  </td>
                  <td className="py-3 text-text-secondary">
                    Per-row DEK wrapped by a KEK held by the analytics service
                  </td>
                </tr>
                <tr>
                  <th
                    scope="row"
                    className="py-3 pr-4 font-medium text-text-primary"
                  >
                    Access
                  </th>
                  <td className="py-3 pr-4">RBAC + RLS</td>
                  <td className="py-3 text-text-secondary">
                    Postgres role grants; tenant-scoped policies
                  </td>
                </tr>
              </tbody>
            </table>
            {/* Phase 11 / S4c / D-05 — public audit-log link line. Verbatim
                CONTEXT D-05 phrasing; LOCKED. Editorial pointer to the
                authenticated /profile?tab=security audit-log subsection. */}
            <p className="mt-6 text-body leading-relaxed text-text-muted">
              If you have an account, you can{" "}
              <a
                href="/profile?tab=security"
                className="text-accent underline underline-offset-4"
              >
                download your audit log
              </a>{" "}
              from your profile.
            </p>
          </section>

          <section
            aria-labelledby="breach-notification"
            className="mt-12 border-t border-border pt-12"
          >
            <h2
              id="breach-notification"
              className="font-display text-h2 tracking-tight text-text-primary"
            >
              Breach notification
            </h2>
            <div className="mt-4 space-y-4 text-body leading-relaxed text-text-primary">
              <p>
                In the event of a personal-data breach affecting your account,
                we notify you within 72 hours of becoming aware of it, in line
                with GDPR Article 33. Notification is sent to the account
                email on file and, for institutional customers, to the
                security contact named in the onboarding record.
              </p>
              <p>
                The notice states what data was affected, the scope of the
                incident, the remediation actions taken, and the contact
                point for follow-up. If the 72-hour window cannot be met,
                the notice is sent without undue further delay with a
                written justification for the delay, per the same Article.
              </p>
            </div>
          </section>

          {/* --- PDF CTA --- */}
          <div className="mt-12 border-t border-border pt-12">
            <a
              href="/security-packet.pdf"
              aria-label="Download Quantalyze security packet PDF"
              className="inline-flex h-10 items-center rounded-md bg-accent px-4 text-body font-medium text-white transition-colors hover:bg-accent-hover"
            >
              Download security packet (PDF)
            </a>
            <p className="mt-3 text-caption text-text-muted">
              One-page summary — encryption spec, scopes, retention,
              incident-response contact. Updated when policy changes; see
              the last-reviewed date below.
            </p>
          </div>

          {/* --- Security contact --- */}
          <section
            aria-labelledby="security-contact"
            className="mt-12 border-t border-border pt-12"
          >
            <h2
              id="security-contact"
              className="font-display text-h2 tracking-tight text-text-primary"
            >
              Security contact
            </h2>
            <p className="mt-4 text-body leading-relaxed text-text-primary">
              Allocators asking for a posture letter, researchers reporting
              a vulnerability, and anyone with a concrete security question
              should use the{" "}
              <Link
                href={SECURITY_CONTACT_HREF}
                className="text-accent underline underline-offset-4"
              >
                contact form
              </Link>{" "}
              and choose Security report. We reply within one business day. Acknowledgments for
              coordinated disclosure are published on this page.
            </p>
            <p className="mt-3 text-caption text-text-muted">
              Last reviewed: {formatDay("2026-11-07")}.
            </p>
          </section>
        </article>

        {/* --- 2. Operational reference — wizard deep-links target these
                 anchors; do not change without updating wizardErrors.ts. --- */}
        <section
          aria-labelledby="operational-reference"
          className="mt-20 max-w-[720px] border-t border-border pt-12"
        >
          <h2
            id="operational-reference"
            className="font-display text-h2 tracking-tight text-text-primary"
          >
            Operational reference
          </h2>
          <p className="mt-3 text-body leading-relaxed text-text-secondary">
            Step-by-step guides the Connect wizard links into when a key
            fails validation, sync is slow, or a draft needs resuming. Kept
            on one page so the wizard error surface has a stable landing
            target.
          </p>

          <div className="mt-10 space-y-10">
            <Section id="readonly-key" title="Creating a read-only API key">
              <p>
                A read-only key lets our analytics service fetch your trade
                history without ever being able to place trades or move
                funds. Every supported exchange has a read-only scope. If a
                step fails, the wizard rejects the key with a scripted
                error pointing back here.
              </p>
              <div className="mt-4 space-y-4">
                <SubAnchor id="binance-readonly" title="Binance">
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-body text-text-secondary">
                    <li>
                      Go to Binance API Management and click Create API. Pick
                      System-generated.
                    </li>
                    <li>
                      Check only <strong>Enable Reading</strong>. Leave Enable
                      Spot &amp; Margin Trading, Enable Futures, Enable
                      Withdrawals, and every other trading, options, or
                      transfer box unchecked.
                    </li>
                    <li>
                      Save the key and copy both the key and secret. Paste
                      them into the wizard.
                    </li>
                  </ol>
                </SubAnchor>

                <SubAnchor id="okx-readonly" title="OKX">
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-body text-text-secondary">
                    <li>
                      Go to OKX API Management and click Create API Key V5.
                    </li>
                    <li>
                      Set the permission to <strong>Read</strong> only. Do
                      not enable Trade or Withdraw.
                    </li>
                    <li>
                      Set a passphrase (OKX requires one). Copy the key,
                      secret, and passphrase into the wizard.
                    </li>
                  </ol>
                </SubAnchor>

                <SubAnchor id="bybit-readonly" title="Bybit">
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-body text-text-secondary">
                    <li>
                      Go to Bybit API Management and click Create New Key.
                      Pick System-generated.
                    </li>
                    <li>
                      Pick <strong>Read-Only</strong> access. Leave Trade,
                      Derivatives, and Transfer permissions unchecked.
                    </li>
                    <li>Copy the key and secret into the wizard.</li>
                  </ol>
                </SubAnchor>

                <SubAnchor id="deribit-readonly" title="Deribit">
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-body text-text-secondary">
                    <li>
                      Go to Deribit Account → API and add a new API key.
                      Deribit issues an OAuth-style credential — a Client ID
                      and Client Secret, with no passphrase.
                    </li>
                    <li>
                      Grant read-only scopes only. Enable{" "}
                      <strong>account:read</strong> (and, where offered,
                      trade:read and wallet:read). Do not enable Trade or
                      Withdraw, and do not grant any :read_write scope.
                    </li>
                    <li>
                      Copy the Client ID and Client Secret into the wizard.
                    </li>
                  </ol>
                </SubAnchor>

                {/* F1 (Phase 122): the sFOX read-only guide is founder-gated
                    until go-live. Render it ONLY when the server go-live flag is
                    on (isSfoxEnabledServer / SFOX_ENABLED). Pre-launch it must NOT
                    render: the wizard has no sfox card to "paste into", and the
                    static egress IP the third step tells users to whitelist does
                    not exist until the founder stands up the sfox egress and sets
                    SFOX_ENABLED. Gating on the SERVER flag ties the guide to actual
                    backend availability (the egress exists exactly when the flag is
                    on) and keeps this public page byte-identical to its pre-sfox
                    baseline while the flag is off. A pure Server Component reads the
                    server env at render time. */}
                {isSfoxEnabledServer() && (
                  <SubAnchor id="sfox-readonly" title="sFOX">
                    <ol className="mt-2 list-decimal space-y-1 pl-5 text-body text-text-secondary">
                      <li>
                        Go to the sFOX dashboard → API and generate an API token.
                        Select read-only permissions where offered. sFOX issues a
                        single API token — there is no separate secret.
                      </li>
                      <li>
                        Mint a read-only token. sFOX does not expose a per-key
                        scope endpoint, so we cannot probe or confirm the token&rsquo;s
                        scope server-side the way we do for scope-reporting
                        exchanges. Our adapter uses the token read-only — there is
                        no order or withdraw path in our sFOX integration — but the
                        read-only guarantee starts with the token you mint.
                      </li>
                      <li>
                        If your token is IP-restricted (recommended), whitelist our
                        static egress IP. Use the{" "}
                        <Link
                          href={SECURITY_CONTACT_HREF}
                          className="text-accent underline underline-offset-4"
                        >
                          contact form
                        </Link>{" "}
                        for the current IP — we rotate infrequently and will notify
                        ahead of any change. Then paste the token into the wizard.
                      </li>
                    </ol>
                  </SubAnchor>
                )}

                {/* Phase 138 (MT5UI-01): the MT5 investor-password guide is
                    founder-gated until go-live. Render it ONLY when the server
                    go-live flag MT5_ENABLED is on (isMt5EnabledServer). Pre-launch
                    there is no MT5 wizard card to point at, so the page must stay
                    byte-identical to its pre-mt5 baseline. Gate on the SERVER flag
                    (backend availability — the connect is admitted exactly when
                    MT5_ENABLED is on), never the client NEXT_PUBLIC_MT5_ENABLED:
                    the guide is a Server Component read at render time, and a
                    client-flag gate would desynchronize the guide from the
                    backend the wizard actually connects to. Steady-state guidance,
                    so muted voice — no amber/red, no ⚠ glyph (DESIGN.md
                    Semantic-color gate). No IP / gateway / hosting claim: that
                    surface is Phase 139 founder ops and is not real yet. */}
                {isMt5EnabledServer() && (
                  <SubAnchor id="mt5-readonly" title="MT5">
                    <ol className="mt-2 list-decimal space-y-1 pl-5 text-body text-text-secondary">
                      <li>
                        Connect with this account&rsquo;s{" "}
                        <strong>investor (read-only) password</strong> — never the
                        master password. A master password can place and modify
                        trades, so we refuse it at connect time and store nothing;
                        only the read-only investor login is accepted.
                      </li>
                      <li>
                        The investor password is separate from the master password
                        you sign in with. If you do not have one, ask your broker to
                        issue or reset the investor (read-only) password for this
                        account.
                      </li>
                      <li>
                        Open your MT5 terminal&rsquo;s login window and copy the
                        server name exactly as it appears there. It is
                        broker-specific and often carries a region or a Demo/Live
                        suffix, so watch for trailing spaces or the wrong variant.
                      </li>
                      <li>
                        Enter the login (account number), the investor password, and
                        the broker server in the wizard.
                      </li>
                    </ol>
                  </SubAnchor>
                )}
              </div>
            </Section>

            <Section id="regenerate-key" title="Regenerating an API key">
              <p>
                Some exchanges only show the secret once at creation. If you
                cannot find it, create a fresh read-only key and paste the
                new credentials. The old key can be deleted from your
                exchange dashboard afterwards.
              </p>
            </Section>

            <Section id="egress-ips" title="Egress IPs (IP-allowlist keys)">
              <p data-testid="egress-ip-status">
                We have no static egress IP yet, so there is no address to add
                to an IP allowlist. Create your read-only key without an IP
                restriction; this section will list the addresses once they
                exist.
              </p>
            </Section>

            <Section id="sync-timing" title="Sync timing and cold starts">
              <p>
                The first sync of the day can take up to 45 seconds while
                the analytics service wakes up. Accounts with multi-year
                history can take up to 3 minutes. Your draft is saved — you
                can leave the wizard tab and come back. If sync fails, the
                wizard error copy tells you exactly what to retry and when
                to use the{" "}
                <Link
                  href={SECURITY_CONTACT_HREF}
                  className="text-accent underline underline-offset-4"
                >
                  contact form
                </Link>
                .
              </p>
            </Section>

            <Section id="draft-resume" title="Resuming a wizard draft">
              <p>
                Wizard drafts are stored server-side and tied to your
                account. If you close the tab, open a new one, sign in, and
                navigate back to the wizard, you will see a Resume banner.
                Secrets are never stored in your browser, so you will need
                to paste the API secret one more time before sync kicks off
                again.
              </p>
            </Section>

            <Section
              id="thresholds"
              title="Trade history thresholds (5 trades, 7 days)"
            >
              <p>
                We require a minimum of 5 filled trades and 7 calendar days
                of activity before we compute a verified factsheet. Sharpe,
                Sortino, and drawdown numbers on smaller samples are noise,
                not signal. The wizard refuses to advance past Step 2 until
                both thresholds are met, and the admin review flow enforces
                the same gate. If your draft does not pass, we save it for
                30 days so you can resume after trading more history.
              </p>
            </Section>

            <Section id="csv-format" title="CSV upload format">
              <p>
                CSV uploads must be valid UTF-8 with a header row. Each format
                you can select in the wizard (for example daily returns or a
                trade log) has its own required columns; the header is matched
                case-insensitively and in any order, and extra columns are
                ignored. If a required column is missing or misspelled, the
                wizard names the exact column it could not find. A leading
                byte-order mark is stripped automatically. If parsing fails,
                re-export your file as CSV (UTF-8) from your spreadsheet tool.
              </p>
            </Section>

            <Section id="acknowledgments" title="Researcher acknowledgments">
              <p>
                We thank the security researchers who have reported issues
                responsibly. This list is updated after each coordinated
                disclosure.
              </p>
              <ul className="mt-3 list-disc pl-6 text-text-secondary">
                <li>No public acknowledgments yet.</li>
              </ul>
            </Section>
          </div>
        </section>
      </main>
  );
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="space-y-3">
      <h3
        id={`${id}-title`}
        className="font-display text-body font-semibold tracking-tight text-text-primary"
      >
        <a href={`#${id}`} className="transition-colors hover:text-accent">
          {title}
        </a>
      </h3>
      <div className="text-body leading-relaxed text-text-secondary">
        {children}
      </div>
    </section>
  );
}

function SubAnchor({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div id={id} className="border-t border-border pt-3">
      <h4 className="font-display text-body text-text-primary">
        <a href={`#${id}`} className="transition-colors hover:text-accent">
          {title}
        </a>
      </h4>
      <div className="text-body leading-relaxed text-text-secondary">
        {children}
      </div>
    </div>
  );
}
