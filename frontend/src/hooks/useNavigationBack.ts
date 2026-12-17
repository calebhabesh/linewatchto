"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, type RefObject } from "react";
import type { ActiveView } from "../app/navigation-transitions";
import type { ImpactSelection } from "../app/linewatch-data";
import type { SurfaceBrowserBackDisposition } from "../app/surface-navigation";
import { resolveBrowserBackTarget, resolveDesktopEscapeTarget } from "../app/back-navigation";
import { currentBrowserLocalPath } from "../components/account-dialog-state";

const BROWSER_NAVIGATION_STATE_KEY = "linewatchNavigation";

interface BrowserNavigationState {
  sessionId: string;
  depth: number;
}

export interface BrowserHistoryController {
  depthRef: RefObject<number>;
  pushEntry: () => void;
  consumeEntries: (requestedCount?: number) => void;
  /** Syncs depth from a popstate event; returns true when programmatic and should be ignored. */
  syncFromPopState: (event: PopStateEvent) => boolean;
}

/**
 * Single browser-history session shared across primary navigation, surface
 * navigation, account dialogs, and the phone Map Layers sheet (plan 21, H4).
 */
export function useBrowserHistory(): BrowserHistoryController {
  const sessionIdRef = useRef("");
  const depthRef = useRef(0);
  const suppressedPopstateCountRef = useRef(0);

  useEffect(() => {
    const sessionId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    sessionIdRef.current = sessionId;
    depthRef.current = 0;
    window.history.replaceState({
      ...window.history.state,
      [BROWSER_NAVIGATION_STATE_KEY]: { sessionId, depth: 0 } satisfies BrowserNavigationState,
    }, "", currentBrowserLocalPath());

    return () => {
      sessionIdRef.current = "";
    };
  }, []);

  const pushEntry = useCallback(() => {
    if (typeof window === "undefined" || !sessionIdRef.current) return;
    depthRef.current += 1;
    window.history.pushState({
      ...window.history.state,
      [BROWSER_NAVIGATION_STATE_KEY]: {
        sessionId: sessionIdRef.current,
        depth: depthRef.current,
      } satisfies BrowserNavigationState,
    }, "", currentBrowserLocalPath());
  }, []);

  const consumeEntries = useCallback((requestedCount = 1) => {
    if (typeof window === "undefined" || !sessionIdRef.current) return;
    const count = Math.min(requestedCount, depthRef.current);
    if (count <= 0) return;
    depthRef.current -= count;
    suppressedPopstateCountRef.current += 1;
    window.history.go(-count);
  }, []);

  const syncFromPopState = useCallback((event: PopStateEvent): boolean => {
    const navState = event.state?.[BROWSER_NAVIGATION_STATE_KEY] as BrowserNavigationState | undefined;
    depthRef.current = navState?.sessionId === sessionIdRef.current ? navState.depth : 0;

    if (suppressedPopstateCountRef.current > 0) {
      suppressedPopstateCountRef.current -= 1;
      return true;
    }
    return false;
  }, []);

  return useMemo(
    () => ({ depthRef, pushEntry, consumeEntries, syncFromPopState }),
    [consumeEntries, pushEntry, syncFromPopState],
  );
}

export interface UseNavigationBackOptions {
  isMobile: boolean;
  browserHistory: BrowserHistoryController;
  accountDialog: {
    open: boolean;
    onClose: () => void;
  };
  mapLayersSheet: {
    open: boolean;
    onBrowserBack: () => void;
  };
  search: {
    isActive: () => boolean;
    onEscape: () => void;
  };
  surface: {
    getBrowserBackDisposition: () => SurfaceBrowserBackDisposition;
    handleBrowserBack: () => boolean;
    canHandleDesktopEscape: () => boolean;
    handleDesktopEscape: () => boolean;
  };
  primary: {
    activeViewRef: RefObject<ActiveView>;
    selectedStationIdRef: RefObject<string | null>;
    selectionRef: RefObject<ImpactSelection>;
    prepareForBrowserBack: () => void;
    handleBrowserBack: () => void;
    closeSelectedStation: (stationId: string) => void;
    clearSelection: () => void;
    handleSubmenuBack: () => void;
  };
}

/**
 * Single owner for Browser Back (`popstate`) and Desktop Escape (`keydown`)
 * across primary navigation, surface navigation, account dialogs, and the
 * phone Map Layers sheet (plan 21, H4).
 */
export function useNavigationBack(options: UseNavigationBackOptions) {
  const {
    isMobile,
    browserHistory,
    accountDialog,
    mapLayersSheet,
    search,
    surface,
    primary,
  } = options;

  const handlePopState = useEffectEvent((event: PopStateEvent) => {
    if (browserHistory.syncFromPopState(event)) return;

    const target = resolveBrowserBackTarget({
      accountDialogOpen: accountDialog.open,
      mapLayersSheetOpen: mapLayersSheet.open,
      surfaceDisposition: surface.getBrowserBackDisposition(),
    });

    switch (target) {
      case "account-dialog":
        primary.prepareForBrowserBack();
        accountDialog.onClose();
        return;
      case "map-layers-sheet":
        mapLayersSheet.onBrowserBack();
        return;
      case "surface":
        surface.handleBrowserBack();
        return;
      case "surface-then-primary":
        surface.handleBrowserBack();
        primary.handleBrowserBack();
        return;
      case "primary":
        primary.handleBrowserBack();
        return;
    }
  });

  useEffect(() => {
    const listener = (event: PopStateEvent) => handlePopState(event);
    window.addEventListener("popstate", listener);
    return () => window.removeEventListener("popstate", listener);
  }, []);

  const handleDesktopKeyDown = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== "Escape") return;
    const modalDialogOpen = Boolean(
      document.querySelector("[role='dialog'][aria-modal='true'], [role='alertdialog'][aria-modal='true']"),
    );

    const target = resolveDesktopEscapeTarget({
      isMobile,
      modalDialogOpen,
      isSearchActive: search.isActive(),
      defaultPrevented: event.defaultPrevented,
      surfaceEscapeActive: surface.canHandleDesktopEscape(),
      stationOpen: Boolean(primary.selectedStationIdRef.current),
      selectionOpen: Boolean(primary.selectionRef.current),
      activeView: primary.activeViewRef.current,
    });

    switch (target) {
      case "none":
        return;
      case "search":
        event.preventDefault();
        search.onEscape();
        return;
      case "surface":
        event.preventDefault();
        surface.handleDesktopEscape();
        return;
      case "station":
        event.preventDefault();
        if (primary.selectedStationIdRef.current) {
          primary.closeSelectedStation(primary.selectedStationIdRef.current);
        }
        return;
      case "selection":
        event.preventDefault();
        primary.clearSelection();
        return;
      case "submenu-back":
        event.preventDefault();
        primary.handleSubmenuBack();
        return;
    }
  });

  useEffect(() => {
    if (isMobile) return;
    const listener = (event: globalThis.KeyboardEvent) => handleDesktopKeyDown(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [isMobile]);
}
