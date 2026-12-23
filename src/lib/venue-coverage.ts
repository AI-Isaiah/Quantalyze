/**
 * What each venue's reader counts toward a strategy's returns, said on the key step.
 *
 * The captions said "Spot + Linear + Inverse supported" for Bybit and "Spot + USDⓈ-M Futures +
 * COIN-M Futures supported" for Binance, while the reader asks Bybit for `linear` only and
 * Binance for the USDⓈ-M futures income only: a manager trading the rest got a record without
 * it. `venue-coverage.test.ts` ties each sentence to the lists in the analytics service.
 */
export const VENUE_COVERAGE = {
  binance:
    "USDⓈ-M futures. Spot, COIN-M futures and options trades do not count toward the returns.",
  okx: "Perpetuals, futures, margin and spot, settled in USDT or USDC. Options and coin-margined contracts are not supported. Passphrase required.",
  bybit:
    "USDT and USDC perpetuals and futures. Spot, inverse contracts and options do not count toward the returns.",
  deribit: "Perpetuals, futures, options and spot.",
  sfox: "Spot account. A single read-only API token, no secret.",
  mt5: "Live investor (read-only) login. Forex & CFD.",
} as const;
