"use client";

import { RouteError } from "@/components/error/RouteError";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";

/**
 * Error boundary for every signed-in page without one of its own. The dashboard shell
 * stays in place around it.
 */
export default function DashboardError({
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
      area="dashboard"
      eyebrow="Quantalyze · Error"
      title="This page could not be loaded"
      escape={{ href: ROLE_HOME_ROUTE, label: "Go to your home page" }}
    >
      <p>
        Something failed while loading it. Your data is unchanged. Try again,
        or open another page.
      </p>
    </RouteError>
  );
}
