/** What a person reads when a private link could not be revoked. A 401 changed nothing, so the link is still open. */
export function revokeFailure(status: number | null): string {
  return status === 401
    ? "This link is still open: you are signed out. Sign in again in another tab, then revoke it here."
    : "Couldn't revoke this link. Try again.";
}
