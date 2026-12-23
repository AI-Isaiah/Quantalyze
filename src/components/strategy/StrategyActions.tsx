"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";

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

  /** True when the row was updated. A refused update says so and changes nothing else. */
  async function updateStatus(newStatus: string, failureText: string): Promise<boolean> {
    setLoading(true);
    setFailure(null);
    const supabase = createClient();
    const { error } = await supabase
      .from("strategies")
      .update({ status: newStatus, review_note: null })
      .eq("id", strategyId);
    setLoading(false);
    if (error) {
      console.error("[StrategyActions] status update failed:", error.message);
      setFailure(failureText);
      return false;
    }
    setConfirmArchive(false);
    router.refresh();
    return true;
  }

  async function handleSubmitForReview() {
    if (!hasData && !hasApiKey) {
      setShowDataGate(true);
      return;
    }
    // The founder is told only about a submission that was stored.
    if (!(await updateStatus("pending_review", "The strategy was not submitted. Try again."))) {
      return;
    }
    // Notify founder (fire-and-forget)
    fetch("/api/admin/notify-submission", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ strategy_id: strategyId }),
    }).catch((err) =>
      console.error(
        "[StrategyActions] founder-submission notify failed:",
        err?.message ?? err,
      ),
    );
  }

  if (status === "draft") {
    return (
      <>
        <Button
          size="sm"
          onClick={handleSubmitForReview}
          disabled={loading}
        >
          {loading ? "Submitting..." : "Submit for Review"}
        </Button>
        {failure && (
          <p role="alert" className="text-caption text-negative">
            {failure}
          </p>
        )}

        <Modal
          open={showDataGate}
          onClose={() => setShowDataGate(false)}
          title="Connect your data"
        >
          <div className="space-y-4">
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
          <p className="text-sm text-text-secondary mb-4">
            This will remove the strategy from discovery. You can restore it later.
          </p>
          {failure && (
            <p role="alert" className="mb-4 text-small text-negative">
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

  if (status === "archived") {
    return (
      <>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => updateStatus("draft", "The strategy was not restored. Try again.")}
          disabled={loading}
        >
          Restore to Draft
        </Button>
        {failure && (
          <p role="alert" className="text-caption text-negative">
            {failure}
          </p>
        )}
      </>
    );
  }

  return null;
}
