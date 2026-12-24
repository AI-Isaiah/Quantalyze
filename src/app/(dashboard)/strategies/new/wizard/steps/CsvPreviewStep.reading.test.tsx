/** @vitest-environment jsdom */
/**
 * Phase 315 (NUM-02 / VEN-48): a CSV with 0.30 meaning 0.30% was read as 30% a day and
 * nothing said so. No number in the file can settle the unit, so the step states how it was
 * read, shows what that leads to, lets the manager state the other unit, and goes on only
 * after a yes.
 */
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CSV_READING_COPY, WIZARD_ERROR_COPY } from "@/lib/wizardErrors";
import { CsvPreviewStep, readingFigures, type ReturnUnitRead } from "./CsvPreviewStep";

type Series = { date: string; daily_return: number }[];

const AS_DECIMAL: Series = [
  { date: "2026-01-05", daily_return: 0.3 },
  { date: "2026-01-06", daily_return: -0.2 },
  { date: "2026-01-07", daily_return: 0.1 },
];
const AS_PERCENT: Series = AS_DECIMAL.map((r) => ({ ...r, daily_return: r.daily_return / 100 }));

const preview = (return_unit: ReturnUnitRead | null | undefined) => ({
  row_count: 3,
  date_range: ["2026-01-05", "2026-01-07"] as [string, string],
  columns_detected: ["date", "daily_return"],
  first_rows: [],
  last_rows: [],
  return_unit,
});

const onContinue = vi.fn();
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  onContinue.mockReset();
});

/** Holds what `WizardClient` holds, so a new reading comes back in as props. */
function Harness(props: {
  unit?: ReturnUnitRead | null;
  series?: Series;
  fmt?: "daily_returns" | "daily_nav" | "trades";
}) {
  const [state, setState] = useState({
    preview: preview("unit" in props ? props.unit : "decimal") as Parameters<
      typeof CsvPreviewStep
    >[0]["preview"],
    series: "series" in props ? props.series : AS_DECIMAL,
  });
  return (
    <CsvPreviewStep
      preview={state.preview}
      series={state.series}
      fmt={props.fmt ?? "daily_returns"}
      strategyName="Reading"
      validationPassed
      file={new File(["date,daily_return"], "returns.csv", { type: "text/csv" })}
      wizardSessionId="00000000-0000-4000-8000-000000000001"
      onReread={setState}
      onBack={() => {}}
      onContinue={onContinue}
    />
  );
}

const answer = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
const switchUnit = () => fireEvent.click(screen.getByTestId("wizard-csv-preview-switch-unit"));
const goOn = () => fireEvent.click(screen.getByTestId("wizard-csv-preview-continue"));
const tick = () => fireEvent.click(screen.getByTestId("wizard-csv-preview-confirm"));

describe("what the file says", () => {
  it("shows the total, the best and the worst day of the rows that will be saved", () => {
    render(<Harness />);
    // 1.3 * 0.8 * 1.1 = 1.144
    expect(screen.getByText("Total return").parentElement).toHaveTextContent("+14.40%");
    expect(screen.getByText("Best day").parentElement).toHaveTextContent("+30.00%");
    expect(screen.getByText("Worst day").parentElement).toHaveTextContent("-20.00%");
    expect(screen.getByText(CSV_READING_COPY.decimal)).toBeInTheDocument();
  });

  it("a year of quiet percent figures read as decimals looks as absurd as it is", () => {
    const year = Array.from({ length: 250 }, () => ({ date: "2026-01-05", daily_return: 0.2 }));
    render(<Harness series={year} />);
    expect(screen.getByText("Total return").parentElement).toHaveTextContent("over 1,000,000%");
  });

  it("has no total once a day lost everything", () => {
    expect(readingFigures([...AS_DECIMAL, { date: "2026-01-08", daily_return: -1.5 }]).total).toBeNull();
  });

  it("offers no other unit where the file leaves no doubt", () => {
    render(<Harness unit="percent_sign" />);
    expect(screen.getByText(CSV_READING_COPY.percent_sign)).toBeInTheDocument();
    expect(screen.queryByTestId("wizard-csv-preview-switch-unit")).toBeNull();
    cleanup();
    render(<Harness unit={null} fmt="daily_nav" />);
    expect(screen.getByText(CSV_READING_COPY.nav)).toBeInTheDocument();
    expect(screen.queryByTestId("wizard-csv-preview-switch-unit")).toBeNull();
  });
});

describe("going on needs a yes", () => {
  it("asks for the tick first, then goes on", () => {
    render(<Harness />);
    goOn();
    expect(onContinue).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(CSV_READING_COPY.confirmFirst);
    tick();
    goOn();
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("a trade list has no returns to confirm", () => {
    render(<Harness fmt="trades" unit={null} series={undefined} />);
    goOn();
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});

describe("stating the other unit", () => {
  it("keeps Back closed until the answer is in, so it cannot land on the next file", async () => {
    let settle: (r: Response) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    render(<Harness />);
    const back = screen.getByTestId("wizard-csv-preview-back");
    switchUnit();
    expect(back).toBeDisabled();
    settle(new Response(JSON.stringify({ ok: false, errors: [] })));
    await waitFor(() => expect(back).toBeEnabled());
  });

  it("has the service read the file again, shows the new figures and takes the yes back", async () => {
    answer({ ok: true, preview: preview("percent"), daily_returns_series: AS_PERCENT });
    render(<Harness />);
    tick();
    switchUnit();
    expect(await screen.findByText(CSV_READING_COPY.percent)).toBeInTheDocument();
    const sent = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(sent.get("return_unit")).toBe("percent");
    expect(sent.get("fmt")).toBe("daily_returns");
    expect(sent.get("file")).toBeInstanceOf(File);
    expect(screen.getByText("Best day").parentElement).toHaveTextContent("+0.30%");
    goOn();
    expect(onContinue).not.toHaveBeenCalled();
  });

  it.each([
    ["a refused file", { ok: false, errors: [] }, 200, CSV_READING_COPY.refused],
    [
      "a day our rules refuse",
      { ok: false, code: "CSV_INVALID_FORMAT", human_message: "The return on 2026-01-05 reads as +1500%." },
      200,
      `${CSV_READING_COPY.refused} The return on 2026-01-05 reads as +1500%.`,
    ],
    [
      "a fault inside the service, sent as a 200,",
      { ok: false, code: "CSV_UPSTREAM_FAIL" },
      200,
      CSV_READING_COPY.failed,
    ],
    [
      "a service that is down",
      { ok: false, code: "CIRCUIT_OPEN" },
      503,
      WIZARD_ERROR_COPY.SERVICE_UNAVAILABLE_RETRY.title,
    ],
    ["an error answer", { ok: false, code: "CSV_UPSTREAM_FAIL" }, 502, CSV_READING_COPY.failed],
    [
      "a service that ignored the unit",
      { ok: true, preview: preview("decimal"), daily_returns_series: AS_DECIMAL },
      200,
      CSV_READING_COPY.failed,
    ],
  ])("%s keeps the reading shown and says so", async (_label, body, status, sentence) => {
    answer(body, status);
    render(<Harness />);
    switchUnit();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(sentence));
    expect(screen.getByText(CSV_READING_COPY.decimal)).toBeInTheDocument();
    expect(screen.getByText("Best day").parentElement).toHaveTextContent("+30.00%");
  });
});
