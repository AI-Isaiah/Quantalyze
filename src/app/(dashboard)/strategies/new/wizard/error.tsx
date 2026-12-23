"use client";

import { RouteError } from "@/components/error/RouteError";

/**
 * Error boundary for the wizard, including the draft read that runs before
 * `WizardClient` mounts.
 */
export default function WizardError({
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
      area="wizard"
      eyebrow="New strategy · Error"
      title="The strategy form could not be loaded"
      escape={{ href: "/strategies", label: "Back to strategies" }}
    >
      <p>
        Something failed while loading it. A draft you saved is unchanged. Try
        again, or go back to your strategies.
      </p>
    </RouteError>
  );
}
