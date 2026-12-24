import { type ButtonHTMLAttributes, type ComponentProps } from "react";
import Link from "next/link";
import { FOCUS_RING } from "@/lib/design-tokens/focus";
import { cn } from "@/lib/utils";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const variantStyles: Record<Variant, string> = {
  primary: "bg-accent text-white hover:bg-accent-hover",
  secondary:
    "bg-surface text-text-primary border border-border hover:bg-page",
  ghost: "text-text-secondary hover:bg-page",
  danger: "bg-negative text-white hover:brightness-90",
};

const sizeStyles: Record<Size, string> = {
  // Compact for a mouse, 44px for a finger.
  sm: "pointer-coarse:min-h-[44px] px-3 py-1.5 text-caption",
  md: "min-h-[44px] px-4 py-2.5 text-body",
  lg: "min-h-[44px] px-6 py-3 text-body",
};

interface ButtonLook {
  variant?: Variant;
  size?: Size;
}

type ButtonProps = ButtonLook & ButtonHTMLAttributes<HTMLButtonElement>;

/**
 * The exact class string `Button` renders. Prefer `ButtonLink` for a link; this
 * stays exported for the elements that are neither (`<summary>`, a download `<a>`).
 */
export function buttonClassName({
  variant = "primary",
  size = "md",
  className = "",
}: ButtonLook & { className?: string } = {}): string {
  // Tailwind v4 emits `.inline-flex` after `.hidden`, so a caller class of
  // `hidden` loses and the control stays visible (N-MATCH). Omit the base
  // display when the caller owns it.
  const callerOwnsDisplay = /(?:^|\s)hidden(?:\s|$)/.test(className);
  return cn(
    !callerOwnsDisplay && "inline-flex",
    "items-center justify-center rounded-md font-medium transition-colors",
    FOCUS_RING,
    "disabled:opacity-50 disabled:pointer-events-none",
    variantStyles[variant],
    sizeStyles[size],
    className,
  );
}

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      className={buttonClassName({ variant, size, className })}
      {...props}
    >
      {children}
    </button>
  );
}

/**
 * A link that looks like a button. `<Link><Button/></Link>` nests one control in
 * another and gives the keyboard two stops for one action.
 */
export function ButtonLink({
  variant = "primary",
  size = "md",
  className = "",
  ...props
}: ButtonLook & Omit<ComponentProps<typeof Link>, "className"> & { className?: string }) {
  return (
    <Link className={buttonClassName({ variant, size, className })} {...props} />
  );
}
