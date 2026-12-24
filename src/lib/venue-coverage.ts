/**
 * What each venue's reader counts toward a strategy's returns, said on the key step.
 *
 * The captions said "Spot + Linear + Inverse supported" for Bybit and "Spot + USDⓈ-M Futures +
 * COIN-M Futures supported" for Binance, while the reader asks Bybit for `linear` only and
 * Binance for the USDⓈ-M futures income only: a manager trading the rest got a record without
 * it. From the first daily mark on, the series follows that mark (`nav_marks.py`), which
 * can hold more than those contracts, so the sentences do not say that the rest never counts.
 * OKX: spot and margin bills are asked for, but one non-zero bill in a coin refuses the read, and
 * OKX charges a spot buy's fee in the coin bought, so neither is promised.
 * `venue-coverage.test.ts` ties each sentence to the lists in the analytics service.
 */
export const VENUE_COVERAGE = {
  binance:
    "From your trade history we count USDⓈ-M futures, not spot, margin, COIN-M futures or options. After you connect, we also read your spot wallet and the open profit of your USDⓈ-M positions once a day.",
  okx: "Perpetuals and futures settled in USDT or USDC. An account with results or fees in another coin usually cannot be read. Options are not supported. Passphrase required.",
  bybit:
    "From your trade history we count USDT and USDC perpetuals and futures, not spot, inverse contracts or options. After you connect, we also read the account's value once a day.",
  deribit: "Perpetuals, futures, options and spot.",
  sfox: "Spot account. A single read-only API token, no secret.",
  mt5: "Live investor (read-only) login. Forex & CFD.",
} as const;
