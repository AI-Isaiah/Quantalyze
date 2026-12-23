"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/Button";
import { purgeAppNamespacedStorage } from "@/lib/storage-namespaces";

export function SignOutButton() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);

  async function handleSignOut() {
    setFailed(false);
    const { auth } = createClient();
    const { error } = await auth.signOut();
    // A sign-out can fail because the session was already gone. Only a session that is still
    // there, or cannot be read, keeps this person signed in.
    const left = error ? await auth.getSession() : null;
    if (error && left && (left.data.session || left.error)) {
      // Still signed in, so the drafts in this browser are still this person's: keep them.
      console.error("Sign out failed:", error.message);
      setFailed(true);
      return;
    }
    // T-13-02-01 cross-account isolation: purge every app-namespaced
    // localStorage entry before the redirect so a shared device
    // doesn't leak User A's widget layout, scenario draft, wizard state,
    // discovery prefs, etc. into User B's session. The prefix registry
    // (lib/storage-namespaces.ts) is the single source of truth — adding
    // a new key without a registered prefix fails the storage-namespaces
    // unit test in CI before it can ship.
    purgeAppNamespacedStorage();
    router.push("/login");
    router.refresh();
  }

  return (
    <div>
      <Button variant="secondary" onClick={handleSignOut}>
        Sign out
      </Button>
      {failed && (
        <p role="alert" className="mt-2 text-caption text-negative">
          You are still signed in. Try again.
        </p>
      )}
    </div>
  );
}
