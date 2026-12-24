---
phase: 305-accesslock-nobody-can-read-or-change-another-user-s-data-thr
plan: 05
subsystem: database-access
requires:
  - "305-01, 305-02"
provides:
  - "reviewed strategies keep what they were reviewed with, and a decision names the version it saw"
  - "intro requests are created by the server only"
  - "internal strategy, analytics and intro request columns are read by the server only"
requirements-completed: []
completed: 2026-12-24
status: complete
---

# Phase 305 Plan 05: the later steps

The steps that the reviews and the coordinator added after the first three PRs.

## What is live

| Step | PR | Version |
|---|---|---|
| An introduction names its kind | #1632 | 0.133.162.53 |
| Reviewed columns are locked; an account needs approval before a strategy or a share | #1646 | 0.133.162.104 |
| Owner pages read internal columns on the server | #1652 | 0.133.162.110 |
| A sync needs a connected key and no upload label | #1660 | 0.133.162.119 |
| A review decision applies to the version and the figures the reviewer saw | #1664 | 0.133.162.120 |
| An intro request is created by the server only | #1667 | 0.133.162.130 |
| The admin sees when an exchange account is shared | #1668 | 0.133.162.132 |
| Internal strategy and analytics columns are read by the server only | #1669 | 0.133.162.133 |
| An uploaded strategy keeps its upload label | #1670 | 0.133.162.135 |
| The unused route `POST /api/trades/upload` is gone | #1672 | 0.133.162.138 |
| An admin's note on an intro request is read by the server only | #1673 | 0.133.162.139 |
| Signed-in roles read the seven intro request columns the app uses | #1676 | 0.133.162.143 |

## Checked

Each migration has its own gate arms, both database reviewers were clean on the text that merged, and the PROD catalogue was read after each of the last five applies (20261224056600 to 20261224057100). No figure moved.

## Left open

- Which fields a person's own data export contains: founder question 4. The export stays as it is until the answer.
- Plan 04 (#1602).
- One small follow-up migration on internal columns, not urgent.
