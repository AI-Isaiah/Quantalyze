import { type ReactNode } from "react";
import { Eyebrow } from "@/components/ui/Eyebrow";
import { cn } from "@/lib/utils";

interface StatusPageProps {
  /** Where the reader is and what this is, e.g. `Compare · Error`. */
  eyebrow: string;
  title: string;
  /** One or two plain sentences: what happened. No claim about saved data (DESIGN.md). */
  children: ReactNode;
  /** The id a reader can quote to us. Never the error's own message. */
  reference?: string;
  actions?: ReactNode;
  /** For a page with no header around it: the wordmark and the page's own `<main>`. */
  wordmark?: boolean;
}

/**
 * The page a reader gets instead of the one they asked for: an error, a page that does
 * not exist, a link that ended. Same document voice as the rest of the product, left
 * aligned, and no accent on the words: accent means verified or action. No hooks, so a
 * server component can render it.
 */
export function StatusPage({
  eyebrow,
  title,
  children,
  reference,
  actions,
  wordmark = false,
}: StatusPageProps) {
  const body = (
    <div className={cn("w-full max-w-2xl", wordmark ? "mx-auto px-6 py-16" : "py-8")}>
      <Eyebrow track="masthead">{eyebrow}</Eyebrow>
      <h1 className="mt-2 font-display text-page-title text-text-primary">{title}</h1>
      <div className="mt-4 space-y-2 text-body text-text-secondary">{children}</div>
      {reference && (
        <p className="mt-4 text-caption text-text-muted">
          Reference: <code className="font-mono">{reference}</code>
        </p>
      )}
      {actions && <div className="mt-6 flex flex-wrap items-center gap-3">{actions}</div>}
    </div>
  );
  if (!wordmark) return body;
  return (
    <div className="min-h-full bg-page">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-16 max-w-2xl items-center px-6">
          {/* A full page load on purpose: the client router may be what just failed. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a
            href="/"
            className="inline-flex min-h-[44px] items-center font-display text-lg tracking-tight text-text-primary"
          >
            Quantalyze
          </a>
        </div>
      </header>
      <main>{body}</main>
    </div>
  );
}
