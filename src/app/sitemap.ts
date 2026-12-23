import type { MetadataRoute } from "next";
import { getBrowseCategories } from "@/app/browse/browse-categories";
import { readAllPages } from "@/lib/read-all-pages";
import { createClient } from "@/lib/supabase/server";
import { withPublishedOnly } from "@/lib/visibility";

export const dynamic = "force-dynamic";

const STATIC_PATHS = [
  "/",
  "/for-quants",
  "/security",
  "/contact",
  "/legal/privacy",
  "/legal/terms",
  "/legal/disclaimer",
];

/**
 * The public pages, the populated Browse categories and the published factsheets (Phase 314
 * D-10). Never a share link: the only table read here is `strategies`.
 *
 * `withPublishedOnly` is not redundant with row security: a signed-in owner also reads their own
 * drafts, and an owner can open this URL. Example strategies stay out, as they do on Browse.
 *
 * A failed read throws. A crawler keeps its last copy on a 500; a short list would tell it that
 * the missing pages are gone. No entry carries a date: nothing here knows one truthfully.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const supabase = await createClient();
  const [browse, published] = await Promise.all([
    getBrowseCategories(),
    readAllPages<{ id: string }>({
      label: "sitemap published",
      keyOf: (row) => row.id,
      fetchPage: (after, pageSize) => {
        let query = withPublishedOnly(supabase.from("strategies").select("id")).eq("is_example", false);
        if (after !== null) query = query.gt("id", after);
        return query.order("id", { ascending: true }).limit(pageSize);
      },
    }),
  ]);
  if (published.data === null || browse.state === "error") {
    console.error("[sitemap] read failed:", published.error?.message ?? "browse categories");
    throw new Error("sitemap read failed");
  }
  return [
    ...STATIC_PATHS.map((path) => `${origin}${path}`),
    // With one populated category /browse redirects to it, so only the category is listed.
    ...(browse.onlySlug === null ? [`${origin}/browse`] : []),
    ...browse.categories.map((c) => `${origin}/browse/${c.slug}`),
    ...published.data.map((row) => `${origin}/factsheet/${row.id}`),
  ].map((url) => ({ url }));
}
