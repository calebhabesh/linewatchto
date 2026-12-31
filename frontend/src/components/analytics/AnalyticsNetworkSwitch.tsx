"use client";

import type { MouseEvent } from "react";
import type { AnalyticsNetworkId } from "../../app/reliability-analytics";
import styles from "./analytics.module.css";

/** The main map's TTC and GO/UP selector. Links, so each network can still open in its own tab. */
export function AnalyticsNetworkSwitch({ shown, hrefs, onWarm, onChange }: {
  /** The pressed network, which the page may still be loading. */
  shown: AnalyticsNetworkId;
  hrefs: Record<AnalyticsNetworkId, string>;
  onWarm: (target: AnalyticsNetworkId) => void;
  onChange: (target: AnalyticsNetworkId) => void;
}) {
  function press(event: MouseEvent, target: AnalyticsNetworkId) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onChange(target);
  }

  return (
    <nav className={`network-selector panel ${styles.networkSwitch}`} data-network={shown} aria-label="Analytics Network">
      <span className="network-selector-glider" aria-hidden="true" />
      {([["ttc", "TTC"], ["regional", "GO/UP"]] as const).map(([id, label]) => (
        <a
          key={id}
          className="network-selector-btn"
          href={hrefs[id]}
          aria-current={shown === id ? "page" : undefined}
          onPointerEnter={() => onWarm(id)}
          onPointerDown={() => onWarm(id)}
          onFocus={() => onWarm(id)}
          onClick={(event) => press(event, id)}
        >
          <span className="network-btn-text">{label}</span>
          <span className="network-accent-ridges" aria-hidden="true"><span /><span /></span>
        </a>
      ))}
    </nav>
  );
}
