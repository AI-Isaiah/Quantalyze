import { StatusPage } from "@/components/error/StatusPage";
import { ButtonLink } from "@/components/ui/Button";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";

export default function NotFound() {
  return (
    <StatusPage
      eyebrow="Quantalyze · Not found"
      title="This page does not exist"
      actions={
        <>
          <ButtonLink href={ROLE_HOME_ROUTE}>Go to your home page</ButtonLink>
          <ButtonLink href="/browse" variant="secondary">
            Browse strategies
          </ButtonLink>
        </>
      }
      wordmark
    >
      <p>The address may be mistyped, or the page may have moved.</p>
    </StatusPage>
  );
}
