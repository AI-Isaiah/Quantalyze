import { StatusPage } from "@/components/error/StatusPage";
import { ButtonLink } from "@/components/ui/Button";

/** The strategy is not published, was removed, or has no computed figures yet. */
export default function FactsheetNotFound() {
  return (
    <StatusPage
      eyebrow="Factsheet · Not available"
      title="This factsheet isn&apos;t available"
      actions={<ButtonLink href="/browse">Browse strategies</ButtonLink>}
      wordmark
    >
      <p>The strategy may not be published yet, or it may have been removed.</p>
      <p>If you expected to see it, ask whoever sent you the link.</p>
    </StatusPage>
  );
}
