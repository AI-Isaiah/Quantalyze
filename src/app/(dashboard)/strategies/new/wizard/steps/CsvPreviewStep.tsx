"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import {
  CSV_PREVIEW_NOTES,
  CSV_PREVIEW_STEP_HEADINGS,
  CSV_READING_COPY,
  CSV_SIGNED_OUT_AT_CHECK,
  WIZARD_ERROR_COPY,
  recogniseSeamErrorCode,
} from "@/lib/wizardErrors";
import { seamErrorCode } from "@/lib/seam-discriminator";
import { formatDay, formatPercent } from "@/lib/utils";
import { wizardFetch } from "@/lib/wizard/wizard-correlation";

/**
 * Phase 15 / CSV-01..CSV-02 — sub-step 2 of the CSV branch.
 *
 * Read-only preview of the parsed CSV. Renders a 5-row metadata <dl>
 * (Strategy name + Format + Rows detected + Date range + Columns
 * detected) above a 6-row preview table (first 3 + last 3 rows from the
 * server's parse).
 *
 * Cross-AI revision 2026-04-30: 5 metadata rows total — the new
 * 'Strategy name' row is FIRST. The user-typed value is truncated to
 * 60 chars + ellipsis for display only; the full value lives in
 * WizardClient state and is forwarded to /api/strategies/csv-finalize
 * by CsvSubmitStep.
 */

type Fmt = "daily_returns" | "daily_nav" | "trades";

/** The unit the service read `daily_returns` in; "percent_sign" leaves nothing to choose. */
export type ReturnUnitRead = "decimal" | "percent" | "percent_sign";

type ReturnSeries = { date: string; daily_return: number }[];

interface PreviewShape {
  row_count: number;
  date_range: [string, string];
  columns_detected: string[];
  first_rows: Record<string, unknown>[];
  last_rows: Record<string, unknown>[];
  /** What the service did to the file, or noticed in it. Absent from an older service. */
  info_rules?: string[];
  /** Absent from an older service, null for a format that states no returns. */
  return_unit?: ReturnUnitRead | null;
}

export interface CsvPreviewStepProps {
  preview: PreviewShape;
  fmt: Fmt;
  /** displayed in summary; not editable */
  strategyName: string;
  validationPassed: boolean;
  /** The returns that will be saved. Absent for a trade list. */
  series?: ReturnSeries;
  file?: File | null;
  wizardSessionId: string;
  onReread: (next: { preview: PreviewShape; series: ReturnSeries }) => void;
  onBack: () => void;
  onContinue: () => void;
}

// Format-picker labels are component-local UI taxonomy (read-only summary
// row), not error/heading copy — they stay inline. wizardErrors.ts owns
// user-visible CSV error / heading strings only.
const FMT_LABEL: Record<Fmt, string> = {
  daily_returns: "Daily returns",
  daily_nav: "Daily NAV",
  trades: "Trade list",
};

const NAME_TRUNCATE = 60;

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

/**
 * QA report 2026-05-21 ISSUE-014: the `date_range` pill rendered the
 * validator's ISO-normalized dates (`2025-04-03 → 2026-05-06`) while
 * the sample-rows table rendered the raw cell string (`4/3/2025`).
 * Picking ISO across the whole step — allocators are global, ISO is
 * unambiguous, the pill is already ISO. Explicit-format-detection
 * keeps the helper timezone-stable for date-only strings: a generic
 * `new Date(raw).toISOString()` shifts U.S. dates back a day in
 * non-UTC locales. Returns the original string when the format is
 * unrecognized rather than silently coercing.
 *
 * F-11 (founder, 2026-11-11, plan 201-38) supersedes ISSUE-014 for the
 * `date_range` pill only: the pill is copy, so it prints through the one
 * `formatDay` helper (`Apr 3, 2025 – May 6, 2026`). The sample-row cells
 * stay ISO. They preview the uploaded file's own contents, a D-11
 * exemption, so this helper and its ISO normalisation are unchanged.
 */
export function formatPreviewCell(value: unknown, columnName: string): string {
  const raw = String(value ?? "");
  if (columnName !== "date" || !raw) return raw;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const usMatch = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (usMatch) {
    const [, month, day, year] = usMatch;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  return raw;
}

/**
 * What the file leads to, from the same rows that are saved. No total once a day lost 100%
 * or more: nothing is left to compound.
 */
export function readingFigures(series: ReturnSeries) {
  let total = 1;
  let best = series[0];
  let worst = series[0];
  for (const row of series) {
    total *= 1 + row.daily_return;
    if (row.daily_return > best.daily_return) best = row;
    if (row.daily_return < worst.daily_return) worst = row;
  }
  return { total: worst.daily_return <= -1 ? null : total - 1, best, worst };
}

/** A wrong unit compounds to dozens of digits; past a million percent the size is the message. */
function plainPercent(value: number | null): string {
  if (value !== null && value > 10_000) return "over 1,000,000%";
  if (value !== null && value >= 10) return `+${Math.round(value * 100).toLocaleString("en-US")}%`;
  return formatPercent(value, 2, { signed: true });
}

export function CsvPreviewStep({
  preview,
  fmt,
  strategyName,
  validationPassed,
  series,
  file,
  wizardSessionId,
  onReread,
  onBack,
  onContinue,
}: CsvPreviewStepProps) {
  const [confirmed, setConfirmed] = useState(false);
  const [askConfirm, setAskConfirm] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const figures = series && series.length > 0 ? readingFigures(series) : null;
  const unit = preview.return_unit;
  const otherUnit = unit === "decimal" ? "percent" : unit === "percent" ? "decimal" : null;

  async function readAs(next: "decimal" | "percent") {
    if (!file) return;
    setSwitching(true);
    setSwitchError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("fmt", fmt);
      formData.append("wizard_session_id", wizardSessionId);
      formData.append("return_unit", next);
      const res = await wizardFetch("/api/strategies/csv-validate", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as {
        ok?: boolean;
        code?: string;
        human_message?: string;
        preview?: PreviewShape | null;
        daily_returns_series?: ReturnSeries;
      };
      // The service also answers a fault of its own with a 200 and `ok: false`.
      if (res.ok && data.ok === false && data.code !== "CSV_UPSTREAM_FAIL") {
        // Our own rules name the day; the service's general headline would add nothing.
        const reason = data.code === "CSV_INVALID_FORMAT" ? data.human_message : undefined;
        setSwitchError([CSV_READING_COPY.refused, reason].filter(Boolean).join(" "));
      } else if (
        res.ok &&
        data.preview?.return_unit === next &&
        data.daily_returns_series
      ) {
        setConfirmed(false);
        onReread({ preview: data.preview, series: data.daily_returns_series });
      } else {
        // An error answer, or a service that ignored the unit: the figures shown stay true.
        const code = recogniseSeamErrorCode(seamErrorCode(data));
        setSwitchError(
          res.status === 401
            ? CSV_SIGNED_OUT_AT_CHECK
            : code === "UNKNOWN"
              ? CSV_READING_COPY.failed
              : WIZARD_ERROR_COPY[code].title,
        );
      }
    } catch {
      setSwitchError(CSV_READING_COPY.failed);
    } finally {
      setSwitching(false);
    }
  }
  const displayName = truncate(strategyName, NAME_TRUNCATE);
  const previewRows = [...preview.first_rows, ...preview.last_rows];
  const firstCount = preview.first_rows.length;
  const lastCount = preview.last_rows.length;
  const notes = (preview.info_rules ?? []).flatMap((rule) => CSV_PREVIEW_NOTES[rule] ?? []);

  return (
    <section aria-labelledby="wizard-csv-preview-heading">
      <h2
        id="wizard-csv-preview-heading"
        className="font-sans text-h3 font-semibold text-text-primary"
      >
        {CSV_PREVIEW_STEP_HEADINGS.title}
      </h2>
      <p className="mt-2 text-body text-text-secondary">
        {CSV_PREVIEW_STEP_HEADINGS.subtitle}
      </p>

      {/* 5-row metadata <dl> — Strategy name FIRST (cross-AI revision 2026-04-30). */}
      <div className="mt-6 rounded-md border border-border bg-white">
        <dl className="divide-y divide-border">
          <SummaryRow label="Strategy name" value={displayName} />
          <SummaryRow label="Format" value={FMT_LABEL[fmt]} />
          <SummaryRow
            label="Rows detected"
            value={`${preview.row_count} rows`}
          />
          <SummaryRow
            label="Date range"
            value={`${formatDay(preview.date_range[0])} – ${formatDay(preview.date_range[1])}`}
          />
          <SummaryRow
            label="Columns detected"
            value={preview.columns_detected.join(", ")}
          />
        </dl>
      </div>

      {figures && (
        <section
          aria-labelledby="csv-reading-heading"
          aria-busy={switching}
          className="mt-6 rounded-md border border-border bg-white p-4"
        >
          <h3 id="csv-reading-heading" className="text-body font-semibold text-text-primary">
            {CSV_READING_COPY.heading}
          </h3>
          <dl className="mt-3 grid gap-4 sm:grid-cols-3">
            <ReadingFigure
              label="Total return"
              value={plainPercent(figures.total)}
              detail={`${series!.length} days`}
            />
            <ReadingFigure
              label="Best day"
              value={plainPercent(figures.best.daily_return)}
              detail={formatDay(figures.best.date)}
            />
            <ReadingFigure
              label="Worst day"
              value={plainPercent(figures.worst.daily_return)}
              detail={formatDay(figures.worst.date)}
            />
          </dl>
          {(unit || fmt === "daily_nav") && (
            <p className="mt-4 text-caption text-text-secondary" aria-live="polite">
              {unit ? CSV_READING_COPY[unit] : CSV_READING_COPY.nav}
            </p>
          )}
          {otherUnit && file && (
            <Button
              variant="secondary"
              type="button"
              className="mt-3"
              onClick={() => readAs(otherUnit)}
              disabled={switching}
              data-testid="wizard-csv-preview-switch-unit"
            >
              {switching ? CSV_READING_COPY.switching : CSV_READING_COPY.switchTo[otherUnit]}
            </Button>
          )}
          {switchError && (
            <p role="alert" className="mt-3 text-caption text-negative">
              {switchError}
            </p>
          )}
        </section>
      )}

      {notes.map((note) => (
        <p
          key={note}
          className="mt-4 rounded-md border border-border bg-surface-subtle px-4 py-3 text-caption text-text-secondary"
        >
          {note}
        </p>
      ))}

      {/* 6-row preview table — first 3 + last 3 rows. */}
      <div className="mt-6 overflow-x-auto">
        <table className="w-full text-caption">
          <thead>
            <tr className="border-b border-border">
              {preview.columns_detected.map((h, i) => (
                <th
                  key={i}
                  className="px-2 py-1.5 text-left font-medium text-text-muted"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {previewRows.map((row, i) => (
              <tr key={i} className="border-b border-border/50">
                {preview.columns_detected.map((c, j) => (
                  <td
                    key={j}
                    className="px-2 py-1.5 text-text-secondary font-metric tabular-nums"
                  >
                    {formatPreviewCell(
                      (row as Record<string, unknown>)[c],
                      c,
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-caption text-text-muted">
        {/* Per-render row-count helper — not enumerated in UI-SPEC §14.1; */}
        {/* component-local dynamic template stays inline. */}
        Showing {firstCount} of {preview.row_count} rows from the start, and{" "}
        {lastCount} from the end.
      </p>

      {figures && (
        <div className="mt-6">
          <label className="flex min-h-[44px] items-center gap-3 text-body text-text-primary">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={switching}
              onChange={(e) => setConfirmed(e.target.checked)}
              aria-describedby={askConfirm && !confirmed ? "csv-confirm-error" : undefined}
              className="h-4 w-4 accent-accent"
              data-testid="wizard-csv-preview-confirm"
            />
            {CSV_READING_COPY.confirm}
          </label>
          {askConfirm && !confirmed && (
            <p id="csv-confirm-error" role="alert" className="text-caption text-negative">
              {CSV_READING_COPY.confirmFirst}
            </p>
          )}
        </div>
      )}

      <div className="mt-6 flex gap-3">
        <Button
          variant="secondary"
          type="button"
          onClick={onBack}
          // A late answer for this file would otherwise replace the next file's figures.
          disabled={switching}
          data-testid="wizard-csv-preview-back"
        >
          Back
        </Button>
        <Button
          onClick={() => {
            if (figures && !confirmed) setAskConfirm(true);
            else onContinue();
          }}
          disabled={!validationPassed || switching}
          data-testid="wizard-csv-preview-continue"
        >
          {CSV_PREVIEW_STEP_HEADINGS.continueLabel}
        </Button>
      </div>
    </section>
  );
}

function ReadingFigure({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div>
      <dt className="text-micro font-medium uppercase tracking-wider text-text-muted">{label}</dt>
      <dd className="mt-1 text-h3 font-metric tabular-nums text-text-primary">{value}</dd>
      <dd className="mt-0.5 text-caption text-text-muted">{detail}</dd>
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 px-4 py-3 md:grid-cols-[180px_1fr] md:gap-6">
      <dt className="text-micro font-medium uppercase tracking-wider text-text-muted">
        {label}
      </dt>
      <dd className="text-caption text-text-secondary">{value}</dd>
    </div>
  );
}
