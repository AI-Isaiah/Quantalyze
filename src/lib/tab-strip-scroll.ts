const TAB_STRIP_FADE_PX = 32;

/**
 * NAV-02 (Phase 45) — pure horizontal-scroll math for the <sm tab strip.
 *
 * Given the active tab's content-box left/width and the strip's visible window
 * (scrollLeft + clientWidth), return the strip scrollLeft target that brings the
 * tab fully into view, plus the motion to use, or `null` when it is already
 * visible (the no-op case). This deliberately models ONLY the horizontal axis:
 * the prior `scrollIntoView({ block: "nearest" })` also moved the nearest
 * VERTICAL scroll container, which yanked the page back up to the strip after a
 * user had scrolled down — defeating `changeTab`'s intentional
 * `router.replace(..., { scroll: false })`. Keeping the math pure here makes the
 * reduced-motion branch (WCAG — never animate a forced scroll for reduce users)
 * and the already-visible no-op directly unit-testable without a layout engine.
 *
 * The tab lands clear of the edge fade below, so the tab after it peeks in. At either
 * end of the strip the browser clamps the target.
 */
export function computeTabStripScroll(args: {
  elLeft: number;
  elWidth: number;
  viewLeft: number;
  viewWidth: number;
  prefersReducedMotion: boolean;
}): { left: number; behavior: ScrollBehavior } | null {
  const { elLeft, elWidth, viewLeft, viewWidth, prefersReducedMotion } = args;
  const behavior: ScrollBehavior = prefersReducedMotion ? "auto" : "smooth";
  const left = Math.max(0, elLeft - TAB_STRIP_FADE_PX);
  if (left < viewLeft) return { left, behavior };
  const elRight = elLeft + elWidth + TAB_STRIP_FADE_PX;
  if (elRight > viewLeft + viewWidth) return { left: elRight - viewWidth, behavior };
  return null; // already in view — no scroll, and never any vertical movement
}

/**
 * The strip fades out on a side where more tabs are hidden (its scrollbar is hidden, so
 * nothing else says so). `watchTabStripEdges` sets the two widths; a strip that fits, or
 * is scrolled to its end, has no fade there.
 */
export const TAB_STRIP_FADE_CLASS =
  "[mask-image:linear-gradient(to_right,transparent,black_var(--fade-left,0px),black_calc(100%_-_var(--fade-right,0px)),transparent)]";

/** Keeps the fades of `strip` true to its scroll position and size. Returns the cleanup. */
export function watchTabStripEdges(strip: HTMLElement): () => void {
  const update = () => {
    const hiddenRight = strip.scrollWidth - strip.clientWidth - strip.scrollLeft;
    // 1px of tolerance: scrollLeft is fractional on a zoomed page.
    strip.style.setProperty("--fade-left", strip.scrollLeft > 1 ? `${TAB_STRIP_FADE_PX}px` : "0px");
    strip.style.setProperty("--fade-right", hiddenRight > 1 ? `${TAB_STRIP_FADE_PX}px` : "0px");
  };
  update();
  strip.addEventListener("scroll", update, { passive: true });
  // The tabs too: a count or a late font widens them without resizing the strip.
  const observer = new ResizeObserver(update);
  observer.observe(strip);
  for (const tab of strip.children) observer.observe(tab);
  return () => {
    strip.removeEventListener("scroll", update);
    observer.disconnect();
  };
}
