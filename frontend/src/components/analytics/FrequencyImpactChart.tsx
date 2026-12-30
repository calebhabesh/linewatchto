"use client";

import type { KindTiming } from "../../app/reliability-analytics";
import styles from "./analytics.module.css";

export type FrequencyImpactItem = {
  id: string;
  icon: React.ReactNode;
  label: string;
  timing?: KindTiming;
  note?: string;
  tone: "stopped" | "delay" | "slow" | "planned" | "accent";
  incidents: number;
  incidentShare: number;
  timeText: string;
  timeShare: number;
  ariaLabel: string;
};

function Measure({ value, share, tone }: { value: string; share: number; tone: FrequencyImpactItem["tone"] }) {
  return (
    <span className={styles.pairedMeasure}>
      <span className={styles.pairedFigures}><strong>{share.toFixed(share > 0 && share < 1 ? 1 : 0)}%</strong><span>{value}</span></span>
      <span className={styles.rankedTrack} aria-hidden="true">
        {share > 0 ? <span className={styles.rankedFill} data-tone={tone} style={{ width: `${Math.max(1.5, Math.min(100, share))}%` }} /> : null}
      </span>
    </span>
  );
}

/** How often beside how long: each row's part of all incidents, and its part of all incident-hours. */
export function FrequencyImpactChart({ accessibleName, items, onSelect }: {
  accessibleName: string;
  items: readonly FrequencyImpactItem[];
  onSelect: (item: FrequencyImpactItem) => void;
}) {
  return (
    <div className={styles.paired}>
      <div className={styles.pairedHead} aria-hidden="true">
        <span>Share of Incidents</span>
        <span>Share of Incident-Hours</span>
      </div>
      <ul aria-label={accessibleName}>
        {items.map((item) => (
          <li key={item.id}>
            <button type="button" className={styles.pairedRow} aria-label={item.ariaLabel} onClick={() => onSelect(item)}>
              <span className={styles.pairedName}>
                {item.icon}
                <span className={styles.rankedLabel}>{item.label}</span>
                {item.timing ? <span className={styles.timingTag} data-timing={item.timing}>{item.timing}</span> : null}
              </span>
              {item.note ? <span className={styles.pairedNote}>{item.note}</span> : null}
              <Measure value={item.incidents.toLocaleString("en-CA")} share={item.incidentShare} tone={item.tone} />
              <Measure value={item.timeText} share={item.timeShare} tone={item.tone} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
