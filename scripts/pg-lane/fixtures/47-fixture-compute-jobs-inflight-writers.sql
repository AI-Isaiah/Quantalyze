-- Phase 269 RECOMPUTE, round-4 migration-review fix: the pg-lane's compute_jobs stand-in for
-- the refresh-snapshot gate.
--
-- WHY THIS FIXTURE EXISTS. restore_refresh_snapshot (migration 20261209150000) now reads
-- compute_jobs (id, strategy_id, kind, status) to answer 'superseded' while another compute
-- job that writes the series or the headline is in flight for the strategy. The gate's apply
-- list is the strategy_analytics + series lane and does not load the compute-jobs queue
-- migration, which pulls the portfolios, api_keys and kind-registry chain with it. So the lane
-- gets a table of only the four columns the function names.
--
-- NO foreign key, no kind CHECK and no in-flight unique index on the stand-in, on purpose: the
-- gate seeds rows only to be read, and the local-stack lane runs the same file against the real
-- table, which carries those constraints and which this fixture never touches (a lane that
-- already has compute_jobs makes the CREATE a no-op).
--
-- ONLY THIS GATE applies it. Do NOT add it to a gate that also applies the real
-- compute_jobs queue migration: that migration is CREATE TABLE IF NOT EXISTS, so a stand-in
-- created first would suppress the real table.
CREATE TABLE IF NOT EXISTS public.compute_jobs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  strategy_id UUID,
  kind        TEXT NOT NULL,
  status      TEXT NOT NULL
);
