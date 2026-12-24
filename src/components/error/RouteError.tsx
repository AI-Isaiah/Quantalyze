"use client";

import { useEffect, type ReactNode } from "react";
import { Button, ButtonLink } from "@/components/ui/Button";
import { captureToSentry } from "@/lib/sentry-capture";
import { StatusPage } from "./StatusPage";

interface RouteErrorProps {
  error: Error & { digest?: string };
  /** Next's `retry`: it renders the segment on the server again. `reset` does not. */
  retry: () => void;
  /** Names the boundary in the console (`[area-error]`) and in Sentry. */
  area: string;
  eyebrow: string;
  title: string;
  children: ReactNode;
  /** A page that does not run through the one that failed. */
  escape?: { href: string; label: string };
  wordmark?: boolean;
}

/**
 * What every `error.tsx` renders. A boundary stops the error, so it never reaches the
 * root boundary: each one has to report to Sentry itself, and this does it for all.
 * Only the digest is shown. The error's message can be a server-side string.
 */
export function RouteError({
  error,
  retry,
  area,
  escape,
  children,
  ...page
}: RouteErrorProps) {
  useEffect(() => {
    console.error(`[${area}-error]`, error);
    const correlationId = document
      .querySelector('meta[name="x-correlation-id"]')
      ?.getAttribute("content");
    void captureToSentry(error, {
      tags: {
        area: `${area}-error-boundary`,
        digest: error.digest ?? "",
        correlation_id: correlationId ?? "",
      },
    });
  }, [error, area]);

  return (
    <StatusPage
      {...page}
      reference={error.digest}
      actions={
        <>
          <Button onClick={() => retry()}>Try again</Button>
          {escape && (
            <ButtonLink href={escape.href} variant="secondary">
              {escape.label}
            </ButtonLink>
          )}
        </>
      }
    >
      {children}
    </StatusPage>
  );
}
