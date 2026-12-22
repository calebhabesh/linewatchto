"use client";

import { startTransition, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { NetworkId } from "../app/dashboard-contract";
import { desktopNetworkSwitchFadeTargets } from "../app/desktop-sidebar-state";
import { mapViewOpenedBefore, requestMapViewBuild } from "../app/map-view-build-ahead";
import type { RasterMapDensity, RasterMapTheme } from "../app/map-raster-manifest";
import { startMapSurfaceTransition, type MapFadeController } from "../app/map-surface-transition";
import type { MapViewPreference } from "../app/visual-preferences";
import { prepareNetworkMap } from "../components/NetworkMap";
import { geographicMapReadyToBuild, warmGeographicFirstPartyAssets } from "../components/geographic-map-loader";
import { connectionAllowsBulkDownload } from "../components/map-tile-prefetch";
import { MOBILE_PERFORMANCE_QUERY } from "./useMobilePerformanceMode";

/** One network switch, as the shell asks for it. */
export type NetworkSwitchRequest = {
  /** The destination map's density, chosen by the shell's performance mode. */
  density: RasterMapDensity;
  /** Settles when the destination's status is good enough to show (verifyNetworkStatus). */
  verifyStatus: () => Promise<void>;
  /** Puts the shell on the new network: runs synchronously at the crossfade's midpoint. */
  apply: () => void;
  /** Undoes `apply` if the switch fails after it ran. */
  revert: () => void;
};

/**
 * Switching network maps: the other network's map is warmed while the browser idles, and a switch
 * prepares the destination map (and checks its status) while the current one stays usable, then
 * crossfades. Owns the map surface and the switch's progress; the shell owns what the switch
 * changes, through each request's `apply`.
 */
export function useNetworkMapSwitch({ selectedNetwork, mapView, isDark, highContrast, reducedMotion, mobilePerformanceMode, initialMapReady }: {
  selectedNetwork: NetworkId;
  mapView: MapViewPreference;
  isDark: boolean;
  highContrast: boolean;
  reducedMotion: boolean;
  mobilePerformanceMode: boolean;
  initialMapReady: boolean;
}) {
  const networkTransitionTargetRef = useRef<NetworkId | null>(null);
  const networkMapTransitionRef = useRef<ReturnType<typeof startMapSurfaceTransition> | null>(null);
  const networkMapSurfaceRef = useRef<HTMLElement | null>(null);
  const geographicFadeRef = useRef<MapFadeController | null>(null);
  const preparedMapReadyRef = useRef<{ network: NetworkId; resolve: () => void } | null>(null);
  const [warmingNetwork, setWarmingNetwork] = useState<NetworkId | null>(null);
  const [preparingNetwork, setPreparingNetwork] = useState<NetworkId | null>(null);
  const [networkSwitchTarget, setNetworkSwitchTarget] = useState<NetworkId | null>(null);
  const [networkSwitchError, setNetworkSwitchError] = useState<NetworkId | null>(null);

  const cancelNetworkTransition = useCallback(() => {
    networkMapTransitionRef.current?.cancel();
    networkMapTransitionRef.current = null;
    networkTransitionTargetRef.current = null;
    preparedMapReadyRef.current = null;
    setPreparingNetwork(null);
    setNetworkSwitchTarget(null);
  }, []);

  useEffect(() => () => {
    networkMapTransitionRef.current?.cancel();
  }, []);

  // A change of map view, theme or motion makes the map being prepared the wrong one.
  const isFirstMountRef = useRef(true);
  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      return;
    }
    cancelNetworkTransition();
  }, [mapView, isDark, highContrast, reducedMotion, cancelNetworkTransition]);

  useEffect(() => {
    if (!initialMapReady) return;
    // Cache resources first. On phones, prepare only the static diagram and
    // wait for a gap in gestures before mounting it; live overlays stay deferred.
    const mobile = window.matchMedia(MOBILE_PERFORMANCE_QUERY).matches;
    let cancelled = false;
    let resourcesReady = false;
    let mounted = false;
    let mountCallback: number | null = null;
    const network = selectedNetwork === "ttc" ? "regional" : "ttc";
    const surface = networkMapSurfaceRef.current;
    const mountOtherNetwork = () => {
      mountCallback = null;
      if (cancelled || mounted || surface?.querySelector('[data-map-gesture-active="true"]')) return;
      mounted = true;
      startTransition(() => setWarmingNetwork(network));
    };
    const scheduleMount = () => {
      if (cancelled || mounted || !resourcesReady || mountCallback !== null
        || surface?.querySelector('[data-map-gesture-active="true"]')) return;
      mountCallback = typeof window.requestIdleCallback === "function"
        ? window.requestIdleCallback(mountOtherNetwork)
        : window.setTimeout(mountOtherNetwork, 100);
    };
    const gestureObserver = mobile ? new MutationObserver(scheduleMount) : null;
    if (gestureObserver && surface) gestureObserver.observe(surface, {
      subtree: true, attributes: true, attributeFilter: ["data-map-gesture-active"],
    });
    // Prepare the other network once the current map is usable and the browser is idle.
    const warmOtherNetwork = () => {
      const theme = highContrast ? "high-contrast" : isDark ? "dark" : "light";
      const density = window.matchMedia("(max-width: 767px), (pointer: coarse)").matches ? "mobile" : "balanced";
      void prepareNetworkMap(network, mapView, theme, density).then(() => {
        if (cancelled || mapView !== "diagram") return;
        resourcesReady = true;
        if (mobile) scheduleMount();
        else mountOtherNetwork();
      }, () => undefined);
    };
    const idleCallback = typeof window.requestIdleCallback === "function"
      ? window.requestIdleCallback(warmOtherNetwork, { timeout: 300 }) : null;
    const timer = idleCallback === null ? window.setTimeout(warmOtherNetwork, 100) : null;
    return () => {
      cancelled = true;
      gestureObserver?.disconnect();
      if (mountCallback !== null) {
        if (typeof window.requestIdleCallback === "function") window.cancelIdleCallback(mountCallback);
        else window.clearTimeout(mountCallback);
      }
      if (idleCallback !== null) window.cancelIdleCallback(idleCallback);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [initialMapReady, selectedNetwork, highContrast, isDark, mapView, mobilePerformanceMode]);

  // Idle warm for the Map View: once the System Map is ready and the browser is
  // idle (with no active gesture and a non-metered connection), preload the Map
  // View chunk, prewarm MapLibre's worker pool, and cache the active network's
  // first-party catalogs. Zero third-party OpenFreeMap traffic.
  // On desktop it also warms the page's first WebGL2 context in a worker and,
  // where this device has opened the Map View before, then asks for the map
  // itself to be built out of sight (map-view-build-ahead.ts), in a later idle
  // gap: that does contact OpenFreeMap, as their earlier opens did.
  // Phones (mobile performance mode) leave both to a press, focus or hover on
  // a way into the Map View: most phone visits never open it, and a GPU
  // context on every page load costs a phone battery and memory for nothing.
  useEffect(() => {
    if (!initialMapReady || mapView !== "diagram") return;
    if (!connectionAllowsBulkDownload()) return;
    let cancelled = false;
    let idleCallback: number | null = null;
    let timer: number | null = null;
    const surface = networkMapSurfaceRef.current;

    const steps: Array<() => unknown> = [
      () => warmGeographicFirstPartyAssets(selectedNetwork, { webgl: !mobilePerformanceMode }),
    ];
    if (!mobilePerformanceMode && mapViewOpenedBefore()) {
      steps.push(() => geographicMapReadyToBuild(selectedNetwork), requestMapViewBuild);
    }
    let running = false;

    const busy = () => document.visibilityState === "hidden"
      || Boolean(surface?.querySelector('[data-map-gesture-active="true"]'));

    const runStep = () => {
      idleCallback = null;
      timer = null;
      if (cancelled || running || busy()) return;
      const step = steps.shift();
      if (!step) return;
      running = true;
      void Promise.resolve(step()).then(() => {
        running = false;
        schedule();
      });
    };

    // Each step waits for its own idle gap, and one put off by a gesture or a
    // hidden tab is taken up again after it.
    const schedule = () => {
      if (cancelled || running || steps.length === 0 || idleCallback !== null || timer !== null || busy()) return;
      if (typeof window.requestIdleCallback === "function") {
        idleCallback = window.requestIdleCallback(runStep, { timeout: 1200 });
      } else {
        timer = window.setTimeout(runStep, 400);
      }
    };

    const gestureObserver = surface ? new MutationObserver(schedule) : null;
    if (gestureObserver && surface) {
      gestureObserver.observe(surface, {
        subtree: true,
        attributes: true,
        attributeFilter: ["data-map-gesture-active"],
      });
    }
    document.addEventListener("visibilitychange", schedule);
    schedule();

    return () => {
      cancelled = true;
      gestureObserver?.disconnect();
      document.removeEventListener("visibilitychange", schedule);
      if (idleCallback !== null && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleCallback);
      }
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [initialMapReady, mapView, mobilePerformanceMode, selectedNetwork]);

  const switchNetwork = (network: NetworkId, request: NetworkSwitchRequest) => {
    if (network === networkTransitionTargetRef.current) return;
    cancelNetworkTransition();
    setNetworkSwitchError(null);
    if (network === selectedNetwork) return;
    networkTransitionTargetRef.current = network;
    setNetworkSwitchTarget(network);

    const surface = networkMapSurfaceRef.current;
    if (!surface) {
      request.apply();
      networkTransitionTargetRef.current = null;
      setNetworkSwitchTarget(null);
      return;
    }
    let applied = false;
    const geographic = mapView === "geographic";
    const transition = startMapSurfaceTransition(surface, {
      reducedMotion,
      waitForReady: geographic,
      companions: () => desktopNetworkSwitchFadeTargets(surface),
      fade: geographic ? {
        fade: (...args) => geographicFadeRef.current?.fade(...args) ?? Promise.resolve(),
        reset: () => geographicFadeRef.current?.reset(),
      } : undefined,
      prepare: async signal => {
        // Verify the destination while its map is being prepared. A slow or
        // unavailable source still switches with honest unknown-status ribs.
        const statusReady = request.verifyStatus();
        const theme: RasterMapTheme = highContrast ? "high-contrast" : isDark ? "dark" : "light";
        const density = request.density;
        if (!geographic && surface.querySelector(
          `.network-diagram-layer[data-network-map-layer="${network}"][data-map-ready="true"][data-map-variant="${theme}:${density}"] .map-stage[data-raster-map-ready="true"]`,
        )) {
          await statusReady;
          return;
        }
        await prepareNetworkMap(network, mapView, theme, density);
        if (signal.aborted) throw signal.reason;
        if (!geographic) {
          await new Promise<void>((resolve, reject) => {
            const fallbackTimer = window.setTimeout(() => {
              signal.removeEventListener("abort", abort);
              resolve();
            }, 400);
            const abort = () => {
              window.clearTimeout(fallbackTimer);
              signal.removeEventListener("abort", abort);
              reject(signal.reason);
            };
            signal.addEventListener("abort", abort, { once: true });
            preparedMapReadyRef.current = { network, resolve: () => {
              window.clearTimeout(fallbackTimer);
              signal.removeEventListener("abort", abort);
              resolve();
            } };
            setPreparingNetwork(network);
          });
        }
        await statusReady;
      },
      update: () => {
        applied = true;
        flushSync(() => {
          request.apply();
          setPreparingNetwork(null);
        });
      },
    });
    networkMapTransitionRef.current = transition;
    const finish = (failed: boolean) => {
      if (networkMapTransitionRef.current !== transition) return;
      if (failed && applied) request.revert();
      networkMapTransitionRef.current = null;
      networkTransitionTargetRef.current = null;
      preparedMapReadyRef.current = null;
      setPreparingNetwork(null);
      setNetworkSwitchTarget(null);
      if (failed) setNetworkSwitchError(network);
    };
    void transition.finished.then(() => finish(false), () => finish(true));
  };

  /** Whether a switch is under way: the outgoing map is still the active one. */
  const isSwitching = useCallback(() => networkTransitionTargetRef.current !== null, []);

  /** The selected network's map is ready: a switch waiting on it can finish. */
  const mapReady = useCallback(() => {
    if (networkTransitionTargetRef.current === selectedNetwork) {
      networkMapTransitionRef.current?.mapReady();
    }
  }, [selectedNetwork]);

  const preparedMapReady = useCallback(() => preparedMapReadyRef.current?.resolve(), []);

  return {
    surfaceRef: networkMapSurfaceRef,
    geographicFadeRef,
    warmingNetwork,
    preparingNetwork,
    /** The network a switch is heading to, while one runs. */
    target: networkSwitchTarget,
    /** The network whose switch last failed, until the next switch. */
    error: networkSwitchError,
    switchNetwork,
    cancel: cancelNetworkTransition,
    isSwitching,
    mapReady,
    preparedMapReady,
  };
}
