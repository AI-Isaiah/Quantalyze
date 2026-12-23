-- Migration: the founder's introduction names what kind of decision it is.
-- Phase 305 ACCESSLOCK, found while reviewing the intro route.
--
-- Root cause: public.match_decisions.kind is required and lost its default in 20260516160600, and
-- send_intro_with_decision was not changed with it. Every new introduction from the match queue was
-- refused with 23502 and rolled back whole, so nothing was sent and nothing was stored.
--
-- What changes: the function's one INSERT into match_decisions names `kind`. Nothing else in the
-- body, the signature or the grants changes.
--   With a strategy being replaced     -> bridge_recommended, the kind for a suggested replacement.
--   Without one                        -> voluntary_add, the only kind for a strategy that replaces
--                                         nothing (bridge_recommended requires exactly one original).
-- Readers of the column: the visibility trigger treats both the same, and
-- compute_bridge_outcome_deltas measures an outcome of either shape against the strategy's returns.
--
-- Also: match_decisions.candidate_id becomes ON DELETE SET NULL. Founder decisions name the candidate
-- they came from, and until now none could be stored. With no delete action, the first one would make
-- the erasure of that allocator fail, because sanitize_user deletes their match batches. The decision
-- stays and only loses the link. The nightly clean-up keeps a batch that a decision points at.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST and then
-- AUTO-APPLIES it to PROD. There is NO human stop, so every review happens BEFORE the merge.
-- ⛔ DELIBERATELY NO DATA-READING STEP: only the catalogue is read. The behaviour is proved by
-- supabase/tests/test_contact_requests_insert_intro_authz.sql, which calls the function.
--
-- Rollback: supabase/migrations/down/20261223050000-rollback.sql (manual, off the apply path).
--
-- prod-body-ack: 0e81bb452b719a3d441b199f00d734123f15efc4e163a48c28d02356d50557dc

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.send_intro_with_decision(
  p_allocator_id UUID,
  p_strategy_id UUID,
  p_original_strategy_id UUID,
  p_candidate_id UUID,
  p_admin_note TEXT,
  p_decided_by UUID
) RETURNS TABLE (
  contact_request_id UUID,
  match_decision_id UUID,
  was_already_sent BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing_cr_id UUID;
  v_new_cr_id UUID;
  v_decision_id UUID;
  v_was_already_sent BOOLEAN := false;
BEGIN
  SELECT id INTO v_existing_cr_id
  FROM contact_requests
  WHERE allocator_id = p_allocator_id AND strategy_id = p_strategy_id;

  IF v_existing_cr_id IS NOT NULL THEN
    v_was_already_sent := true;
    v_new_cr_id := v_existing_cr_id;
  ELSE
    INSERT INTO contact_requests (allocator_id, strategy_id, status, message)
    VALUES (p_allocator_id, p_strategy_id, 'pending', p_admin_note)
    RETURNING id INTO v_new_cr_id;
  END IF;

  INSERT INTO match_decisions (
    allocator_id, strategy_id, original_strategy_id, candidate_id, decision,
    founder_note, contact_request_id, decided_by, kind
  ) VALUES (
    p_allocator_id, p_strategy_id, p_original_strategy_id, p_candidate_id, 'sent_as_intro',
    p_admin_note, v_new_cr_id, p_decided_by,
    (CASE WHEN p_original_strategy_id IS NULL THEN 'voluntary_add' ELSE 'bridge_recommended' END)::match_decision_kind
  )
  ON CONFLICT (allocator_id, strategy_id) WHERE decision = 'sent_as_intro' DO NOTHING
  RETURNING id INTO v_decision_id;

  IF v_decision_id IS NULL THEN
    SELECT id INTO v_decision_id
    FROM match_decisions
    WHERE allocator_id = p_allocator_id
      AND strategy_id = p_strategy_id
      AND decision = 'sent_as_intro';
  END IF;

  RETURN QUERY SELECT v_new_cr_id, v_decision_id, v_was_already_sent;
END;
$$;

-- Unchanged since 20261110150000 (CREATE OR REPLACE keeps the ACL); restated so this file stands alone.
REVOKE ALL ON FUNCTION public.send_intro_with_decision(uuid, uuid, uuid, uuid, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_intro_with_decision(uuid, uuid, uuid, uuid, text, uuid) TO service_role;

ALTER TABLE public.match_decisions
  DROP CONSTRAINT IF EXISTS match_decisions_candidate_id_fkey,
  ADD CONSTRAINT match_decisions_candidate_id_fkey
    FOREIGN KEY (candidate_id) REFERENCES public.match_candidates(id) ON DELETE SET NULL;

DO $verify$
DECLARE
  c_fn CONSTANT regprocedure := 'public.send_intro_with_decision(uuid, uuid, uuid, uuid, text, uuid)'::regprocedure;
BEGIN
  IF (SELECT count(*) FROM pg_proc WHERE proname = 'send_intro_with_decision' AND pronamespace = 'public'::regnamespace) <> 1
     OR (SELECT prosrc FROM pg_proc WHERE oid = c_fn) NOT LIKE '%::match_decision_kind%' THEN
    RAISE EXCEPTION 'migration 20261223050000 failed: send_intro_with_decision is overloaded or does not name the decision kind';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.match_decisions'::regclass AND contype = 'f'
                    AND confrelid = 'public.match_candidates'::regclass AND confdeltype = 'n' AND convalidated)
     OR (SELECT count(*) FROM pg_constraint
          WHERE conrelid = 'public.match_decisions'::regclass AND contype = 'f'
            AND confrelid = 'public.match_candidates'::regclass) <> 1 THEN
    RAISE EXCEPTION 'migration 20261223050000 failed: match_decisions.candidate_id must have one foreign key, ON DELETE SET NULL';
  END IF;
  IF has_function_privilege('anon', c_fn, 'EXECUTE') OR has_function_privilege('authenticated', c_fn, 'EXECUTE')
     OR NOT has_function_privilege('service_role', c_fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'migration 20261223050000 failed: send_intro_with_decision must be callable by service_role only';
  END IF;
END
$verify$;

COMMIT;
