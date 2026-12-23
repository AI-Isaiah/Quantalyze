"use client";

import { RouteError } from "@/components/error/RouteError";
import { fontVariables } from "./fonts";
import "./globals.css";

/**
 * Catches a failure in the root layout, so it replaces that layout: it brings its own
 * `<html>`, `<body>`, fonts and stylesheet. It offers no client-side link, because the
 * router is gone too. The wordmark is a full page load.
 */
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="en" className={`${fontVariables} h-full`}>
      <body className="h-full font-sans antialiased">
        <title>Something went wrong — Quantalyze</title>
        <RouteError
          error={error}
          retry={retry}
          area="global"
          eyebrow="Quantalyze · Error"
          title="Quantalyze could not be loaded"
          wordmark
        >
          <p>Something failed on our side. Try again in a moment.</p>
        </RouteError>
      </body>
    </html>
  );
}
