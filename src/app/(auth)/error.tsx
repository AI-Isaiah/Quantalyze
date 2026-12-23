"use client";

import { RouteError } from "@/components/error/RouteError";

/**
 * Error boundary for the sign-in, sign-up and password pages.
 */
export default function AuthError({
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
      area="auth"
      eyebrow="Account · Error"
      title="This page could not be loaded"
      escape={{ href: "/login", label: "Back to login" }}
      wordmark
    >
      <p>
        Something failed on our side. Try again, or go back to the sign-in
        page.
      </p>
    </RouteError>
  );
}
