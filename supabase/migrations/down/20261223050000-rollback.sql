-- Rollback for 20261223050000_founder_intro_names_its_kind.sql (Phase 305 ACCESSLOCK).
-- MANUAL ONLY: this directory is off the auto-apply path. It restores the body that was live before
-- the migration, which cannot record a new introduction. The grants are unchanged.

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
    founder_note, contact_request_id, decided_by
  ) VALUES (
    p_allocator_id, p_strategy_id, p_original_strategy_id, p_candidate_id, 'sent_as_intro',
    p_admin_note, v_new_cr_id, p_decided_by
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

-- Without a delete action a decision that names a candidate blocks the erasure of its allocator.
ALTER TABLE public.match_decisions
  DROP CONSTRAINT match_decisions_candidate_id_fkey,
  ADD CONSTRAINT match_decisions_candidate_id_fkey
    FOREIGN KEY (candidate_id) REFERENCES public.match_candidates(id);

COMMIT;
