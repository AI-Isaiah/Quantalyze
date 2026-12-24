/**
 * 170.1 round-1 WR-02 — the producer's REAL bespoke messages, as test specimens.
 *
 * Hand-typed from the f-strings in `analytics-service/services/csv_validator.py`
 * (the repo's hand-typed-oracle convention) with realistic numbers. Every bespoke
 * rule is emitted as a FILE-level error: `row: 0`, the absent-row sentinel.
 * `parse_error` is never emitted at a real row.
 *
 * Two test files read this module so the specimens cannot drift apart:
 * `CsvValidationEnvelope.test.tsx` (what a user reads) and
 * `CsvValidationEnvelope.producer-parity.test.tsx` (producer to label parity).
 * The parity test also checks the static text of each message against the
 * producer source, so a reworded producer message fails there.
 */
export interface ProducerSpecimen {
  rule: string;
  row: number;
  message: string;
}

/** `MAX_INGEST_ROWS = 5000`; 7300 is about 20 years of daily returns. */
export const TOO_MANY_ROWS: ProducerSpecimen = {
  rule: "too_many_rows",
  row: 0,
  message: "CSV exceeds the 5000-row limit (got 7300 rows).",
};

export const EMPTY_NO_FILE: ProducerSpecimen = {
  rule: "empty",
  row: 0,
  message: "No file uploaded",
};

export const EMPTY_NO_ROWS: ProducerSpecimen = {
  rule: "empty",
  row: 0,
  message: "No data rows found",
};

/** `f"Could not parse CSV: {e}"` with a pandas tokenizer error for `e`. */
export const PARSE_ERROR: ProducerSpecimen = {
  rule: "parse_error",
  row: 0,
  message:
    "Could not parse CSV: Error tokenizing data. C error: Expected 2 fields in line 3, saw 4",
};

/**
 * 170.1 D-10 follow-up: a data row with more fields than the header. Same rule
 * (`parse_error`), a second emission site with its own fixed sentence, which
 * names the problem and never a cell.
 */
export const PARSE_ERROR_LONG_ROW: ProducerSpecimen = {
  rule: "parse_error",
  row: 0,
  message: "Could not parse CSV: a data row has more fields than the header row.",
};

/**
 * 170.1 D-14 (WR-A): two headers that collide once lower-cased (`date,Date,...`).
 * Same rule (`parse_error`), a third emission site. The founder-approved sentence,
 * verbatim; it names no header, because the header text is the user's own.
 */
export const PARSE_ERROR_DUPLICATE_HEADER: ProducerSpecimen = {
  rule: "parse_error",
  row: 0,
  message: "Could not parse CSV: two columns have the same name.",
};

export const DATE_FORMAT_AMBIGUOUS: ProducerSpecimen = {
  rule: "date_format_ambiguous",
  row: 0,
  message:
    "Could not determine the date format — these dates are ambiguous (each could be DD/MM/YYYY or MM/DD/YYYY). Please re-upload with ISO dates in YYYY-MM-DD format.",
};

/** Phase 315: a comma that could mean two things. The cell is shown because it is a number. */
export const NUMBER_FORMAT_UNCLEAR: ProducerSpecimen = {
  rule: "number_format_unclear",
  row: 3,
  message:
    "We cannot tell what the comma in 1,234 means. Write numbers with a point for decimals and without thousands separators, for example 1234.56.",
};

/** One specimen per emission site; `empty` has two, `parse_error` three. */
export const BESPOKE_SPECIMENS: readonly ProducerSpecimen[] = [
  TOO_MANY_ROWS,
  EMPTY_NO_FILE,
  EMPTY_NO_ROWS,
  PARSE_ERROR,
  PARSE_ERROR_LONG_ROW,
  PARSE_ERROR_DUPLICATE_HEADER,
  DATE_FORMAT_AMBIGUOUS,
  NUMBER_FORMAT_UNCLEAR,
];

/** The text `CsvValidationEnvelope` shows for an unknown PANDERA rule. */
export const UNKNOWN_PANDERA_RULE_FALLBACK =
  "This value does not pass a format check";
