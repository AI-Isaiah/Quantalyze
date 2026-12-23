"use client";

import { RouteError } from "@/components/error/RouteError";

/**
 * Root error boundary: every public page but Browse, and a failure in the dashboard shell itself.
 * The escape is `/browse` because it opens for everyone. Discovery and the role home
 * send a visitor to the login page. A failure in the root layout is `global-error.tsx`.
 */
export default function RootError({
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
      area="root"
      eyebrow="Quantalyze · Error"
      title="This page could not be loaded"
      escape={{ href: "/browse", label: "Browse strategies" }}
      wordmark
    >
      <p>
        Something failed on our side. Try again, or browse the published
        strategies.
      </p>
    </RouteError>
  );
}
