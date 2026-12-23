import { Card } from "./Card";
import { DataPanel } from "./DataPanel";

interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className = "" }: SkeletonProps) {
  return (
    <div
      className={`animate-pulse rounded-md bg-border/60 ${className}`}
      aria-hidden
    />
  );
}

export function SkeletonText({ lines = 3 }: { lines?: number }) {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton
          key={i}
          className={`h-4 ${i === lines - 1 ? "w-2/3" : "w-full"}`}
        />
      ))}
    </div>
  );
}

export function SkeletonCard() {
  return (
    <Card>
      <Skeleton className="h-5 w-1/3 mb-4" />
      <SkeletonText lines={3} />
    </Card>
  );
}

/** The loading shape of a `DataPanel`: same frame, so nothing moves when data lands. */
export function SkeletonPanel({ className = "h-40" }: SkeletonProps) {
  return (
    <DataPanel>
      <Skeleton className="mb-4 h-3 w-32" />
      <Skeleton className={className} />
    </DataPanel>
  );
}
