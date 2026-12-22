"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { NetworkId } from "../app/dashboard-contract.ts";
import {
  type AccessibilityOutageResponse,
  getAccessibilityOutages,
} from "../app/accessibility-outage-data.ts";
import { countActiveTtcSystemMessages, getTtcAnnouncements } from "../app/announcement-data.ts";
import { getRegionalTripChanges } from "../app/regional-trip-changes.ts";
import {
  fallbackStationSummaries,
  getStationSummaries,
  type StationSummary,
} from "../app/station-data.ts";
import { getSurfaceNotices, type SurfaceNoticeResponse } from "../app/surface-notice-data.ts";
import {
  hasUnseenTtcUpdates,
  newTtcUpdateIds,
  readSeenTtcUpdateIds,
  ttcUpdateIds,
  withShownTtcUpdates,
  writeSeenTtcUpdateIds,
} from "../app/ttc-updates-seen.ts";
import { dashboardRefreshIntervalMs } from "./useDashboardSession.ts";

type OperatingStatus = "open" | "closed" | "unknown";

export type NetworkFeedEntry = {
  accessibilityOutages: AccessibilityOutageResponse | null;
  surfaceNotices: SurfaceNoticeResponse | null;
  surfaceNoticeCount: number | null;
  regionalTripChangeCount: number | null;
  announcementCount: number | null;
  currentTtcUpdateIds: string[] | null;
  fetchedAt: number | null;
  /** A feed failed on the last load, so the next switch or warm tries again. */
  needsRetry: boolean;
};

export type NetworkFeedsStore = Record<NetworkId, NetworkFeedEntry>;

export function emptyNetworkFeedEntry(): NetworkFeedEntry {
  return {
    accessibilityOutages: null,
    surfaceNotices: null,
    surfaceNoticeCount: null,
    regionalTripChangeCount: null,
    announcementCount: null,
    currentTtcUpdateIds: null,
    fetchedAt: null,
    needsRetry: false,
  };
}

export function createEmptyNetworkFeedsStore(): NetworkFeedsStore {
  return {
    ttc: emptyNetworkFeedEntry(),
    regional: emptyNetworkFeedEntry(),
  };
}

export function isNetworkFeedFresh(
  entry: NetworkFeedEntry,
  now: number,
  refreshIntervalMs: number,
): boolean {
  return !entry.needsRetry && entry.fetchedAt !== null && now - entry.fetchedAt < refreshIntervalMs;
}

/**
 * Whether a cached entry is too old to show as current on returning to its network.
 * One missed refresh is allowed, so a slightly late refresh does not flash a loading state.
 */
export function isNetworkFeedExpired(
  entry: NetworkFeedEntry,
  now: number,
  refreshIntervalMs: number,
): boolean {
  return entry.fetchedAt !== null && now - entry.fetchedAt >= refreshIntervalMs * 2;
}

/** True when any feed threw or fell back instead of reaching the backend. */
export function networkFeedsNeedRetry(results: ReadonlyArray<{ source: "backend" | "fallback" } | null>): boolean {
  return results.some((result) => result?.source !== "backend");
}

/**
 * Derives the active network's sidebar and rail feed props strictly from that
 * network's own slot so switching networks never flashes cleared counts or the
 * previous network's notices.
 */
export function selectNetworkFeedsView(
  store: NetworkFeedsStore,
  selectedNetwork: NetworkId,
  seenTtcUpdateIds: readonly string[] | null,
) {
  const entry = store[selectedNetwork];
  return {
    accessibilityOutageState: entry.accessibilityOutages
      ? { networkId: selectedNetwork, data: entry.accessibilityOutages }
      : null,
    currentServiceNotices: entry.surfaceNotices
      ? { networkId: selectedNetwork, data: entry.surfaceNotices }
      : null,
    surfaceNoticeCount: entry.surfaceNoticeCount,
    regionalTripChangeCount: selectedNetwork === "regional" ? store.regional.regionalTripChangeCount : null,
    announcementCount: selectedNetwork === "ttc" ? store.ttc.announcementCount : null,
    hasUnseenTtcUpdates: selectedNetwork === "ttc"
      ? hasUnseenTtcUpdates(store.ttc.currentTtcUpdateIds, seenTtcUpdateIds)
      : false,
  };
}

/**
 * Deduplicates per-network feed refreshes so an idle warm, switcher hover warm,
 * and pre-switch preparation share one in-flight promise instead of issuing
 * duplicate fetches or returning before the in-flight request commits.
 */
export function createNetworkFeedLoader(load: (network: NetworkId) => Promise<void>) {
  const inFlight: Record<NetworkId, Promise<void> | null> = { ttc: null, regional: null };
  return {
    load(network: NetworkId): Promise<void> {
      const existing = inFlight[network];
      if (existing) return existing;
      const promise = load(network).finally(() => {
        if (inFlight[network] === promise) inFlight[network] = null;
      });
      inFlight[network] = promise;
      return promise;
    },
    isInFlight(network: NetworkId): boolean {
      return inFlight[network] !== null;
    },
  };
}

function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Per-network service feeds beside the dashboard: accessibility outages, surface
 * notices, GO trip-change and TTC announcement counts, whether TTC.ca has posted
 * Updates this browser hasn't shown yet, and the TTC station list.
 *
 * Each network keeps its own cached slot so switching between TTC and GO/UP
 * never wipes the other network's data, and `prepareNetworkFeeds` allows the
 * shell to warm and await the destination network's sidebar data before
 * switching so the sidebar renders in final form on the very first frame.
 */
export function useNetworkServiceFeeds({
  selectedNetwork,
  closedMapPeek,
  subwayStatus,
  regionalStatus,
}: {
  selectedNetwork: NetworkId;
  closedMapPeek: boolean;
  subwayStatus: OperatingStatus;
  regionalStatus: OperatingStatus;
}) {
  const [ttcStationSummaries, setTtcStationSummaries] = useState<StationSummary[]>(fallbackStationSummaries.stations);
  const [feedsByNetwork, setFeedsByNetwork] = useState<NetworkFeedsStore>(createEmptyNetworkFeedsStore);
  const [seenTtcUpdateIds, setSeenTtcUpdateIds] = useState<string[] | null>(null);

  const feedsRef = useRef<NetworkFeedsStore>(feedsByNetwork);
  const ttcStationsLoadedRef = useRef(false);

  const commitNetworkFeeds = useCallback((network: NetworkId, entry: NetworkFeedEntry) => {
    feedsRef.current = { ...feedsRef.current, [network]: entry };
    setFeedsByNetwork((current) => ({ ...current, [network]: entry }));
  }, []);

  const loaderRef = useRef<ReturnType<typeof createNetworkFeedLoader> | null>(null);

  const loadNetworkFeeds = useCallback(async (network: NetworkId) => {
    const accessibilityPromise = getAccessibilityOutages(undefined, { networkId: network }).catch((err) => {
      console.error("Failed to fetch accessibility outages:", err);
      return null;
    });
    const surfacePromise = getSurfaceNotices({ networkId: network }).catch((err) => {
      console.error("Failed to fetch surface notices count:", err);
      return null;
    });

    if (network === "regional") {
      const tripChangesPromise = getRegionalTripChanges({ limit: 0 }).catch((err) => {
        console.error("Failed to fetch regional trip change count:", err);
        return null;
      });
      const [accessibilityRes, surfaceRes, tripChangesRes] = await Promise.all([
        accessibilityPromise,
        surfacePromise,
        tripChangesPromise,
      ]);

      const previous = feedsRef.current.regional;
      const surfaceNoticeCount = surfaceRes
        ? (surfaceRes.source === "backend" && surfaceRes.data.fresh
            ? surfaceRes.data.categories.reduce((total, category) => total + category.count, 0)
            : null)
        : previous.surfaceNoticeCount;
      const regionalTripChangeCount = tripChangesRes
        ? (tripChangesRes.source === "backend" && tripChangesRes.data.fresh ? tripChangesRes.data.totalCount : null)
        : previous.regionalTripChangeCount;
      const checkedOnline = typeof navigator === "undefined" || navigator.onLine;

      commitNetworkFeeds("regional", {
        accessibilityOutages: accessibilityRes ? accessibilityRes.data : previous.accessibilityOutages,
        surfaceNotices: surfaceRes ? surfaceRes.data : previous.surfaceNotices,
        surfaceNoticeCount,
        regionalTripChangeCount,
        announcementCount: null,
        currentTtcUpdateIds: null,
        fetchedAt: checkedOnline ? Date.now() : null,
        needsRetry: networkFeedsNeedRetry([accessibilityRes, surfaceRes, tripChangesRes]),
      });
      return;
    }

    const announcementPromise = getTtcAnnouncements().catch((err) => {
      console.error("Failed to fetch TTC announcements count:", err);
      return null;
    });
    const stationsPromise = !ttcStationsLoadedRef.current
      ? getStationSummaries().catch(() => null)
      : Promise.resolve(null);

    const [accessibilityRes, surfaceRes, announcementRes, stationsRes] = await Promise.all([
      accessibilityPromise,
      surfacePromise,
      announcementPromise,
      stationsPromise,
    ]);

    if (stationsRes) {
      const result = stationsRes;
      if (result.source === "backend") {
        ttcStationsLoadedRef.current = true;
      }
      setTtcStationSummaries(result.data.stations);
    }

    const previous = feedsRef.current.ttc;
    const surfaceNoticeCount = surfaceRes
      ? (surfaceRes.source === "backend" && surfaceRes.data.fresh
          ? surfaceRes.data.categories.reduce((total, category) => total + category.count, 0)
          : null)
      : previous.surfaceNoticeCount;

    let announcementCount = previous.announcementCount;
    let currentTtcUpdateIds = previous.currentTtcUpdateIds;
    if (announcementRes) {
      if (announcementRes.source === "backend" && announcementRes.data.fresh) {
        announcementCount = countActiveTtcSystemMessages(announcementRes.data);
        const updateIds = ttcUpdateIds(announcementRes.data);
        const storage = browserStorage();
        let seen = readSeenTtcUpdateIds(storage);
        // First sight in this browser: today's posts are the baseline, not news. An
        // empty listing (TTC.ca unreachable) is no baseline, or every post would dot.
        if (seen === null && updateIds.length > 0) {
          seen = updateIds;
          writeSeenTtcUpdateIds(storage, seen);
        }
        currentTtcUpdateIds = updateIds;
        setSeenTtcUpdateIds(seen);
      } else {
        announcementCount = null;
        currentTtcUpdateIds = null;
      }
    }

    const checkedOnline = typeof navigator === "undefined" || navigator.onLine;

    commitNetworkFeeds("ttc", {
      accessibilityOutages: accessibilityRes ? accessibilityRes.data : previous.accessibilityOutages,
      surfaceNotices: surfaceRes ? surfaceRes.data : previous.surfaceNotices,
      surfaceNoticeCount,
      regionalTripChangeCount: null,
      announcementCount,
      currentTtcUpdateIds,
      fetchedAt: checkedOnline ? Date.now() : null,
      needsRetry: networkFeedsNeedRetry([accessibilityRes, surfaceRes, announcementRes]),
    });
  }, [commitNetworkFeeds]);

  const isNetworkFeedsFresh = useCallback((network: NetworkId) => (
    isNetworkFeedFresh(feedsRef.current[network], Date.now(), dashboardRefreshIntervalMs())
  ), []);

  const refreshNetworkFeeds = useCallback((network: NetworkId) => {
    if (!loaderRef.current) {
      loaderRef.current = createNetworkFeedLoader(loadNetworkFeeds);
    }
    return loaderRef.current.load(network);
  }, [loadNetworkFeeds]);

  const prepareNetworkFeeds = useCallback((network: NetworkId) => {
    if (isNetworkFeedsFresh(network)) return Promise.resolve();
    return refreshNetworkFeeds(network);
  }, [isNetworkFeedsFresh, refreshNetworkFeeds]);

  // Data kept from an earlier visit may have expired while its replacement is slow.
  // Drop it before the switched network paints, so old notices never show as live.
  useLayoutEffect(() => {
    if (isNetworkFeedExpired(feedsRef.current[selectedNetwork], Date.now(), dashboardRefreshIntervalMs())) {
      commitNetworkFeeds(selectedNetwork, emptyNetworkFeedEntry());
    }
  }, [commitNetworkFeeds, selectedNetwork]);

  // Initial and active-network hydration: if the network was already warmed or
  // prepared before switching, reuse it immediately with zero redundant requests.
  useEffect(() => {
    if (isNetworkFeedsFresh(selectedNetwork)) return;
    void refreshNetworkFeeds(selectedNetwork);
  }, [selectedNetwork, isNetworkFeedsFresh, refreshNetworkFeeds]);

  // Periodic background refresh for the active network on the dashboard cadence.
  useEffect(() => {
    if (selectedNetwork === "ttc" && subwayStatus === "closed" && !closedMapPeek) {
      return;
    }
    if (selectedNetwork === "regional" && regionalStatus === "closed" && !closedMapPeek) {
      return;
    }

    const refreshActive = () => {
      if (document.visibilityState !== "visible") return;
      void refreshNetworkFeeds(selectedNetwork);
    };

    const interval = window.setInterval(refreshActive, dashboardRefreshIntervalMs());
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refreshNetworkFeeds(selectedNetwork);
      }
    };
    const handleOnline = () => {
      if (document.visibilityState === "visible") {
        void refreshNetworkFeeds(selectedNetwork);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleOnline);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", handleOnline);
    };
  }, [closedMapPeek, selectedNetwork, subwayStatus, regionalStatus, refreshNetworkFeeds]);

  /**
   * The TTC Related panel reports the Updates posts it showed; they stop counting
   * as new. Returns the ones that were new until now, for the panel to label.
   */
  const markTtcUpdatesSeen = useCallback((shownIds: readonly string[]) => {
    const storage = browserStorage();
    const seenBefore = readSeenTtcUpdateIds(storage);
    const next = withShownTtcUpdates(seenBefore ?? [], shownIds);
    writeSeenTtcUpdateIds(storage, next);
    setSeenTtcUpdateIds(next);
    return newTtcUpdateIds(shownIds, seenBefore);
  }, []);

  const activeFeeds = selectNetworkFeedsView(feedsByNetwork, selectedNetwork, seenTtcUpdateIds);

  return {
    ttcStationSummaries,
    ...activeFeeds,
    markTtcUpdatesSeen,
    isNetworkFeedsFresh,
    prepareNetworkFeeds,
    refreshNetworkFeeds,
  };
}
