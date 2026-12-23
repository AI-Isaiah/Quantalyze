"use client";

import { RouteError } from "@/components/error/RouteError";
import { DISCOVERY_LANDING_ROUTE } from "@/lib/routing/default-route";

/**
 * Error boundary for all of `/admin`. The escape leaves for Discovery: the role home
 * redirects an admin back into `/admin` (199 WR-01).
 */
export default function AdminError({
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
      area="admin"
      eyebrow="Admin · Error"
      title="This admin page could not be loaded"
      escape={{ href: DISCOVERY_LANDING_ROUTE, label: "Go to Discovery" }}
    >
      <p>
        Something failed while loading it. Your data is unchanged. Try again,
        or open another page.
      </p>
    </RouteError>
  );
}
