"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { captureToSentry } from "@/lib/sentry-capture";

interface StrategyActionsProps {
  strategyId: string;
  status: string;
  hasApiKey?: boolean;
  hasData?: boolean;
}

export function StrategyActions({ strategyId, status, hasApiKey, hasData }: StrategyActionsProps) {
  const [loading, setLoading] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [showDataGate, setShowDataGate] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const router = useRouter();

  async function updateStatus(newStatus: string) {
    setLoading(true);
    setFailed(null);
    const supabase = createClient();
    const { data, error } = await supabase
      .from("strategies")
      .update({ status: newStatus, review_note: null })
      .eq("id", strategyId)
      .select("id");
    setLoading(false);
    // Row security answers a write it does not allow with zero rows and no error.
    if (error || !data?.length) {
      const cause = error?.message ?? "no row changed";
      console.error("[StrategyActions] status update failed:", cause);
      captureToSentry(new Error(`strategy status update failed: ${cause}`), {
        tags: { component: "StrategyActions", stage: newStatus },
      });
      // Without a session the write runs as nobody and changes no row.
      // An error here means the session could not be checked (offline), not that it is gone.
      const { data: auth, error: authError } = await supabase.auth.getSession();
      setFailed(
        auth.session || authError
          ? "Not saved. Please try again."
          : "Not saved: you are signed out. Sign in again in another tab, then try again.",
      );
      return false;
    }
    setConfirmArchive(false);
    router.refresh();
    return true;
  }

  async function submitForReview() {
    if (!(await updateStatus("pending_review"))) return;
    // Notify founder (fire-and-forget)
    fetch("/api/admin/notify-submission", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ strategy_id: strategyId }),
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      })
      .catch((err) => {
        console.error(
          "[StrategyActions] founder-submission notify failed:",
          err?.message ?? err,
        );
        captureToSentry(err, {
          tags: { component: "StrategyActions", stage: "notify-submission" },
        });
      });
  }

  async function handleSubmitForReview() {
    if (!hasData && !hasApiKey) {
      setShowDataGate(true);
      return;
    }
    await submitForReview();
  }

  const failure = failed && (
    <span role="alert" className="block whitespace-normal text-left text-xs text-negative">
      {failed}
    </span>
  );
  // Under the row's button and no wider than it: beside it, the text ran out of the table.
  const rowFailure = failure && <span className="block w-0 min-w-full">{failure}</span>;

  if (status === "draft") {
    return (
      <>
        <span className="inline-flex flex-col items-end gap-1">
          <Button
            size="sm"
            onClick={handleSubmitForReview}
            disabled={loading}
          >
            {loading ? "Submitting..." : "Submit for Review"}
          </Button>
          {rowFailure}
        </span>

        <Modal
          open={showDataGate}
          onClose={() => setShowDataGate(false)}
          title="Connect your data"
        >
          {/* The row this dialog sits in is `whitespace-nowrap`, which it inherits. */}
          <div className="space-y-4 whitespace-normal">
            <p className="text-sm text-text-secondary">
              Before submitting your strategy for review, you need to provide performance data.
            </p>
            <p className="text-sm text-text-secondary">
              A read-only key lets us compute your track record from the exchange. A CSV upload is
              labelled &ldquo;CSV uploaded&rdquo; on your factsheet.
            </p>
            <div className="flex flex-col gap-2">
              <Button
                onClick={() => {
                  setShowDataGate(false);
                  router.push(`/strategies/${strategyId}/edit`);
                }}
              >
                Connect an API key
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setShowDataGate(false);
                  router.push("/strategies/new/wizard?source=csv");
                }}
              >
                Start a new strategy from a CSV
              </Button>
              <button
                onClick={() => setShowDataGate(false)}
                className="text-xs text-text-muted hover:text-text-secondary transition-colors pt-1"
              >
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      </>
    );
  }

  if (status === "pending_review") {
    return null;
  }

  if (status === "published") {
    return (
      <>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setFailed(null);
            setConfirmArchive(true);
          }}
          disabled={loading}
        >
          Archive
        </Button>
        <Modal
          open={confirmArchive}
          onClose={() => setConfirmArchive(false)}
          title="Archive Strategy"
        >
          <p className="mb-4 whitespace-normal text-sm text-text-secondary">
            This removes the strategy from discovery. It stays in your list, and you can submit it
            for review again.
          </p>
          <div className="flex items-center justify-end gap-3">
            {failure}
            <Button variant="secondary" onClick={() => setConfirmArchive(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => updateStatus("archived")} disabled={loading}>
              {loading ? "Archiving..." : "Archive"}
            </Button>
          </div>
        </Modal>
      </>
    );
  }

  // Back to review, never to 'draft': the nightly cleanup deletes old wizard drafts, and the
  // list hides them. It was published before, so the data gate is not asked again.
  if (status === "archived") {
    return (
      <span className="inline-flex flex-col items-end gap-1">
        <Button
          size="sm"
          variant="ghost"
          onClick={submitForReview}
          disabled={loading}
        >
          {loading ? "Submitting..." : "Submit for Review"}
        </Button>
        {rowFailure}
      </span>
    );
  }

  return null;
}
