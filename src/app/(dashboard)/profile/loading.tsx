import { Skeleton } from "@/components/ui/Skeleton";

/**
 * Phase 315: without this file a press on "Connect Exchange" (`/profile?tab=exchanges`)
 * changed nothing on screen until the server had answered.
 */
export default function ProfileLoading() {
  return (
    <div className="min-h-screen">
      <Skeleton className="mb-8 h-8 w-40" />
      <div className="mb-6 flex gap-4 border-b border-border pb-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-5 w-20" />
        ))}
      </div>
      <Skeleton className="h-64 w-full rounded-lg" />
      <p className="sr-only" role="status" aria-live="polite">
        Loading profile.
      </p>
    </div>
  );
}
