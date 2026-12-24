# Phase 305: ACCESSLOCK - Context

**Gathered:** 2026-12-23
**Status:** Ready for planning

<domain>
## Phase boundary
What the client database roles (`anon`, `authenticated`) can read, write and call directly. Pages and routes keep their behaviour. No new feature.
</domain>

<decisions>
## Implementation decisions
All from the phase brief of 2026-12-23 unless marked "agent's call".

- **D-01** Three PRs. PR-1 is database only and ships first; it does not wait for PR-2. PR-3 (dependencies) is separate from the migrations.
- **D-02** PR-1: `position_snapshots` is owner-only and `anon` holds no grant on it; four server-only functions become service-role only; new functions in `public` are not granted to the client roles by default; no direct UPDATE of `contact_requests` by a client role.
- **D-03** PR-2: `profiles` is readable by its owner plus the counterparty of an intro request, with no `anon` read. Every reader that would break is moved first. Internal fields leave `STRATEGY_PUBLIC_COLUMNS` after their readers are checked.
- **D-04** PR-2: both insert triggers refuse a strategy that is neither published nor the caller's own. Existing rows stay.
- **D-05** PR-2: `strategy_verifications.encrypted_credentials` is emptied when a user is erased or a key is deleted, and no client role can read it. `sanitize_user` is re-based on 20261222230000.
- **D-06** PR-3: anyio 4.14.2, pillow 13.0.0, vite 8.3.7, checked against real advisories and changelogs. rpyc stays.
- **D-07** Every migration has a `supabase/tests` gate that goes red when the fix is undone. migration-reviewer and rls-policy-auditor are clean before a PR is reported ready.
- **D-08** Public repo: records and PR text say what access is tightened and nothing more until the fix is live.
- **D-09** (agent's call) PostgreSQL's built-in EXECUTE to PUBLIC on new functions stays, because it can only be changed for every schema at once. The gate's list of client-callable definer functions covers a migration that forgets its REVOKE.
- **D-10** (agent's call) The `admin_note` read on `contact_requests` moves to PR-2: a public page counts requests with `select("*")`, which a column revoke would break.
- **D-11** (agent's call) The PR-1 plan was written inline from the brief instead of by the planner agents, because the PR is urgent and its scope was already decided.

Added by the coordinator while the phase ran:

- **D-54** The admin sees at review when another user has connected the same exchange account. Admins only, a neutral note, nothing is refused because of it.
- **D-62, D-63, D-64** Internal columns of `strategies` and `strategy_analytics` are read by the server only, owner pages move first, and two unused access rules go.
- A review decision without proof that the figures use the current inputs is refused. The way out is to reject and submit again; there is no new button.
- An uploaded strategy keeps its upload label. The rule sits on the table, so that it covers every writer.
- 2026-12-24: the phase does not close without plan 04. If the founder decides against it or for later, it is booked as its own phase at that moment.
- **OPEN, founder question 4 (2026-12-24):** which fields a person's own data export contains. The export stays as it is until the founder answers. It holds up no migration.
- One small follow-up migration on internal columns is planned, not urgent.
</decisions>
