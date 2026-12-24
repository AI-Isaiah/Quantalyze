/** @vitest-environment jsdom */
/**
 * 140.4-16 / CR-02 (second half) — the CSV error panel must not print one
 * sentence twice, and must say something when there is no per-row breakdown.
 *
 * ⚠️ FOUND IN A REAL BROWSER, NOT BY READING THE CODE. A QA pass on localhost
 * drove a well-formed 5-row CSV into an upstream failure and read back
 * (qa-report-localhost-2026-07-29, ISSUE-003):
 *
 *     Validation failed. See per-row breakdown below.
 *     Validation failed. See per-row breakdown below.
 *     correlation_id: —
 *
 * …with no breakdown beneath it. The duplication is structural, not incidental:
 * the heading falls back to `human_message` when `errors.length === 0`, and
 * `causeText`'s final `else` branch is ALSO `envelope.human_message`. Every
 * non-per-row failure that reaches this panel — every upstream fault, every
 * transport failure, every 401 — renders the same sentence in both slots.
 *
 * The panel's second line exists to say something the first does not. When we
 * have authored copy for the code, that is what belongs there; when we do not,
 * nothing belongs there. Repeating the headline is the one option that costs a
 * line of screen and carries no information.
 */
import { render, screen } from "@testing-library/react";
import { describe, it, expect, afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
import { CsvValidationEnvelope } from "./CsvValidationEnvelope";
import { WIZARD_ERROR_COPY } from "@/lib/wizardErrors";
import {
  BESPOKE_SPECIMENS,
  DATE_FORMAT_AMBIGUOUS,
  EMPTY_NO_FILE,
  PARSE_ERROR,
  TOO_MANY_ROWS,
  UNKNOWN_PANDERA_RULE_FALLBACK,
} from "./CsvValidationEnvelope.producer-specimens";

afterEach(() => cleanup());

type TestRow = { rule: string; row: number; message: string; column?: string };

function renderEnvelope(
  code: string,
  human_message: string,
  pandera_errors?: TestRow[],
  format?: string,
) {
  render(
    <CsvValidationEnvelope
      envelope={{
        code,
        human_message,
        debug_context: pandera_errors ? { pandera_errors } : {},
        correlation_id: null,
      }}
      format={format}
    />,
  );
}

describe("[140.4-16 / CR-02] CsvValidationEnvelope — no duplicated sentence", () => {
  it("🔴 does NOT print human_message twice when there is no per-row breakdown", () => {
    // The exact shape the csv-validate 502 arm produces: a code, a sentence,
    // and `debug_context: {}`.
    const SENTENCE =
      "Validation service returned an unexpected response. Retry shortly.";
    renderEnvelope("CSV_UPSTREAM_FAIL", SENTENCE);

    expect(
      screen.queryAllByText(SENTENCE),
      "the panel printed the same sentence as both its heading and its body. " +
        "The second line is meant to add something; repeating the first costs " +
        "a line of screen and carries no information.",
    ).toHaveLength(1);
  });

  it("uses the code's OWN authored cause as the second line when we have one", () => {
    // Hand-typed expectation of the RELATIONSHIP, read from the table for the
    // value: the point is that the panel consults the one copy table, and the
    // table is where a founder edits the sentence.
    renderEnvelope(
      "CSV_UPSTREAM_FAIL",
      "Validation service returned an unexpected response. Retry shortly.",
    );
    expect(
      screen.getByText(WIZARD_ERROR_COPY.CSV_UPSTREAM_FAIL.cause),
    ).toBeInTheDocument();
  });

  it("renders NO second line at all for a code we have no copy for", () => {
    // The honest alternative to inventing one. A drifted or unknown code must
    // not borrow UNKNOWN's cause — that would state a reason we did not
    // establish, which is the class this milestone exists to close.
    const SENTENCE = "Something we have no entry for happened.";
    renderEnvelope("ZZ_NOT_A_WIZARD_CODE", SENTENCE);

    expect(screen.queryAllByText(SENTENCE)).toHaveLength(1);
    const panel = screen.getByTestId("wizard-csv-error");
    // The `correlation_id: —` carrier line is a stable part of the panel's DOM
    // shape (Phase 16 / OBSERV-06) and is excluded deliberately — it is not a
    // copy slot.
    const copyParagraphs = [...panel.querySelectorAll("p")].filter(
      (p) => !p.textContent?.startsWith("correlation_id:"),
    );
    expect(
      copyParagraphs,
      "a second copy paragraph was rendered for a code with no authored copy — " +
        "it can only be a repeat of the heading or an invented sentence",
    ).toHaveLength(1);
  });

  // ── 140.5-05 / D-§4a bullet 3 — THE DOUBLE-RENDER PIN, BOTH POLARITIES ─────
  //
  // CR-02 fixed the INSTANCE. This pins the PROPERTY, in the shape
  // `LiveRegion.test.tsx` uses for the same class of defect: count the
  // occurrences, and pair the count with a positive counterpart so "renders
  // once" cannot be satisfied by rendering zero times.

  it("🔴 PIN: with no per-row errors and a code we have no copy for, the heading renders EXACTLY once", () => {
    // The precise configuration that produced the browser screenshot: no
    // breakdown to show, and a code the copy table does not carry, so both the
    // heading slot and the cause slot fall back to the same string.
    const SENTENCE = "The upload could not be checked.";
    renderEnvelope("ZZ_NO_TABLE_ENTRY_AT_ALL", SENTENCE);

    expect(
      screen.queryAllByText(SENTENCE),
      "the panel printed one sentence in both of its copy slots. The user reads " +
        "the same words twice and learns nothing the second time — reproduced " +
        "in a browser on a real founder CSV (ISSUE-003).",
    ).toHaveLength(1);
    expect(
      screen.queryByText(/rows? failed validation/),
      "a breakdown region rendered with no rows to break down — the copy would " +
        "be promising something that is not on screen.",
    ).not.toBeInTheDocument();
  });

  it("POSITIVE COUNTERPART of the pin: with row errors, the heading renders once AND the breakdown region appears", () => {
    // Without this, the pin above is satisfied by deleting the panel's body.
    renderEnvelope("CSV_VALIDATION_FAILED", "ignored — rows win the heading", [
      { rule: "not_nullable", row: 4, message: "daily_return is null" },
      { rule: "not_nullable", row: 9, message: "daily_return is null" },
    ]);

    expect(screen.queryAllByText("2 rows failed validation")).toHaveLength(1);
    // The per-rule <details> region — the thing the panel exists for.
    // 170.1-02 / R-3: the <summary> reads the rule's label, never the raw key.
    expect(screen.getByText(/A required value is blank \(2 rows\)/)).toBeInTheDocument();
    expect(panelText()).not.toContain("not_nullable");
  });

  // ── 140.5-05 — the CONTRADICTION guard, found by a negative control ────────

  it("⭐ does NOT paste the generic SEAM_MISCONFIGURED cause under the route's corrected sentence", () => {
    // On the untouched tree this panel rendered, in order:
    //   "…we stopped before checking your file. … Nothing was saved … try again
    //    in a minute."            ← the route's WR-07-corrected sentence, TRUE
    //   "…Nothing was submitted and nothing was changed. Retrying will not
    //    clear it…"               ← the table's cause, FALSE at this emitter
    // Two contradictory accounts of one failure, in one panel. The table entry
    // is true where it was authored (a pre-I/O `SeamConfigError`) and false
    // here, because `req.formData()` buffers the whole upload ~50 lines above
    // the deny that emits this code.
    const ROUTE_CORRECTED =
      "Our rate limiter is unavailable, so we stopped before checking your " +
      "file. This is a fault on our side, not your data. Nothing was saved and " +
      "nothing was validated — try again in a minute.";
    renderEnvelope("SEAM_MISCONFIGURED", ROUTE_CORRECTED);

    expect(screen.getByText(ROUTE_CORRECTED)).toBeInTheDocument();
    const panel = screen.getByTestId("wizard-csv-error");
    expect(panel.textContent).not.toContain("Nothing was submitted");
    expect(panel.textContent).not.toContain("Retrying will not clear it");
    // …and no substitute sentence was invented in its place: exactly one copy
    // paragraph, the route's own.
    const copyParagraphs = [...panel.querySelectorAll("p")].filter(
      (p) => !p.textContent?.startsWith("correlation_id:"),
    );
    expect(copyParagraphs).toHaveLength(1);
  });

  it("ANTI-CONTROL: suppression is targeted — a code whose cause IS true here still renders it", () => {
    // Without this, the fix above is satisfiable by deleting the second line
    // for every code, which would undo CR-02 entirely.
    renderEnvelope(
      "CSV_FILE_TOO_LARGE",
      "Maximum file size is 10 MB. Your file is 11.3 MB.",
    );
    expect(
      screen.getByText(WIZARD_ERROR_COPY.CSV_FILE_TOO_LARGE.cause),
    ).toBeInTheDocument();
  });

  it("POSITIVE COUNTERPART: the per-row cause line is untouched", () => {
    // Without this, "render no second line" is satisfied by deleting the cause
    // line entirely, which would remove the panel's real per-row summary — the
    // thing it was built for.
    renderEnvelope("CSV_VALIDATION_FAILED", "3 rows failed validation", [
      { rule: "column_in_dataframe", row: 1, message: "missing" },
      { rule: "not_nullable", row: 2, message: "null" },
    ]);
    expect(screen.getByText(/Across 2 rule categories/)).toBeInTheDocument();
  });
});

// ── 161-03 / WIZERR-13 — THE DATA HALF: what the breakdown may and may not say ─
//
// The producer half landed in the same plan (`csv_validator.py` nan-guard +
// `process_key.py` forwarding). These are the RENDER pins for it: the panel is
// the last place before a human reads the rows, and it is where an untrusted
// cell value would surface if the wire shape ever grew one.
//
// ⚠️ FIXTURES ARE HAND-TYPED WIRE ENVELOPES, never imported constants. An
// imported shape makes the assertion and the implementation the same oracle and
// the case passes on a producer that silently changed.

/** Render an envelope typed only as it arrives — as JSON off a fetch. */
function renderWire(envelope: unknown) {
  render(
    <CsvValidationEnvelope
      envelope={
        envelope as {
          code: string;
          human_message: string;
          debug_context: {
            pandera_errors?: TestRow[];
          };
          correlation_id: string | null;
        }
      }
    />,
  );
}

const panelText = () =>
  screen.getByTestId("wizard-csv-error").textContent ?? "";

describe("[161-03 / WIZERR-13] CsvValidationEnvelope — the per-row data half", () => {
  it("zero rows ⇒ the breakdown section is ABSENT, not an empty shell", () => {
    // An empty <details> would promise a breakdown and open onto nothing.
    renderWire({
      code: "CSV_VALIDATION_FAILED",
      human_message: "Your file did not pass validation.",
      debug_context: { pandera_errors: [] },
      correlation_id: null,
    });

    expect(
      screen.getByTestId("wizard-csv-error").querySelectorAll("details"),
      "a breakdown region rendered with no rows in it",
    ).toHaveLength(0);
  });

  it("each row renders its rule label, its row index and its column in plain words", () => {
    renderWire({
      code: "CSV_VALIDATION_FAILED",
      human_message: "ignored — rows win the heading",
      debug_context: {
        pandera_errors: [
          {
            rule: "daily_return_lower_bound",
            row: 4,
            message:
              "Column 'daily_return' failed rule 'daily_return_lower_bound' at row 4.",
            column: "daily_return",
          },
          {
            rule: "monotonic_dates",
            row: 9,
            message: "Column 'date' failed rule 'monotonic_dates' at row 9.",
            column: "date",
          },
        ],
      },
      correlation_id: null,
    });

    const text = panelText();
    // The rule — via its human label, which is what the <summary> carries.
    expect(text).toContain("Daily return cannot be ≤ -100%");
    expect(text).toContain("Dates must be strictly increasing");
    // 170.1-02 / R-3: the line is composed from the label, the row and the
    // schema column; the producer's "failed rule '<key>'" sentence is not shown.
    expect(text).toContain(
      "Row 4, column daily_return: Daily return cannot be ≤ -100%.",
    );
    expect(text).toContain(
      "Row 9, column date: Dates must be strictly increasing.",
    );
    expect(text).not.toContain("failed rule");
    expect(text).not.toContain("daily_return_lower_bound");
    expect(text).not.toContain("monotonic_dates");
  });

  it("🔴 the COLUMN-LESS producer shape renders cleanly — no 'nan', no dangling clause", () => {
    // What `csv_validator.py` emits for a DATAFRAME-level check: the column
    // clause is omitted entirely rather than filled with the float NaN pandera
    // reports. Pre-161-03 this arrived as "Column 'nan' failed rule …".
    //
    // ⚠️ 161-REVIEW / CR-02 RE-POINTED THE FIXTURE. It used to carry
    // "Failed rule 'column_in_dataframe' at row 0." and assert that exact
    // string — i.e. it pinned the fabricated ROW number 161-03 left behind
    // after removing the fabricated COLUMN name. Both halves moved: the
    // producer stopped interpolating the absent-row sentinel, and this panel
    // stopped prefixing "Row 0:" onto it. The row-clause pin now lives in the
    // dedicated case below.
    renderWire({
      code: "CSV_VALIDATION_FAILED",
      human_message: "Your file did not pass validation.",
      debug_context: {
        pandera_errors: [
          {
            rule: "column_in_dataframe",
            row: 0,
            message: "Failed rule 'column_in_dataframe'.",
          },
        ],
      },
      correlation_id: null,
    });

    const text = panelText();
    expect(text.length).toBeGreaterThan(20); // the haystack is real
    // 170.1 / D-10: a row persisted before the producer carried `column` reads
    // the rule's label, never the raw producer sentence or a hole in a sentence.
    expect(text).toContain("Your CSV is missing a required column.");
    expect(text).not.toContain("Failed rule");
    expect(text).not.toContain("column_in_dataframe");
    expect(
      text.toLowerCase(),
      "the panel named a column called 'nan' — the float NaN pandera reports " +
        "when there is no column at all",
    ).not.toContain("'nan'");
    expect(
      text,
      "the column clause was emptied instead of removed, leaving a dangling " +
        "pair of quotes where a name used to be",
    ).not.toContain("Column ''");
    // The rule still gets its human label, which is where the actionable
    // information now lives for this rule.
    expect(text).toContain("Your CSV is missing a required column");
  });

  /**
   * ⭐ 161-REVIEW / CR-02 — THE RENDERED `<li>` NAMES NO ROW IT DOES NOT HAVE.
   *
   * This is the LAST line before a human reads it, and it is a second,
   * independent producer of the same defect: even with the server's sentence
   * corrected, the panel's own `Row ${e.row}: ` prefix would have printed
   * "Row 0:" — `0` is the absent-row sentinel and rows here are 1-based.
   *
   * The fixture deliberately carries the CORRECTED server sentence, so this
   * case can only be satisfied by the RENDERER's guard. A fixture still
   * carrying "at row 0" would let the producer fix alone turn it green and this
   * pin would be measuring the wrong layer.
   */
  it("🔴 a row-less breakdown row renders NO 'Row N:' prefix — 0 is the absent-row sentinel", () => {
    renderWire({
      code: "CSV_VALIDATION_FAILED",
      human_message: "Your file did not pass validation.",
      debug_context: {
        pandera_errors: [
          {
            rule: "column_in_dataframe",
            row: 0,
            message: "Failed rule 'column_in_dataframe'.",
          },
        ],
      },
      correlation_id: null,
    });

    const text = panelText();
    expect(text.length).toBeGreaterThan(20); // the haystack is real
    // The line itself still renders — "suppress the prefix" must not be
    // satisfied by dropping the row. 170.1 / D-10: the label stands in for the
    // raw producer sentence.
    expect(text).toContain("Your CSV is missing a required column.");
    expect(
      text,
      "the panel prefixed a row number onto a failure that has no row — the " +
        "invented-number class this phase exists to close, one layer out from " +
        "the invented column name 161-03 removed",
    ).not.toContain("Row 0:");
    expect(text).not.toContain("Row undefined:");
    expect(text).not.toContain("at row 0");
  });

  it("POSITIVE COUNTERPART: a REAL row still gets its 'Row N:' prefix", () => {
    // Without this, "suppress the prefix for row 0" is satisfied by suppressing
    // it for every row — which would delete the panel's row index outright, the
    // single most useful field on a per-row breakdown. The `each row renders
    // its rule, its row index and its message` case above asserts the same
    // property from its own fixture; this one sits beside the negative so the
    // pair reads as the matched set it is.
    renderWire({
      code: "CSV_VALIDATION_FAILED",
      human_message: "Your file did not pass validation.",
      debug_context: {
        pandera_errors: [
          {
            rule: "daily_return_lower_bound",
            row: 1,
            message:
              "Column 'daily_return' failed rule 'daily_return_lower_bound' at row 1.",
          },
        ],
      },
      correlation_id: null,
    });

    const text = panelText();
    // Row 1 is the FIRST real row and the value adjacent to the sentinel — an
    // off-by-one guard that used `> 0` on a 0-based index would drop it.
    expect(text).toContain("Row 1:");
  });

  it("🔴 NO-ECHO: an untrusted cell value smuggled onto a row never reaches the DOM", () => {
    // T-161-07. `failure_case` is the raw failing cell — untrusted CSV
    // content that can carry PII, and this envelope is persisted into
    // strategy_verifications metadata. The producer projects it away; this
    // pins the LAST line of defence, so a future wire change that reintroduced
    // it would be caught where a human would have read it.
    const CELL = "ZZ-PII-acct-4411-Jane-Doe";
    renderWire({
      code: "CSV_VALIDATION_FAILED",
      human_message: "Your file did not pass validation.",
      debug_context: {
        pandera_errors: [
          {
            rule: "currency_usd_or_blank",
            row: 3,
            message:
              "Column 'currency' failed rule 'currency_usd_or_blank' at row 3.",
            column: "currency",
            // The key the wire shape does not have — present here on purpose.
            failure_case: CELL,
          },
        ],
      },
      correlation_id: null,
    });

    const text = panelText();
    // Guard both ends before the substring assertion: `"x".includes("")` is
    // true, so a blanked needle would pass while checking nothing, and an
    // empty haystack would pass for the wrong reason.
    expect(CELL.length).toBeGreaterThan(10);
    expect(text.length).toBeGreaterThan(20);
    expect(
      text,
      "the raw failing cell was rendered — untrusted CSV content on screen " +
        "and, through this envelope, in strategy_verifications metadata",
    ).not.toContain(CELL);
    // …and the row it belongs to DID render, so the pin is not satisfied by
    // the panel dropping the row wholesale.
    expect(text).toContain(
      "Row 3, column currency: Currency must be USD or left blank.",
    );
  });

  it("LONG-TEXT BACKSTOP: a long unlabelled rule never prints raw and does not cost the row index", () => {
    // jsdom cannot measure wrapping, so what is pinned is the thing a truncation
    // would take first: the row index sits BEFORE the sentence and is the only
    // part of the row a user can act on. 170.1-02 / R-3: a rule with no label
    // reads the fallback sentence; the raw key is in NO slot (summary, cause
    // line, list line).
    const LONG_RULE = "an_extremely_long_and_unlabelled_rule_key_".repeat(3);
    const LONG_MESSAGE =
      "Column 'daily_return' failed rule 'an_extremely_long_and_unlabelled_rule_key' at row 12 — " +
      "and the explanation continues at length about exactly which of the many ".repeat(
        4,
      );
    renderWire({
      code: "CSV_VALIDATION_FAILED",
      human_message: "Your file did not pass validation.",
      debug_context: {
        pandera_errors: [{ rule: LONG_RULE, row: 12, message: LONG_MESSAGE }],
      },
      correlation_id: null,
    });

    const text = panelText();
    expect(text).toContain("Row 12: This value does not pass a format check.");
    expect(text).not.toContain("an_extremely_long_and_unlabelled_rule_key");
    expect(text).not.toContain("failed rule");
  });

  it("LONG-TEXT BACKSTOP: a long BESPOKE producer message renders verbatim in its summary and its list item", () => {
    // `parse_error` is emitted at row 0 only (csv_validator.py), so the
    // absent-row shape is the one under test.
    const LONG_BESPOKE =
      "Could not parse CSV: " +
      "the parser explains at length exactly which of the many fields is wrong ".repeat(
        4,
      ).trim();
    renderWire({
      code: "CSV_VALIDATION_FAILED",
      human_message: "Your file did not pass validation.",
      debug_context: {
        pandera_errors: [{ rule: "parse_error", row: 0, message: LONG_BESPOKE }],
      },
      correlation_id: null,
    });

    const panel = screen.getByTestId("wizard-csv-error");
    expect(panel.querySelector("summary")?.textContent).toBe(LONG_BESPOKE);
    expect([...panel.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      LONG_BESPOKE,
    ]);
  });
});

/**
 * 166.1 round-1 WR-01 / SFH MEDIUM-3 (amends 166.1 D-04). Founder decision
 * D-24 rejects every constant positive daily-returns series. That rejection is
 * a FILE-level rule (`row: 0`, the absent-row sentinel) and now has its own
 * key, `daily_returns_constant`. Before, it shared `daily_sharpe_sentinel`,
 * so a 2-row constant upload read:
 *
 *     1 row failed validation
 *     Rule violated: Daily Sharpe > 10 looks unrealistic. Expand below for the
 *     row-level breakdown.
 *
 * Three false statements: no row failed, no Sharpe was measured, and there is
 * no row-level breakdown. The measured wire shape from `validate_csv` on a
 * 5-row constant 0.001 body is the fixture below.
 */
describe("[166.1 WR-01] CsvValidationEnvelope — a file-level rule names no row", () => {
  const CONSTANT = {
    rule: "daily_returns_constant",
    row: 0,
    message:
      "Daily returns do not vary, so the Sharpe is unbounded; a constant positive return is not a realistic track record",
  };

  it("🔴 a constant-returns rejection reads as a file-level failure, with its own label", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [CONSTANT]);
    const panel = screen.getByTestId("wizard-csv-error");
    const text = panel.textContent ?? "";
    expect(text).toContain("Your file failed validation");
    expect(text).toContain("Daily returns never change");
    expect(text).toContain(CONSTANT.message);
    expect(text, "a row count for a rule that names no row").not.toMatch(/\d+ rows? failed validation/);
    expect(text, "a rule that failed only on pseudo-rows carries no count").not.toMatch(/\(\d+ rows?\)/);
    expect(text, "the Sharpe label claims a comparison that was never made").not.toContain(
      "Daily Sharpe > 10",
    );
    expect(text, "points at a row-level breakdown that does not exist").not.toContain(
      "row-level breakdown",
    );
  });

  it("POSITIVE COUNTERPART: a real-row failure keeps its row count and pointer", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [
      { rule: "daily_return_lower_bound", row: 4, message: "Column 'daily_return' failed rule 'daily_return_lower_bound' at row 4." },
    ]);
    const text = screen.getByTestId("wizard-csv-error").textContent ?? "";
    expect(text).toContain("1 row failed validation");
    expect(text).toContain("row-level breakdown");
    expect(text).toContain("(1 row)");
    expect(text, "singular for one real row (COPY-05)").not.toContain("(1 rows)");
  });

  it("a mixed payload counts only the real rows", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [
      CONSTANT,
      { rule: "monotonic_dates", row: 5, message: "Column 'date' failed rule 'monotonic_dates' at row 5." },
    ]);
    const text = screen.getByTestId("wizard-csv-error").textContent ?? "";
    expect(text).toContain("1 row failed validation");
    expect(text).not.toContain("2 rows failed validation");
  });
});

/**
 * 170.1 / D-10 (UI-SPEC "Copy - CSV errors"): a `column_in_dataframe` row that
 * carries the schema's `column` reads "Your file has no {column} column." with
 * the column in the data voice, and no raw pandera rule name reaches the DOM.
 *
 * ⚠️ Expected strings are HAND-TYPED. The `<li>` text is read through
 * `textContent` because the column sits inside its own `<span>`.
 */
describe("[170.1 D-10] CsvValidationEnvelope — a missing column is named in plain words", () => {
  const MISSING = [
    { rule: "column_in_dataframe", row: 0, message: "Your file has no side column.", column: "side" },
    { rule: "column_in_dataframe", row: 0, message: "Your file has no qty column.", column: "qty" },
  ];

  const lineTexts = () =>
    [...screen.getByTestId("wizard-csv-error").querySelectorAll("li")].map(
      (li) => li.textContent,
    );

  it("🔴 each row with a column renders one sentence, the column in font-metric", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", MISSING, "trades");

    expect(lineTexts()).toEqual([
      "Your file has no side column.",
      "Your file has no qty column.",
    ]);
    const mono = [
      ...screen.getByTestId("wizard-csv-error").querySelectorAll("li .font-metric"),
    ].map((el) => el.textContent);
    expect(mono, "the column name must sit in Geist Mono (font-metric)").toEqual(["side", "qty"]);
  });

  it("no raw pandera rule name or producer sentence anywhere in the DOM, titles included", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", MISSING, "trades");

    const panel = screen.getByTestId("wizard-csv-error");
    const titles = [...panel.querySelectorAll("[title]")].map((el) => el.getAttribute("title"));
    const haystack = `${panel.textContent}\n${titles.join("\n")}`;
    expect(haystack.length).toBeGreaterThan(20);
    expect(haystack).not.toContain("column_in_dataframe");
    expect(haystack).not.toContain("Failed rule");
  });

  it("the column is React text, never HTML", () => {
    renderEnvelope(
      "CSV_VALIDATION_FAILED",
      "Your file did not pass validation.",
      [{ rule: "column_in_dataframe", row: 0, message: "x", column: "<b>side</b>" }],
      "trades",
    );
    const panel = screen.getByTestId("wizard-csv-error");
    expect(panel.querySelector("li b")).toBeNull();
    expect(lineTexts()).toEqual(["Your file has no <b>side</b> column."]);
  });

  it("a row persisted before the producer carried `column` reads the label, not a sentence with a hole", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [
      { rule: "column_in_dataframe", row: 0, message: "Failed rule 'column_in_dataframe'." },
    ]);
    expect(lineTexts()).toEqual(["Your CSV is missing a required column."]);
    expect(panelText()).not.toMatch(/no\s+column/);
  });
});

/**
 * 170.1-02 / R-2 (founder decision 2026-10-15, option 1; UI-SPEC "zero-one-many"
 * row): "Check the file format you selected." renders exactly once, directly
 * after the cause line, when every required column of the selected format other
 * than `date` is missing.
 */
describe("[170.1-02 R-2] CsvValidationEnvelope — the format hint", () => {
  const HINT = "Check the file format you selected.";
  const missing = (...cols: string[]): TestRow[] =>
    cols.map((column) => ({
      rule: "column_in_dataframe",
      row: 0,
      message: `Your file has no ${column} column.`,
      column,
    }));

  it("🔴 the routed specimen (date,daily_return under Trade list) shows the hint exactly once, after the cause line", () => {
    renderEnvelope(
      "CSV_VALIDATION_FAILED",
      "Your file did not pass validation.",
      missing("side", "qty", "price", "symbol", "currency"),
      "trades",
    );
    expect(screen.queryAllByText(HINT)).toHaveLength(1);
    // Five lines, one hint: it is per envelope, never per column.
    expect(
      screen.getByTestId("wizard-csv-error").querySelectorAll("li"),
    ).toHaveLength(5);
    const hint = screen.getByText(HINT);
    expect(hint.previousElementSibling?.textContent).toMatch(/^Your file has no side, qty, price/);
  });

  it("a Trade list file missing only some non-date columns shows no hint", () => {
    renderEnvelope(
      "CSV_VALIDATION_FAILED",
      "Your file did not pass validation.",
      missing("side", "qty"),
      "trades",
    );
    expect(screen.queryByText(HINT)).toBeNull();
    expect(panelText()).toContain("Your file has no side column.");
  });

  it("no format prop, no hint", () => {
    renderEnvelope(
      "CSV_VALIDATION_FAILED",
      "Your file did not pass validation.",
      missing("side", "qty", "price", "symbol", "currency"),
    );
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it("legacy rows without `column` give the hint nothing to read", () => {
    renderEnvelope(
      "CSV_VALIDATION_FAILED",
      "Your file did not pass validation.",
      [{ rule: "column_in_dataframe", row: 0, message: "Failed rule 'column_in_dataframe'." }],
      "daily_returns",
    );
    expect(screen.queryByText(HINT)).toBeNull();
  });
});

/**
 * 170.1-02 / R-3 — other rules are composed from CSV_RULE_LABELS for
 * PANDERA-BUILT rows only; bespoke producer messages render verbatim; no raw
 * rule identifier reaches any slot.
 *
 * ⚠️ Every expected line is HAND-TYPED.
 */
describe("[170.1-02 R-3] CsvValidationEnvelope — other-rule lines from labels", () => {
  const lines = () =>
    [...screen.getByTestId("wizard-csv-error").querySelectorAll("li")].map(
      (li) => li.textContent,
    );
  const titleAttrs = () =>
    [...screen.getByTestId("wizard-csv-error").querySelectorAll("[title]")].map(
      (el) => el.getAttribute("title"),
    );
  const render1 = (row: TestRow) =>
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [row]);

  it("🔴 not_nullable with a row and a column: 'Row 3, column daily_return: <label>.'", () => {
    render1({
      rule: "not_nullable",
      row: 3,
      column: "daily_return",
      message: "Column 'daily_return' failed rule 'not_nullable' at row 3.",
    });
    expect(lines()).toEqual(["Row 3, column daily_return: A required value is blank."]);
    expect(panelText()).not.toContain("not_nullable");
  });

  it("the other three shapes: row only, column only, neither", () => {
    render1({ rule: "not_nullable", row: 3, message: "Failed rule 'not_nullable' at row 3." });
    expect(lines()).toEqual(["Row 3: A required value is blank."]);
    cleanup();
    render1({ rule: "not_nullable", row: 0, column: "qty", message: "Column 'qty' failed rule 'not_nullable'." });
    expect(lines()).toEqual(["Column qty: A required value is blank."]);
    cleanup();
    render1({ rule: "not_nullable", row: 0, message: "Failed rule 'not_nullable'." });
    expect(lines()).toEqual(["A required value is blank."]);
  });

  it("🔴 the producer's capital-F form 'Failed rule ...' is composed too and never renders raw (checker I2)", () => {
    render1({
      rule: "not_nullable",
      row: 3,
      column: "daily_return",
      message: "Failed rule 'not_nullable' at row 3.",
    });
    expect(lines()).toEqual(["Row 3, column daily_return: A required value is blank."]);
    expect(panelText()).not.toContain("Failed rule");
    expect(panelText()).not.toContain("failed rule");
  });

  it("coerce_dtype('...') resolves the coerce_dtype label in every slot", () => {
    render1({
      rule: "coerce_dtype('datetime64[ns]')",
      row: 2,
      column: "date",
      message: "Column 'date' failed rule 'coerce_dtype('datetime64[ns]')' at row 2.",
    });
    expect(lines()).toEqual(["Row 2, column date: A value is not a valid date or number."]);
    const text = panelText();
    expect(text).toContain("A value is not a valid date or number (1 row)");
    expect(text).not.toContain("(1 rows)");
    expect(text).not.toContain("coerce_dtype");
    expect(text).not.toContain("datetime64");
  });

  it("dtype('...') resolves the dtype label", () => {
    render1({
      rule: "dtype('float64')",
      row: 5,
      message: "Failed rule 'dtype('float64')' at row 5.",
    });
    expect(lines()).toEqual(["Row 5: A value has the wrong type for its column."]);
    expect(panelText()).not.toContain("float64");
  });

  it("🔴 a rule with no label reads the fallback sentence; the raw name is in no slot", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [
      { rule: "mystery_rule", row: 4, message: "Column 'x' failed rule 'mystery_rule' at row 4." },
      { rule: "other_mystery", row: 6, message: "Column 'y' failed rule 'other_mystery' at row 6." },
    ]);
    const text = panelText();
    expect(lines()).toEqual([
      "Row 4: This value does not pass a format check.",
      "Row 6: This value does not pass a format check.",
    ]);
    // summary, multi-rule cause line, list line and every title attribute
    expect(text).toContain("Across 2 rule categories:");
    expect(text).not.toContain("mystery_rule");
    expect(text).not.toContain("other_mystery");
    expect(titleAttrs().join("\n")).not.toContain("mystery");
  });

  it("two bespoke producer messages render byte for byte in the list", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [
      TOO_MANY_ROWS,
      DATE_FORMAT_AMBIGUOUS,
    ]);
    expect(lines()).toEqual([TOO_MANY_ROWS.message, DATE_FORMAT_AMBIGUOUS.message]);
  });
});

/**
 * 170.1 round-1 WR-01 + WR-02. The producer itself emits four rules that have
 * no `CSV_RULE_LABELS` entry (`too_many_rows`, `empty`, `parse_error`,
 * `date_format_ambiguous`). The UI-SPEC fallback "This value does not pass a
 * format check" is written for an unknown PANDERA rule and is FALSE for them: a
 * 7300-row upload used to read "Rule violated: This value does not pass a
 * format check. We checked the whole file, so no single row is at fault."
 *
 * Specimens are the producer's real messages (see the specimens module). For
 * each rule the whole panel is pinned: headline, cause line (absent), summary
 * and list item. No new copy: the only words are the producer's own.
 */
describe("[170.1 round-1 WR-01/WR-02] CsvValidationEnvelope — bespoke producer rules never read the pandera fallback", () => {
  const paragraphs = () =>
    [...screen.getByTestId("wizard-csv-error").querySelectorAll("p")].map(
      (p) => p.textContent,
    );

  it.each(BESPOKE_SPECIMENS.map((s) => [`${s.rule}: ${s.message.slice(0, 40)}`, s] as const))(
    "🔴 %s: headline, no cause line, producer sentence as summary and list item",
    (_name, specimen) => {
      renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [
        specimen,
      ]);
      const panel = screen.getByTestId("wizard-csv-error");

      // headline, then ONLY the correlation marker: no cause line claims a label
      // A specimen that names a row counts it.
      const headline = specimen.row > 0 ? "1 row failed validation" : "Your file failed validation";
      expect(paragraphs()).toEqual([headline, "correlation_id: —"]);
      expect(panel.querySelector("summary")?.textContent).toBe(
        specimen.row > 0 ? `${specimen.message} (1 row)` : specimen.message,
      );
      expect([...panel.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
        specimen.row > 0 ? `Row ${specimen.row}: ${specimen.message}` : specimen.message,
      ]);

      const text = panel.textContent ?? "";
      expect(text, "the unknown-pandera-rule fallback is false for a producer rule").not.toContain(
        UNKNOWN_PANDERA_RULE_FALLBACK,
      );
      expect(text).not.toContain("Rule violated");
      expect(text).not.toContain(specimen.rule);
    },
  );

  it("the 7300-row specimen reads the row limit and nothing about a format check", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [
      TOO_MANY_ROWS,
    ]);
    expect(screen.getByTestId("wizard-csv-error").textContent).toContain(
      "CSV exceeds the 5000-row limit (got 7300 rows).",
    );
  });

  it("a bespoke message with no text falls back rather than rendering a blank summary", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [
      { rule: "parse_error", row: 0, message: "   " },
    ]);
    expect(screen.getByTestId("wizard-csv-error").querySelector("summary")?.textContent).toBe(
      UNKNOWN_PANDERA_RULE_FALLBACK,
    );
  });

  it("a genuinely unknown PANDERA rule keeps the UI-SPEC fallback in cause line and summary", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [
      { rule: "mystery_rule", row: 4, message: "Column 'x' failed rule 'mystery_rule' at row 4." },
    ]);
    const panel = screen.getByTestId("wizard-csv-error");
    expect(paragraphs()[1]).toBe(
      "Rule violated: This value does not pass a format check. Expand below for the row-level breakdown.",
    );
    expect(panel.querySelector("summary")?.textContent).toBe(
      "This value does not pass a format check (1 row)",
    );
    expect(panel.textContent).not.toContain("(1 rows)");
  });

  it("🔴 two unlabelled pandera rules are named once in the multi-rule line, never 'X, X'", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [
      { rule: "mystery_rule", row: 4, message: "Column 'x' failed rule 'mystery_rule' at row 4." },
      { rule: "other_mystery", row: 6, message: "Column 'y' failed rule 'other_mystery' at row 6." },
    ]);
    expect(paragraphs()[1]).toBe(
      "Across 2 rule categories: This value does not pass a format check.",
    );
  });

  it("a bespoke rule beside a labelled rule names each by its own words in the multi-rule line", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [
      DATE_FORMAT_AMBIGUOUS,
      { rule: "monotonic_dates", row: 5, message: "Column 'date' failed rule 'monotonic_dates' at row 5." },
    ]);
    const panel = screen.getByTestId("wizard-csv-error");
    expect(paragraphs()[1]).toBe(
      "Across 2 rule categories: Could not determine the date format — these dates are ambiguous (each could be DD/MM/YYYY or MM/DD/YYYY). Please re-upload with ISO dates in YYYY-MM-DD format, Dates must be strictly increasing.",
    );
    expect(panel.textContent).not.toContain(UNKNOWN_PANDERA_RULE_FALLBACK);
    expect([...panel.querySelectorAll("summary")].map((s) => s.textContent)).toEqual([
      DATE_FORMAT_AMBIGUOUS.message,
      "Dates must be strictly increasing (1 row)",
    ]);
    expect(panel.textContent).not.toContain("(1 rows)");
  });

  it("an empty upload and a parse failure each read their own sentence", () => {
    renderEnvelope("CSV_VALIDATION_FAILED", "Your file did not pass validation.", [
      EMPTY_NO_FILE,
      PARSE_ERROR,
    ]);
    expect(paragraphs()[1]).toBe(
      "Across 2 rule categories: No file uploaded, Could not parse CSV: Error tokenizing data. C error: Expected 2 fields in line 3, saw 4.",
    );
  });
});
