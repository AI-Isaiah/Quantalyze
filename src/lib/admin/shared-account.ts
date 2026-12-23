/**
 * D-54 (Phase 305): which OTHER users have connected the exchange account a strategy reads.
 *
 * A read-only login can be handed on, so an "API verified" record does not say whose account it is. The admin sees
 * the overlap at review and decides; nothing is refused. One person may use several logins on purpose, so this is a
 * note, never a finding. ⛔ ADMIN ONLY: a manager must not learn who else holds an account.
 */
export interface AccountKeyRow {
  id: string;
  user_id: string;
  exchange: string;
  venue_account_id: string | null;
  venue_server: string | null;
  account_shared_with_api_key_id: string | null;
  deleted_at: string | null;
  profiles: { display_name: string | null; email: string | null } | null;
}

export interface AccountNote {
  /** Every other user who has connected one of the strategy's accounts, once each. */
  others: Array<{ user_id: string; name: string | null; email: string | null }>;
  /** A key of the strategy has no exchange account on record, so the list may be incomplete. */
  unknown: boolean;
}

/** `keys` is every key; `keyIds` are the strategy's own. A deleted key names nobody, but a mark may still point at it. */
export function accountNote(ownerId: string, keyIds: readonly string[], keys: readonly AccountKeyRow[]): AccountNote {
  const byId = new Map(keys.map((k) => [k.id, k]));
  // A key marked as sharing another key's account carries no id of its own: its holder does.
  const identity = (k: AccountKeyRow) => (k.venue_account_id ? k : byId.get(k.account_shared_with_api_key_id ?? ""));
  const others = new Map<string, AccountNote["others"][number]>();
  let unknown = false;
  for (const keyId of keyIds) {
    const own = byId.get(keyId);
    const account = own && identity(own);
    if (!account?.venue_account_id) {
      unknown = true;
      continue;
    }
    for (const key of keys) {
      if (key.deleted_at || key.user_id === ownerId || key.exchange !== account.exchange) continue;
      const theirs = identity(key);
      if (theirs?.venue_account_id !== account.venue_account_id) continue;
      // The same MT5 login at two brokers is two accounts. A server that is not on record counts as a match:
      // this is a note for a person, so an extra name is better than a missing one.
      if (theirs.venue_server && account.venue_server && theirs.venue_server !== account.venue_server) continue;
      others.set(key.user_id, {
        user_id: key.user_id,
        name: key.profiles?.display_name?.trim() || null,
        email: key.profiles?.email?.trim() || null,
      });
    }
  }
  return { others: [...others.values()], unknown };
}
