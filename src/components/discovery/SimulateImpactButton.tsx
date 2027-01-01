"use client";

import dynamic from "next/dynamic";
import { useCallback, useState } from "react";
import { Tooltip } from "@/components/ui/Tooltip";

// H-1123: PortfolioImpactPanel (~700 LOC + SVG chart renderers) is only
// mounted on the user's first "Simulate Impact" click (the `open && portfolioId`
// branch below), so code-split it out of the discovery/browse first-paint
// bundle. `ssr: false` is valid here because this is a client component.
export const PortfolioImpactPanel = dynamic(
  () =>
    import("@/components/portfolio/PortfolioImpactPanel").then((m) => ({
      default: m.PortfolioImpactPanel,
    })),
  {
    ssr: false,
    // Immediate backdrop while the chunk downloads so the click isn't a dead
    // window — matches the drawer's own backdrop so it transitions
    // seamlessly once mounted (review LOW: dead-click feedback gap).
    loading: () => <div className="fixed inset-0 z-50 bg-black/40" aria-hidden="true" />,
  },
);

interface SimulateImpactButtonProps {
  candidateStrategyId: string;
  candidateName: string;
  /**
   * The user's single real portfolio id. When null, the button renders
   * as disabled (no portfolio to simulate against) and the tooltip
   * explains why.
   */
  portfolioId: string | null;
  /** Set together by a list that swaps its rows. That list then renders the panel itself, outside
   *  the rows, so that an open panel and its result survive the swap. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * Sprint 6 Task 6.4 — "Simulate Impact" row-action button for the
 * `/discovery/[slug]` StrategyTable.
 *
 * Clicking opens `PortfolioImpactPanel` which calls `/api/simulator` and
 * renders the delta chips plus equity-curve overlay.
 *
 * Accessibility:
 *   - `aria-expanded` reflects panel open state
 *   - `aria-controls` ties the button to the dialog
 *   - Tooltip describes what the button does before click
 *   - When no portfolio exists, the button is disabled and the tooltip
 *     explains the prerequisite
 */
export function SimulateImpactButton({
  candidateStrategyId,
  candidateName,
  portfolioId,
  open: controlledOpen,
  onOpenChange,
}: SimulateImpactButtonProps) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;

  const handleOpen = useCallback(() => {
    if (!portfolioId) return;
    setOpen(true);
  }, [portfolioId, setOpen]);

  const handleClose = useCallback(() => {
    setOpen(false);
  }, [setOpen]);

  const disabled = !portfolioId;
  const tooltip = disabled
    ? "Start your allocation first to see the impact of adding this strategy."
    : "See the impact on your allocation's Sharpe, Max DD and correlation.";
  const panelId = `portfolio-impact-panel-${candidateStrategyId}`;

  return (
    <>
      <Tooltip content={tooltip}>
        <button
          type="button"
          onClick={handleOpen}
          disabled={disabled}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          aria-label={`Simulate impact of adding ${candidateName} to your allocation`}
          className="rounded-md border px-2.5 py-1 text-xs font-medium transition-colors duration-150 ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
          style={{
            borderColor: "#1B6B5A",
            color: "#1B6B5A",
            fontFamily: "var(--font-sans)",
          }}
          // DESIGN.md DM Sans body + muted teal accent; the inline style
          // pins the accent colour since the shared `.border-accent` token
          // already matches but we want explicit visual parity with the
          // "Find Replacement" link (BridgeTrigger) which hard-codes
          // #1B6B5A.
        >
          Simulate Impact
        </button>
      </Tooltip>
      {ownOpen && portfolioId && (
        <div id={panelId}>
          <PortfolioImpactPanel
            portfolioId={portfolioId}
            candidateStrategyId={candidateStrategyId}
            candidateName={candidateName}
            onClose={handleClose}
          />
        </div>
      )}
    </>
  );
}
