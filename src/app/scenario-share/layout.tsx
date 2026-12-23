import type { Metadata } from "next";

import { VisitorHeader } from "@/components/factsheet/VisitorHeader";
import { LegalFooter } from "@/components/legal/LegalFooter";
import { Disclaimer } from "@/components/ui/Disclaimer";

// Title and noindex live here, not in the page, because the page file is held on
// another branch (Phase 314 D-14). Static and nameless for the reason given at
// `metadata` in `factsheet-share/[token]/page.tsx` (SL-1d).
export const metadata: Metadata = {
  title: "Shared scenario",
  description: "A privately shared scenario.",
  robots: "noindex",
};

/**
 * The shell around a shared scenario. It reads no session, as the page does not,
 * so it cannot tell a stranger from the owner opening their own link: it never
 * offers "Sign up". The page owns the one `<main>` and `<h1>`.
 */
export default function ScenarioShareLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-full flex-col bg-page">
      <VisitorHeader showSignUp={false} />
      <div className="flex-1">{children}</div>
      <div className="mx-auto w-full max-w-[1100px] px-6">
        <Disclaimer variant="footer" />
      </div>
      <LegalFooter />
    </div>
  );
}
