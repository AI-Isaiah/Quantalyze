-- No rollback for 20261224058600_empty_unused_stored_login.sql (Phase 305 ACCESSLOCK): it empties two
-- fields of a finished check, and their old values are not kept anywhere.
SELECT 1;
