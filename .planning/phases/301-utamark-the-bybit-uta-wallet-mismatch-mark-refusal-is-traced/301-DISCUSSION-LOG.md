# Phase 301: UTAMARK - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-20
**Phase:** 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
**Areas discussed:** How SC-1 is measured on PROD, whether the key's BTC counts

The phase agent has no AskUserQuestion. It reported the two questions to the coordinator, who asked the founder and relayed the answers on 2026-12-20.

---

## How SC-1 is measured on PROD

| Option | Description | Selected |
|--------|-------------|----------|
| Probe first (Recommended) | A read-only, ratios-and-booleans probe ships as its own PR, is merged by the main session and run once on the Railway worker; the fix is planned after its output | ✓ |
| Fix from the docs | Fix without a venue measurement; the docs do not say whether `totalWalletBalance` carries the collateral value ratio | |

**User's choice:** "Yes, probe first (Recommended)"

---

## Whether the key's BTC counts

| Option | Description | Selected |
|--------|-------------|----------|
| Count BTC (Recommended) | Non-stable collateral on Bybit counts in the key's anchor at the stored daily BTC close from the change day, with a P-7 / FX-07 basis-change marker; supersedes the Phase 231 scope note under P-3 and P-14 | ✓ |
| Keep BTC out | Fix `uta_wallet_mismatch` only; `wallet_basis_mismatch` then still refuses the key, so criterion 2 fails | |

**User's choice:** "Yes, count BTC (Recommended)"

---

## Decided autonomously

[auto] [Probe] — Q: "Which file and pattern does the probe follow?" → Selected: "A new scripts/utamark_probe.py modelled on bybitreads_probe.py and bybit_upnl_probe.py" (reversible technical — decided autonomously: a new script no runtime path imports)
[auto] [Probe] — Q: "How are the comparisons printed?" → Selected: "Signed relative differences and ratios at 3 significant figures, booleans and closed tokens only" (reversible technical — decided autonomously: output format of a one-shot script)
[auto] [Probe] — Q: "Which venue reads does it make?" → Selected: "fetch_balance, account info, collateral-info, the public tier list and one ticker per held non-stable coin, GET only, each at most once" (reversible technical — decided autonomously: read set of a script)
[auto] [Probe] — Q: "How does it run?" → Selected: "Once on the backfill worker through a temporary start-command wrapper with fingerprint check and immediate restore, as Phase 231 plan 02" (reversible technical — decided autonomously: the established procedure, restored afterwards)
[auto] [Probe] — Q: "Which gates need PROOF-01?" → Selected: "Redaction, read-only and the verdict logic" (reversible technical — decided autonomously: test design inside one PR)

## Claude's Discretion

- The probe's verdict vocabulary names, record keys and test layout.

## Deferred Ideas

- The fix plans, until the probe output is back.
