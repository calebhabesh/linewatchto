import type { NetworkId } from "./dashboard-contract.ts";

/** Desktop sections a network switch leaves open: they show either network's content. */
const DESKTOP_VIEWS_KEPT_ACROSS_NETWORKS = new Set(["search", "my-stations", "commutes", "more"]);

/**
 * Where the shell lands after switching network. A phone returns to its map. The desktop keeps a
 * top-level rail section open; a stop or route opened from search shows over the Map View;
 * anything else (an alert list, a station) returns to the new network's Status.
 */
export function viewAfterNetworkSwitch({ isMobile, activeView, openedPendingSurface }: {
  isMobile: boolean;
  activeView: string;
  openedPendingSurface: boolean;
}): "keep" | "map" | "status" {
  if (isMobile) return "map";
  if (DESKTOP_VIEWS_KEPT_ACROSS_NETWORKS.has(activeView)) return "keep";
  return openedPendingSurface ? "map" : "status";
}

export function networkSwitchAnnouncement(network: NetworkId): string {
  return network === "regional"
    ? "Switched to GO Transit and UP Express network"
    : "Switched to TTC Subway and LRT network";
}

/**
 * Settles once the destination network's status is good enough to show. A source already retrying
 * stays honestly unknown rather than holding the switch; a status checked within the refresh
 * interval is used as it is; otherwise the switch waits for a fresh check, but no more than
 * `timeoutMs`, so a slow source still switches with unknown-status ribs.
 */
export function verifyNetworkStatus({ retrying, fresh, fetch, timeoutMs = 800 }: {
  retrying: boolean;
  fresh: boolean;
  fetch: () => Promise<unknown>;
  timeoutMs?: number;
}): Promise<void> {
  return new Promise<void>((resolve) => {
    if (retrying) {
      void fetch();
      resolve();
      return;
    }
    if (fresh) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, timeoutMs);
    void fetch().finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
