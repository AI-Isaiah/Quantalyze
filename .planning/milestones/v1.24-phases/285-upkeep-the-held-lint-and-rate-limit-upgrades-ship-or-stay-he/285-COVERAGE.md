# API Coverage — Upstash (`@upstash/ratelimit` 2.0.8 → 2.2.4, `@upstash/redis` → ^1.41.1)

> Phase 285 adds no new external integration. It upgrades an SDK the app already uses: every capability called before the upgrade is still called after it, and none is added or removed. LINT-01 and UPKP-04 touch no external API.
>
> Shebang evidence: on 2026-12-07 a real Upstash instance accepted the `allow-key-locking` flag. That instance is the local env's; it is not confirmed to be PROD's. See 285-CONTEXT.md.

| capability | decision | reason |
|---|---|---|
| existing Ratelimit limiters (three call sites) | INTEGRATE | unchanged callers; 285-02 pins the 2.2.4 answers |
| EVALSHA, NOSCRIPT, then shebang EVAL on Upstash hosts | INTEGRATE | 2.2.4 internal wire path; a real Upstash instance accepted the flag; 285-02 adds a wire-form pin test |
| breaker keys over @upstash/redis (resilient-fetch) | INTEGRATE | existing; 285-03 re-reads the claims measured on 2.0.8 |
| unused 2.2.x features (dynamic limits, deny lists) | OPT-OUT | no caller needs them; adopting one is a feature, not an upkeep bump |
