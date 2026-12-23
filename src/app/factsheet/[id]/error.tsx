"use client";

import { RouteError } from "@/components/error/RouteError";

/**
 * Error boundary for `/factsheet/[id]` and everything beneath it, the `/v2` alias
 * included. The escape is `/browse` because it opens for a reader who is signed out.
 */
export default function FactsheetError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <RouteError
      error={error}
      retry={retry}
      area="factsheet"
      eyebrow="Factsheet · Error"
      title="This factsheet could not be loaded"
      escape={{ href: "/browse", label: "Browse strategies" }}
      wordmark
    >
      <p>Something failed on our side. The strategy is still there. Try again in a moment.</p>
    </RouteError>
  );
}
