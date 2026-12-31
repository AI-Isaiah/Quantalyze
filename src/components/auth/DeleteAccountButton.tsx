"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";

/**
 * GDPR Art. 17 account-deletion request. Writes a row to
 * `data_deletion_requests` and alerts the founder. Deletion itself is handled
 * manually within 30 days — this is an intake surface, not an automated
 * destructive action. See /legal/privacy for the documented SLA.
 */
export function DeleteAccountButton() {
  const [state, setState] = useState<"idle" | "confirming" | "submitting" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setState("submitting");
    setError(null);
    try {
      const res = await fetch("/api/account/deletion-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(
          res.status === 401
            ? "You are signed out. Sign in again to send this request."
            : body?.error || "Unable to record deletion request.",
        );
        setState("confirming");
        return;
      }
      setState("sent");
    } catch {
      setError("Network error. Please try again.");
      setState("confirming");
    }
  }

  if (state === "sent") {
    return (
      <div className="rounded-md border border-border bg-page px-4 py-3 text-sm text-text-secondary">
        Deletion request received. We review it and, if we approve it, complete
        the deletion within 30 days, per our privacy policy. We do not send an
        email: once it is done, you are signed out and can no longer sign in. If
        you can still sign in after 30 days, contact us.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-text-primary">
          Delete my account
        </h3>
        <p className="mt-1 text-xs text-text-secondary">
          Requests the deletion of your account and all personal data per GDPR
          Article 17. Deletion is completed manually within 30 days. Read the{" "}
          <a
            href="/legal/privacy"
            className="underline hover:text-text-primary"
          >
            privacy policy
          </a>
          .
        </p>
      </div>

      {state === "idle" && (
        <Button variant="danger" onClick={() => setState("confirming")}>
          Request account deletion
        </Button>
      )}

      {(state === "confirming" || state === "submitting") && (
        <div className="rounded-md border border-negative/30 bg-negative/5 p-4">
          <p className="text-sm text-text-primary font-medium">
            This cannot be undone once completed.
          </p>
          <p className="mt-1 text-xs text-text-secondary">
            Your profile, allocation, scenarios and exchange keys are removed. The track record
            of your strategies stays, without your name. Confirm to submit the request.
          </p>
          {error && (
            <p className="mt-2 text-xs text-negative" role="alert">
              {error}
            </p>
          )}
          <div className="mt-3 flex items-center gap-2">
            <Button
              variant="danger"
              onClick={submit}
              disabled={state === "submitting"}
            >
              {state === "submitting" ? "Submitting..." : "Confirm deletion request"}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setState("idle");
                setError(null);
              }}
              disabled={state === "submitting"}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
