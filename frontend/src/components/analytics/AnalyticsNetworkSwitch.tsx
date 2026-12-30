"use client";

import { useEffect, useState, type MouseEvent } from "react";
import type { AnalyticsNetworkId } from "../../app/reliability-analytics";
import styles from "./analytics.module.css";

/** The main map's TTC and GO/UP selector, as links between the two analytics pages. */
export function AnalyticsNetworkSwitch({ networkId, hrefs }: {
  networkId: AnalyticsNetworkId;
  hrefs: Record<AnalyticsNetworkId, string>;
}) {
  // Slides on the press, while the other page loads.
  const [shown, setShown] = useState(networkId);
  useEffect(() => {
    // Back can restore this page as it was left, mid-switch.
    const reset = () => setShown(networkId);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, [networkId]);

  function press(event: MouseEvent, target: AnalyticsNetworkId) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    setShown(target);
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
          onClick={(event) => press(event, id)}
        >
          <span className="network-btn-text">{label}</span>
          <span className="network-accent-ridges" aria-hidden="true"><span /><span /></span>
        </a>
      ))}
    </nav>
  );
}
