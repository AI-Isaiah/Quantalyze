import type { MetadataRoute } from "next";

/**
 * Everything may be crawled (Phase 314 D-10). A privately shared page answers `noindex`, and a
 * crawler has to be able to open a page to read that, so no share path is blocked or named here.
 * Nothing under `/api/` is blocked either: link-preview bots obey this file and would lose the
 * factsheet card.
 */
export default function robots(): MetadataRoute.Robots {
  const origin = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: `${origin}/sitemap.xml`,
  };
}
