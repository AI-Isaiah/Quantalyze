---
phase: 303-erasebook
plan: 01
subsystem: database
tags: [postgres, supabase, plpgsql, gdpr, security-definer, trigger, sql-gate, mutation-runner]
requires:
  - phase: 294-keyremoval
    provides: "the 20261221120000 body of sanitize_user and the tombstone gate"
provides:
  - "sanitize_user deletes the subject's allocator_equity_derived rows and scenarios, and again on a repeat call"
  - "public.drop_erased_allocator_write(): BEFORE INSERT on allocator_equity_derived and scenarios, drops a row for a user carrying the erasure ban"
  - "thirteen twinned arms in test_key_lifecycle_tombstone.sql (64 -> 77)"
key-files:
  created:
    - supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql
    - supabase/migrations/down/20261222230000-rollback.sql
    - supabase/schema/functions/drop_erased_allocator_write.sql
  modified:
    - supabase/schema/functions/sanitize_user.sql
    - supabase/tests/test_key_lifecycle_tombstone.sql
    - scripts/check-gdpr-export-coverage.ts
    - src/lib/gdpr-export-manifest.ts
requirements-completed: []
completed: 2026-12-22
---

# Phase 303 Plan 01: erasing a user erases their derived book and saved scenarios Summary

**`sanitize_user` now deletes the subject's derived book and scenarios, a repeat call cleans up, and one trigger function keeps a late worker job or an unexpired token from writing either back.**

## The body diff (`diff old_body new_body`, old = 20261221120000 STEP 16; 0 removed lines)

```diff
32a33,35
>     -- Phase 303 ERASEBOOK: a repeat call also removes a scenario or a derived row that got in after the first erasure.
>     DELETE FROM scenarios WHERE allocator_id = p_user_id;
>     DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id;
109a113,122
>   -- Phase 303 ERASEBOOK: the subject's saved scenarios go too, and their share links with them (scenario_shares
>   -- references scenarios ON DELETE CASCADE). Both tables reference profiles, which this function keeps, so neither was
>   -- ever erased, and get_shared_scenario kept serving an erased user's draft to anyone holding the link.
>   DELETE FROM scenarios WHERE allocator_id = p_user_id;
> 
>   -- Phase 303 ERASEBOOK (294 D-02-2): the subject's derived book goes with them. allocator_equity_derived references
>   -- auth.users only, and this function updates that row and never deletes it, so the cascade never fires here. No
>   -- filter on kind: every row family carries the subject's data, and a new family needs no migration.
>   DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id;
> 
```

Signature, SECURITY DEFINER, `search_path = public, pg_catalog` and COMMENT are unchanged; the ACL pair is restated (service_role only). PROD `md5(prosrc)` equalled the old body's md5 on 2026-12-22.

## RED and GREEN

Command: `bash scripts/pg-lane/run.sh --workdir <tmp> --apply <the gate's RED-UNDER-SETUP list> --gate supabase/tests/test_key_lifecycle_tombstone.sql`

RED, the shipped setup without this migration (pre-fix code):
```
ERROR:  P0001: TEST FAILED (KD-SANITIZE-DERIVED): sanitize_user did not erase the subject's derived equity curve (key delete answer {"msg": null, "ret": 0, "sqlstate": null}, derived rows before the erasure 4 expected 4, sanitize raised none (none) and returned true, equity_curve rows left 1 expected 0).
```
RED, `FOR SHARE` changed to `FOR KEY SHARE` in the migration, restored with `cp` from a byte backup and checked with `cmp`:
```
ERROR:  P0001: TEST FAILED (KD-ERASED-WRITE-LOCK): a derived write did not lock its owner's profiles row, so an open write can outlive an erasure (xmax before 0 expected 0, after 1162 expected non-zero, bodies that say FOR SHARE 0 expected 1).
```
GREEN, the final bytes:
```
NOTICE:  00000: ALL 77 ARMS EXECUTED
```
Twins, `node scripts/mutation-runner/run.mjs --file supabase/tests/test_key_lifecycle_tombstone.sql` on commit e8cadd3aa (`arms: 77/77/0`, `biting: 77`, `lane-invocations: 77`, `No defects in the narrowed scope.`; the narrowed mode exits 2 by design). The runner applies each `RED-UNDER-M` edit written beside its arm to a scratch copy:
```
  arm KD-SANITIZE-HOLDINGS     exit   3  RED (identity ok)  (4.8s)
  arm KD-LIFECYCLE-KEEPS-DERIVED exit   3  RED (identity ok)  (4.8s)
  arm KD-SANITIZE-DERIVED      exit   3  RED (identity ok)  (4.7s)
  arm KD-SANITIZE-DERIVED-FAMILIES exit   3  RED (identity ok)  (4.7s)
  arm KD-SANITIZE-DERIVED-CONTROL exit   3  RED (identity ok)  (4.7s)
  arm KD-ERASED-WRITE-DROPPED  exit   3  RED (identity ok)  (4.8s)
  arm KD-ERASED-WRITE-LIVE-NAME exit   3  RED (identity ok)  (4.9s)
  arm KD-ERASED-WRITE-RENAMED  exit   3  RED (identity ok)  (4.8s)
  arm KD-ERASED-WRITE-LOCK     exit   3  RED (identity ok)  (4.8s)
  arm KD-SANITIZE-REPEAT       exit   3  RED (identity ok)  (4.7s)
  arm KD-SANITIZE-SCENARIOS    exit   3  RED (identity ok)  (4.9s)
  arm KD-SANITIZE-SCENARIOS-CONTROL exit   3  RED (identity ok)  (4.8s)
  arm KD-ERASED-SCENARIO-DROPPED exit   3  RED (identity ok)  (4.8s)
  arm KD-SANITIZE-REPEAT-SCENARIOS exit   3  RED (identity ok)  (4.8s)
```
Export hook: exit 0 with the migration; with the migration file moved away it named `allocator_equity_derived`, `scenarios` and `scenario_shares` as uncovered; the file was moved back and `cmp` was equal.

## Every new or re-pointed arm: its neuter edit and its RED line

Run by the verifier, one lane per arm, with the command under RED and GREEN and the edited copy in place of the migration. `RED-UNDER-M` is the edit, copied from the gate; it is applied to a scratch copy and never to the tree. GREEN on the unedited bytes: `ALL 77 ARMS EXECUTED`.

**KD-SANITIZE-HOLDINGS**
```
RED-UNDER-M: {"arm": "KD-SANITIZE-HOLDINGS", "apply": [{"kind": "edit", "file": "supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql", "find": "  DELETE FROM allocator_holdings WHERE allocator_id = p_user_id;\n", "replace": "", "occurrences": 1}]}
TEST FAILED (KD-SANITIZE-HOLDINGS): sanitize_user did not erase a user whose live key has a holdings row (raised 23503 (update or delete on table "api_keys" violates foreign key constraint "allocator_holdings_api_key_id_fkey" on table "allocator_holdings"), returned NULL, key rows left 2 expected 0, holdings left 1 expected 0). allocator_holdings.api_key_id is ON DELETE RESTRICT, so the holdings must go before the keys.
```

**KD-LIFECYCLE-KEEPS-DERIVED**
```
RED-UNDER-M: {"arm":"KD-LIFECYCLE-KEEPS-DERIVED","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public._kd_twin_wipe_derived() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN DELETE FROM public.allocator_equity_derived WHERE allocator_id = NEW.user_id; RETURN NULL; END $f$"},{"kind":"sql","stmt":"CREATE TRIGGER _kd_twin_wipe_derived AFTER UPDATE ON public.api_keys FOR EACH ROW WHEN (OLD.disconnected_at IS NULL AND NEW.disconnected_at IS NOT NULL AND NEW.deleted_at IS NULL) EXECUTE FUNCTION public._kd_twin_wipe_derived()"}]}
TEST FAILED (KD-LIFECYCLE-KEEPS-DERIVED): a disconnect or a reconnect outside an erasure changed the owner's allocator_equity_derived rows, or did not run (disconnect answer {"msg": null, "ret": true, "sqlstate": null}, reconnect answer {"msg": null, "sqlstate": null}, reconnected rows 1 expected 1, derived before equity_curve {"curve": []} 2026-12-22 23:37:29.870558+02; key_inputs:81187c51-d9e9-435a-a6a1-0da2d2f99552 {} 2026-12-22 23:37:29.870558+02, after the disconnect none, after the reconnect none).
```

**KD-SANITIZE-DERIVED**
```
RED-UNDER-M: {"arm":"KD-SANITIZE-DERIVED","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"  DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id;\n\n  DELETE FROM api_keys","replace":"  DELETE FROM api_keys","occurrences":1}]}
TEST FAILED (KD-SANITIZE-DERIVED): sanitize_user did not erase the subject's derived equity curve (derived rows before the erasure 4 expected 4, sanitize raised none (none) and returned true, equity_curve rows left 1 expected 0).
```

**KD-SANITIZE-DERIVED-FAMILIES**
```
RED-UNDER-M: {"arm":"KD-SANITIZE-DERIVED-FAMILIES","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"  DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id;\n\n  DELETE FROM api_keys","replace":"  DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id AND kind = 'equity_curve';\n\n  DELETE FROM api_keys","occurrences":1}]}
TEST FAILED (KD-SANITIZE-DERIVED-FAMILIES): a stored derivative of the subject's book survived sanitize_user (derived kinds left: kd_future_family, key_inputs:c303d7c0-34ab-4bd3-9a95-edc6477a0217, key_inputs:e325dfee-6a9b-4599-885e-6ddf80ae7cec expected none, first key history csv=0 marks=0 flow=0 clock=0 hold=0 curve=0 inputs=1, second key history csv=0 marks=0 flow=0 clock=0 hold=0 curve=0 inputs=1, expected all zero).
```

**KD-SANITIZE-DERIVED-CONTROL**
```
RED-UNDER-M: {"arm":"KD-SANITIZE-DERIVED-CONTROL","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"  DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id;\n\n  DELETE FROM api_keys","replace":"  DELETE FROM allocator_equity_derived;\n\n  DELETE FROM api_keys","occurrences":1}]}
TEST FAILED (KD-SANITIZE-DERIVED-CONTROL): erasing one user changed another allocator's book (control derived rows 0 expected 3, before csv=1 marks=1 flow=1 clock=1 hold=1 curve=1 inputs=1 equity_curve {"curve": []} 2026-12-22 23:37:43.520156+02; kd_future_family {} 2026-12-22 23:37:43.520156+02; key_inputs:31e01cb3-b5b9-4091-bf37-6de674f2fe73 {} 2026-12-22 23:37:43.520156+02, after csv=1 marks=1 flow=1 clock=1 hold=1 curve=0 inputs=0 none).
```

**KD-ERASED-WRITE-DROPPED**
```
RED-UNDER-M: {"arm":"KD-ERASED-WRITE-DROPPED","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"AND banned_until = '9999-12-31 00:00:00+00'::timestamptz) THEN","replace":"AND false) THEN","occurrences":1}]}
TEST FAILED (KD-ERASED-WRITE-DROPPED): a write for an erased user was kept, or a live allocator's write was dropped (erased user rows 1 expected 0, live allocator rows written 1 expected 1).
```

**KD-ERASED-WRITE-LIVE-NAME**
```
RED-UNDER-M: {"arm":"KD-ERASED-WRITE-LIVE-NAME","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"SELECT 1 FROM auth.users\n              WHERE id = NEW.allocator_id AND banned_until = '9999-12-31 00:00:00+00'::timestamptz)","replace":"SELECT 1 FROM profiles WHERE id = NEW.allocator_id AND display_name = '[deleted]')","occurrences":1}]}
TEST FAILED (KD-ERASED-WRITE-LIVE-NAME): the derived write of a live user whose display name is [deleted] was dropped (rows 0 expected 1).
```

**KD-ERASED-WRITE-RENAMED**
```
RED-UNDER-M: {"arm":"KD-ERASED-WRITE-RENAMED","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"banned_until = '9999-12-31 00:00:00+00'::timestamptz) THEN","replace":"banned_until = '9999-12-31 00:00:00+00'::timestamptz AND EXISTS (SELECT 1 FROM profiles WHERE id = NEW.allocator_id AND display_name = '[deleted]')) THEN","occurrences":1}]}
TEST FAILED (KD-ERASED-WRITE-RENAMED): an erased user who renamed themselves was written for again (rows 1 expected 0).
```

**KD-ERASED-WRITE-LOCK**
```
RED-UNDER-M: {"arm":"KD-ERASED-WRITE-LOCK","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"WHERE id = NEW.allocator_id FOR SHARE;","replace":"WHERE id = NEW.allocator_id;","occurrences":1}]}
TEST FAILED (KD-ERASED-WRITE-LOCK): a derived write did not lock its owner's profiles row, so an open write can outlive an erasure (xmax before 0 expected 0, after 0 expected non-zero, bodies that say FOR SHARE 0 expected 1).
```

**KD-SANITIZE-REPEAT**
```
RED-UNDER-M: {"arm":"KD-SANITIZE-REPEAT","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"    DELETE FROM allocator_equity_derived WHERE allocator_id = p_user_id;\n    RETURN FALSE;","replace":"    RETURN FALSE;","occurrences":1}]}
TEST FAILED (KD-SANITIZE-REPEAT): a second sanitize_user did not remove a derived row left after the first (rows before 1 expected 1, returned false expected false, rows after 1 expected 0).
```

**KD-SANITIZE-SCENARIOS**
```
RED-UNDER-M: {"arm":"KD-SANITIZE-SCENARIOS","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"  DELETE FROM scenarios WHERE allocator_id = p_user_id;\n\n","replace":"\n","occurrences":1}]}
TEST FAILED (KD-SANITIZE-SCENARIOS): an erased user's scenario or its share link survived sanitize_user (link resolved before 1 expected 1, returned true, link resolves after 1 expected 0, scenario and share rows left 2 expected 0).
```

**KD-SANITIZE-SCENARIOS-CONTROL**
```
RED-UNDER-M: {"arm":"KD-SANITIZE-SCENARIOS-CONTROL","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"  DELETE FROM scenarios WHERE allocator_id = p_user_id;\n\n","replace":"  DELETE FROM scenarios;\n\n","occurrences":1}]}
TEST FAILED (KD-SANITIZE-SCENARIOS-CONTROL): erasing one user broke another user's scenario share link (resolves 0 expected 1).
```

**KD-ERASED-SCENARIO-DROPPED**
```
RED-UNDER-M: {"arm":"KD-ERASED-SCENARIO-DROPPED","apply":[{"kind":"sql","stmt":"DROP TRIGGER scenarios_drop_erased ON public.scenarios"}]}
TEST FAILED (KD-ERASED-SCENARIO-DROPPED): an erased user could save a scenario, or a live user could not (erased user rows 1 expected 0, live user rows 1 expected 1).
```

**KD-SANITIZE-REPEAT-SCENARIOS**
```
RED-UNDER-M: {"arm":"KD-SANITIZE-REPEAT-SCENARIOS","apply":[{"kind":"edit","file":"supabase/migrations/20261222230000_sanitize_user_erases_derived_book.sql","find":"    DELETE FROM scenarios WHERE allocator_id = p_user_id;\n    DELETE","replace":"    DELETE","occurrences":1}]}
TEST FAILED (KD-SANITIZE-REPEAT-SCENARIOS): a second sanitize_user left a scenario share link working (resolved before 1 expected 1, returned false expected false, resolves after 1 expected 0).
```

## Write-back

Measured on a private lane with two sessions. Rows of the erased subject left:

| Interleaving | without the trigger | with it |
|---|---|---|
| worker upsert after the erasure commits | 1 | 0 |
| insert of a new row open while sanitize_user runs | 1 | 0 |
| upsert of an existing row open while sanitize_user runs | 0 | 0 |

The migration review raced the erasure-first order too (0 left; a joined single statement left 2 derived rows and 1 scenario), and 60 erasures under load had 0 deadlocks.

## Deviations from Plan

1. The fence, the repeat-call cleanup and the scenarios delete were added on the coordinator's instruction after each finding was verified (303-CONTEXT.md, amendment). SC-3's "the one deletion" therefore reads "added deletions only": 0 removed lines, three added statements.
2. Two function censuses (`COMPARED_FLOOR` 161, one `NAME_SET_RATCHET` row) moved for the new trigger function. Delete the ratchet row after the re-dump that follows the PROD apply.

3. `src/__tests__/phase-29-frozen-spine-guards.test.ts` failed on PR #1580's first CI run: it refuses a migration that names `scenarios`. It now allows this one file by its exact path, as a dated reviewed act. RED with a planted `ALTER TABLE scenarios ADD COLUMN x int;` migration, which was then deleted: `Offending files: supabase/migrations/20990101000000_probe303.sql: expected [ Array(1) ] to deeply equal []`. GREEN without it: `Tests  7 passed (7)`.

## Read on PROD (read-only, 2026-12-22)

0 erased profiles, 0 banned users, 0 names starting with `[deleted`, 0 live scenario shares, 0 decisions with a candidate, 0 measured holding outcomes. `postgres` owns the function, bypasses RLS and can SELECT `auth.users.banned_until`.

**No backfill, and this reading is why.** The coordinator read PROD again at 2026-12-22 22:24Z (marker confirmed, read-only): 0 accounts carry the erasure marker (`banned_until` 9999-12-31, or a `[deleted]` profile with no email), so no account erased before this migration has scenarios or a derived curve to clean up.

## Who can still write after an erasure

| Writer | Path | Result |
|---|---|---|
| analytics worker, job queued or running | `allocator_equity_derived` | dropped by the trigger |
| erased user, unexpired access token | a new scenario, which could be shared by a public link | dropped by the trigger |
| erased user, unexpired access token | their own rows in other tables whose policy checks `auth.uid()` only | still possible until the token expires; one root cause, `[303-ERASED-TOKEN-OUTLIVES-ERASURE]` |

Both triggers use one function and one marker, the ban in `auth.users`, which no user can write.

## Issues found and routed

`TODOS.md`: `[303-ERASED-TOKEN-OUTLIVES-ERASURE]`, `[303-DELETED-NAME-SKIPS-ERASURE]`, `[303-ERASURE-MATCH-CANDIDATE-FK]`, `[303-EXPORT-BUNDLES-SURVIVE-ERASURE]`.

## Self-Check: PASSED
