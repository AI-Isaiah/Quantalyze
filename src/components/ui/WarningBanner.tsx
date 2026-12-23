import { type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface WarningBannerProps {
  children: ReactNode;
  className?: string;
}

export function WarningBanner({ children, className }: WarningBannerProps) {
  return (
    <div
      className={cn("rounded-md border border-warning-border bg-warning-bg px-4 py-3 text-sm text-text-secondary", className)}
    >
      {children}
    </div>
  );
}
