"use client";

import { RouteError } from "@/components/error/RouteError";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";

/**
 * Error boundary for `/compare`.
 */
export default function CompareError({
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
      area="compare"
      eyebrow="Compare · Error"
      title="This comparison could not be loaded"
      escape={{ href: ROLE_HOME_ROUTE, label: "Go to your home page" }}
    >
      <p>
        Something failed while loading it. Your data is unchanged. Try again in
        a moment.
      </p>
    </RouteError>
  );
}
