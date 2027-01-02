"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";

import { diffDays, isoDayFromDate, localMidnight, parseIsoDay } from "@/lib/dateday";
import { formatDay, formatMonth } from "@/lib/utils";

// ---------------------------------------------------------------------------
// PR3 (HANDOFF G6) — CustomRangePicker dual-month + presets rail
//
// Pixel-faithful port of the prototype range-picker.jsx (Allocator Dashboard
// Standalone). The component still satisfies the f7 contract so existing
// EquityChart callers don't change:
//   - bound by `min` (a historical date) and `max` (= today). H-1227: both
//     EquityChart render sites keep min <= max. The in-component picker sits
//     behind `if (!projection) return` (composite.length > 0, so min is a real
//     past date); the widget-level picker (EquityChartWidgetInner) is NOT behind
//     that guard, so its `min` empty fallback is localMidnightToday() (== max)
//     rather than a wall-clock now (> max). Either way the min>max degenerate
//     clamp — dead popover, every cell disabled, Apply stuck — is unreachable.
//   - bubbles `{ start, end }` ISO strings to the parent's `onApply`
//   - dismisses on Escape, outside click, or Cancel
//   - Apply disabled when start > end (mirrored by clamping inside the grid
//     so the user can't pick start > end via day clicks; the manual date
//     inputs still allow it and the Apply guard catches it)
//
// Layout (matches truth screenshot + prototype range-picker.jsx:103-208):
//   [ presets rail  | calendar area               ]
//   [ Last 7 / 14… | input row                    ]
//   [ Last 30 / 60 | [Start] → [End] · {N} days   ]
//   [ Last 90 days | ┌────── two month grids ────┐|
//   [ ─────────    | │ Apr 2026  │  May 2026   │ |
//   [ MTD / YTD    | └───────────────────────────┘ |
//   [ Max (180d)  | footer: range label + Apply  ]
//
// Below 640px it is a sheet at the bottom of the screen: presets wrap in rows,
// the two date fields and the footer stack, and one month shows (with both month
// buttons), so nothing sits outside the screen where touch cannot reach it.
//
// Outside-click + Esc dismissal (standard drawer/popover pattern).
// ---------------------------------------------------------------------------

type Props = {
  isOpen: boolean;
  onClose: () => void;
  onApply: (range: { start: string; end: string }) => void;
  min: Date;
  max: Date;
  initialRange?: { start: string; end: string } | null;
};

// B12: the local-midnight Date ↔ canonical "YYYY-MM-DD" convention lives in the
// shared `dateday` module so this picker and EquityChart can never disagree on
// it (the H-1224 off-by-one came from two files diverging). `toISODate` reads a
// local-time Date's fields; `parseISODate` rejects rollover-prone garbage
// (2024-13-01, 2024-02-31 — H-1231) via dateday's strict `parseIsoDay`, then
// rebuilds the local-midnight Date the grid compares against.
function toISODate(d: Date): string {
  return isoDayFromDate(d);
}

function parseISODate(s: string): Date | null {
  const day = parseIsoDay(s);
  return day ? localMidnight(day) : null;
}

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function addMonths(d: Date, n: number): Date {
  const x = new Date(d);
  x.setMonth(x.getMonth() + n);
  return x;
}

function sameDay(a: Date | null, b: Date | null): boolean {
  if (!a || !b) return false;
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function clampDate(d: Date, min: Date, max: Date): Date {
  if (d < min) return min;
  if (d > max) return max;
  return d;
}

export function CustomRangePicker({
  isOpen,
  onClose,
  onApply,
  min,
  max,
  initialRange,
}: Props) {
  // Local state — start + end as Date objects so the calendar grid can
  // compare them by day. Inputs serialize to ISO via toISODate.
  const [start, setStart] = useState<Date>(() => {
    if (initialRange?.start) {
      const d = parseISODate(initialRange.start);
      if (d) return clampDate(d, min, max);
    }
    return min;
  });
  const [end, setEnd] = useState<Date>(() => {
    if (initialRange?.end) {
      const d = parseISODate(initialRange.end);
      if (d) return clampDate(d, min, max);
    }
    return max;
  });
  const [hover, setHover] = useState<Date | null>(null);
  const [pickMode, setPickMode] = useState<"start" | "end">("start");

  // Left month displayed; right month is left+1. Default to the start's
  // month so the user opens the popover and immediately sees the start
  // date in context.
  const [viewMonth, setViewMonth] = useState<Date>(() => startOfMonth(start));

  // M-1104: when a manually-typed date falls outside [min, max], clampDate
  // silently rewrites it. Mirror that adjustment into an aria-live region so
  // the change is announced to assistive tech instead of happening invisibly
  // (a visible affordance would alter the pixel-faithful design — that is a
  // design-review follow-up; this surfaces the silent modification without
  // touching the visual layout). Scope is TYPED dates only: the preset buttons
  // (Last N / MTD / YTD / Max) also clamp start to min, but that is the
  // preset's defined "capped at available history" semantics — not a surprising
  // rewrite — so it is intentionally not announced. Re-typing the exact same
  // out-of-range value is a no-op (identical notice → React bails the update).
  const [clampNotice, setClampNotice] = useState<string>("");

  const ref = useRef<HTMLDivElement>(null);
  // M-0068: the document listeners attach SYNCHRONOUSLY on open (not inside a
  // setTimeout), so there is no window in which a mousedown is silently dropped
  // because the listener isn't registered yet, and Escape is responsive from
  // the first frame. The one-tick `armed` ref only gates the OUTSIDE-CLICK
  // branch — that defers it just past the click that opened the popover so the
  // opening click can't immediately close it (the behavior the old setTimeout
  // protected), without also deadening Escape during that tick.
  const armed = useRef(false);

  // Outside-click + Esc dismissal.
  useEffect(() => {
    if (!isOpen) return;
    armed.current = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onClick = (e: MouseEvent) => {
      if (!armed.current) return;
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    const t = setTimeout(() => {
      armed.current = true;
    }, 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [isOpen, onClose]);

  // M-1106 + M-1103: pickDay is memoized so it stays referentially stable
  // across hover/re-render cycles — that is what lets React.memo(DayCell)
  // collapse the 84-cell hover storm (the cell only re-renders when its own
  // visual props change). Defined ABOVE the `if (!isOpen)` early return because
  // useCallback is a hook and must run unconditionally every render.
  const pickDay = useCallback(
    (d: Date) => {
      if (d < min || d > max) {
        // The day cells disable out-of-range clicks at the button level and the
        // onClick re-guards with `!disabled`, so reaching pickDay with an
        // out-of-range date means an upstream guard was dropped by a refactor.
        // Surface it loudly (Rule 12) instead of swallowing the invariant.
        console.warn(
          "[CustomRangePicker] pickDay received an out-of-range date — the disabled-cell guard upstream failed",
          { date: toISODate(d), min: toISODate(min), max: toISODate(max) },
        );
        return;
      }
      if (pickMode === "start") {
        setStart(d);
        setEnd(d);
        setPickMode("end");
      } else {
        // Completing the range. If the end pick lands before the current start,
        // swap them so the result is a forward range rather than collapsing to
        // a degenerate single day.
        if (d < start) {
          setStart(d);
          setEnd(start);
        } else {
          setEnd(d);
        }
        setPickMode("start");
      }
    },
    [min, max, pickMode, start],
  );

  if (!isOpen) return null;

  const minIso = toISODate(min);
  const maxIso = toISODate(max);
  const startIso = toISODate(start);
  const endIso = toISODate(end);
  const invalid = start > end;
  // NEW-C23-02: inclusive calendar-day count via dateday's `diffDays` (a
  // time-of-day-immune, TZ-agnostic UTC-midnight diff) instead of raw
  // millisecond arithmetic that mixed a local-midnight start with a
  // wall-clock-now end. `+ 1` makes the count inclusive; clamp at 1 so a
  // collapsed/degenerate range still reads "1 day".
  const dayCount = Math.max(1, diffDays(isoDayFromDate(start), isoDayFromDate(end)) + 1);
  const rangeLabel = `${formatDay(startIso)} – ${formatDay(endIso)}`;

  // Day cells for both months; computed via useMemo because the cell
  // arrays only need to recompute when the visible month changes.
  // No-op for hover/pick state.
  const leftMonth = startOfMonth(viewMonth);
  const rightMonth = addMonths(leftMonth, 1);

  function applyPreset(days: number) {
    const e = max;
    const s = new Date(e);
    s.setDate(s.getDate() - (days - 1));
    const sClamped = clampDate(s, min, max);
    setStart(sClamped);
    setEnd(e);
    setViewMonth(startOfMonth(sClamped));
    setPickMode("start");
  }

  function applyMTD() {
    const s = new Date(max.getFullYear(), max.getMonth(), 1);
    const sClamped = clampDate(s, min, max);
    setStart(sClamped);
    setEnd(max);
    setViewMonth(startOfMonth(sClamped));
    setPickMode("start");
  }

  function applyYTD() {
    const s = new Date(max.getFullYear(), 0, 1);
    const sClamped = clampDate(s, min, max);
    setStart(sClamped);
    setEnd(max);
    setViewMonth(startOfMonth(sClamped));
    setPickMode("start");
  }

  function applyMax() {
    setStart(min);
    setEnd(max);
    setViewMonth(startOfMonth(min));
    setPickMode("start");
  }

  function apply() {
    if (invalid) {
      // M-1101: the Apply button is disabled while the range is invalid, so a
      // call reaching here means a future caller bypassed the disabled gate
      // (e.g. a re-bound Enter-key submit). Fail loudly (Rule 12) rather than a
      // silent no-op that hides the invariant violation.
      console.warn(
        "[CustomRangePicker] apply() called with an invalid range (start > end) — the Apply button should be disabled",
        { start: startIso, end: endIso },
      );
      return;
    }
    onApply({ start: startIso, end: endIso });
  }

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Custom date range"
      className="fixed inset-x-2 bottom-2 z-50 flex flex-col sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-[calc(100%+6px)] sm:max-w-[calc(100vw-16px)] sm:flex-row sm:flex-wrap"
      style={{
        background: "var(--color-surface)",
        border: "1px solid var(--color-border)",
        borderRadius: 8,
        boxShadow: "0 12px 32px rgba(15, 23, 42, 0.12), 0 2px 6px rgba(15, 23, 42, 0.06)",
        // M-1102: bound the popover to the viewport and let it scroll/wrap
        // rather than being clipped off-screen with no way to reach it. At the
        // dashboard's normal widths there is room for the ~650px layout, so
        // these caps never engage and the design is pixel-identical; they only
        // degrade gracefully (presets rail + calendar wrap, internal scroll)
        // on narrow/half-screen viewports. (Anchor-aware repositioning — e.g.
        // flipping right→left when the anchor sits near the left edge — needs
        // measurement against the design contract and is a design-review item.)
        maxHeight: "calc(100dvh - 16px)",
        overflowX: "hidden",
        overflowY: "auto",
        fontFamily: "var(--font-sans)",
      }}
    >
      {/* M-1104: visually-hidden live region announces silent clamp
          adjustments to assistive tech without altering the visual design. */}
      <div
        aria-live="polite"
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: "hidden",
          clip: "rect(0 0 0 0)",
          whiteSpace: "nowrap",
          border: 0,
        }}
      >
        {clampNotice}
      </div>
      {/* Presets rail */}
      <div className="flex shrink-0 flex-wrap gap-0.5 border-b border-border p-2 sm:w-[130px] sm:flex-col sm:flex-nowrap sm:border-b-0 sm:border-r sm:px-0 sm:py-3">
        <PresetRow label="Last 7 days" onClick={() => applyPreset(7)} />
        <PresetRow label="Last 14 days" onClick={() => applyPreset(14)} />
        <PresetRow label="Last 30 days" onClick={() => applyPreset(30)} />
        <PresetRow label="Last 60 days" onClick={() => applyPreset(60)} />
        <PresetRow label="Last 90 days" onClick={() => applyPreset(90)} />
        <div
          aria-hidden
          className="hidden sm:block"
          style={{
            height: 1,
            background: "var(--color-border)",
            margin: "6px 12px",
          }}
        />
        <PresetRow label="Month to date" onClick={applyMTD} />
        <PresetRow label="Year to date" onClick={applyYTD} />
        <PresetRow label="Max" onClick={applyMax} />
      </div>

      {/* Calendar + input area */}
      <div className="flex flex-col gap-3 p-3.5 sm:min-w-[520px]">
        {/* Input row — Phase 09.1 UI-FLAG-03: align-items: flex-end so the
            arrow + day-count text naturally sit at the baseline of the
            input, replacing magic-number `paddingTop: 14` overrides that
            broke at >110% zoom (the inputs grew taller while 14px stayed
            fixed). DateInput is a flex-column label/input pair; flex-end
            on this row aligns the bottom of the input with the bottom of
            the sibling text elements. */}
        <div className="flex flex-col gap-[var(--space-grid-gap)] sm:flex-row sm:items-end">
          <DateInput
            label="Start"
            value={startIso}
            min={minIso}
            max={endIso}
            onChange={(v) => {
              const d = parseISODate(v);
              if (d) {
                const c = clampDate(d, min, max);
                // F-11 / D-11: the announced days go through formatDay on the
                // same ISO string the input holds (UTC read), so the day heard
                // is the day shown. The input values themselves stay ISO.
                setClampNotice(
                  sameDay(c, d)
                    ? ""
                    : `Start date ${formatDay(toISODate(d))} is outside the allowed range; adjusted to ${formatDay(toISODate(c))}.`,
                );
                setStart(c);
                setViewMonth(startOfMonth(c));
              }
            }}
          />
          <div
            aria-hidden
            className="hidden sm:block"
            style={{ color: "var(--color-text-muted)", paddingBottom: 6 }}
          >
            →
          </div>
          <DateInput
            label="End"
            value={endIso}
            min={startIso}
            max={maxIso}
            onChange={(v) => {
              const d = parseISODate(v);
              if (d) {
                const c = clampDate(d, min, max);
                setClampNotice(
                  sameDay(c, d)
                    ? ""
                    : `End date ${formatDay(toISODate(d))} is outside the allowed range; adjusted to ${formatDay(toISODate(c))}.`,
                );
                setEnd(c);
              }
            }}
          />
          <div
            style={{
              marginLeft: "auto",
              paddingBottom: 6,
              fontFamily: "var(--font-mono)",
              fontSize: 11,
              color: "var(--color-text-muted)",
            }}
          >
            {dayCount} {dayCount === 1 ? "day" : "days"}
          </div>
        </div>

        {/* Two-month calendar; the second month is hidden below 640px, where the
            first one carries the "Next month" button. */}
        <div className="flex gap-5">
          <MonthGrid
            month={leftMonth}
            start={start}
            end={end}
            hover={hover}
            earliest={min}
            latest={max}
            onHover={setHover}
            onPick={pickDay}
            onPrev={() => setViewMonth(addMonths(viewMonth, -1))}
            onNext={() => setViewMonth(addMonths(viewMonth, 1))}
            showPrev
            showNext
            nextClassName="sm:invisible"
          />
          <MonthGrid
            className="hidden sm:block"
            month={rightMonth}
            start={start}
            end={end}
            hover={hover}
            earliest={min}
            latest={max}
            onHover={setHover}
            onPick={pickDay}
            onPrev={null}
            onNext={() => setViewMonth(addMonths(viewMonth, 1))}
            showPrev={false}
            showNext
          />
        </div>

        {/* footer */}
        <div className="mt-0.5 flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            style={{
              fontSize: 11,
              color: "var(--color-text-muted)",
              fontFamily: "var(--font-mono)",
            }}
          >
            {rangeLabel}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] flex-1 px-3 py-1.5 sm:min-h-0 sm:flex-none"
              style={{
                fontSize: 12,
                fontWeight: 500,
                background: "transparent",
                color: "var(--color-text-secondary)",
                border: "1px solid var(--color-border)",
                borderRadius: 6,
                cursor: "pointer",
                fontFamily: "var(--font-sans)",
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={apply}
              disabled={invalid}
              aria-disabled={invalid}
              className="min-h-[44px] flex-1 px-3.5 py-1.5 sm:min-h-0 sm:flex-none"
              style={{
                fontSize: 12,
                fontWeight: 500,
                background: invalid ? "transparent" : "var(--color-accent)",
                color: invalid ? "var(--color-text-muted)" : "#fff",
                border: `1px solid ${invalid ? "var(--color-border)" : "var(--color-accent)"}`,
                borderRadius: 6,
                cursor: invalid ? "not-allowed" : "pointer",
                fontFamily: "var(--font-sans)",
              }}
            >
              Apply
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────── primitives

function PresetRow({ label, onClick }: { label: string; onClick: () => void }) {
  const [hover, setHover] = useState(false);
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="min-h-[44px] px-3 py-1.5 text-left sm:min-h-0 sm:px-3.5"
      style={{
        background: hover
          ? "color-mix(in srgb, var(--color-accent) 8%, transparent)"
          : "transparent",
        color: hover ? "var(--color-accent)" : "var(--color-text-secondary)",
        border: "none",
        fontSize: 12,
        cursor: "pointer",
        fontFamily: "var(--font-sans)",
      }}
    >
      {label}
    </button>
  );
}

function DateInput({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: string;
  min: string;
  max: string;
  onChange: (v: string) => void;
}) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span
        style={{
          fontSize: 10,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color: "var(--color-text-muted)",
          fontWeight: 500,
        }}
      >
        {label}
      </span>
      <input
        type="date"
        value={value}
        min={min}
        max={max}
        onChange={(e) => onChange(e.target.value)}
        // 16px on a phone: below that iOS zooms into the field.
        className="min-h-[44px] w-full px-2 py-1.5 text-body sm:min-h-0 sm:w-[140px] sm:text-fixed-12"
        style={{
          fontFamily: "var(--font-mono)",
          border: "1px solid var(--color-border)",
          borderRadius: 6,
          background: "var(--color-surface)",
          color: "var(--color-text-primary)",
        }}
      />
    </label>
  );
}

const NAV_BTN_CLASS = "size-11 sm:size-[22px]";
const NAV_BTN_STYLE: CSSProperties = {
  border: "none",
  background: "transparent",
  color: "var(--color-text-secondary)",
  cursor: "pointer",
  fontSize: 16,
  lineHeight: "22px",
  padding: 0,
  fontFamily: "var(--font-sans)",
};

function MonthGrid({
  month,
  start,
  end,
  hover,
  earliest,
  latest,
  onHover,
  onPick,
  onPrev,
  onNext,
  showPrev,
  showNext,
  className = "",
  nextClassName = "",
}: {
  month: Date;
  start: Date;
  end: Date;
  hover: Date | null;
  earliest: Date;
  latest: Date;
  onHover: (d: Date | null) => void;
  onPick: (d: Date) => void;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  showPrev: boolean;
  showNext: boolean;
  className?: string;
  nextClassName?: string;
}) {
  // M-1103: key the cells memo on the month's year+month PRIMITIVES, not the
  // `month` Date object. The parent passes a fresh `startOfMonth(...)` Date on
  // every render, so a `[month]` dep would rebuild the 42-cell array (and mint
  // fresh Date identities) on every hover — defeating React.memo(DayCell)
  // below. Keyed on the primitives, the cells (and each cell's Date identity)
  // are stable until the visible month actually changes.
  const monthYear = month.getFullYear();
  const monthIndex = month.getMonth();
  const cells = useMemo(() => {
    const firstOfMonth = new Date(monthYear, monthIndex, 1);
    const gridStart = new Date(firstOfMonth);
    gridStart.setDate(1 - firstOfMonth.getDay());
    const out: Date[] = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      out.push(d);
    }
    return out;
  }, [monthYear, monthIndex]);

  // D-11: `Oct 2026` through the one month helper. `month` is a local-midnight
  // Date, so the helper is fed the UTC instant built from its local year and
  // month, never `month.toISOString()` (a zone east of UTC would name the
  // previous month).
  const monthLabel = formatMonth(
    new Date(Date.UTC(monthYear, monthIndex, 1)).toISOString(),
  );

  return (
    <div className={`w-full sm:w-[240px] ${className}`}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 8,
        }}
      >
        {showPrev && onPrev ? (
          <button
            type="button"
            aria-label="Previous month"
            onClick={onPrev}
            className={NAV_BTN_CLASS}
            style={NAV_BTN_STYLE}
          >
            ‹
          </button>
        ) : (
          <div style={{ width: 22 }} />
        )}
        <div
          style={{
            fontSize: 12,
            fontWeight: 500,
            color: "var(--color-text-primary)",
            fontFamily: "var(--font-sans)",
          }}
        >
          {monthLabel}
        </div>
        {showNext && onNext ? (
          <button
            type="button"
            aria-label="Next month"
            onClick={onNext}
            className={`${NAV_BTN_CLASS} ${nextClassName}`}
            style={NAV_BTN_STYLE}
          >
            ›
          </button>
        ) : (
          <div style={{ width: 22 }} />
        )}
      </div>
      <div
        style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 1 }}
      >
        {["S", "M", "T", "W", "T", "F", "S"].map((label, i) => (
          <div
            key={i}
            style={{
              textAlign: "center",
              fontSize: 10,
              color: "var(--color-text-muted)",
              fontWeight: 500,
              padding: "4px 0",
              fontFamily: "var(--font-sans)",
            }}
          >
            {label}
          </div>
        ))}
        {cells.map((d, i) => {
          const inMonth = d.getMonth() === month.getMonth();
          const disabled = d < earliest || d > latest;
          const isStart = sameDay(d, start);
          const isEnd = sameDay(d, end);
          const inRange = start && end && d >= start && d <= end;
          return (
            <DayCell
              key={i}
              d={d}
              inMonth={inMonth}
              disabled={disabled}
              isStart={isStart}
              isEnd={isEnd}
              inRange={!!inRange}
              isHover={!!hover && sameDay(d, hover)}
              onHover={onHover}
              onPick={onPick}
            />
          );
        })}
      </div>
    </div>
  );
}

// M-1103: memoized so the 84 day cells don't all re-render on every hover /
// pick state change inside the picker. With the stable `cells` Date identities
// (keyed on year+month) and the stable `onHover`/`onPick` callbacks, only the
// cells whose own visual props actually change re-render.
const DayCell = memo(function DayCell({
  d,
  inMonth,
  disabled,
  isStart,
  isEnd,
  inRange,
  isHover,
  onHover,
  onPick,
}: {
  d: Date;
  inMonth: boolean;
  disabled: boolean;
  isStart: boolean;
  isEnd: boolean;
  inRange: boolean;
  isHover: boolean;
  onHover: (d: Date | null) => void;
  onPick: (d: Date) => void;
}) {
  const isEdge = isStart || isEnd;
  const bg = isEdge
    ? "var(--color-accent)"
    : inRange
      ? "color-mix(in srgb, var(--color-accent) 10%, transparent)"
      : isHover && !disabled
        ? "color-mix(in srgb, var(--color-text-primary) 4%, transparent)"
        : "transparent";
  const color = isEdge
    ? "#fff"
    : !inMonth || disabled
      ? "var(--color-text-muted)"
      : inRange
        ? "var(--color-accent)"
        : "var(--color-text-primary)";
  return (
    <button
      type="button"
      disabled={disabled}
      onMouseEnter={() => onHover(d)}
      onMouseLeave={() => onHover(null)}
      onClick={() => !disabled && onPick(d)}
      className="min-h-[40px] py-1.5 sm:min-h-0"
      style={{
        fontSize: 11.5,
        fontFamily: "var(--font-mono)",
        border: "none",
        background: bg,
        color,
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.35 : 1,
        borderRadius: isEdge ? 4 : 0,
        fontWeight: isEdge ? 600 : 400,
      }}
    >
      {d.getDate()}
    </button>
  );
});
