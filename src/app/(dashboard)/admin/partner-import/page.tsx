import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isAdminUser } from "@/lib/admin";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";
import { PartnerImportForm } from "./PartnerImportForm";

export const metadata: Metadata = {
  title: "Partner pilot import",
};

// /admin/partner-import — admin-only, the same gate as every other admin page. The
// interactive half is a client component, which can neither gate nor export metadata.
export default async function PartnerImportPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await isAdminUser(supabase, user))) redirect(ROLE_HOME_ROUTE);

  return <PartnerImportForm />;
}
