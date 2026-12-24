import { MAGNITUDE_CAPS } from "@/lib/closed-sets";
import { isValidDollar } from "@/lib/dollar-validation";

export type StrategyDetailField =
  | "description"
  | "leverage_range"
  | "aum"
  | "max_capacity";

const DOLLAR_RULE =
  "Enter an amount from $0 to under $1 trillion, or leave it empty.";

/**
 * The rules for the free-typed fields of the strategy edit form, read by the form
 * (message beside the field) and by `PATCH /api/strategies/[id]` (the control), so
 * the two cannot disagree. An absent value is allowed: every one of these is optional.
 * `null` means every field may be stored.
 */
export function strategyDetailErrors(
  values: Partial<Record<StrategyDetailField, unknown>>,
): Partial<Record<StrategyDetailField, string>> | null {
  const errors: Partial<Record<StrategyDetailField, string>> = {};
  const text = (field: "description" | "leverage_range", max: number) => {
    const value = values[field];
    if (value == null) return;
    if (typeof value !== "string" || value.length > max) {
      errors[field] = `Keep this to ${max.toLocaleString("en-US")} characters.`;
    }
  };
  text("description", MAGNITUDE_CAPS.MAX_DESCRIPTION_CHARS);
  text("leverage_range", MAGNITUDE_CAPS.MAX_NAME_CHARS);
  for (const field of ["aum", "max_capacity"] as const) {
    if (values[field] != null && !isValidDollar(values[field])) {
      errors[field] = DOLLAR_RULE;
    }
  }
  return Object.keys(errors).length > 0 ? errors : null;
}
