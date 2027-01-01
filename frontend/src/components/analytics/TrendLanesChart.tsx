"use client";

import { useId, useState } from "react";
import { niceScaleMax } from "../../app/reliability-analytics";
import { useElementSize } from "../../hooks/useElementSize";
import { axisAnchor, showsAxisLabel } from "./chart-axis";
import styles from "./analytics.module.css";

export type TrendLane = {
  key: string;
  label: string;
  tone: "stopped" | "delay" | "slow";
  /** Names the unplanned and planned colours beside the lane's heading. */
  splitKey?: boolean;
};

export type TrendLaneItem = {
  id: string;
  shortLabel: string;
  /** Null when no day in the period could be counted: hatched, never zero. */
  values: Record<string, number> | null;
  /** The part of a lane's value that was planned, drawn on top of the rest. */
  planned?: Record<string, number>;
  today?: boolean;
  partial?: boolean;
  ariaLabel: string;
  tooltip: React.ReactNode;
};

const LANE_HEIGHT = 78;
const LANE_HEADING = 28;
const LANE_GAP = 14;
/** Below this width the colour key takes its own row under the heading. */
const KEY_BESIDE_WIDTH = 420;
const KEY_ROW = 20;
const PAD_LEFT = 48;
const PAD_RIGHT = 4;
const PAD_BOTTOM = 26;

/**
 * One lane per disruption class over shared dates, each to its own scale, so a class that runs for
 * weeks cannot flatten the others. A period is one mark across every lane.
 */
export function TrendLanesChart({ accessibleName, lanes, items, formatValue, scaleUnit, onSelect, onActiveChange }: {
  accessibleName: string;
  lanes: readonly TrendLane[];
  items: readonly TrendLaneItem[];
  formatValue: (value: number) => string;
  /** What the axis counts in, such as 60 for whole hours of minutes. */
  scaleUnit: (peak: number) => number;
  onSelect?: (item: TrendLaneItem) => void;
  onActiveChange?: (item: TrendLaneItem | null) => void;
}) {
  const uid = useId().replace(/:/g, "");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [sizeRef, size] = useElementSize();

  const count = Math.max(1, items.length);
  const plotWidth = Math.max(count * 4, (size.width || 680) - PAD_LEFT - PAD_RIGHT);
  const step = plotWidth / count;
  const barWidth = Math.max(2, Math.min(40, step - (step > 8 ? step * 0.28 : 1)));
  const width = PAD_LEFT + plotWidth + PAD_RIGHT;
  const keyBeside = width >= KEY_BESIDE_WIDTH;
  const keyRow = !keyBeside && lanes.some((lane) => lane.splitKey) ? KEY_ROW : 0;
  const laneStep = LANE_HEADING + LANE_HEIGHT + LANE_GAP;
  const height = lanes.length * laneStep - LANE_GAP + PAD_BOTTOM + keyRow;
  const plotBottom = height - PAD_BOTTOM;
  const scales = lanes.map((lane, index) => {
    const peak = Math.max(0, ...items.map((item) => item.values?.[lane.key] ?? 0));
    return { lane, peak, max: niceScaleMax(peak, scaleUnit(peak)), heading: index * laneStep + (index > 0 ? keyRow : 0), top: index * laneStep + LANE_HEADING + keyRow };
  });

  function activate(item: TrendLaneItem | null) {
    setActiveId(item?.id ?? null);
    onActiveChange?.(item);
  }

  return (
    <div ref={sizeRef} className={styles.chartScroll} tabIndex={0} role="region" aria-label={`${accessibleName} Chart`}>
      <svg className={styles.chartSvg} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={accessibleName}>
        <defs>
          <pattern id={`${uid}-gap`} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="8" height="8" fill="var(--analytics-gap-bg)" />
            <line x1="0" y1="0" x2="0" y2="8" stroke="var(--analytics-gap)" strokeWidth="2.5" />
          </pattern>
        </defs>

        {scales.map(({ lane, peak, max, heading, top }) => (
          <g key={lane.key}>
            <rect x={0} y={heading + 4} width={10} height={10} rx={2} className={styles.barSegment} data-tone={lane.tone} />
            <text x={16} y={heading + 14} className={styles.laneLabel}>
              {lane.label}
              <tspan dx={8} className={styles.lanePeak}>{peak > 0 ? `Peak ${formatValue(peak)}` : "None Counted"}</tspan>
            </text>
            {lane.splitKey ? (
              <foreignObject x={0} y={keyBeside ? heading : heading + KEY_ROW} width={width - PAD_RIGHT} height={18}>
                <div className={styles.laneKey} data-beside={keyBeside || undefined}>
                  <span><span className={styles.legendSwatch} data-tone="stopped" />Unplanned</span>
                  <span><span className={styles.legendSwatch} data-tone="planned-solid" />Planned</span>
                </div>
              </foreignObject>
            ) : null}
            {(peak > 0 ? [0, 0.5, 1] : [0]).map((ratio) => {
              const y = top + LANE_HEIGHT * (1 - ratio);
              return (
                <g key={ratio}>
                  <line x1={PAD_LEFT} x2={PAD_LEFT + plotWidth} y1={y} y2={y} className={styles.chartGridLine} />
                  {ratio === 0.5 ? null : (
                    <text x={PAD_LEFT - 8} y={y + 4} textAnchor="end" className={styles.chartAxisText}>{formatValue(max * ratio)}</text>
                  )}
                </g>
              );
            })}
          </g>
        ))}

        {items.map((item, index) => {
          const left = PAD_LEFT + index * step;
          const x = left + (step - barWidth) / 2;
          const values = item.values;
          const clickable = Boolean(onSelect && values);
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
              <rect x={left} y={LANE_HEADING + keyRow} width={step} height={plotBottom - LANE_HEADING - keyRow} className={styles.markBand} />
              {scales.map(({ lane, max, top }) => {
                if (!values) {
                  return <rect key={lane.key} x={x} y={top} width={barWidth} height={LANE_HEIGHT} rx={2} fill={`url(#${uid}-gap)`} />;
                }
                const value = values[lane.key] ?? 0;
                if (value <= 0) return null;
                const barHeight = Math.max(2, (value / max) * LANE_HEIGHT);
                const barTop = top + LANE_HEIGHT - barHeight;
                const plannedHeight = Math.min(1, (item.planned?.[lane.key] ?? 0) / value) * barHeight;
                const restHeight = barHeight - plannedHeight;
                const gap = plannedHeight > 2 && restHeight > 2 ? 1 : 0;
                return [
                  { tone: "planned", y: barTop, height: plannedHeight },
                  { tone: lane.tone, y: barTop + plannedHeight + gap, height: restHeight - gap },
                ].map((part) => part.height > 0 ? (
                  <rect
                    key={`${lane.key}-${part.tone}`}
                    x={x}
                    y={part.y}
                    width={barWidth}
                    height={part.height}
                    rx={Math.min(2, barWidth / 3, part.height / 2)}
                    className={styles.barSegment}
                    data-tone={part.tone}
                    data-soft={item.today || item.partial || undefined}
                  />
                ) : null);
              })}
              {showsAxisLabel(index, items.length, plotWidth) ? (
                <text
                  x={axisAnchor(index, items.length, step) === "end" ? left + step : axisAnchor(index, items.length, step) === "start" ? left : left + step / 2}
                  y={height - 8}
                  textAnchor={axisAnchor(index, items.length, step)}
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
