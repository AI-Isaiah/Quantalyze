import { ButtonLink } from "@/components/ui/Button";

/** The way in for a manager without an API key (DESIGN.md, CSV Escape-Hatch Card). */
export function CsvEscapeHatchCard() {
  return (
    <div className="flex flex-col items-start gap-3 rounded-lg border border-border bg-surface px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div>
        <p className="text-body font-semibold text-text-primary">
          Don&apos;t have an API key? Upload CSV instead
        </p>
        <p className="mt-1 text-caption text-text-secondary">
          Upload daily returns, NAV, or trades. We validate every row before
          creating your strategy. Max 10 MB.
        </p>
      </div>
      <ButtonLink
        variant="secondary"
        href="/strategies/new/wizard?source=csv"
        className="shrink-0"
        data-testid="wizard-csv-branch-link"
      >
        Upload CSV →
      </ButtonLink>
    </div>
  );
}
