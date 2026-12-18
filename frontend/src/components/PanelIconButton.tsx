import type { ButtonHTMLAttributes } from "react";

/** The 44px raised icon button in panel, sheet and map card headers: close, back and refresh (floating-panels.css). */
export function PanelIconButton({ label, className = "", children, ...props }: {
  label: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "aria-label">) {
  return (
    <button type="button" className={`panel-icon-button ${className}`.trim()} aria-label={label} {...props}>
      {children}
    </button>
  );
}
