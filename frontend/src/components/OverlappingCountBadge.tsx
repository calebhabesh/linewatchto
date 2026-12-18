import type { CSSProperties } from "react";

import { countBadgeInkOffset } from "./overlapping-count-ink";

type OverlappingCountBadgeProps = {
  className: string;
  count: number;
  /** Variants of the badge's class, for its rules to read. */
  tone?: string;
  size?: string;
};

export function OverlappingCountBadge({ className, count, tone, size }: OverlappingCountBadgeProps) {
  const label = String(count);
  const viewBoxWidth = Math.max(9, label.length * 7 + 2);
  const isSingleDigit = label.length <= 1;
  const ink = countBadgeInkOffset(label);

  return (
    <span
      className={`overlapping-count-badge ${className}`}
      data-count-digits={label.length}
      data-single-digit={isSingleDigit ? "true" : "false"}
      data-tone={tone}
      data-size={size}
      style={
        {
          "--overlapping-count-viewbox-width": viewBoxWidth,
        } as CSSProperties
      }
      aria-hidden="true"
    >
      <svg
        className="overlapping-count-badge__svg"
        viewBox={`0 0 ${viewBoxWidth} 16`}
        width={viewBoxWidth}
        height="16"
        focusable="false"
        aria-hidden="true"
      >
        <text
          className="overlapping-count-badge__text"
          x={viewBoxWidth / 2}
          y="8"
          dominantBaseline="alphabetic"
          textAnchor="middle"
          style={
            {
              "--overlapping-count-ink-dx": ink.dx.toFixed(4),
              "--overlapping-count-ink-dy": ink.dy.toFixed(4),
            } as CSSProperties
          }
        >
          {label}
        </text>
      </svg>
    </span>
  );
}
