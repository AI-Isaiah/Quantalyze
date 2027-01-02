import { type ReactNode } from "react";
import { Breadcrumb, type BreadcrumbItem } from "./Breadcrumb";

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  /** Optional small inline node rendered under the title (badges, pills, etc.). */
  meta?: ReactNode;
  /**
   * Phase 51 NAV-02 — optional curated back-path crumbs. When passed, a
   * <Breadcrumb> renders ABOVE the <h1> (the app-wide "where am I / how do I get
   * back" affordance). Curated items only (never segment auto-derivation — avoids
   * raw-UUID/token crumbs on [id]/[token] routes). Omitting it renders the header
   * exactly as before — additive, no regression for existing call sites.
   */
  breadcrumb?: BreadcrumbItem[];
}

export function PageHeader({ title, description, actions, meta, breadcrumb }: PageHeaderProps) {
  return (
    <>
      {breadcrumb && breadcrumb.length > 0 && <Breadcrumb items={breadcrumb} />}
      <div className="mb-8 flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        <h1 className="font-display text-page-title tracking-tight text-text-primary wrap-anywhere max-sm:leading-tight">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-body text-text-secondary">{description}</p>
        )}
        {meta && <div className="mt-2 flex flex-wrap items-center gap-2">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
      </div>
    </>
  );
}
