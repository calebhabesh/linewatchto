"use client";

import { useId, useState } from "react";
import { niceCountMax } from "../../app/reliability-analytics";
import { useElementSize } from "../../hooks/useElementSize";
import { axisAnchor, showsAxisLabel } from "./chart-axis";
import styles from "./analytics.module.css";

export type StepAreaItem = {
  id: string;
  shortLabel: string;
  /** Null when the period could not be counted: hatched, never zero. */
  value: number | null;
  today?: boolean;
  ariaLabel: string;
  tooltip: React.ReactNode;
};

const PAD_LEFT = 32;
const PAD_RIGHT = 4;
const PAD_TOP = 10;
const PAD_BOTTOM = 28;

/** A count that holds from one period to the next, as a stepped area. It always fits its card. */
export function StepAreaChart({ accessibleName, items, onSelect, onActiveChange }: {
  accessibleName: string;
  items: readonly StepAreaItem[];
  onSelect?: (item: StepAreaItem) => void;
  onActiveChange?: (item: StepAreaItem | null) => void;
}) {
  const uid = useId().replace(/:/g, "");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [sizeRef, size] = useElementSize();

  const height = Math.max(224, size.height);
  const width = Math.max(200, size.width || 560);
  const plotWidth = width - PAD_LEFT - PAD_RIGHT;
  const plotHeight = height - PAD_TOP - PAD_BOTTOM;
  const bottom = PAD_TOP + plotHeight;
  const step = plotWidth / Math.max(1, items.length);
  const max = niceCountMax(Math.max(0, ...items.map((item) => item.value ?? 0)));
  const yOf = (value: number) => bottom - (value / max) * plotHeight;

  // Each unbroken run is one shape; a gap ends it.
  const runs: { line: string; area: string }[] = [];
  let run: { start: number; line: string } | null = null;
  items.forEach((item, index) => {
    if (item.value !== null) {
      const y = yOf(item.value);
      const left = PAD_LEFT + index * step;
      if (run) run.line += ` V${y} H${left + step}`;
      else run = { start: left, line: `M${left} ${y} H${left + step}` };
    }
    const next = items[index + 1];
    if (run && (!next || next.value === null)) {
      runs.push({ line: run.line, area: `${run.line} V${bottom} H${run.start} Z` });
      run = null;
    }
  });

  function activate(item: StepAreaItem | null) {
    setActiveId(item?.id ?? null);
    onActiveChange?.(item);
  }

  return (
    <div ref={sizeRef} className={styles.chartScroll} data-fill="true" tabIndex={0} role="region" aria-label={`${accessibleName} Chart`}>
      <svg className={styles.chartSvg} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={accessibleName}>
        <defs>
          <pattern id={`${uid}-gap`} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="8" height="8" fill="var(--analytics-gap-bg)" />
            <line x1="0" y1="0" x2="0" y2="8" stroke="var(--analytics-gap)" strokeWidth="2.5" />
          </pattern>
        </defs>
        {[0, 0.5, 1].map((ratio) => (
          <g key={ratio}>
            <line x1={PAD_LEFT} x2={PAD_LEFT + plotWidth} y1={yOf(max * ratio)} y2={yOf(max * ratio)} className={styles.chartGridLine} />
            <text x={PAD_LEFT - 8} y={yOf(max * ratio) + 4} textAnchor="end" className={styles.chartAxisText}>
              {(max * ratio).toLocaleString("en-CA")}
            </text>
          </g>
        ))}
        {runs.map((shape) => (
          <g key={shape.line} pointerEvents="none">
            <path d={shape.area} className={styles.stepArea} />
            <path d={shape.line} className={styles.stepLine} />
          </g>
        ))}
        {items.map((item, index) => {
          const left = PAD_LEFT + index * step;
          const clickable = Boolean(onSelect && item.value !== null);
          const anchor = axisAnchor(index, items.length, step);
          return (
            <g
              key={item.id}
              className={styles.chartMark}
              data-active={activeId === item.id || undefined}
              data-clickable={clickable || undefined}
              role={clickable ? "button" : "img"}
              tabIndex={0}
              aria-label={item.ariaLabel}
              onMouseEnter={() => activate(item)}
              onMouseLeave={() => activate(null)}
              onFocus={() => activate(item)}
              onBlur={() => activate(null)}
              onClick={() => clickable && onSelect?.(item)}
              onKeyDown={(event) => {
                if (clickable && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault();
                  onSelect?.(item);
                }
              }}
            >
              <rect x={left} y={PAD_TOP} width={step} height={plotHeight} className={styles.markBand} />
              {item.value === null ? (
                <rect x={left} y={PAD_TOP} width={step} height={plotHeight} fill={`url(#${uid}-gap)`} />
              ) : activeId === item.id ? (
                <circle cx={left + step / 2} cy={yOf(item.value)} r={4.5} className={styles.stepDot} />
              ) : null}
              {showsAxisLabel(index, items.length, plotWidth) ? (
                <text
                  x={anchor === "end" ? left + step : anchor === "start" ? left : left + step / 2}
                  y={height - 8}
                  textAnchor={anchor}
                  className={styles.chartAxisText}
                >
                  {item.today ? "Today" : item.shortLabel}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
