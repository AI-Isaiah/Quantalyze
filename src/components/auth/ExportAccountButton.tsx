"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { parseRetryAfterSeconds } from "@/lib/retry/retry-after";

/** What the route's refusals mean to the person, by status and code. */
function refusal(status: number, body: { code?: string }, retryAfterSeconds: number | null): string {
  if (status === 401) return "You are signed out. Sign in again, then export your data.";
  if (status === 429) {
    const hours = Math.ceil((retryAfterSeconds ?? 0) / 3600);
    return hours > 0
      ? `You can export your data once a day. Try again in ${hours} ${hours === 1 ? "hour" : "hours"}.`
      : "You can export your data once a day. Try again tomorrow.";
  }
  if (body.code === "export_truncated") {
    return "Your data is too large for an automatic export. Ask for it through the contact form.";
  }
  return "We could not build your export. Nothing was sent. Try again in a few minutes.";
}

/** The account's own data as one file (GDPR Art. 15): POST /api/account/export. */
export function ExportAccountButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);

  async function exportData() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/account/export", { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { code?: string; signed_url?: string };
      if (res.ok && body.signed_url) {
        setUrl(body.signed_url);
        window.location.assign(body.signed_url);
      } else {
        setError(refusal(res.status, body, parseRetryAfterSeconds(res.headers)));
      }
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-text-primary">Export my data</h3>
        <p className="mt-1 text-xs text-text-secondary">
          One file with the data we hold about your account. You can make one export a day.
        </p>
      </div>
      <Button variant="secondary" onClick={exportData} disabled={busy}>
        {busy ? "Preparing your export…" : "Export my data"}
      </Button>
      {url && (
        <p role="status" className="text-xs text-text-secondary">
          Your export is ready.{" "}
          <a href={url} className="text-accent underline">
            Download it again
          </a>
          . The link works for one hour.
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-negative">
          {error}
        </p>
      )}
    </div>
  );
}
