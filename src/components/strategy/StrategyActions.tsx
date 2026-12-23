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
  const [failure, setFailure] = useState<string | null>(null);
  const router = useRouter();

  /**
   * True when the row was updated. A refused update says so and changes nothing else.
   * Row security refuses by matching no row, with no error, so the row is read back.
   */
  async function updateStatus(newStatus: string, failureText: string): Promise<boolean> {
    setLoading(true);
    setFailure(null);
    const supabase = createClient();
    const { data, error } = await supabase
      .from("strategies")
      .update({ status: newStatus, review_note: null })
      .eq("id", strategyId)
      .select("id");
    setLoading(false);
    if (error || !data?.length) {
      const cause = error?.message ?? "no row matched";
      console.error("[StrategyActions] status update failed:", cause);
      captureToSentry(new Error(`strategy status update failed: ${cause}`), {
        tags: { component: "StrategyActions", stage: newStatus },
      });
      setFailure(failureText);
      return false;
    }
    setConfirmArchive(false);
    router.refresh();
    return true;
  }

  async function submitForReview() {
    // The founder is told only about a submission that was stored.
    if (!(await updateStatus("pending_review", "The strategy was not submitted. Try again."))) {
      return;
    }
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

  if (status === "draft") {
    return (
      <>
        {/* Before the button: this is the last cell of a table that scrolls
            sideways, so anything after it can be off the screen. */}
        {failure && (
          <p role="alert" className="text-caption text-negative">
            {failure}
          </p>
        )}
        <Button
          size="sm"
          onClick={handleSubmitForReview}
          disabled={loading}
        >
          {loading ? "Submitting..." : "Submit for Review"}
        </Button>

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
            setFailure(null);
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
          {failure && (
            <p role="alert" className="mb-4 whitespace-normal text-small text-negative">
              {failure}
            </p>
          )}
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={() => setConfirmArchive(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => updateStatus("archived", "The strategy was not archived. Try again.")} disabled={loading}>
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
      <>
        {failure && (
          <p role="alert" className="text-caption text-negative">
            {failure}
          </p>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={submitForReview}
          disabled={loading}
        >
          {loading ? "Submitting..." : "Submit for Review"}
        </Button>
      </>
    );
  }

  return null;
}
