---
phase: 307-mt5resil-one-slow-mt5-answer-no-longer-freezes-the-worker-bu
status: secured
threats_open: 0
audited_at_sha: a4d30e19ca2675804a1c5c62d50bf84fad85eb71
---

# Phase 307 security

The plans carried no threat register, so these six were set for the audit (gsd-security-auditor, by reading). The refused-connect change made after it logs nothing new and touches no lease, login or claim path.

| ID | Threat | Status | Why |
|---|---|---|---|
| T-307-01 | Credentials or account identifiers in the new messages | CLOSED | every timeout text is redacted before the error is built; deferral, silence and build lines carry literals, a job id, an age or a build number |
| T-307-02 | A login or an account read under another job's lease | CLOSED | every session call checks its lease; the login checks again right before the credentials; a late connect is torn down |
| T-307-03 | The second read stores another account's data | CLOSED | the same read runs again from the login, with the login and server checks; nothing of the first run is kept |
| T-307-04 | A silent gateway holds a lane or a deferral for ever | CLOSED | one extra read, every wait bounded, deferral ends at 4 hours |
| T-307-05 | More recycles than the cap, or during another job | CLOSED per process | same once-per-run gate and cap, inside the check's own lease |
| T-307-06 | A deferral touches another worker's claim | CLOSED | own id and claim token; the SQL refuses a mismatch |

Residuals, all older than the phase except R3:

- R1: a login already sent cannot be recalled by the client. The login and server checks catch a switched terminal.
- R2: the recycle cap is counted per process. If a second process runs the session check, the ceiling is 4 an hour.
- R3: if a job is cancelled while it waits for an answer, its probe thread can go on sending `last_error()` until the wait ends. It carries no credential and reads no account data.
