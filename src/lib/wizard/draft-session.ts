import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { InitialDraft } from "./draft-query";

/**
 * The token a multi-key draft was created under (Phase 315). Its next key is filed by that
 * token, so a resumed draft must carry its own. A single-key draft does not need it: null.
 *
 * Signed-in users cannot read the column, so this uses the service role. RLS does not apply
 * to it, so `.eq("user_id", userId)` is the only owner gate and must stay.
 *
 * A failed read THROWS: resuming without the token would start a second draft.
 */
export async function readDraftSession(
  draft: Pick<InitialDraft, "id" | "api_key_id">,
  userId: string,
): Promise<string | null> {
  if (draft.api_key_id !== null) return null;
  const { data, error } = await createAdminClient()
    .from("strategies")
    .select("wizard_session_id")
    .eq("id", draft.id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`wizard draft session read failed: ${error.message}`);
  return data?.wizard_session_id ?? null;
}
