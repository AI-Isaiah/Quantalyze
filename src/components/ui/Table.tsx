/**
 * Table — the semantic, a11y-correct table base (Phase 50 / UI-02 / STATE-03).
 *
 * A small set of composable parts that render a REAL semantic
 * `<table>`/`<thead>`/`<tbody>`/`<tr>`/`<th scope>`/`<td>` (never divs with ARIA
 * roles). It is the inner table the StrategyTable reshape and the 52/53 replicas
 * build on; it does NOT replace the existing `ResponsiveTable` scroll/landmark
 * wrapper (that stays the `role="region"` horizontal-scroll affordance with its
 * unique `aria-label`). Table here owns the table semantics.
 *
 * Accessible name (50-UI-SPEC §Table base): pass `aria-label` (or
 * `aria-labelledby`, or render a `<caption>` child). A page with more than one
 * table MUST give each a DISTINCT name so axe `landmark-unique` and the SR
 * landmark rotor stay clean — this primitive hard-codes NO default name, so it
 * cannot manufacture a collision (the caller is responsible for a distinct name,
 * exactly as `ResponsiveTable` requires for its region label).
 *
 * Type/visual (DESIGN.md table pattern): header labels in the data-annotation voice,
 * `TABLE_HEADER_LABEL`, the one StrategyTable uses; header row bottom-border; hairline-separated rows with `hover:bg-page/50`. Numeric
 * cells keep `font-metric tabular-nums` (load-bearing for column alignment under
 * fluid type) via the `numeric` prop on `TableCell`.
 *
 * Security (T-50-04): every cell/header value renders as React-escaped children.
 * No `dangerouslySetInnerHTML`, no `innerHTML` sink, no `@radix-ui` import.
 */

import { FOCUS_RING_INSET } from "@/lib/design-tokens/focus";
import { eyebrowClassName } from "./Eyebrow";
import { cn } from "@/lib/utils";

/** The one table-header label. For bespoke tables that cannot use `TableHeaderCell`. */
export const TABLE_HEADER_LABEL = eyebrowClassName("tight");

/**
 * The semantic `<table>`. Name it via `aria-label`/`aria-labelledby` or a
 * `<caption>` child (visually-hidden is fine). Spreads native `<table>` attrs.
 */
export function Table({
  className,
  ...props
}: React.TableHTMLAttributes<HTMLTableElement>) {
  return (
    <table
      className={cn("w-full border-collapse text-body", className)}
      {...props}
    />
  );
}

/** `<thead>`. */
export function TableHead({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead className={cn("border-b border-border", className)} {...props} />
  );
}

/** `<tbody>`. */
export function TableBody(
  props: React.HTMLAttributes<HTMLTableSectionElement>,
) {
  return <tbody {...props} />;
}

/** `<tr>` with a hairline separator and the DESIGN.md row hover. */
export function TableRow({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      className={cn(
        "border-b border-border last:border-b-0 hover:bg-page/50",
        className,
      )}
      {...props}
    />
  );
}

type SortState = "asc" | "desc" | "none";

const ARIA_SORT = {
  asc: "ascending",
  desc: "descending",
  none: "none",
} as const;

/**
 * `<th>` with a `scope` (defaults to `"col"`; `"row"` for a first-column header).
 * `numeric` right-aligns it over its figures. `onSort` makes the label a button, so
 * the column sorts from the keyboard; `sort` is that column's current state.
 */
export function TableHeaderCell({
  scope = "col",
  numeric = false,
  sort = "none",
  onSort,
  className,
  children,
  ...props
}: React.ThHTMLAttributes<HTMLTableCellElement> & {
  scope?: "col" | "row";
  numeric?: boolean;
  sort?: SortState;
  onSort?: () => void;
}) {
  return (
    <th
      scope={scope}
      aria-sort={onSort ? ARIA_SORT[sort] : undefined}
      className={cn(
        "px-4 py-3 align-middle font-normal",
        TABLE_HEADER_LABEL,
        numeric ? "text-right" : "text-left",
        className,
      )}
      {...props}
    >
      {onSort ? (
        <button
          type="button"
          onClick={onSort}
          className={cn(
            "-mx-1 inline-flex items-center gap-1 rounded-sm px-1 uppercase transition-colors hover:text-text-primary",
            FOCUS_RING_INSET,
            sort !== "none" && "text-text-primary",
          )}
        >
          {children}
          {sort !== "none" && (
            <span aria-hidden="true">{sort === "asc" ? "↑" : "↓"}</span>
          )}
        </button>
      ) : (
        children
      )}
    </th>
  );
}

/**
 * `<td>`. `numeric` keeps the Geist-mono `font-metric tabular-nums` treatment
 * (right-aligned) the data columns rely on for column alignment.
 */
export function TableCell({
  numeric = false,
  className,
  ...props
}: React.TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) {
  return (
    <td
      className={cn(
        "px-4 py-3 align-middle text-text-primary",
        numeric && "text-right font-metric tabular-nums",
        className,
      )}
      {...props}
    />
  );
}
