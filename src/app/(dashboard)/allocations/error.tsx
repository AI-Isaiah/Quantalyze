"use client";

import { RouteError } from "@/components/error/RouteError";
import { DISCOVERY_LANDING_ROUTE } from "@/lib/routing/default-route";

/**
 * Error boundary for `/allocations`. The escape leaves for Discovery: the role home
 * redirects an allocator straight back here (199 WR-01).
 */
export default function AllocationsError({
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
      area="allocations"
      eyebrow="My allocation · Error"
      title="Your allocation could not be loaded"
      escape={{ href: DISCOVERY_LANDING_ROUTE, label: "Go to Discovery" }}
    >
      <p>
        Something failed while loading it. Your data is unchanged. Try again in
        a moment.
      </p>
    </RouteError>
  );
}
