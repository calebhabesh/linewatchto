import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DashboardData } from "../app/dashboard-contract.ts";
import { dashboardDataFromApi } from "../app/dashboard-adapter.ts";
import {
  getDashboardRefresh,
  retryDashboardRefresh,
  getReliabilitySnapshot,
} from "../app/dashboard-client.ts";
import {
  canSaveDashboard,
  DASHBOARD_VERIFICATION_MS,
  SNAPSHOT_RETENTION_MS,
  readDashboardSnapshot,
  saveDashboardSnapshot,
  snapshotDashboard,
  snapshotNotice,
} from "../app/dashboard-snapshot.ts";
import {
  type NetworkId,
  regionalDashboardData,
  regionalDashboardDataForScenario,
  regionalDashboardDataFromApi,
  type RegionalDashboardApiResponse,
  type RegionalScenarioId,
} from "../app/regional-data.ts";

export const DEFAULT_DASHBOARD_REFRESH_MS = 30_000;
export const MIN_DASHBOARD_REFRESH_MS = 10_000;

export function dashboardRefreshIntervalMs(): number {
  const configured = Number(process.env.NEXT_PUBLIC_LINEWATCH_DASHBOARD_REFRESH_MS);
  if (!Number.isFinite(configured) || configured <= 0) {
    return DEFAULT_DASHBOARD_REFRESH_MS;
  }
  return Math.max(configured, MIN_DASHBOARD_REFRESH_MS);
}

// "reconnecting": the dashboard request failed (network or server error).
// "source-unavailable": the server answered, but this network's source data is unavailable or
// stale (for example, its ingestion is failing). Both keep the last saved snapshot and retry;
// only the first is a connection problem, so riders are not told to wait for a reconnect.
export type DashboardRequestState = "ready" | "reconnecting" | "source-unavailable";

export function isRetryingDashboard(state: DashboardRequestState): boolean {
  return state !== "ready";
}

// Polling pauses while the tab is hidden, so returning to it always finds an
// old snapshot. Give the resume refresh this long before calling it stale.
export const RESUME_SYNC_GRACE_MS = 10_000;

const SUPPORTED_REGIONAL_SCENARIOS: readonly RegionalScenarioId[] = [
  "none",
  "all-impact-types",
  "shared-station",
  "stale-source",
];

export function getRequestedRegionalScenario(
  search?: string,
  hostname?: string,
): RegionalScenarioId | null {
  if (typeof window === "undefined" && !search) return null;
  const host = hostname ?? (typeof window !== "undefined" ? window.location.hostname : "");
  if (host !== "localhost" && host !== "127.0.0.1") return null;
  const query = search ?? (typeof window !== "undefined" ? window.location.search : "");
  const requested = new URLSearchParams(query).get("regionalScenario");
  return requested && (SUPPORTED_REGIONAL_SCENARIOS as readonly string[]).includes(requested)
    ? (requested as RegionalScenarioId)
    : null;
}

export function computeLastVerified(
  storedVerifiedAt: number | null,
  snapshotClock: number,
  retentionMs = SNAPSHOT_RETENTION_MS,
): number | null {
  return storedVerifiedAt !== null && snapshotClock - storedVerifiedAt <= retentionMs
    ? storedVerifiedAt
    : null;
}

export function computeSnapshotReason({
  connectionOffline,
  requestState,
  sessionVerified,
  storedVerifiedAt,
  snapshotClock,
  offlineShell = false,
  lastVerified,
}: {
  connectionOffline: boolean;
  requestState: DashboardRequestState;
  sessionVerified: boolean;
  storedVerifiedAt: number | null;
  snapshotClock: number;
  offlineShell?: boolean;
  lastVerified: number | null;
}): NonNullable<DashboardData["snapshot"]>["reason"] | null {
  if (connectionOffline) return "offline";
  if (requestState === "reconnecting") return "reconnecting";
  if (requestState === "source-unavailable") return "stale";
  if (!sessionVerified) return "refreshing";
  if (storedVerifiedAt !== null && snapshotClock - storedVerifiedAt >= DASHBOARD_VERIFICATION_MS) {
    return "stale";
  }
  if (offlineShell && lastVerified === null) return "reconnecting";
  return null;
}

/**
 * A stale reason caused only by background polling pauses is shown as a
 * neutral sync until the resume refresh succeeds, fails, or exceeds its grace.
 * Offline and failed requests still surface immediately.
 */
export function applyResumeSync(
  reason: NonNullable<DashboardData["snapshot"]>["reason"] | null,
  resumeSyncPending: boolean,
): { reason: NonNullable<DashboardData["snapshot"]>["reason"] | null; syncing: boolean } {
  return resumeSyncPending && reason === "stale"
    ? { reason: null, syncing: true }
    : { reason, syncing: false };
}

export function computeDashboardAvailabilityNotice(
  displayData: DashboardData,
  requestState: DashboardRequestState,
  snapshotClock: number,
): string | null {
  // Initial verification is expected when selecting a network, not a failure.
  // Keep the snapshot's unknown status while avoiding a transient warning.
  if (displayData.snapshot?.reason === "refreshing") return null;
  if (displayData.snapshot) {
    return snapshotNotice(displayData.snapshot, snapshotClock);
  }
  if (requestState === "reconnecting") {
    return "Connection Issue — Showing latest dashboard snapshot while LineWatchTO reconnects.";
  }
  if (displayData.availability === "degraded") {
    return "Source Refresh Issue — Showing the last successful fresh update.";
  }
  if (displayData.availability === "unavailable") {
    return "Live service data is unavailable — Showing the fallback dashboard.";
  }
  return null;
}

export function computeEffectiveDashboards({
  ttcData,
  regionalData,
  verifiedAt,
  dashboardRequestStates,
  connectionOffline,
}: {
  ttcData: DashboardData;
  regionalData: DashboardData;
  verifiedAt: Record<NetworkId, number | null>;
  dashboardRequestStates: Record<NetworkId, DashboardRequestState>;
  connectionOffline: boolean;
}): Record<NetworkId, DashboardData> {
  const reasonFor = (state: DashboardRequestState) => connectionOffline
    ? "offline"
    : state === "source-unavailable" ? "stale" : "reconnecting";
  return {
    ttc: connectionOffline || isRetryingDashboard(dashboardRequestStates.ttc)
      ? snapshotDashboard(ttcData, verifiedAt.ttc, reasonFor(dashboardRequestStates.ttc))
      : ttcData,
    regional: connectionOffline || isRetryingDashboard(dashboardRequestStates.regional)
      ? snapshotDashboard(regionalData, verifiedAt.regional, reasonFor(dashboardRequestStates.regional))
      : regionalData,
  };
}

export type RestoredDashboardSnapshots = {
  verifiedAt: Record<NetworkId, number | null>;
  ttcData?: DashboardData;
  regionalData?: DashboardData;
};

export function restoreDashboardSnapshots({
  storage,
  initialData,
  offlineShell = false,
  isOnline = true,
  regionalScenarioActive = false,
  now = Date.now(),
}: {
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  initialData: DashboardData;
  offlineShell?: boolean;
  isOnline?: boolean;
  regionalScenarioActive?: boolean;
  now?: number;
}): RestoredDashboardSnapshots {
  const restored: Record<NetworkId, number | null> = { ttc: null, regional: null };
  let restoredTtc: DashboardData | undefined;
  let restoredRegional: DashboardData | undefined;

  for (const network of ["ttc", "regional"] as const) {
    let saved = null;
    if (storage) {
      try {
        saved = readDashboardSnapshot(storage, network, now);
      } catch {
        /* Storage denied. */
      }
    }

    if (network === "ttc" && canSaveDashboard(initialData) && !offlineShell && isOnline) {
      if (storage) {
        try {
          saveDashboardSnapshot(storage, initialData, now);
        } catch {
          /* Storage denied. */
        }
      }
      restored.ttc = now;
      restoredTtc = initialData;
    } else if (saved && !(network === "regional" && regionalScenarioActive)) {
      restored[network] = saved.savedAt;
      if (network === "ttc") {
        restoredTtc = saved.data;
      } else {
        restoredRegional = saved.data;
      }
    }
  }

  return {
    verifiedAt: restored,
    ttcData: restoredTtc,
    regionalData: restoredRegional,
  };
}

export type UseDashboardSessionOptions = {
  initialData: DashboardData;
  selectedNetwork: NetworkId;
  offlineShell?: boolean;
  regionalScenario?: RegionalScenarioId | null;
};

export type DashboardSession = {
  displayData: DashboardData;
  rawDisplayData: DashboardData;
  ttcData: DashboardData;
  regionalData: DashboardData;
  dashboards: Record<NetworkId, DashboardData>;
  dashboardRequestState: DashboardRequestState;
  dashboardRequestStates: Record<NetworkId, DashboardRequestState>;
  dashboardAvailabilityNotice: string | null;
  snapshotClock: number;
  connectionOffline: boolean;
  verifiedAt: Record<NetworkId, number | null>;
  lastVerified: number | null;
  snapshotReason: NonNullable<DashboardData["snapshot"]>["reason"] | null;
  /** The tab just returned to the foreground and is refreshing old data. */
  syncing: boolean;
  sessionVerified: Record<NetworkId, boolean>;
  fetchDashboard: (networkId: NetworkId) => Promise<void>;
  isNetworkDashboardFresh: (networkId: NetworkId) => boolean;
  isNetworkDashboardRetrying: (networkId: NetworkId) => boolean;
};

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function useDashboardSession({
  initialData,
  selectedNetwork,
  offlineShell = false,
  regionalScenario,
}: UseDashboardSessionOptions): DashboardSession {
  const [ttcData, setTtcData] = useState(initialData);
  const [regionalData, setRegionalData] = useState(regionalDashboardData);
  const [dashboardRequestStates, setDashboardRequestStates] = useState<Record<NetworkId, DashboardRequestState>>({
    ttc: "ready",
    regional: "ready",
  });
  const dashboardRequestStatesRef = useRef(dashboardRequestStates);
  const [sessionVerified, setSessionVerified] = useState<Record<NetworkId, boolean>>({
    ttc: false,
    regional: false,
  });
  const sessionVerifiedRef = useRef(sessionVerified);
  useEffect(() => {
    sessionVerifiedRef.current = sessionVerified;
  }, [sessionVerified]);

  const dashboardRefreshInFlightRef = useRef<Record<NetworkId, Promise<void> | null>>({ ttc: null, regional: null });
  const dashboardFirstAttemptRef = useRef<Record<NetworkId, Promise<void> | null>>({ ttc: null, regional: null });
  const dashboardFirstAttemptFailedRef = useRef<Record<NetworkId, boolean>>({ ttc: false, regional: false });
  const lastCheckedAtRef = useRef<Record<NetworkId, number | null>>({ ttc: null, regional: null });
  const regionalScenarioActiveRef = useRef(Boolean(regionalScenario && regionalScenario !== "none"));
  const [connectionOffline, setConnectionOffline] = useState(offlineShell);
  const [snapshotClock, setSnapshotClock] = useState(() => Date.now());
  const [verifiedAt, setVerifiedAt] = useState<Record<NetworkId, number | null>>({ ttc: null, regional: null });
  const verifiedAtRef = useRef(verifiedAt);
  // Set when the tab is hidden; cleared by the next refresh outcome or grace timeout.
  const [resumeSyncPending, setResumeSyncPending] = useState(false);

  const updateDashboardRequestState = useCallback((networkId: NetworkId, state: DashboardRequestState) => {
    dashboardRequestStatesRef.current = { ...dashboardRequestStatesRef.current, [networkId]: state };
    setDashboardRequestStates((current) => (current[networkId] === state ? current : { ...current, [networkId]: state }));
  }, []);

  // Connectivity tracking and snapshot clock tick.
  useEffect(() => {
    const tick = () => setSnapshotClock(Date.now());
    const online = () => {
      setConnectionOffline(false);
      tick();
    };
    const offline = () => {
      setConnectionOffline(true);
      tick();
    };

    if (!navigator.onLine) offline();
    else online();

    const interval = window.setInterval(tick, 15_000);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  // Regional scenario initialization.
  useEffect(() => {
    const scenario = regionalScenario !== undefined
      ? regionalScenario
      : getRequestedRegionalScenario();

    if (scenario) {
      regionalScenarioActiveRef.current = true;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRegionalData(regionalDashboardDataForScenario(scenario));
    }
  }, [regionalScenario]);

  // Snapshot restoration on startup or configuration changes.
  useIsomorphicLayoutEffect(() => {
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch {
      /* Storage denied. */
    }

    const { verifiedAt: restored, ttcData: restoredTtc, regionalData: restoredRegional } = restoreDashboardSnapshots({
      storage,
      initialData,
      offlineShell,
      isOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
      regionalScenarioActive: regionalScenarioActiveRef.current,
      now: Date.now(),
    });

    if (restoredTtc) {
      setTtcData(restoredTtc);
    }
    if (restoredRegional) {
      setRegionalData(restoredRegional);
    }

    verifiedAtRef.current = restored;
    setVerifiedAt(restored);
  }, [initialData, offlineShell]);

  const fetchDashboard = useCallback((networkId: NetworkId): Promise<void> => {
    if (
      (typeof document !== "undefined" && document.visibilityState !== "visible")
      || (networkId === "regional" && regionalScenarioActiveRef.current)
    ) {
      return Promise.resolve();
    }

    const activeFirstAttempt = dashboardFirstAttemptRef.current[networkId];
    if (activeFirstAttempt) {
      return activeFirstAttempt;
    }
    if (dashboardRefreshInFlightRef.current[networkId]) {
      // Attempt 1 already failed and retry backoff is sleeping; do not spawn a
      // duplicate loop or block a network switch on retry backoff.
      return Promise.resolve();
    }

    dashboardFirstAttemptFailedRef.current[networkId] = false;
    let resolveFirstAttempt!: () => void;
    const firstAttempt = new Promise<void>((resolve) => {
      resolveFirstAttempt = resolve;
    });
    const finishFirstAttempt = () => {
      if (dashboardFirstAttemptRef.current[networkId] === firstAttempt) {
        dashboardFirstAttemptRef.current[networkId] = null;
      }
      resolveFirstAttempt();
    };
    dashboardFirstAttemptRef.current[networkId] = firstAttempt;

    const promise = (async () => {
      const isInitial = !sessionVerifiedRef.current[networkId];

      try {
        const { payload, reliability } = await retryDashboardRefresh(
          () => isInitial
            ? getDashboardRefresh(networkId, { deferReliability: true })
            : getDashboardRefresh(networkId),
          // A retry is still an in-progress refresh. Report a connection issue
          // only if every attempt fails in the catch below, while letting any
          // pending network switch proceed instead of waiting out retry backoff.
          () => {
            dashboardFirstAttemptFailedRef.current[networkId] = true;
            finishFirstAttempt();
          },
        );

        // An in-flight response can finish after connectivity was lost. It must
        // not re-verify the view or recreate a snapshot cleared while offline.
        if (typeof navigator !== "undefined" && !navigator.onLine) return;

        const next = networkId === "regional"
          ? regionalDashboardDataFromApi(payload as RegionalDashboardApiResponse, reliability ?? undefined)
          : dashboardDataFromApi(payload, reliability ?? undefined);

        const now = Date.now();
        lastCheckedAtRef.current = { ...lastCheckedAtRef.current, [networkId]: now };
        dashboardFirstAttemptFailedRef.current[networkId] = false;

        if (canSaveDashboard(next)) {
          try {
            if (typeof window !== "undefined") {
              saveDashboardSnapshot(window.localStorage, next, now);
            }
          } catch {
            /* Storage denied. */
          }

          verifiedAtRef.current = { ...verifiedAtRef.current, [networkId]: now };
          sessionVerifiedRef.current = { ...sessionVerifiedRef.current, [networkId]: true };
          setVerifiedAt(verifiedAtRef.current);
          setSnapshotClock(now);
          setSessionVerified(sessionVerifiedRef.current);
          if (networkId === "regional") setRegionalData(next);
          else setTtcData(next);
          updateDashboardRequestState(networkId, "ready");
          setResumeSyncPending(false);

          if (isInitial) {
            void getReliabilitySnapshot(networkId).then((deferredReliability) => {
              if (!deferredReliability) return;
              const update = (current: DashboardData): DashboardData => ({
                ...current,
                reliability: deferredReliability,
              });
              if (networkId === "regional") setRegionalData(update);
              else setTtcData(update);
            });
          }
        } else if (verifiedAtRef.current[networkId] !== null) {
          // A valid unavailable response must not overwrite the last real observation. The
          // server is reachable, so this is the source being unavailable, not a reconnect.
          updateDashboardRequestState(networkId, "source-unavailable");
          setResumeSyncPending(false);
        } else {
          sessionVerifiedRef.current = { ...sessionVerifiedRef.current, [networkId]: true };
          setSessionVerified(sessionVerifiedRef.current);
          if (networkId === "regional") setRegionalData(next);
          else setTtcData(next);
          updateDashboardRequestState(networkId, "ready");
        }
      } catch {
        dashboardFirstAttemptFailedRef.current[networkId] = true;
        updateDashboardRequestState(networkId, "reconnecting");
        setResumeSyncPending(false);
      } finally {
        finishFirstAttempt();
      }
    })();

    const tracked = promise.finally(() => {
      if (dashboardRefreshInFlightRef.current[networkId] === tracked) {
        dashboardRefreshInFlightRef.current[networkId] = null;
      }
    });

    dashboardRefreshInFlightRef.current[networkId] = tracked;
    return firstAttempt;
  }, [updateDashboardRequestState]);

  const isNetworkDashboardFresh = useCallback((networkId: NetworkId) => {
    if (networkId === "regional" && regionalScenarioActiveRef.current) return true;
    const checkedAt = lastCheckedAtRef.current[networkId] ?? verifiedAtRef.current[networkId];
    return sessionVerifiedRef.current[networkId]
      && checkedAt !== null
      && Date.now() - checkedAt < dashboardRefreshIntervalMs();
  }, []);

  const isNetworkDashboardRetrying = useCallback(
    (networkId: NetworkId) => (
      isRetryingDashboard(dashboardRequestStatesRef.current[networkId])
      || dashboardFirstAttemptFailedRef.current[networkId]
    ),
    [],
  );

  // Single consolidated network polling effect.
  useEffect(() => {
    if (selectedNetwork === "regional" && regionalScenarioActiveRef.current) return;

    const refresh = () => {
      void fetchDashboard(selectedNetwork);
    };

    const intervalMs = dashboardRefreshIntervalMs();
    const refreshedAt = verifiedAtRef.current[selectedNetwork];
    // Map preparation may have just verified this network. Reuse that read
    // instead of replacing its overlays again immediately after the switch.
    if (!sessionVerifiedRef.current[selectedNetwork] || refreshedAt === null
      || Date.now() - refreshedAt >= intervalMs) refresh();
    const interval = window.setInterval(refresh, intervalMs);
    let graceTimer: number | undefined;
    const handleVisibilityChange = () => {
      window.clearTimeout(graceTimer);
      if (document.visibilityState !== "visible") {
        // Mark before returning so the first visible frame is not a stale flash.
        setResumeSyncPending(true);
        return;
      }
      graceTimer = window.setTimeout(() => setResumeSyncPending(false), RESUME_SYNC_GRACE_MS);
      refresh();
    };

    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("online", refresh);
      window.clearInterval(interval);
      window.clearTimeout(graceTimer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [fetchDashboard, selectedNetwork]);

  const rawDisplayData = selectedNetwork === "regional" ? regionalData : ttcData;
  const storedVerifiedAt = verifiedAt[selectedNetwork];
  const lastVerified = computeLastVerified(storedVerifiedAt, snapshotClock);
  const { reason: snapshotReason, syncing } = applyResumeSync(computeSnapshotReason({
    connectionOffline,
    requestState: dashboardRequestStates[selectedNetwork],
    sessionVerified: sessionVerified[selectedNetwork],
    storedVerifiedAt,
    snapshotClock,
    offlineShell,
    lastVerified,
  }), resumeSyncPending);

  const displayData = useMemo(() => snapshotReason
    ? snapshotDashboard(rawDisplayData, lastVerified, snapshotReason)
    : rawDisplayData, [rawDisplayData, lastVerified, snapshotReason]);

  const dashboardRequestState = dashboardRequestStates[selectedNetwork];

  const dashboardAvailabilityNotice = useMemo(() => computeDashboardAvailabilityNotice(
    displayData,
    dashboardRequestState,
    snapshotClock,
  ), [displayData, dashboardRequestState, snapshotClock]);

  const dashboards = useMemo(() => computeEffectiveDashboards({
    ttcData,
    regionalData,
    verifiedAt,
    dashboardRequestStates,
    connectionOffline,
  }), [ttcData, regionalData, verifiedAt, dashboardRequestStates, connectionOffline]);

  return {
    displayData,
    rawDisplayData,
    ttcData,
    regionalData,
    dashboards,
    dashboardRequestState,
    dashboardRequestStates,
    dashboardAvailabilityNotice,
    snapshotClock,
    connectionOffline,
    verifiedAt,
    lastVerified,
    snapshotReason,
    syncing,
    sessionVerified,
    fetchDashboard,
    isNetworkDashboardFresh,
    isNetworkDashboardRetrying,
  };
}
