"use client";

import { useState, useCallback, useEffect, useRef, type ReactNode } from "react";
import { STRATEGY_TYPES, SUBTYPES, MARKETS, EXCHANGES } from "@/lib/constants";
import { Button } from "@/components/ui/Button";
import { Term } from "@/components/ui/Term";
import { termLabel, type TermKey } from "@/lib/glossary";
// M-0514: SortKey/SortDir/ViewMode now live in the lib-layer SoT
// `@/lib/discovery-types` so `@/lib/discovery-prefs` no longer type-imports from
// this "use client" component. Re-exported below for back-compat with existing
// importers of `@/components/strategy/StrategyFilters`.
import type { SortKey, SortDir, ViewMode } from "@/lib/discovery-types";

// --- Types ---

export type { SortKey, SortDir, ViewMode };

export interface RangeFilter {
  from: string;
  to: string;
}

export interface AdvancedFilters {
  types: string[];
  subtypes: string[];
  markets: string[];
  exchanges: string[];
  minTrackRecord: string;
  aum: RangeFilter;
  maxCapacity: RangeFilter;
  cumulativeReturn: RangeFilter;
  cagr: RangeFilter;
  maxDrawdown: RangeFilter;
  volatility: RangeFilter;
  sharpe: RangeFilter;
  sixMonth: RangeFilter;
  threeMonth: RangeFilter;
  calmar: RangeFilter;
}

export const EMPTY_ADVANCED_FILTERS: AdvancedFilters = {
  types: [],
  subtypes: [],
  markets: [],
  exchanges: [],
  minTrackRecord: "",
  aum: { from: "", to: "" },
  maxCapacity: { from: "", to: "" },
  cumulativeReturn: { from: "", to: "" },
  cagr: { from: "", to: "" },
  maxDrawdown: { from: "", to: "" },
  volatility: { from: "", to: "" },
  sharpe: { from: "", to: "" },
  sixMonth: { from: "", to: "" },
  threeMonth: { from: "", to: "" },
  calmar: { from: "", to: "" },
};

// Customize prefs source of truth is `DEFAULTS` in
// `src/lib/discovery-prefs.ts`, persisted per-allocator via
// `useDiscoveryPrefs(uid, slug)`. Default `hide_examples: true` so a
// fresh allocator doesn't land on example strategies.

// --- Props ---

interface StrategyFiltersProps {
  search: string;
  onSearchChange: (search: string) => void;
  showExamples: boolean;
  onToggleExamples: () => void;
  sortKey: SortKey;
  onSortKeyChange: (key: SortKey) => void;
  sortDir: SortDir;
  onSortDirChange: (dir: SortDir) => void;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  advancedFilters: AdvancedFilters;
  onAdvancedFiltersChange: (filters: AdvancedFilters) => void;
  /**
   * Optional slot between the search input and the Hide-examples checkbox.
   * StrategyTable injects WatchlistTabs when a userId is present;
   * non-discovery callers (e.g. /browse) leave it undefined.
   */
  leadingSlot?: ReactNode;
  /**
   * When provided, renders the SettingsCogButton at the right end of the
   * row to open the parent's CustomizeDrawer. Undefined hides the button
   * (e.g. /browse callers without a userId).
   */
  onOpenCustomize?: () => void;
  /**
   * Phase 149 / NAV-01 — renders the table/grid toggle group. DEFAULT `true`,
   * so every existing caller (/discovery/[slug], /browse/[slug]) is unchanged.
   * `false` ONLY on the owner-scoped /my-strategies surface, where grid view is
   * deliberately unreachable: a grid card links to
   * `${basePath}/${categorySlug}/${id}`, which resolves through
   * withPublishedOnly → notFound() for an own unpublished row — a dead end and
   * an existence oracle. Founder ruling 2026-08-05 keeps grid discovery-only.
   */
  showViewToggle?: boolean;
  /**
   * 170.7 / WR-02 — renders the "Sort by" and "Sort direction" selects. DEFAULT
   * `true`, so /discovery/[slug] and /browse/[slug] are byte-identical. `false`
   * on a mount whose table is seeded with an `initialSort` (the manager's
   * newest-first /strategies): the selects can only name a `SortKey`, which has
   * no Created option, so they would read "Sharpe" over a Created-sorted table,
   * picking Sharpe would fire no change event, and the direction select would
   * flip the Created sort under a Sharpe label. The column headers sort
   * (Created included) and are the one sort control there.
   */
  showSort?: boolean;
  /**
   * Phase 285.1 D-05: false drops the `aum` sort option and the `AUM ($)` range input. See
   * `StrategyTableProps.showAum`. DEFAULT true. The stored `advancedFilters.aum` is left as it is
   * (empty: /browse cannot set it).
   */
  showAum?: boolean;
}

// --- Sort options ---

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "computed_at", label: "Last Date" },
  { value: "cumulative_return", label: "Return" },
  { value: "cagr", label: "CAGR" },
  { value: "sharpe", label: "Sharpe" },
  { value: "max_drawdown", label: "Max DD" },
  { value: "volatility", label: "Volatility" },
  { value: "aum", label: "AUM" },
];

const SORT_DIR_OPTIONS: { value: SortDir; label: string }[] = [
  { value: "desc", label: "High to low" },
  { value: "asc", label: "Low to high" },
];

// --- Helpers ---

function hasActiveAdvancedFilters(f: AdvancedFilters): boolean {
  if (f.types.length > 0) return true;
  if (f.subtypes.length > 0) return true;
  if (f.markets.length > 0) return true;
  if (f.exchanges.length > 0) return true;
  if (f.minTrackRecord !== "") return true;
  const ranges: RangeFilter[] = [
    f.aum, f.maxCapacity, f.cumulativeReturn, f.cagr,
    f.maxDrawdown, f.volatility, f.sharpe, f.sixMonth,
    f.threeMonth, f.calmar,
  ];
  return ranges.some((r) => r.from !== "" || r.to !== "");
}

function countActiveFilters(f: AdvancedFilters): number {
  let count = f.types.length + f.subtypes.length + f.markets.length + f.exchanges.length;
  if (f.minTrackRecord !== "") count++;
  const ranges: RangeFilter[] = [
    f.aum, f.maxCapacity, f.cumulativeReturn, f.cagr,
    f.maxDrawdown, f.volatility, f.sharpe, f.sixMonth,
    f.threeMonth, f.calmar,
  ];
  count += ranges.filter((r) => r.from !== "" || r.to !== "").length;
  return count;
}

// --- Checkbox group ---

function CheckboxGroup({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: readonly string[];
  selected: string[];
  onChange: (selected: string[]) => void;
}) {
  return (
    <div>
      <p className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-2">
        {label}
      </p>
      <div className="flex flex-wrap gap-2">
        {options.map((opt) => {
          const checked = selected.includes(opt);
          return (
            <label
              key={opt}
              className={`flex items-center gap-1.5 text-sm cursor-pointer rounded-md border px-2.5 py-1.5 transition-colors ${
                checked
                  ? "border-accent bg-accent/10 text-accent"
                  : "border-border bg-surface text-text-secondary hover:border-border-focus"
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => {
                  if (checked) {
                    onChange(selected.filter((s) => s !== opt));
                  } else {
                    onChange([...selected, opt]);
                  }
                }}
                className="sr-only"
              />
              {opt}
            </label>
          );
        })}
      </div>
    </div>
  );
}

// --- Range input pair ---

function RangeInput({
  label,
  term,
  range,
  onChange,
}: {
  label: string;
  /**
   * The registry key the label names (D-02). Only the term's own words are wrapped in a `Term`;
   * the unit that follows ("CAGR %") stays plain text.
   */
  term?: TermKey;
  range: RangeFilter;
  onChange: (range: RangeFilter) => void;
}) {
  const own = term ? termLabel(term) : "";
  return (
    <div className="flex items-center gap-2">
      <span className="text-sm text-text-secondary w-28 shrink-0">
        {term ? (
          label.startsWith(own) ? (
            <>
              <Term k={term}>{own}</Term>
              {label.slice(own.length)}
            </>
          ) : (
            <Term k={term}>{label}</Term>
          )
        ) : (
          label
        )}
      </span>
      <input
        type="number"
        placeholder="From"
        value={range.from}
        onChange={(e) => onChange({ ...range, from: e.target.value })}
        className="w-24 rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-text-primary placeholder:text-text-muted"
      />
      <span className="text-text-muted text-xs">to</span>
      <input
        type="number"
        placeholder="To"
        value={range.to}
        onChange={(e) => onChange({ ...range, to: e.target.value })}
        className="w-24 rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-text-primary placeholder:text-text-muted"
      />
    </div>
  );
}

// --- Icons ---

function TableIcon({ active }: { active: boolean }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      className={active ? "text-accent" : "text-text-muted"}
    >
      <rect x="1" y="1" width="16" height="16" rx="2" stroke="currentColor" strokeWidth="1.5" />
      <line x1="1" y1="7" x2="17" y2="7" stroke="currentColor" strokeWidth="1.5" />
      <line x1="1" y1="12" x2="17" y2="12" stroke="currentColor" strokeWidth="1.5" />
      <line x1="7" y1="1" x2="7" y2="17" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function GridIcon({ active }: { active: boolean }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      className={active ? "text-accent" : "text-text-muted"}
    >
      <rect x="1" y="1" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <rect x="10" y="1" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <rect x="1" y="10" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <rect x="10" y="10" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

// --- Main component ---

export function StrategyFilters({
  search,
  onSearchChange,
  showExamples,
  onToggleExamples,
  sortKey,
  onSortKeyChange,
  sortDir,
  onSortDirChange,
  viewMode,
  onViewModeChange,
  advancedFilters,
  onAdvancedFiltersChange,
  leadingSlot,
  onOpenCustomize,
  showViewToggle = true,
  showSort = true,
  showAum = true,
}: StrategyFiltersProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [draft, setDraft] = useState<AdvancedFilters>(advancedFilters);

  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  const openFilters = useCallback(() => {
    // The shared Button takes no ref, so remember the opener the way
    // CustomizeDrawer does and hand focus back to it on close (D-12).
    previouslyFocusedRef.current =
      (document.activeElement as HTMLElement | null) ?? null;
    setDraft(advancedFilters);
    setFiltersOpen(true);
  }, [advancedFilters]);

  const closeFilters = useCallback(() => {
    setFiltersOpen(false);
    const prev = previouslyFocusedRef.current;
    if (prev?.isConnected) prev.focus?.();
  }, []);

  // Escape closes the panel and discards the unapplied draft (D-12, Phase 201).
  // Same idiom as CustomizeDrawer (F9 M-0061): skip an Escape a nested control
  // already handled, claim the ones we act on so one keypress closes one layer.
  useEffect(() => {
    if (!filtersOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (e.defaultPrevented) return;
      e.preventDefault();
      closeFilters();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [filtersOpen, closeFilters]);

  const applyFilters = useCallback(() => {
    onAdvancedFiltersChange(draft);
    setFiltersOpen(false);
  }, [draft, onAdvancedFiltersChange]);

  const clearAll = useCallback(() => {
    onAdvancedFiltersChange(EMPTY_ADVANCED_FILTERS);
    onSearchChange("");
    setFiltersOpen(false);
  }, [onAdvancedFiltersChange, onSearchChange]);

  const activeCount = countActiveFilters(advancedFilters);
  const hasAdvanced = hasActiveAdvancedFilters(advancedFilters);

  return (
    <>
      <div className="sticky top-12 md:top-0 z-10 flex flex-wrap items-center gap-3 bg-page pb-4">
        {/* Search */}
        <input
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search strategies..."
          aria-label="Search strategies"
          className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted w-64"
        />

        {/* All Filters button */}
        <Button
          variant="secondary"
          size="sm"
          onClick={openFilters}
          className="relative"
        >
          All Filters
          {activeCount > 0 && (
            <span className="ml-1.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-accent text-white text-fixed-11 font-semibold">
              {activeCount}
            </span>
          )}
        </Button>

        {leadingSlot}

        {/* Hide examples toggle */}
        <label className="flex items-center gap-2 text-sm text-text-secondary cursor-pointer">
          <input
            type="checkbox"
            checked={!showExamples}
            onChange={onToggleExamples}
            className="rounded accent-accent"
          />
          Hide examples
        </label>

        {/* Sort by */}
        {showSort && (
          <div className="flex items-center gap-1.5 ml-auto">
            <span className="text-xs text-text-muted">Sort:</span>
            <select
              value={sortKey}
              onChange={(e) => onSortKeyChange(e.target.value as SortKey)}
              aria-label="Sort by"
              className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-text-primary"
            >
              {SORT_OPTIONS.filter((o) => showAum || o.value !== "aum").map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <select
              value={sortDir}
              onChange={(e) => onSortDirChange(e.target.value as SortDir)}
              aria-label="Sort direction"
              className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-text-primary"
            >
              {SORT_DIR_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {onOpenCustomize && (
          <button
            type="button"
            onClick={onOpenCustomize}
            aria-label="Customize discovery view"
            aria-haspopup="dialog"
            className="h-9 w-9 inline-flex items-center justify-center rounded-md border border-border bg-surface text-text-secondary hover:bg-page hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <SettingsCogIcon />
          </button>
        )}

        {/* View toggle — suppressed wholesale (not disabled) when the caller
            has no reachable grid view; a disabled control would advertise a
            destination that 404s. */}
        {showViewToggle && (
          <div className="flex items-center gap-1 border border-border rounded-lg p-0.5">
            <button
              onClick={() => onViewModeChange("table")}
              className={`p-1.5 rounded transition-colors ${viewMode === "table" ? "bg-accent/10" : "hover:bg-page"}`}
              aria-label="Table view"
              aria-pressed={viewMode === "table"}
            >
              <TableIcon active={viewMode === "table"} />
            </button>
            <button
              onClick={() => onViewModeChange("grid")}
              className={`p-1.5 rounded transition-colors ${viewMode === "grid" ? "bg-accent/10" : "hover:bg-page"}`}
              aria-label="Grid view"
              aria-pressed={viewMode === "grid"}
            >
              <GridIcon active={viewMode === "grid"} />
            </button>
          </div>
        )}

        {/* Clear link */}
        {(search || hasAdvanced) && (
          <button
            onClick={clearAll}
            className="text-sm text-accent hover:text-accent-hover"
          >
            Clear filters
          </button>
        )}
      </div>

      {/* All Filters slide-out panel */}
      {filtersOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          {/* Backdrop */}
          <div
            data-testid="filters-backdrop"
            className="absolute inset-0 bg-black/40"
            onClick={closeFilters}
          />
          {/* Panel */}
          <div className="relative z-10 w-full max-w-md bg-surface border-l border-border shadow-elevated overflow-y-auto">
            <div className="sticky top-0 bg-surface border-b border-border px-6 py-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-text-primary">All Filters</h2>
              <button
                onClick={closeFilters}
                className="text-text-muted hover:text-text-primary transition-colors"
                aria-label="Close"
              >
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                  <path
                    d="M15 5L5 15M5 5l10 10"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>

            <div className="p-6 space-y-6">
              {/* Types */}
              <CheckboxGroup
                label="Types"
                options={STRATEGY_TYPES}
                selected={draft.types}
                onChange={(types) => setDraft({ ...draft, types })}
              />

              {/* Subtypes */}
              <CheckboxGroup
                label="Subtypes"
                options={SUBTYPES}
                selected={draft.subtypes}
                onChange={(subtypes) => setDraft({ ...draft, subtypes })}
              />

              {/* Markets */}
              <CheckboxGroup
                label="Markets"
                options={MARKETS}
                selected={draft.markets}
                onChange={(markets) => setDraft({ ...draft, markets })}
              />

              {/* Exchanges */}
              <CheckboxGroup
                label="Exchanges"
                options={EXCHANGES}
                selected={draft.exchanges}
                onChange={(exchanges) => setDraft({ ...draft, exchanges })}
              />

              {/* Track Record */}
              <div>
                <p className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-2">
                  Min Track Record
                </p>
                <select
                  aria-label="Minimum track record"
                  value={draft.minTrackRecord}
                  onChange={(e) => setDraft({ ...draft, minTrackRecord: e.target.value })}
                  className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary w-full"
                >
                  <option value="">Any</option>
                  <option value="30">1 month+</option>
                  <option value="90">3 months+</option>
                  <option value="180">6 months+</option>
                  <option value="365">1 year+</option>
                  <option value="730">2 years+</option>
                </select>
              </div>

              {/* Capital Metrics */}
              <div>
                <p className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-3">
                  Capital Metrics
                </p>
                <div className="space-y-2.5">
                  {showAum && (
                    <RangeInput
                      label="AUM ($)"
                      range={draft.aum}
                      onChange={(aum) => setDraft({ ...draft, aum })}
                    />
                  )}
                  <RangeInput
                    label="Max Capacity ($)"
                    range={draft.maxCapacity}
                    onChange={(maxCapacity) => setDraft({ ...draft, maxCapacity })}
                  />
                </div>
              </div>

              {/* Performance Metrics */}
              <div>
                <p className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-3">
                  Performance Metrics
                </p>
                <div className="space-y-2.5">
                  <RangeInput
                    label="Return %"
                    range={draft.cumulativeReturn}
                    onChange={(cumulativeReturn) => setDraft({ ...draft, cumulativeReturn })}
                  />
                  <RangeInput
                    label="CAGR %"
                    term="cagr"
                    range={draft.cagr}
                    onChange={(cagr) => setDraft({ ...draft, cagr })}
                  />
                  <RangeInput
                    label="Max DD %"
                    term="max_drawdown"
                    range={draft.maxDrawdown}
                    onChange={(maxDrawdown) => setDraft({ ...draft, maxDrawdown })}
                  />
                  <RangeInput
                    label="Volatility %"
                    term="volatility"
                    range={draft.volatility}
                    onChange={(volatility) => setDraft({ ...draft, volatility })}
                  />
                  <RangeInput
                    label="Sharpe"
                    term="sharpe"
                    range={draft.sharpe}
                    onChange={(sharpe) => setDraft({ ...draft, sharpe })}
                  />
                  <RangeInput
                    label="6M %"
                    range={draft.sixMonth}
                    onChange={(sixMonth) => setDraft({ ...draft, sixMonth })}
                  />
                  <RangeInput
                    label="3M %"
                    range={draft.threeMonth}
                    onChange={(threeMonth) => setDraft({ ...draft, threeMonth })}
                  />
                  <RangeInput
                    label="Calmar"
                    term="calmar"
                    range={draft.calmar}
                    onChange={(calmar) => setDraft({ ...draft, calmar })}
                  />
                </div>
              </div>
            </div>

            {/* Apply button */}
            <div className="sticky bottom-0 bg-surface border-t border-border px-6 py-4 flex items-center gap-3">
              <Button variant="primary" onClick={applyFilters} className="flex-1">
                Apply filters
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setDraft(EMPTY_ADVANCED_FILTERS);
                }}
              >
                Reset
              </Button>
            </div>
          </div>
        </div>
      )}

    </>
  );
}

// Inline 16×16 SVG (no icon library — matches the inline view-toggle
// icons already in this file).

function SettingsCogIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M8 5.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M13.4 9a5.4 5.4 0 00-.04-2l1.34-1.05-1.5-2.6-1.6.55a5.4 5.4 0 00-1.74-1l-.24-1.7h-3l-.24 1.7a5.4 5.4 0 00-1.74 1l-1.6-.55-1.5 2.6L2.64 7a5.4 5.4 0 00-.04 2 5.4 5.4 0 00.04 2L1.3 12.05l1.5 2.6 1.6-.55a5.4 5.4 0 001.74 1l.24 1.7h3l.24-1.7a5.4 5.4 0 001.74-1l1.6.55 1.5-2.6L13.36 11a5.4 5.4 0 00.04-2z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}
