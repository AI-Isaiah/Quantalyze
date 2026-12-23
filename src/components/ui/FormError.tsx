import { type ReactNode } from "react";

/** A form's error line, announced when it appears. Renders nothing without one. */
export function FormError({ children, id }: { children?: ReactNode; id?: string }) {
  if (!children) return null;
  return (
    <p id={id} role="alert" className="text-caption text-negative">
      {children}
    </p>
  );
}
