import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import type { DailyPoint } from "@/lib/portfolio-math-utils";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import { buildScenarioFactsheetPayload } from "@/app/(dashboard)/allocations/widgets/performance/scenario-factsheet-payload";
import { FactsheetProvider } from "./factsheet-context";
import { FactsheetBody } from "./FactsheetView";

/**
 * Phase 162 / HONEST-02 — the FRESHNESS CHIP's half (founder ruling 2026-08-26).
 *
 * THE REQUIREMENT, VERBATIM: "The factsheet freshness badge reflects series
 * recency — a strategy whose return series ended 89 days ago cannot read FRESH."
 *
 * WHY these assertions are shaped the way they are:
 *
 *   1. THE PIN IS THE RENDERED STATE, NOT THE ABSENCE OF A WORD. The tempting
 *      assertion here is `expect(label).not.toContain("fresh")`. It is the trap
 *      that let this bug ship: it cannot tell "fresh" from "not fresh", it
 *      passes for a chip that renders nothing at all, and it passes for a chip
 *      that has been broken into always saying "old". So every case below names
 *      the EXACT label and the EXACT tone token for ONE input, and C-2 / C-6 /
 *      C-10 pin the cases that MUST still read green. An implementation that
 *      inverts the comparison, or that demotes everything to be safe, fails
 *      this file — which is the only reason it is worth having.
 *
 *   2. THE ORACLE IS NOT THE IMPLEMENTATION. Expected labels are typed here as
 *      literals, and the expected date string is produced by `usDate` below —
 *      a SECOND, independent formatter written in this file, never
 *      `formatIsoDate` imported from the component. Asserting the component's
 *      formatter against itself would pass for any output, including a wrong
 *      one (the self-referential-oracle trap named in 162-VALIDATION).
 *
 *   3. THE BLEND IS PINNED IN BOTH DIRECTIONS. The chip states the STALER of
 *      two facts — when the job ran, and where the track record ends. C-1/C-3
 *      pin that a dead track demotes a fresh job (the bug). C-4 pins that a
 *      live track does NOT rescue a stale job, which is what a `min` where a
 *      `max` belongs would silently do, and no "never fresh" assertion could
 *      ever catch it.
 *
 *   4. THE PRESERVED ARMS ARE PART OF THE CONTRACT. C-9 (epoch sentinel,
 *      RED-TEAM-M4), C-10 (future date, NEW-C20-07) and C-11 (unparseable
 *      `computedAt`) each shipped for a recorded reason. A fix that regresses
 *      one while closing another is not a fix, so each is exercised HERE with a
 *      series that would flip it if the new arm leaked into it.
 *
 * Stub block (sentry + localStorage + next/navigation) mirrors
 * FactsheetView.recency-line.test.tsx verbatim — same masthead, same harness.
 */

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

const lsStore = new Map<string, string>();
const localStorageMock = {
  getItem: vi.fn((k: string) => lsStore.get(k) ?? null),
  setItem: vi.fn((k: string, v: string) => {
    lsStore.set(k, v);
  }),
  removeItem: vi.fn((k: string) => {
    lsStore.delete(k);
  }),
  clear: vi.fn(() => lsStore.clear()),
  key: vi.fn(() => null),
  length: 0,
};
// Installed PER TEST — `vitest.config.ts` sets `unstubGlobals: true` (DEF-16-1).
beforeEach(() => {
  vi.stubGlobal("localStorage", localStorageMock);
});
Object.defineProperty(window, "localStorage", {
  value: localStorageMock,
  configurable: true,
});

// ---------------------------------------------------------------------------
// Fixtures — every age is RELATIVE TO NOW, because the requirement is stated in
// days-ago and the chip reads the wall clock. A frozen calendar date would age
// out of its own bucket and start asserting something else.
// ---------------------------------------------------------------------------

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** `YYYY-MM-DD`, n days before now, UTC — the shape `payload.dates` carries. */
function ymdDaysAgo(n: number): string {
  return new Date(Date.now() - n * DAY_MS).toISOString().slice(0, 10);
}

/** An ISO instant n hours before now — the shape `computed_at` carries. */
function isoHoursAgo(n: number): string {
  return new Date(Date.now() - n * HOUR_MS).toISOString();
}

/**
 * The expected rendered date — an INDEPENDENT reimplementation of the
 * factsheet's "Mon D, YYYY" format. Deliberately not imported: see header note 2.
 */
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
function usDate(iso: string): string {
  const d = new Date(iso);
  return `${MONTH_NAMES[d.getUTCMonth()]}\u00a0${d.getUTCDate()},\u00a0${d.getUTCFullYear()}`;
}

/** n daily-return points whose LAST point falls exactly on `endYmd`. */
function makeReturnsSeriesEndingOn(n: number, endYmd: string, drift = 0.0015): DailyPoint[] {
  const end = new Date(`${endYmd}T00:00:00Z`);
  const pts: DailyPoint[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(end);
    d.setUTCDate(d.getUTCDate() - i);
    pts.push({
      date: d.toISOString().slice(0, 10),
      value: drift + Math.sin((n - 1 - i) * 0.27) * 0.005,
    });
  }
  return pts;
}

/**
 * A real ~300-point payload built through the production adapter, whose series
 * ends `seriesEndDaysAgo` days ago, computed `computedHoursAgo` hours ago.
 * The series is built as DATA and flows through `buildScenarioFactsheetPayload`
 * — not poked into `payload.dates` — so these cases exercise the same
 * `dates` axis the read path produces.
 */
function payloadWith(seriesEndDaysAgo: number, computedAt: string): FactsheetPayload {
  return {
    ...buildScenarioFactsheetPayload({
      portfolioDaily: makeReturnsSeriesEndingOn(300, ymdDaysAgo(seriesEndDaysAgo)),
      benchmark: null,
    }),
    computedAt,
  };
}

/** The adapter's supported safe-empty blend — `dates: []`, a real render path. */
function emptySeriesPayload(computedAt: string): FactsheetPayload {
  return {
    ...buildScenarioFactsheetPayload({ portfolioDaily: [], benchmark: null }),
    computedAt,
  };
}

function renderFactsheet(payload: FactsheetPayload) {
  return render(
    <FactsheetProvider payload={payload} persist={false}>
      <FactsheetBody payload={payload} hideFooter />
    </FactsheetProvider>,
  );
}

// ---------------------------------------------------------------------------
// Readers — located WITHOUT any test-only hook in the component. The chip's
// label row is the masthead's only `tracking-[0.18em]` element (the eyebrow
// uses 0.22em, the self-reported tag 0.14em) — the same anchor
// FactsheetView.recency-line.test.tsx uses.
// ---------------------------------------------------------------------------

const POSITIVE = "var(--color-positive)";
const NEGATIVE = "var(--color-negative)";
const WARNING = "var(--color-warning, #B45309)";
const MUTED = "var(--color-text-muted)";

interface ChipRead {
  /** The full eyebrow, e.g. "Track record · old" — subject AND verdict. */
  label: string;
  /** The status dot's inline background — the chip's entire tone signal. */
  tone: string;
  /** The date line beneath the eyebrow, "(Nd)" age suffix included. */
  dateLine: string;
}

function readChip(container: HTMLElement): ChipRead {
  const header = container.querySelector("header");
  expect(header, "masthead not found").not.toBeNull();
  const labelRow = header!.querySelector('[class*="tracking-[0.18em]"]');
  expect(labelRow, "FreshnessChip label row not found").not.toBeNull();
  const dot = labelRow!.querySelector("span[aria-hidden]") as HTMLElement | null;
  expect(dot, "FreshnessChip tone dot not found").not.toBeNull();
  const root = labelRow!.parentElement as HTMLElement;
  const dateEl = root.querySelector("p");
  expect(dateEl, "FreshnessChip date line not found").not.toBeNull();
  return {
    label: (labelRow!.textContent ?? "").trim(),
    tone: dot!.style.background,
    dateLine: (dateEl!.textContent ?? "").trim(),
  };
}

/**
 * Phase 169 D-16: the chip's own "Computed <date>" line, which appears ONLY when
 * the series arm binds (the date line then belongs to the track record, so the
 * compute date moves here instead of being dropped). Absent ⇒ null.
 */
function computedLineText(container: HTMLElement): string | null {
  const header = container.querySelector("header");
  const labelRow = header?.querySelector('[class*="tracking-[0.18em]"]');
  const root = labelRow?.parentElement;
  if (!root) return null;
  const p = Array.from(root.querySelectorAll("p")).find((el) =>
    (el.textContent ?? "").startsWith("Computed "),
  );
  return p ? (p.textContent ?? "") : null;
}

/** The 162-07 recency line, queried by its copy — absent ⇒ null. */
function recencyLineText(container: HTMLElement): string | null {
  const header = container.querySelector("header");
  if (!header) return null;
  const p = Array.from(header.querySelectorAll("p")).find((el) =>
    (el.textContent ?? "").startsWith("Track record through "),
  );
  return p ? (p.textContent ?? "") : null;
}

describe("FreshnessChip — the badge cannot outrun the data (HONEST-02)", () => {
  it("C-1: an 89-day-old series with an hour-old job reads OLD, in the negative tone — never fresh", () => {
    // THE REQUIREMENT ITSELF. The 162 census subject in miniature: the job ran
    // an hour ago and is beyond reproach; the track record died in the spring.
    // Before this fix the chip rendered a green "Computed · fresh" one line
    // above "Track record through {May}" — the line true, the badge not.
    const computedAt = isoHoursAgo(1);
    const { container } = renderFactsheet(payloadWith(89, computedAt));

    const chip = readChip(container);
    // Exact rendered state for one input — not "does not contain fresh".
    expect(chip.label).toBe("Track record · old");
    expect(chip.tone).toBe(NEGATIVE);
    // Stated the other way too, because THIS is the sentence in the
    // requirement: the fresh tone must not be on screen for this input.
    expect(chip.tone).not.toBe(POSITIVE);

    // And the subject is NAMED. A chip that read "Computed · old" over a date
    // computed an hour ago would just relocate the contradiction.
    expect(chip.label.startsWith("Track record")).toBe(true);
  });

  it("C-2: the SAME job over a live series still reads FRESH — the chip did not just get pessimistic", () => {
    // The control that makes C-1 falsifiable. `computedAt` is identical to
    // C-1's; only the series moved. An implementation that demotes
    // unconditionally (or that lost the fresh arm) passes C-1 and fails here.
    const { container } = renderFactsheet(payloadWith(1, isoHoursAgo(1)));

    const chip = readChip(container);
    expect(chip.label).toBe("Computed · fresh");
    expect(chip.tone).toBe(POSITIVE);
  });

  it("C-2b: a stated small-balance day covers the series for the chip, and the recency line keeps the last return row (Phase 302)", () => {
    const stated = (days: number[]): FactsheetPayload => ({
      ...payloadWith(89, isoHoursAgo(1)),
      dataQuality: { composite: false, tinyBaseDays: days.map(ymdDaysAgo) },
    });
    const live = renderFactsheet(stated([2, 1])).container;
    expect(readChip(live).label).toBe("Computed · fresh");
    expect(readChip(live).tone).toBe(POSITIVE);
    expect(recencyLineText(live)).toBe(`Track record through ${usDate(ymdDaysAgo(89))}`);

    // The stated days stopped 9 days ago: the chip is old again and dates the last covered day.
    // It says "Data", because the line below ends the track record at the last return.
    const stopped = renderFactsheet(stated([10, 9])).container;
    const ended = readChip(stopped);
    expect(ended.label).toBe("Data · old");
    expect(recencyLineText(stopped)).toBe(`Track record through ${usDate(ymdDaysAgo(89))}`);
    expect(ended.dateLine).toBe(`${usDate(ymdDaysAgo(9))}(9d)`);
  });

  // C-3: "…cannot read FRESH under ANY input combination." Swept rather than
  // spot-checked, and each row asserts the WHOLE rendered verdict, so a silent
  // inversion of the comparison cannot hide in an unchecked cell.
  //
  // One `it` PER ROW, deliberately: a single test looping these four renders
  // took 5.1s locally and tripped Vitest's 5s default — the exact heavy-RTL
  // timeout the config header documents as this repo's CI flake shape, and CI
  // runs on 4 cores. A row that fails must fail on its assertion, never on the
  // clock, or the pin degrades into noise the next reader learns to ignore.
  it.each([
    { computedAt: isoHoursAgo(1), label: "Track record · old", why: "job an hour old — the census case" },
    { computedAt: isoHoursAgo(48), label: "Track record · old", why: "job inside the 3d fresh band" },
    { computedAt: isoHoursAgo(24 * 5), label: "Track record · old", why: "job inside the 3-7d stale band" },
    // Both facts are old here, so the job — the fact the chip has always
    // stamped — keeps the subject line. The verdict is identical either way.
    { computedAt: isoHoursAgo(24 * 30), label: "Computed · old", why: "job old too" },
  ])("C-3: 89 days dead reads OLD — $why", ({ computedAt, label, why }) => {
    const { container } = renderFactsheet(payloadWith(89, computedAt));

    const chip = readChip(container);
    expect(chip.label, why).toBe(label);
    expect(chip.tone, why).toBe(NEGATIVE);
    expect(chip.tone, why).not.toBe(POSITIVE);
  });

  // ⭐ C-4 IS THE CHIP TWIN OF `SyncBadge.staler-of-two.test.tsx:62` — the badge
  // test "Test 2: when the SYNC is the staler fact, the sync-keyed form is
  // unchanged". Paired here for HONEST-08-RESIDUAL (Phase 164.2): the badge half
  // of staler-of-two was proven in 163, the chip half was not, and "the SYNC arm
  // binds" is precisely what distinguishes a correct staler-of-two from an
  // implementation that always binds to the series.
  //
  // ⛔ THE FIXTURE IS 30d/1d, NOT the badge twin's 3d/1d, and the difference is
  // load-bearing rather than incidental. The two surfaces run DIFFERENT job
  // ladders — the badge's is 12h/48h, so 3 days is already its worst bucket,
  // while this chip's is 3d/7d, where 3 days is still `fresh`. Copying 3d/1d
  // here would make BOTH tones tie at rank 0, so the only thing a neuter could
  // move is the tie-break, and the proof would be vacuous (164.2 revision B4).
  // At 30d/1d the job is `old` (rank 3) over a `fresh` series (rank 0): the
  // tones genuinely differ and the job's genuinely wins.
  it("C-4: a live series does NOT rescue a stale job — the blend takes the WORSE of the two (chip twin of staler-of-two:62)", () => {
    // The other direction, and the one a "never fresh" assertion can never
    // catch: swap the max for a min and the chip would read "fresh" here, over
    // a report nobody has recomputed in a month.
    const { container } = renderFactsheet(payloadWith(1, isoHoursAgo(24 * 30)));

    const chip = readChip(container);
    expect(chip.label).toBe("Computed · old");
    expect(chip.tone).toBe(NEGATIVE);
  });

  it("C-5: a 5-day-old series demotes an hour-old job to STALE — the chip's OWN 3d/7d ladder, reused", () => {
    // HONEST-02 adds no new threshold (UI-SPEC C-1: `computeFreshness` 12h/48h
    // and this chip 3d/7d already disagree; a fourth ladder would compound it).
    // 5 days lands in the chip's existing stale band, so the series arm must
    // land there too — amber, the recoverable tier, not red.
    const { container } = renderFactsheet(payloadWith(5, isoHoursAgo(1)));

    const chip = readChip(container);
    expect(chip.label).toBe("Track record · stale");
    expect(chip.tone).toBe(WARNING);
  });

  it("C-6: a 2-day-old series does NOT demote — no false alarm inside the fresh band", () => {
    // The boundary from below. A weekend gap in a live track is normal; if the
    // series arm used a tighter ladder than the chip's own, this reads amber
    // and every healthy factsheet in the product starts crying wolf.
    const { container } = renderFactsheet(payloadWith(2, isoHoursAgo(1)));

    const chip = readChip(container);
    expect(chip.label).toBe("Computed · fresh");
    expect(chip.tone).toBe(POSITIVE);
  });

  it("C-7: an EMPTY series cannot be called fresh — it degrades to the colorless em dash", () => {
    // An hour-old job over no resolvable track. "fresh" would be a claim about
    // data that is not there. DESIGN.md semantic-color gates: absence is
    // muted, never red — an unknown series is not an error, and the 162-07
    // recency line answers the same null by not rendering at all.
    const { container } = renderFactsheet(emptySeriesPayload(isoHoursAgo(1)));

    const chip = readChip(container);
    expect(chip.label).toBe("Track record · —");
    expect(chip.tone).toBe(MUTED);
    expect(chip.tone).not.toBe(POSITIVE);
    // The line below stays absent (162-07 contract) — chip and line agree.
    expect(recencyLineText(container)).toBeNull();
  });

  it("C-8: an UNPARSEABLE series end cannot be called fresh either", () => {
    // The other unknown-date arm: points exist, the last one does not parse.
    // Both nulls come from the SAME `resolveSeriesEnd` the recency line uses,
    // so the badge and the sentence cannot disagree about what is unknown.
    const base = payloadWith(1, isoHoursAgo(1));
    const { container } = renderFactsheet({
      ...base,
      dates: [...base.dates.slice(0, -1), "not-a-date"],
    });

    const chip = readChip(container);
    expect(chip.label).toBe("Track record · —");
    expect(chip.tone).toBe(MUTED);
    expect(recencyLineText(container)).toBeNull();
  });

  it("C-9: the epoch sentinel keeps its own arm even under a long-dead series (RED-TEAM-M4)", () => {
    // `computed_at` was null server-side. The chip must still say "not yet"
    // and print N/A — NOT "Jan 1, 1970", and not the series arm's copy. This
    // is an early return; the test exists because a fix that computed the
    // series first would have swallowed it.
    const { container } = renderFactsheet(payloadWith(89, "1970-01-01T00:00:00Z"));

    const chip = readChip(container);
    expect(chip.label).toBe("Computed · not yet");
    expect(chip.tone).toBe(MUTED);
    expect(chip.dateLine).toBe("—");
    expect(chip.dateLine).not.toContain("1970");
    // 169 D-16 leaves this arm alone: no "Computed" line under "not yet".
    expect(computedLineText(container)).toBeNull();
  });

  it("C-10: a FUTURE computedAt still reads 'future — check data', not fresh (NEW-C20-07)", () => {
    // A live series sits underneath, so a blend that took the FRESHER fact,
    // or that let the series arm overwrite the future arm, would render green
    // over a corrupt timestamp. The recorded arm survives intact.
    const future = new Date(Date.now() + 400 * DAY_MS).toISOString();
    const { container } = renderFactsheet(payloadWith(1, future));

    const chip = readChip(container);
    expect(chip.label).toBe("Computed · future — check data");
    expect(chip.tone).toBe(MUTED);
    expect(chip.tone).not.toBe(POSITIVE);
  });

  it("C-10b: a computedAt HALF A DAY ahead is still 'future' — the series allowance does not reach the job arm (WR-06-UTC)", () => {
    // ⚠️ C-10 ABOVE CANNOT CATCH THIS. Its fixture is 400 days ahead, which
    // reads "future" under EITHER arm's tolerance, so it proves the future arm
    // survives a blend — not that the job arm was denied the series arm's
    // one-day allowance. Wire `bucketByAge`'s computedAt call to the "series"
    // discriminant and C-10 stays green; this control goes red.
    //
    // Twelve hours is chosen to sit strictly INSIDE
    // `SERIES_END_FUTURE_ALLOWANCE_DAYS` (one day) and strictly outside zero,
    // so it can only be read as "fresh" by an arm that was handed the series
    // tolerance. `computed_at` is an INSTANT our own pipeline wrote: a value
    // ahead of now is a corrupt write, and the UTC-date reasoning that earns
    // the series its calendar day has no counterpart here.
    const { container } = renderFactsheet(payloadWith(1, isoHoursAgo(-12)));

    const chip = readChip(container);
    expect(chip.label).toBe("Computed · future — check data");
    expect(chip.tone).toBe(MUTED);
    expect(chip.tone).not.toBe(POSITIVE);
  });

  it("C-11: an unparseable computedAt still reads the colorless em dash", () => {
    // The non-finite guard. A fresh series must not upgrade a chip whose own
    // timestamp cannot be read — the honest answer stays "—".
    const { container } = renderFactsheet(payloadWith(1, "not-a-date"));

    const chip = readChip(container);
    expect(chip.label).toBe("Computed · —");
    expect(chip.tone).toBe(MUTED);
    // No "(Nd)" age can be printed for an age that does not exist.
    expect(chip.dateLine).toBe("—");
  });

  it("C-12: under 'Track record' the date line is the SERIES END, and the compute date keeps its own 'Computed' line (169 D-16)", () => {
    // ⛔ This case pinned the OPPOSITE until Phase 169: "the date line still
    // stamps the COMPUTE date". That kept provenance but made the chip say two
    // things at once: an eyebrow about the TRACK RECORD over a date that was
    // the JOB's, so "Track record · old" sat over a date an hour old. D-16
    // (2026-09-25) binds the date line to the eyebrow's subject and keeps the
    // provenance C-12 protected on a line that names it, so nothing is traded
    // away: every date on the chip now says what it is a date of.
    const computedAt = isoHoursAgo(1);
    const { container } = renderFactsheet(payloadWith(89, computedAt));

    const chip = readChip(container);
    expect(chip.label).toBe("Track record · old");
    // Expected strings built by this file's own formatter, never the component's.
    expect(chip.dateLine).toBe(`${usDate(ymdDaysAgo(89))}(89d)`);
    expect(chip.dateLine).not.toContain(usDate(computedAt));
    // Provenance survives, labelled.
    expect(computedLineText(container)).toBe(`Computed ${usDate(computedAt)}`);
    // The recency line below is unchanged.
    expect(recencyLineText(container)).toBe(`Track record through ${usDate(ymdDaysAgo(89))}`);
  });

  /**
   * ── WR-06-UTC (Phase 164.2) — the chip's half of the day allowance ────────
   *
   * `payload.dates` carries UTC **DATES**, not instants, which is the whole
   * reason this arm exists: a venue that stamps today's daily bar writes a
   * calendar date up to a day ahead of a browser west of UTC, and the bare
   * `days < 0` split called that `future — check data` on a live strategy. The
   * series call of `bucketByAge` now passes `SERIES_END_FUTURE_ALLOWANCE_DAYS`,
   * the same constant the discovery badge's `bucketSeriesAge` reads.
   *
   * ⚠️ NOTE THE FIXTURE'S RESOLUTION. `ymdDaysAgo(-1)` is TOMORROW'S DATE, read
   * at UTC midnight, so its distance ahead of the render is somewhere in (0, 1]
   * days depending on the hour the suite runs. That IS the production input —
   * this axis has no finer resolution to offer — and the hour-precision version
   * of the same case is pinned on the badge, which takes an instant
   * (`staler-of-two`, "a series end an HOUR ahead is a same-day bar").
   */
  it("C-13: TOMORROW's bar is a same-day write, not a future date (WR-06-UTC)", () => {
    const { container } = renderFactsheet(payloadWith(-1, isoHoursAgo(2)));

    const chip = readChip(container);
    // Within the allowance the series makes no claim at all: the job is the
    // only fact in question, and it ran two hours ago.
    expect(chip.label).toBe("Computed · fresh");
    expect(chip.tone).toBe(POSITIVE);
    expect(chip.label).not.toContain("future");
  });

  it("C-14: THREE days ahead is still a future date — the allowance is BOUNDED (WR-06-UTC)", () => {
    // ⚠️ THREE days, not two, and the extra day is not padding. A date-only
    // fixture is read at UTC midnight, so "N days ahead" is really "between N-1
    // and N days ahead" depending on the hour. At N=2 the lower edge lands
    // EXACTLY on the one-day allowance, which would make this control
    // knife-edge near 00:00 UTC; N=3 keeps it two full days clear at every
    // hour. The TIGHT upper bound is pinned on the badge instead, where the
    // fixture is an instant and can say "+25h" exactly.
    const { container } = renderFactsheet(payloadWith(-3, isoHoursAgo(2)));

    const chip = readChip(container);
    // Without a bound, "tolerate a calendar day" degenerates into "tolerate any
    // future date" and launders a corrupt write into a freshness claim.
    expect(chip.label).toBe("Track record · future — check data");
    expect(chip.tone).toBe(MUTED);
    expect(chip.tone).not.toBe(POSITIVE);
  });
});

/**
 * Phase 169 D-16 (SC5) — the chip's date line states the fact its subject names.
 *
 * WHY: the eyebrow switches its subject to "Track record" when the series end is
 * the staler fact (HONEST-02). Printing the COMPUTE date under that subject told
 * an allocator "track record: old" beside a date from this morning, which reads
 * as a contradiction or, worse, as a recent track record. The date line now
 * belongs to the subject; the compute date moves to a line labelled "Computed".
 * The 3d / 7d ladder is untouched (no new threshold, no new tone).
 */
describe("FreshnessChip — the date line belongs to the subject (169 D-16)", () => {
  it("D16-1: series 120 days old under a day-old job: the date line is the series end and its age, and the compute date is on its own line", () => {
    const computedAt = isoHoursAgo(24);
    const { container } = renderFactsheet(payloadWith(120, computedAt));

    const chip = readChip(container);
    expect(chip.label).toBe("Track record · old");
    expect(chip.dateLine).toBe(`${usDate(ymdDaysAgo(120))}(120d)`);
    expect(chip.dateLine).not.toContain(usDate(computedAt));
    expect(computedLineText(container)).toBe(`Computed ${usDate(computedAt)}`);
  });

  it("D16-2: when the JOB binds, the chip renders exactly as before: the compute date, and no extra line", () => {
    // The control that makes D16-1 falsifiable: an implementation that always
    // prints the series end, or always adds the "Computed" line, fails here.
    const computedAt = isoHoursAgo(24);
    const { container } = renderFactsheet(payloadWith(1, computedAt));

    const chip = readChip(container);
    expect(chip.label).toBe("Computed · fresh");
    expect(chip.dateLine).toBe(`${usDate(computedAt)}(1d)`);
    expect(computedLineText(container)).toBeNull();
  });

  it("a compute 20 hours old is 0 days old, as the trade line below it says 'less than a day'", () => {
    const { container } = renderFactsheet(payloadWith(1, isoHoursAgo(20)));
    expect(readChip(container).dateLine).toMatch(/\(0d\)$/);
  });

  it.each([
    [3 * 24 + 14, "Computed · fresh", "(3d)"],
    [7 * 24 + 14, "Computed · stale", "(7d)"],
  ])("a compute %s hours old is judged on the number it prints", (hours, label, age) => {
    const chip = readChip(renderFactsheet(payloadWith(1, isoHoursAgo(hours))).container);
    expect(chip.label).toBe(label);
    expect(chip.dateLine).toContain(age);
  });

  it("D16-3: the chip and the recency line print the SAME series-end date (one derivation)", () => {
    const { container } = renderFactsheet(payloadWith(120, isoHoursAgo(24)));

    const chipDate = readChip(container).dateLine.replace(/\(\d+d\)$/, "");
    const line = recencyLineText(container);
    expect(line).not.toBeNull();
    // Both read out of the DOM; neither is produced by the component's formatter.
    expect(chipDate).toBe(line!.slice("Track record through ".length));
  });

  it("D16-4: an UNKNOWN series end under 'Track record' prints the em dash, never the compute date", () => {
    // The unknown arm binds too (unknown ranks above fresh). There is no series
    // end to print, and printing the compute date would be exactly the
    // contradiction D-16 removes, so the date line says "—", as the chip
    // already does for an unreadable computedAt (C-11). Provenance keeps its line.
    const computedAt = isoHoursAgo(1);
    const { container } = renderFactsheet(emptySeriesPayload(computedAt));

    const chip = readChip(container);
    expect(chip.label).toBe("Track record · —");
    expect(chip.dateLine).toBe("—");
    expect(computedLineText(container)).toBe(`Computed ${usDate(computedAt)}`);
  });

  it("D16-5: a FUTURE series end prints its date with no negative age, and the compute date on its own line", () => {
    const computedAt = isoHoursAgo(2);
    const { container } = renderFactsheet(payloadWith(-3, computedAt));

    const chip = readChip(container);
    expect(chip.label).toBe("Track record · future — check data");
    expect(chip.dateLine).toBe(usDate(ymdDaysAgo(-3)));
    expect(computedLineText(container)).toBe(`Computed ${usDate(computedAt)}`);
  });
});

/**
 * 169 review WR-04 (2026-09-29): the chip's colour and its printed age are ONE
 * number, the whole UTC days since the series end.
 *
 * WHY: the tone was bucketed on the fractional age while the date line printed
 * it floored, so from mid-morning on the boundary days the chip read
 * "Track record · old (7d)" in red and "stale (3d)" in amber, against its own
 * documented ladder (green ≤ 3d, amber 3-7d, red > 7d). The chip exists to make
 * the track record's age honest; a verdict that contradicts the age printed
 * beside it is the dishonesty D-16 set out to remove.
 *
 * The clock is frozen mid-afternoon UTC (Date only), so a series ending N
 * calendar days earlier is N.6 days old: the fractional part the old code
 * bucketed on. Labels are typed literals; the expected age is the calendar-day
 * difference, computed here, never read from the component.
 */
describe("FreshnessChip — the verdict and the printed age are one number (169 WR-04)", () => {
  const NOW = "2026-09-29T14:24:00Z"; // 0.6 of a UTC day

  function atNow<T>(fn: () => T): T {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    try {
      return fn();
    } finally {
      vi.useRealTimers();
    }
  }

  it("WR04-1: a series 7 calendar days old reads 'stale (7d)' in amber, never 'old (7d)'", () => {
    atNow(() => {
      const { container } = renderFactsheet(payloadWith(7, isoHoursAgo(1)));
      const chip = readChip(container);
      expect(chip.label).toBe("Track record · stale");
      expect(chip.tone).toBe(WARNING);
      expect(chip.dateLine).toBe(`${usDate(ymdDaysAgo(7))}(7d)`);
    });
  });

  it("WR04-2: a series 3 calendar days old is within the green band, so a fresh job keeps the verdict", () => {
    atNow(() => {
      const { container } = renderFactsheet(payloadWith(3, isoHoursAgo(1)));
      const chip = readChip(container);
      expect(chip.label).toBe("Computed · fresh");
      expect(chip.tone).toBe(POSITIVE);
    });
  });

  it("WR04-3 (control): a series 8 calendar days old reads 'old (8d)' in red", () => {
    atNow(() => {
      const { container } = renderFactsheet(payloadWith(8, isoHoursAgo(1)));
      const chip = readChip(container);
      expect(chip.label).toBe("Track record · old");
      expect(chip.tone).toBe(NEGATIVE);
      expect(chip.dateLine).toBe(`${usDate(ymdDaysAgo(8))}(8d)`);
    });
  });

  it("WR04-4: early, midday and late on the boundary days, the printed age alone predicts the verdict", () => {
    // Independent oracle over the printed whole-day age N: N ≤ 3 → the fresh job
    // keeps "Computed · fresh"; 4..7 → "stale"; ≥ 8 → "old".
    const expected = (n: number) =>
      n <= 3 ? "Computed · fresh" : n <= 7 ? "Track record · stale" : "Track record · old";
    for (const days of [3, 4, 7, 8]) {
      for (const hour of [0, 12, 23]) {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date(Date.UTC(2026, 8, 29, hour, 30)));
        try {
          const { container, unmount } = renderFactsheet(payloadWith(days, isoHoursAgo(1)));
          const chip = readChip(container);
          expect(chip.label, `${days}d at ${hour}:30Z`).toBe(expected(days));
          if (chip.label.startsWith("Track record")) {
            expect(chip.dateLine, `${days}d at ${hour}:30Z`).toMatch(new RegExp(`\\(${days}d\\)$`));
          }
          unmount();
        } finally {
          vi.useRealTimers();
        }
      }
    }
    // Twelve full factsheet renders: well under a second on an idle box, but the
    // default 5 s budget is not enough on a loaded CI runner.
  }, 30_000);

  it("WR04-5: the future allowance is unchanged — a bar dated tomorrow (UTC) is fresh, two days ahead is 'future'", () => {
    atNow(() => {
      const tomorrow = renderFactsheet(payloadWith(-1, isoHoursAgo(1)));
      expect(readChip(tomorrow.container).label).toBe("Computed · fresh");
      tomorrow.unmount();
      const ahead = renderFactsheet(payloadWith(-2, isoHoursAgo(1)));
      expect(readChip(ahead.container).label).toBe("Track record · future — check data");
    });
  });
});
