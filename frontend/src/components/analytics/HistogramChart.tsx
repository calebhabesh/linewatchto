"use client";

import { useId, useState } from "react";
import { useElementSize } from "../../hooks/useElementSize";
import type { AnalyticsDurationBucket } from "../../app/reliability-analytics";
import styles from "./analytics.module.css";

export type HistogramSelection = {
  bucket: AnalyticsDurationBucket;
  planned: boolean | null;
};

const LABEL_WIDTH = 78;
const VALUE_WIDTH = 46;
const BAR_HEIGHT = 12;
const MIN_ROW = 36;
const BAR_GAP = 2;

/**
 * Time to clear as rows from shortest to longest, Unplanned (solid) over Planned (hatched).
 * Rows keep the lengths readable at any width, so it never scrolls.
 */
export function HistogramChart({ accessibleName, buckets, onSelect, onActiveChange }: {
  accessibleName: string;
  buckets: readonly AnalyticsDurationBucket[];
  onSelect?: (selection: HistogramSelection) => void;
  onActiveChange?: (selection: HistogramSelection | null) => void;
}) {
  const uid = useId().replace(/:/g, "");
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [sizeRef, size] = useElementSize();
  const most = buckets.reduce((max, bucket) => Math.max(max, bucket.unplanned, bucket.planned), 0) || 1;

  const width = Math.max(220, size.width || 520);
  const count = Math.max(1, buckets.length);
  const rowHeight = Math.min(52, Math.max(MIN_ROW, Math.floor(size.height / count)));
  const height = rowHeight * count;
  const plotWidth = width - LABEL_WIDTH - VALUE_WIDTH;

  function activate(selection: HistogramSelection | null) {
    setActiveKey(selection ? `${selection.bucket.id}-${selection.planned}` : null);
    onActiveChange?.(selection);
  }

  return (
    <div ref={sizeRef} className={styles.chartScroll} data-fill="true" style={{ minHeight: MIN_ROW * count }} tabIndex={0} role="region" aria-label={`${accessibleName} Chart`}>
      <svg className={styles.chartSvg} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={accessibleName}>
        <defs>
          <pattern id={`${uid}-planned`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="var(--analytics-planned-bg)" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--analytics-planned)" strokeWidth="2.2" />
          </pattern>
        </defs>
        <line x1={LABEL_WIDTH} x2={LABEL_WIDTH} y1={0} y2={height} className={styles.chartGridLine} />
        {buckets.map((bucket, index) => {
          const top = index * rowHeight + (rowHeight - BAR_HEIGHT * 2 - BAR_GAP) / 2;
          return (
            <g key={bucket.id}>
              <text x={LABEL_WIDTH - 10} y={index * rowHeight + rowHeight / 2 + 4} textAnchor="end" className={styles.histogramLabel}>
                {bucket.label}
              </text>
              {[false, true].map((planned) => {
                const value = planned ? bucket.planned : bucket.unplanned;
                const y = top + (planned ? BAR_HEIGHT + BAR_GAP : 0);
                const barWidth = value > 0 ? Math.max(3, (value / most) * plotWidth) : 0;
                const key = `${bucket.id}-${planned}`;
                const clickable = Boolean(onSelect && value > 0);
                const selection: HistogramSelection = { bucket, planned };
                return (
                  <g
                    key={key}
                    className={styles.chartMark}
                    data-active={activeKey === key || undefined}
                    data-clickable={clickable || undefined}
                    role={clickable ? "button" : "img"}
                    tabIndex={0}
                    aria-label={`${bucket.label}, ${planned ? "Planned" : "Unplanned"}: ${value} cleared ${value === 1 ? "incident" : "incidents"}`}
                    onMouseEnter={() => activate(selection)}
                    onMouseLeave={() => activate(null)}
                    onFocus={() => activate(selection)}
                    onBlur={() => activate(null)}
                    onClick={() => clickable && onSelect?.(selection)}
                    onKeyDown={(event) => {
                      if (clickable && (event.key === "Enter" || event.key === " ")) {
                        event.preventDefault();
                        onSelect?.(selection);
                      }
                    }}
                  >
                    <rect x={LABEL_WIDTH} y={y - 1} width={width - LABEL_WIDTH} height={BAR_HEIGHT + 2} className={styles.markBand} />
                    {barWidth > 0 ? (
                      <>
                        <rect
                          x={LABEL_WIDTH}
                          y={y}
                          width={barWidth}
                          height={BAR_HEIGHT}
                          rx={2}
                          fill={planned ? `url(#${uid}-planned)` : "var(--analytics-counted)"}
                        />
                        <text x={LABEL_WIDTH + barWidth + 6} y={y + BAR_HEIGHT - 2} className={styles.chartBarValue}>
                          {value.toLocaleString("en-CA")}
                        </text>
                      </>
                    ) : null}
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
