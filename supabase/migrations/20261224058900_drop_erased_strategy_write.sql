-- Phase 308: a trade inserted for a user whose account was erased is dropped, not stored.
--
-- sanitize_user blanks raw_data, exchange_order_id and exchange_fill_id on the subject's trades. The rows are written by
-- the worker, with no user involved, so the rule sits on the table and covers every writer. It is the pattern of
-- drop_erased_allocator_write (20261222230000), which explains it in full; here the owner is the strategy's.
--
-- THE MARKER is the ban sanitize_user writes to auth.users, which no user can edit.
-- FOR SHARE orders the two. sanitize_user updates the profiles row before it blanks the trades, so a write that got in
-- first makes the erasure wait and is then blanked, and a write that comes later waits, reads the ban and is dropped.
-- NO DEADLOCK: a write takes the profiles lock before its trades rows. public.sync_trades deletes daily rows first, but
-- those hold none of the three fields, so sanitize_user never locks them.
-- INSERT is enough. No writer updates a trade, and an upsert fires BEFORE INSERT first: for an erased owner it neither
-- inserts nor updates. A trigger on plain UPDATE would take the locks in the reverse order.
-- The write is dropped, not refused: a refusal would make the worker retry a job that can never succeed.
--
-- Rollback: supabase/migrations/down/20261224058900-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.drop_erased_strategy_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_owner uuid;
BEGIN
  SELECT user_id INTO v_owner FROM strategies WHERE id = NEW.strategy_id;
  PERFORM 1 FROM profiles WHERE id = v_owner FOR SHARE;
  -- A second statement on purpose: it reads a fresh snapshot after the wait above, so it sees a ban just committed.
  IF EXISTS (SELECT 1 FROM auth.users
              WHERE id = v_owner AND banned_until = '9999-12-31 00:00:00+00'::timestamptz) THEN
    RAISE LOG '%: a write for an erased user was dropped', TG_TABLE_NAME;
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.drop_erased_strategy_write() FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public.drop_erased_strategy_write() IS
  'Phase 308: BEFORE INSERT trigger function of trades. Drops (and logs, naming no id) a row whose strategy belongs to a user sanitize_user has erased. Takes the owner''s profiles row FOR SHARE, which orders it against sanitize_user.';

CREATE TRIGGER trades_drop_erased
  BEFORE INSERT ON public.trades
  FOR EACH ROW EXECUTE FUNCTION public.drop_erased_strategy_write();

COMMIT;
