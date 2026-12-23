"use client";

import { RouteError } from "@/components/error/RouteError";

/**
 * Error boundary for the public Browse pages. The root boundary's escape is `/browse`,
 * which would lead straight back to the page that failed, so this one leaves Browse.
 */
export default function BrowseError({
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
      area="browse"
      eyebrow="Browse · Error"
      title="The strategies could not be loaded"
      escape={{ href: "/", label: "Go to the home page" }}
    >
      <p>Something failed on our side. Try again in a moment.</p>
    </RouteError>
  );
}
