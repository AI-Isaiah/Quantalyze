"use client";

import { useEffect, useState, useCallback } from "react";
import { DegradeLine } from "@/components/degrade/DegradeLine";
import { degradeSegments } from "@/lib/degrade-warnings";
import { Button } from "@/components/ui/Button";
import { captureToSentry } from "@/lib/sentry-capture";

// Critical-only ack-able banner. Spec: docs/notes/alert-routing-v1.md.

interface CriticalAlert {
  id: string;
  portfolio_id: string;
  alert_type: string;
  severity: "critical";
  message: string;
  triggered_at: string;
}

interface AlertBannerProps {
  portfolioId: string;
}

export function AlertBanner({ portfolioId }: AlertBannerProps) {
  const [alerts, setAlerts] = useState<CriticalAlert[]>([]);
  const [acking, setAcking] = useState(false);
  const [ackFailed, setAckFailed] = useState(false);
  // True when the most recent check failed for any reason. The banner is the
  // only signal for a critical alert (the product sends no email), so a check
  // that failed must never look like "no critical alerts".
  const [fetchFailed, setFetchFailed] = useState(false);

  // Fetch critical alerts on mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/alerts/critical?portfolio_id=${encodeURIComponent(portfolioId)}`,
          { cache: "no-store" },
        );
        if (!res.ok) {
          console.error(
            "[AlertBanner] critical-alert fetch failed",
            { portfolioId, status: res.status },
          );
          if (!cancelled) setFetchFailed(true);
          return;
        }
        const body = (await res.json()) as { alerts?: CriticalAlert[] };
        if (!cancelled) {
          setAlerts(body.alerts ?? []);
          setFetchFailed(false);
        }
      } catch (err) {
        console.error(
          "[AlertBanner] critical-alert fetch threw",
          { portfolioId, err },
        );
        if (!cancelled) setFetchFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [portfolioId]);

  const handleAcknowledge = useCallback(async () => {
    if (alerts.length === 0 || acking) return;
    const [head, ...rest] = alerts;
    setAcking(true);
    setAckFailed(false);

    // Optimistic: drop the head row immediately. If the POST fails we
    // restore it. The banner's idempotent server route makes the
    // restore-on-404 path a near-non-event.
    const previous = alerts;
    setAlerts(rest);
    try {
      const res = await fetch(
        `/api/alerts/${encodeURIComponent(head.id)}/acknowledge`,
        { method: "POST" },
      );
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch (err) {
      console.error("[AlertBanner] acknowledge failed", { err });
      captureToSentry(err, { tags: { component: "AlertBanner", stage: "acknowledge" } });
      setAlerts(previous);
      setAckFailed(true);
    } finally {
      setAcking(false);
    }
  }, [alerts, acking]);

  if (alerts.length === 0) {
    if (!fetchFailed) return null;
    // A failed check with no known critical state — show a quiet
    // inline hint so the user knows the check itself failed (rather than
    // assuming "no critical alerts").
    return (
      <p
        className="mb-2 text-caption text-text-muted"
        role="status"
      >
        <DegradeLine
          id="allocation.alerts-unverified"
          segments={degradeSegments("allocation.alerts-unverified", undefined)}
        />
      </p>
    );
  }

  const [head, ...rest] = alerts;
  const extra = rest.length;

  return (
    <div
      role="alert"
      aria-live="polite"
      className="mb-6 flex min-h-14 flex-col gap-2 border-t border-negative bg-negative/5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 md:px-6"
    >
      <div className="flex min-w-0 items-center gap-3">
        {/* TYPE-02 (truncation-audit AlertBanner:127) — the critical-alert
            message is meaningful prose; wrap it (`break-words min-w-0`) so the
            text is never silently single-line-clipped. The +N overflow chip
            stays a fixed-size affordance to its right. */}
        <p className="break-words min-w-0 text-body text-text-primary">
          {head.message}
        </p>
        {extra > 0 && (
          <span className="shrink-0 rounded-sm border border-border bg-surface px-2 py-0.5 text-micro tracking-wider uppercase text-text-primary">
            +{extra} more
          </span>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-3">
        {ackFailed && (
          <p className="text-caption text-text-secondary">
            The alert could not be acknowledged. Try again.
          </p>
        )}
        <Button
          type="button"
          variant="secondary"
          onClick={handleAcknowledge}
          disabled={acking}
        >
          Acknowledge
        </Button>
      </div>
    </div>
  );
}
