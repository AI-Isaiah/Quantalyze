# Phase 302: NOCAPDAY - Context

**Gathered:** 2026-12-23, from the ROADMAP section, 289-13-SUMMARY.md "Follow-up: q2-backend" and the code at `6a772e2c8`. No question was put to the founder.
**Status:** Ready for planning

<domain>
A `nonpositive` entry of `payload.key_omissions` says which day the key first had no capital, so My allocation can print 288's no-capital line for it. Nothing else in the compose moves.
</domain>

<decisions>
- **D-01 (split).** PR-A is the backend, off `main`. PR-B is the UI half, stacked on held PR #1564 and held with it (P-12).
- **D-02 (field).** The entry gains `day`, an ISO `YYYY-MM-DD` string, the field and format of a `no_capital_exited_keys` entry. A day that is not known is written `day: null`, the form `failing_key_exits` and `unpriced_native_keys` already use. Only `nonpositive` entries gain it; every other reason keeps its two fields.
- **D-03 (which day).** The first day of the run of zero-or-below levels that ends on the key's stored realized terminal day. The levels are the writer's own: the stored terminal rolled back through the row's `composed_flows` and `composed_day_pnl` (`level_prev = level - flow - P&L`).
- **D-04 (when it is not known).** `null` when: no stored terminal or no writer basis; the terminal is above zero (the writer never saw the account empty); a flow, a P&L or a return is dated after the terminal; the terminal day or a flow day has no stored P&L; the stored days never show capital before the run; a P&L or a withdrawal is booked on a later day of the run (review round 1: the levels are realized balances at the end of a day, so the account still held something); or, on a venue whose terminal is the live read itself (`LEDGER_PROOF_VENUES`, MT5), the key's own deal ledger does not agree with the terminal. The read time (`anchor_asof`), the last return day and the compose's run day are never used as a stand-in.
- **D-04 limits, both read `null` or are recorded, neither is a guess.** (1) A key with a stored NAV mark always reads `null`: its row ends on the last mark, a mark is never zero or dust, and OKX, Bybit, Binance and sFOX rows carry no writer basis at all. So a day appears only for an MT5 or Deribit key that was never marked. Closing this needs the per-key derive to store the day itself. (2) An unmarked key whose position was open when its balance reached zero, and that has booked no P&L or withdrawal since, reads the day the balance reached zero; the row holds no trace of that open profit. (3) A deposit and a withdrawal of the same amount on one later UTC day leave one net flow of about zero, so the earlier day stands.
- **D-05 (who computes it).** `job_worker.py`, from the stored row, before the no-capital rule edits any input. The compose only copies it onto the entry.
- **D-06 (freeze).** PR-A changes no level, terminal, return, flag or degrade reason, so it moves no MT5 figure.

### Claude's Discretion
Names, and one cent as the size under which a level is not capital (float residue).
</decisions>

<canonical_refs>
- `.planning/phases/289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap/289-13-SUMMARY.md`, section "Follow-up for the phase agent to book: q2-backend"
- `.planning/phases/289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap/289-CONTEXT.md`, founder rulings 2026-12-21
- `.planning/phases/155.2-liveparity-on-a-trading-day-our-mt5-numbers-match-the-termin/155.2-CONTEXT.md`
</canonical_refs>

<deferred>
None.
</deferred>
