import { FOCUS_RING_INSET } from "@/lib/design-tokens/focus";
import { cn } from "@/lib/utils";

/**
 * The close control of `Modal` and `Drawer`. 44x44, with negative margins that keep
 * the glyph and the header height where a bare 20px icon would put them.
 */
export function CloseButton({
  label = "Close",
  onClick,
  disabled,
}: {
  label?: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={cn(
        "-my-3 -mr-3 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-text-muted transition-colors hover:text-text-primary disabled:opacity-50",
        FOCUS_RING_INSET,
      )}
    >
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <path
          d="M15 5L5 15M5 5l10 10"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    </button>
  );
}
