"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { cn } from "@/lib/utils";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import type { SignupRole as ProfileRole } from "@/lib/closed-sets";
import { ContactPointerText } from "@/components/contact/ContactPointerText";
import { contactHref } from "@/lib/contact";

/**
 * Account types collected at signup. The signup form ALWAYS asks the user
 * to pick one — and after signup the choice is immutable on the client
 * (see `prevent_profile_role_change` trigger in the migration). The
 * `profiles.role` column still allows `'both'` for historical / admin-set
 * rows; signup intentionally does NOT expose that option because "both"
 * is not a coherent first-time user identity — a quant who also wants to
 * allocate asks support.
 *
 * B8: derived from the registry SIGNUP_ROLES closed set (minus "both") so
 * this UI subset is provably a member of the DB-accepted allowlist and
 * cannot drift to include a non-signup value. The authoritative trust
 * boundary remains the handle_new_user trigger (see SECURITY note below).
 */
type SignupRole = Exclude<ProfileRole, "both">;

const SIGNUP_ROLE_OPTIONS: {
  value: SignupRole;
  label: string;
  description: string;
}[] = [
  {
    value: "allocator",
    label: "Allocator",
    description:
      "I'm allocating capital — discover, compare, and connect with managers.",
  },
  {
    value: "manager",
    label: "Quant team / Manager",
    description:
      "I run trading strategies — publish a track record that states its source.",
  },
];

export function SignupForm() {
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<SignupRole | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (role === null) {
      setError("Pick whether you're an allocator or a quant team.");
      return;
    }

    setLoading(true);

    const supabase = createClient();
    // `options.data` is mirrored onto auth.users.raw_user_meta_data, which
    // the `handle_new_user` trigger reads when it INSERTs the profile row.
    // Setting `role` here is the only way to seed a profile with the
    // intended role — after signup the role-lock trigger prevents
    // authenticated clients from mutating it.
    //
    // SECURITY (NEW-C15-05): the `SignupRole` union below is UI shaping, NOT a
    // trust boundary. `options.data.role` lands verbatim in attacker-controllable
    // auth.users.raw_user_meta_data — a scripted signup can POST any string. The
    // sole guard is the `handle_new_user` allowlist `IN ('manager','allocator',
    // 'both')`, fail-closed to 'manager' (see migration 20260520222848 +
    // supabase/tests/test_handle_new_user_role_allowlist.sql). Do not assume
    // only these two values reach the DB.
    // `emailRedirectTo` must point at our /auth/callback route so the
    // link in Supabase's confirmation email lands on a real page instead
    // of 404ing. The callback route handles both the PKCE (?code=) and
    // OTP (?token_hash=&type=) flows. Using window.location.origin keeps
    // preview / production / localhost all working without a per-env env
    // var. Supabase still enforces the redirect-URL allowlist set in the
    // dashboard, so this can't be abused.
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { display_name: displayName, role },
        // task #14 (2026-05-21): post-confirmation landing flips from
        // /onboarding to /pending-approval. Every new signup now needs
        // admin approval before the dashboard opens. The pending-approval
        // page short-circuits to /onboarding for verified profiles so the
        // existing email-link flow still works for users approved between
        // signup and email click.
        emailRedirectTo: `${window.location.origin}/auth/callback?next=/pending-approval`,
      },
    });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    // NEW-C15-02: Supabase's enumeration-safe response for "email already
    // registered": signUp returns 200 with data.user populated but
    // identities may be [] OR undefined (the field is absent under some
    // GoTrue configs or when email-confirmation is off). The pre-fix guard
    //   `data.user.identities && data.user.identities.length === 0`
    // evaluated to false when identities was undefined, skipping this branch
    // and falling through to "Check your email" — but no email was sent so
    // the user waited forever with no feedback. Fix: treat absent identities
    // OR empty identities as the duplicate-email signal.
    const ids = data.user?.identities;
    if (data.user && (!ids || ids.length === 0)) {
      setError(
        "An account with this email already exists. Sign in instead, or use password reset if you forgot it.",
      );
      setLoading(false);
      return;
    }

    // NEW-C15-02: unexpected no-op response — Supabase returned no user, no
    // session, and no error. This can happen if the account is in a limbo
    // state or if a server-side misconfiguration swallowed the request.
    // Pre-fix this fell through to the "Check your email" message below —
    // but no email would ever be sent, leaving the user waiting forever with
    // no actionable feedback. Log the anomaly and show a recoverable error.
    if (!data.user && !data.session) {
      console.error("[SignupForm] signUp returned no user, session, or error");
      // F-08 (specialist-review 2026-05-26): console.error in a client component
      // goes to browser DevTools only — invisible to ops. Capture to Sentry so
      // on-call is notified of server-side signup anomalies (GoTrue misconfiguration,
      // limbo state, silently-dropped new signups). fire-and-forget is intentional
      // here: we are on the client, outside `after()`, and the .catch(() => {})
      // prevents a Sentry SDK failure from masking the UX path.
      void import("@sentry/nextjs").then(({ captureMessage }) => {
        captureMessage("SignupForm: signUp returned no user, session, or error", {
          level: "warning",
          tags: { signup_noop: "true" },
        });
      }).catch(() => {});
      setError(
        "Something went wrong — please try again, or use the contact form if the problem persists.",
      );
      setLoading(false);
      return;
    }

    // `data.user` is guaranteed non-null here (the two early-returns above
    // cover user=null paths). Require the email-confirmation step (standard
    // for the GoTrue email-confirmation flow).
    if (!data.session) {
      setError("Check your email to confirm your account, then sign in.");
      setLoading(false);
      return;
    }

    // task #14 (2026-05-21): land on /pending-approval, not /onboarding.
    // The dashboard + onboarding gates also redirect un-verified profiles
    // here, so this push is mostly to skip one extra round-trip; if Supabase
    // ever returns an active session at signup (currently it requires email
    // confirmation), the user lands on the right screen on the first paint
    // instead of flashing the dashboard before the redirect fires.
    router.push("/pending-approval");
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <p className="mb-2 text-sm font-medium text-text-primary">
          I am...
        </p>
        <div
          role="radiogroup"
          aria-label="Account type"
          className="space-y-2"
        >
          {SIGNUP_ROLE_OPTIONS.map((r) => {
            const checked = role === r.value;
            return (
              <button
                key={r.value}
                type="button"
                role="radio"
                aria-checked={checked}
                data-testid={`signup-role-${r.value}`}
                onClick={() => setRole(r.value)}
                className={cn(
                  "w-full rounded-lg border p-3 text-left transition-colors",
                  checked
                    ? "border-accent bg-accent/5"
                    : "border-border hover:border-accent/50",
                )}
              >
                <p className="text-sm font-medium text-text-primary">
                  {r.label}
                </p>
                <p className="mt-0.5 text-xs text-text-muted">
                  {r.description}
                </p>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-text-muted">
          <ContactPointerText
            text="This is locked after signup. Use the contact form to have it changed later."
            href={contactHref({ topic: "support" })}
            newTab
          />
        </p>
      </div>
      <Input
        label="Display name"
        name="display_name"
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        placeholder="Your name"
        required
        autoComplete="name"
      />
      <Input
        label="Email"
        type="email"
        name="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
        required
        autoComplete="email"
      />
      <Input
        label="Password"
        type="password"
        name="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
        required
        minLength={MIN_PASSWORD_LENGTH}
        autoComplete="new-password"
      />
      {error && (
        <p className="text-sm text-negative">
          {/* Wrap the render, not the setter: this slot also shows Supabase
              error.message, which has no pointer phrase and passes through
              ContactPointerText unchanged. */}
          <ContactPointerText
            text={error}
            href={contactHref({ topic: "support" })}
            newTab
          />
        </p>
      )}
      <Button type="submit" disabled={loading} className="w-full">
        {loading ? "Creating account..." : "Create account"}
      </Button>
    </form>
  );
}
