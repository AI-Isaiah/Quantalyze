"use client";

import { Drawer } from "@/components/ui/Drawer";
import { Button } from "@/components/ui/Button";
import { DEFAULTS, type DiscoveryViewPreferences } from "@/lib/discovery-prefs";
import type { SortKey, SortDir } from "./StrategyFilters";

interface CustomizeDrawerProps {
  open: boolean;
  onClose: () => void;
  draft: DiscoveryViewPreferences;
  setDraft: (next: DiscoveryViewPreferences) => void;
  persisted: DiscoveryViewPreferences;
  onSave: () => void;
  /** 297 WR-01: false drops the AUM sort option (see `StrategyTableProps.showAum`). DEFAULT true. */
  showAum?: boolean;
}

const SORT_KEY_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "sharpe", label: "Sharpe" },
  { value: "cagr", label: "CAGR" },
  { value: "cumulative_return", label: "Return" },
  { value: "max_drawdown", label: "Max Drawdown" },
  { value: "volatility", label: "Volatility" },
  { value: "aum", label: "AUM" },
  { value: "computed_at", label: "Last Synced" },
];

const SORT_DIR_OPTIONS: { value: SortDir; label: string }[] = [
  { value: "desc", label: "High to Low" },
  { value: "asc", label: "Low to High" },
];

export function CustomizeDrawer({
  open,
  onClose,
  draft,
  setDraft,
  persisted,
  onSave,
  showAum = true,
}: CustomizeDrawerProps) {
  if (!open) return null;

  const dirty =
    draft.view !== persisted.view ||
    draft.hide_examples !== persisted.hide_examples ||
    draft.sort.key !== persisted.sort.key ||
    draft.sort.dir !== persisted.sort.dir;

  return (
    <Drawer
      open
      onClose={onClose}
      title="Customize"
      description="Set your default view, sort, and visibility on this category. Saved per device."
      width="md"
      footer={
        <>
          <Button
            variant="primary"
            onClick={onSave}
            disabled={!dirty}
            className="flex-1"
            aria-label="Save view"
          >
            Save view
          </Button>
          <Button variant="ghost" onClick={() => setDraft(DEFAULTS)}>
            Reset to defaults
          </Button>
        </>
      }
    >
      <div className="space-y-6">
        {/* A phone shows the list in one form, so there is nothing to choose. */}
        <section className="max-sm:hidden">
          <h3 className="mb-3 text-small font-medium text-text-primary">
            Default view
          </h3>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setDraft({ ...draft, view: "table" })}
              className={`px-4 h-9 rounded border text-sm transition-colors ${
                draft.view === "table"
                  ? "border-accent bg-accent/10 text-accent"
                  : "border-border bg-surface text-text-secondary hover:bg-page"
              }`}
            >
              Table
            </button>
            <button
              type="button"
              onClick={() => setDraft({ ...draft, view: "grid" })}
              className={`px-4 h-9 rounded border text-sm transition-colors ${
                draft.view === "grid"
                  ? "border-accent bg-accent/10 text-accent"
                  : "border-border bg-surface text-text-secondary hover:bg-page"
              }`}
            >
              Grid
            </button>
          </div>
        </section>

        <section>
          <h3 className="mb-3 text-small font-medium text-text-primary">
            Default sort
          </h3>
          <div className="grid grid-cols-2 gap-3">
            <select
              value={draft.sort.key}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  sort: { ...draft.sort, key: e.target.value as SortKey },
                })
              }
              className="h-9 px-3 rounded border border-border bg-surface text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              aria-label="Default sort key"
            >
              {SORT_KEY_OPTIONS.filter((o) => showAum || o.value !== "aum").map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <select
              value={draft.sort.dir}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  sort: { ...draft.sort, dir: e.target.value as SortDir },
                })
              }
              className="h-9 px-3 rounded border border-border bg-surface text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              aria-label="Default sort direction"
            >
              {SORT_DIR_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </section>

        <section>
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.hide_examples}
              onChange={(e) =>
                setDraft({ ...draft, hide_examples: e.target.checked })
              }
              className="h-4 w-4 rounded border-border accent-accent focus-visible:ring-accent"
            />
            <span className="text-sm text-text-secondary">
              Hide example strategies
            </span>
          </label>
        </section>
      </div>
    </Drawer>
  );
}
