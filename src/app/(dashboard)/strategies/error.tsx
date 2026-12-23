"use client";

import { RouteError } from "@/components/error/RouteError";

/**
 * Error boundary for `/strategies`. The escape goes to a page every approved role can
 * open: the role home redirects back into `/strategies`, and Discovery bounces a
 * manager straight back here (199 WR-01-R2).
 */
export default function StrategiesError({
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
      area="strategies"
      eyebrow="My strategies · Error"
      title="Your strategies could not be loaded"
      escape={{ href: "/profile", label: "Go to your profile" }}
    >
      <p>
        Something failed while loading it. Your data is unchanged. Try again in
        a moment.
      </p>
    </RouteError>
  );
}
