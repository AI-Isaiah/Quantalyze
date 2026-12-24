import { type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** DESIGN.md tracking ladder: the denser the strip, the tighter the track. */
const TRACK = {
  tight: "tracking-[0.14em]",
  std: "tracking-[0.18em]",
  masthead: "tracking-[0.22em]",
} as const;

export type EyebrowTrack = keyof typeof TRACK;

/** The data-annotation voice as a class string, for an element you already have. */
export function eyebrowClassName(track: EyebrowTrack = "std"): string {
  return cn("text-micro font-mono uppercase text-text-muted", TRACK[track]);
}

interface EyebrowProps extends HTMLAttributes<HTMLElement> {
  as?: "p" | "span" | "div" | "dt" | "h2" | "h3" | "h4";
  track?: EyebrowTrack;
}

/** The small mono caps label above or beside a figure (DESIGN.md, third voice). */
export function Eyebrow({ as: Tag = "p", track, className, ...props }: EyebrowProps) {
  return <Tag className={cn(eyebrowClassName(track), className)} {...props} />;
}
