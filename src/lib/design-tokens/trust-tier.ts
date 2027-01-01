/**
 * Phase 17 / DESIGN-01 — Trust-tier badge design tokens.
 *
 * Single source-of-truth for the pill variants used across
 * factsheet headers, marketplace tiles, and the admin /admin/csv-status
 * surface. Framework-neutral (no React import) so this file loads cleanly
 * from Vitest tests, server components, and any future Storybook.
 *
 * Consistency with DESIGN.md is asserted by
 * `tests/a11y/trust-tier-tokens.test.ts` — every hex below MUST appear
 * verbatim in DESIGN.md or that test fails on CI.
 */

/**
 * Trust-tier variant union — canonical declaration. The legacy
 * `@/components/strategy/TrustTierLabel` location re-exports this type
 * for back-compat with existing imports (Phase 15 callers, future
 * Phase 18 consumers). Keep the data and the type co-located in the
 * design-tokens module so any future variant addition is a single-file
 * change.
 *
 * A record has two sources (founder decision 2026-12-30): an exchange key or a CSV. The database
 * column still allows `self_reported`; `asTrustTier` reads it, and anything else, as no source.
 */
export const TRUST_TIERS = ["api_verified", "csv_uploaded"] as const;
export type TrustTier = (typeof TRUST_TIERS)[number];

/** The stored `strategy_verifications.trust_tier`, or null when it proves neither source. */
export function asTrustTier(value: unknown): TrustTier | null {
  return TRUST_TIERS.find((tier) => tier === value) ?? null;
}

/**
 * Phase 111 / CONSTIT-02 — badge-layer provenance union. Widens `TrustTier`
 * with the `composite` discriminator (derived from
 * `data_quality_flags.composite`, NOT a DB `strategy_verifications.trust_tier`
 * value). `TrustTier` above stays the two sources; only the presentation badge
 * layer knows about the `composite` identity.
 */
export type ProvenanceTier = TrustTier | "composite";

/**
 * Per-variant slot palette. `fill` is the inner background (or `#FFFFFF`
 * for outline variants), `text` is the label colour, `border` is the
 * 1px border colour, `label` is the user-facing pill text.
 */
export interface TrustTierTokenSlot {
  readonly fill: string;
  readonly text: string;
  readonly border: string;
  readonly label: string;
}

export const TRUST_TIER_TOKENS = {
  api_verified: {
    fill: "#1B6B5A",
    text: "#FFFFFF", // white on accent — 6.37:1 (AA pass; does NOT hit AAA 7:1)
    border: "#1B6B5A", // accent on white — 6.37:1
    label: "API verified",
  },
  csv_uploaded: {
    fill: "#FFFFFF",
    text: "#4A5568",
    border: "#4A5568",
    label: "CSV uploaded, not verified",
  },
  // Phase 111 / CONSTIT-02: outline pill in text-primary dark navy (#1A1A2E) —
  // a distinct 4th identity that stays inside the restrained palette without
  // stealing the sole accent fill from `api_verified`. Both hexes are already
  // DESIGN.md-allowlisted (Color: Surface #FFFFFF, Text primary #1A1A2E).
  composite: {
    fill: "#FFFFFF",
    text: "#1A1A2E",
    border: "#1A1A2E",
    label: "Composite",
  },
} as const satisfies Record<ProvenanceTier, TrustTierTokenSlot>;

/**
 * What a surface names as the source: the stored tier, else "Composite" for a record joined from
 * several keys, which carries no verification row of its own. A stored tier always wins, so the
 * CSV caveat is never replaced.
 */
export function sourceTier(tier: TrustTier | null | undefined, composite: boolean | undefined): ProvenanceTier | null {
  return tier ?? (composite === true ? "composite" : null);
}

/**
 * The source in words, for a row or a card. Without a source it claims nothing about the manager:
 * null also means that the read of the source failed.
 */
export function sourceWords(tier: ProvenanceTier | null | undefined): string {
  return tier ? TRUST_TIER_TOKENS[tier].label : "Source unavailable";
}
