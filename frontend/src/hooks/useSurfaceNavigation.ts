"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { ActiveView } from "../app/navigation-transitions";
import type { ImpactSelection } from "../app/linewatch-data";
import type { NetworkId } from "../app/regional-data";
import type { MapViewPreference } from "../app/visual-preferences";
import type { SurfaceNoticeDetail } from "../app/surface-notice-data";
import type { SurfaceNoticeMapTarget } from "../app/surface-notice-target";
import { loadNoticeStretches } from "../app/surface-notice-stretch-loader";
import { surfaceRouteLayer, type SurfaceSelectionLayer, type SurfaceSelectionRoute } from "../app/surface-map-selection";
import type { SurfaceSearchRoute } from "../app/surface-search";
import { loadSurfaceSearchIndex } from "../app/surface-search-index";
import { searchPlaceStore } from "../app/search-return";
import { recentStopsStore } from "./useStopsNearMe";
import { isWellFormedStopCode, searchWithStopLink, type SurfaceStopLink } from "../app/surface-stop-link";
import {
  INITIAL_SURFACE_NAVIGATION_STATE,
  canHandleSurfaceDesktopEscape,
  classifySurfaceBrowserBack,
  deriveSurfaceNavigation,
  isSurfaceReturn,
  reconcileSurfaceNavigation,
  transitionApplySurfaceNetworkChange,
  transitionAttachNoticeStretches,
  transitionClearPastNoticeView,
  transitionCloseStopPanel,
  transitionCloseSurfacePanels,
  transitionNoticesPanelBack,
  transitionNoticesPanelClose,
  transitionOpenRouteFromMap,
  transitionOpenRouteFromSearch,
  transitionOpenStopDeepLink,
  transitionOpenStopFromMapCard,
  transitionOpenStopFromRoute,
  transitionOpenStopFromSearch,
  transitionOpenStopFromStation,
  transitionSelectSurfaceStop,
  transitionStopNoticeReturn,
  transitionStopOpenNotice,
  transitionSurfaceBrowserBack,
  transitionSurfaceDesktopEscape,
  transitionSurfaceCardBack,
  transitionSurfaceNoticeBack,
  transitionSurfaceRouteBack,
  transitionSurfaceSearchBack,
  transitionSwapSurfaceRoute,
  transitionToggleRouteOnMap,
  transitionViewNoticeFromList,
  transitionViewNoticeFromSearch,
  transitionViewPastNotice,
  type SurfaceBrowserBackDisposition,
  type SurfaceNavigationEffects,
  type SurfaceNavigationState,
  type SurfaceReturnCard,
  type SurfaceTransitionResult,
} from "../app/surface-navigation";
import type { SurfaceNoticePlace } from "../components/SurfaceNoticesPanel";
import type { SurfaceRoutePanelPlace } from "../components/SurfaceRoutePanel";
import type { BrowserHistoryController } from "./useNavigationBack";

/** Narrow primary-navigation surface consumed by `useSurfaceNavigation`. */
export interface SurfaceNavigationHost {
  activeView: ActiveView;
  activeViewRef: RefObject<ActiveView>;
  selectedStationId: string | null;
  selectedStationIdRef: RefObject<string | null>;
  selection: ImpactSelection;
  navigateToMapDrilldown: () => void;
  restoreMapDrilldownOrigin: (options?: { back?: boolean }) => void;
  handleSubmenuBack: () => void;
  handleClosePanel: () => void;
  handleSelectStationId: (id: string | null) => void;
  setSelection: (selection: ImpactSelection) => void;
  handleSelectImpactDetails: (selection: NonNullable<ImpactSelection>) => void;
  setActiveView: (view: ActiveView) => void;
  setSurfaceNoticeInitialQuery: (query: string) => void;
  setSurfaceNoticeInitialId: (id: string | null) => void;
}

export interface UseSurfaceNavigationOptions {
  isMobile: boolean;
  selectedNetwork: NetworkId;
  mapViewPreference: MapViewPreference;
  nav: SurfaceNavigationHost;
  browserHistory: BrowserHistoryController;
  onSetMapViewPreference: (view: MapViewPreference) => void;
  getSearchQuery: () => string;
  onRestoreSearchQuery: (query: string) => void;
  onCloseSearchUi: () => void;
  onOpenNoticeInList: (notice: SurfaceNoticeDetail) => void;
  onRequestNetworkSwitch: (network: NetworkId) => void;
  onPrepareStopSheet: () => void;
  onEnsureDesktopSidebarOpen: () => void;
  onRecordPwaEngagement: () => void;
  resolveRailAlertCopy: (notice: SurfaceNoticeDetail) => ImpactSelection;
}

/**
 * Owns all surface stop, surface route, surface notice map-view, and
 * stop-to-notice return navigation state and transitions (plan 21, H4).
 */
export function useSurfaceNavigation(options: UseSurfaceNavigationOptions) {
  const { selectedNetwork, mapViewPreference, nav } = options;
  const { activeView, selectedStationId, selection } = nav;

  const [state, setState] = useState<SurfaceNavigationState>(INITIAL_SURFACE_NAVIGATION_STATE);
  // The map card Back reopens: a new object for each Back, so the map reopens it once.
  const [mapCardReopen, setMapCardReopen] = useState<{ card: SurfaceReturnCard } | null>(null);
  const stateRef = useRef<SurfaceNavigationState>(state);
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });

  const derived = useMemo(
    () => deriveSurfaceNavigation(state, { activeView, selectedNetwork }),
    [activeView, selectedNetwork, state],
  );

  // Whether the stop or route open now was stepped Back to (isSurfaceReturn),
  // kept until another stop or route opens.
  const [returnTrack, setReturnTrack] = useState({ state, resumed: false });
  if (returnTrack.state !== state) {
    const previous = returnTrack.state;
    const sameTarget = previous.stop === state.stop && previous.route === state.route;
    setReturnTrack({ state, resumed: isSurfaceReturn(previous, state) || (returnTrack.resumed && sameTarget) });
  }

  // Recent Stops (plan 14, U6): every stop opened, from the map, search, a route or a station bay.
  useEffect(() => {
    if (state.stop && isWellFormedStopCode(state.stop.code)) {
      recentStopsStore.record({ network: state.stop.network, code: state.stop.code });
    }
  }, [state.stop]);

  // While a stop is open the address is its link, so Share and Add to Home Screen keep it;
  // closing the stop takes the link off. The first run only records the starting state,
  // so a launch link is not removed before it opens.
  const linkedStopKey = derived.selectedStopCode ? `${selectedNetwork}:${derived.selectedStopCode}` : null;
  const lastLinkedStopKeyRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const previous = lastLinkedStopKeyRef.current;
    lastLinkedStopKeyRef.current = linkedStopKey;
    if (previous === undefined || previous === linkedStopKey) return;
    const stop = derived.selectedStopCode ? { network: selectedNetwork, code: derived.selectedStopCode } : null;
    const search = searchWithStopLink(window.location.search, stop);
    if (search === window.location.search) return;
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${search}${window.location.hash}`);
  }, [derived.selectedStopCode, linkedStopKey, selectedNetwork]);

  // Single reconciliation effect replacing scattered per-state cleanup effects.
  useEffect(() => {
    const next = reconcileSurfaceNavigation(stateRef.current, {
      activeView,
      selectedNetwork,
      selectedStationId,
      selection,
      mapViewPreference,
    });
    if (next !== stateRef.current) {
      stateRef.current = next;
      setState(next);
    }
  }, [activeView, mapViewPreference, selectedNetwork, selectedStationId, selection, state]);

  const applyEffects = useCallback((effects: SurfaceNavigationEffects) => {
    const current = optionsRef.current;
    if (effects.history.type === "push") {
      current.browserHistory.pushEntry();
    } else if (effects.history.type === "consume") {
      current.browserHistory.consumeEntries(effects.history.count);
    }
    if (effects.closeSearchUi) {
      current.onCloseSearchUi();
    }
    if (effects.setMapView) {
      current.onSetMapViewPreference(effects.setMapView);
    }
    if (effects.clearRailSelection) {
      if (current.nav.selectedStationIdRef.current) current.nav.handleSelectStationId(null);
      current.nav.setSelection(null);
    }
    if (effects.drilldownToMap) {
      current.nav.navigateToMapDrilldown();
    }
    if (effects.setActiveView) {
      current.nav.setActiveView(effects.setActiveView);
    }
    if (effects.clearNoticeListFilters) {
      current.nav.setSurfaceNoticeInitialQuery("");
      current.nav.setSurfaceNoticeInitialId(null);
    }
    if (effects.restoreSearchPlace) {
      const place = searchPlaceStore.requestRestore();
      current.onRestoreSearchQuery(place?.query ?? effects.restoreSearchPlace.fallbackQuery);
    }
    if (effects.prepareStopSheet) {
      current.onPrepareStopSheet();
    }
    if (effects.ensureDesktopSidebarOpen) {
      current.onEnsureDesktopSidebarOpen();
    }
    if (effects.recordPwaEngagement) {
      current.onRecordPwaEngagement();
    }
    if (effects.openRailAlertCopy) {
      current.nav.handleSelectImpactDetails(effects.openRailAlertCopy);
    }
    if (effects.openNoticeInList) {
      current.onOpenNoticeInList(effects.openNoticeInList);
    }
    if (effects.requestNetworkSwitch) {
      current.onRequestNetworkSwitch(effects.requestNetworkSwitch);
    }
    if (effects.submenuBack) {
      current.nav.handleSubmenuBack();
    }
    if (effects.closePanel) {
      current.nav.handleClosePanel();
    }
    if (effects.restoreMapDrilldown) {
      current.nav.restoreMapDrilldownOrigin(effects.restoreMapDrilldown);
    }
    if (effects.reopenMapCard) {
      setMapCardReopen({ card: effects.reopenMapCard });
    }
    if (effects.loadStretches) {
      const { notice, selection: shown } = effects.loadStretches;
      const network = current.selectedNetwork;
      void loadNoticeStretches(notice, network).then((stretches) => {
        const next = transitionAttachNoticeStretches(stateRef.current, shown, stretches);
        if (next !== stateRef.current) {
          stateRef.current = next;
          setState(next);
        }
      });
    }
  }, []);

  const commit = useCallback((result: SurfaceTransitionResult) => {
    if (result.state !== stateRef.current) {
      stateRef.current = result.state;
      setState(result.state);
    }
    applyEffects(result.effects);
  }, [applyEffects]);

  const selectStop = useCallback((stopCode: string | null, view?: ActiveView) => {
    const current = optionsRef.current;
    commit(transitionSelectSurfaceStop(stateRef.current, {
      stopCode,
      view: view ?? current.nav.activeViewRef.current,
      network: current.selectedNetwork,
    }));
  }, [commit]);

  const clearStop = useCallback(() => {
    selectStop(null);
  }, [selectStop]);

  const openStopFromStation = useCallback((stopCode: string) => {
    commit(transitionOpenStopFromStation(stateRef.current, {
      stopCode,
      network: optionsRef.current.selectedNetwork,
    }));
  }, [commit]);

  const openStopFromSearch = useCallback((stopCode: string, network?: NetworkId) => {
    const current = optionsRef.current;
    commit(transitionOpenStopFromSearch(stateRef.current, {
      stopCode,
      network: network ?? current.selectedNetwork,
      selectedNetwork: current.selectedNetwork,
      activeView: current.nav.activeViewRef.current,
      searchQuery: current.getSearchQuery(),
      mapViewPreference: current.mapViewPreference,
    }));
  }, [commit]);

  const openRouteFromSearch = useCallback((route: SurfaceSearchRoute) => {
    const current = optionsRef.current;
    commit(transitionOpenRouteFromSearch(stateRef.current, {
      route,
      selectedNetwork: current.selectedNetwork,
      activeView: current.nav.activeViewRef.current,
      searchQuery: current.getSearchQuery(),
      mapViewPreference: current.mapViewPreference,
    }));
  }, [commit]);

  const openRouteFromMap = useCallback(async (routeNumber: string, layer: SurfaceSelectionLayer): Promise<boolean> => {
    const targetNetwork = optionsRef.current.selectedNetwork;
    try {
      const { routes } = await loadSurfaceSearchIndex(targetNetwork);
      const route = routes.find((candidate) => candidate.route === routeNumber && surfaceRouteLayer(candidate.kind) === layer)
        // A replacement bus reports its streetcar route's number.
        ?? routes.find((candidate) => candidate.route === routeNumber);
      if (!route) return false;
      const current = optionsRef.current;
      const result = transitionOpenRouteFromMap(stateRef.current, {
        route,
        activeView: current.nav.activeViewRef.current,
        selectedNetwork: current.selectedNetwork,
      });
      if (!result) return false;
      commit(result);
      return true;
    } catch {
      return false; // The card stays, and a later press can try again.
    }
  }, [commit]);

  const swapRoute = useCallback((route: SurfaceSearchRoute) => {
    commit(transitionSwapSurfaceRoute(stateRef.current, {
      route,
      activeView: optionsRef.current.nav.activeViewRef.current,
    }));
  }, [commit]);

  const openStopFromRoute = useCallback((stopCode: string, place: SurfaceRoutePanelPlace) => {
    const current = optionsRef.current;
    commit(transitionOpenStopFromRoute(stateRef.current, {
      stopCode,
      place,
      activeView: current.nav.activeViewRef.current,
      selectedNetwork: current.selectedNetwork,
    }));
  }, [commit]);

  // The open route panel's place, while one is open: a stop pressed on the
  // map then opens as one from its list would, with Back to the route (E9).
  const routePanelPlaceRef = useRef<(() => SurfaceRoutePanelPlace) | null>(null);
  const selectStopOnMap = useCallback((stopCode: string | null) => {
    const place = routePanelPlaceRef.current?.();
    if (stopCode && place) {
      const current = optionsRef.current;
      const fromRoute = transitionOpenStopFromRoute(stateRef.current, {
        stopCode,
        place,
        activeView: current.nav.activeViewRef.current,
        selectedNetwork: current.selectedNetwork,
      });
      // No route on this view: an ordinary map stop (E1).
      if (fromRoute.state !== stateRef.current) {
        commit(fromRoute);
        return;
      }
    }
    selectStop(stopCode);
  }, [commit, selectStop]);

  const openStopFromMapCard = useCallback((stopCode: string, card: SurfaceReturnCard, back: { title: string; detail: string }) => {
    const current = optionsRef.current;
    commit(transitionOpenStopFromMapCard(stateRef.current, {
      stopCode,
      card,
      title: back.title,
      detail: back.detail,
      activeView: current.nav.activeViewRef.current,
      selectedNetwork: current.selectedNetwork,
    }));
  }, [commit]);

  const toggleRouteOnMap = useCallback((show: boolean, branch: SurfaceSelectionRoute["branch"]) => {
    const current = optionsRef.current;
    const next = transitionToggleRouteOnMap(stateRef.current, {
      show,
      branch,
      activeView: current.nav.activeViewRef.current,
      selectedNetwork: current.selectedNetwork,
    });
    if (next !== stateRef.current) {
      stateRef.current = next;
      setState(next);
    }
  }, []);

  const openStopDeepLink = useCallback((link: Pick<SurfaceStopLink, "code" | "network">) => {
    commit(transitionOpenStopDeepLink(stateRef.current, link));
  }, [commit]);

  const applyNetworkChange = useCallback((network: NetworkId): boolean => {
    const result = transitionApplySurfaceNetworkChange(stateRef.current, network);
    stateRef.current = result.state;
    setState(result.state);
    return result.openedPending;
  }, []);

  const viewNoticeFromList = useCallback((
    notice: SurfaceNoticeDetail,
    target: SurfaceNoticeMapTarget,
    place: SurfaceNoticePlace,
  ) => {
    const current = optionsRef.current;
    commit(transitionViewNoticeFromList(stateRef.current, {
      notice,
      target,
      place,
      isMobile: current.isMobile,
      activeView: current.nav.activeViewRef.current,
      selectedNetwork: current.selectedNetwork,
      mapViewPreference: current.mapViewPreference,
    }));
  }, [commit]);

  const viewNoticeFromSearch = useCallback((
    notice: SurfaceNoticeDetail,
    target: SurfaceNoticeMapTarget,
  ) => {
    const current = optionsRef.current;
    commit(transitionViewNoticeFromSearch(stateRef.current, {
      notice,
      target,
      isMobile: current.isMobile,
      activeView: current.nav.activeViewRef.current,
      selectedNetwork: current.selectedNetwork,
      searchQuery: current.getSearchQuery(),
      mapViewPreference: current.mapViewPreference,
    }));
  }, [commit]);

  const viewPastNotice = useCallback((
    notice: SurfaceNoticeDetail,
    target: SurfaceNoticeMapTarget,
    previewId: string,
  ) => {
    const current = optionsRef.current;
    commit(transitionViewPastNotice(stateRef.current, {
      notice,
      target,
      previewId,
      isMobile: current.isMobile,
      activeView: current.nav.activeViewRef.current,
      selectedNetwork: current.selectedNetwork,
      mapViewPreference: current.mapViewPreference,
    }));
  }, [commit]);

  const clearPastNoticeView = useCallback(() => {
    commit(transitionClearPastNoticeView(stateRef.current));
  }, [commit]);

  const openNoticeFromRoute = useCallback((notice: SurfaceNoticeDetail) => {
    const current = optionsRef.current;
    const alert = current.resolveRailAlertCopy(notice);
    if (alert) current.nav.handleSelectImpactDetails(alert);
    else current.onOpenNoticeInList(notice);
  }, []);

  const openNoticeFromStop = useCallback((notice: SurfaceNoticeDetail) => {
    const current = optionsRef.current;
    commit(transitionStopOpenNotice(stateRef.current, {
      notice,
      railAlertCopy: current.resolveRailAlertCopy(notice),
    }));
  }, [commit]);

  const closePanels = useCallback(() => {
    commit(transitionCloseSurfacePanels(stateRef.current));
  }, [commit]);

  const closeStopPanel = useCallback(() => {
    commit(transitionCloseStopPanel(stateRef.current));
  }, [commit]);

  const returnToRoute = useCallback(() => {
    const current = optionsRef.current;
    commit(transitionSurfaceRouteBack(stateRef.current, {
      fromBrowser: false,
      activeView: current.nav.activeViewRef.current,
      selectedNetwork: current.selectedNetwork,
    }));
  }, [commit]);

  const returnToCard = useCallback(() => {
    const current = optionsRef.current;
    commit(transitionSurfaceCardBack(stateRef.current, {
      fromBrowser: false,
      activeView: current.nav.activeViewRef.current,
      selectedNetwork: current.selectedNetwork,
    }));
  }, [commit]);

  const returnToSearch = useCallback(() => {
    commit(transitionSurfaceSearchBack(stateRef.current, { fromBrowser: false }));
  }, [commit]);

  const returnFromNotice = useCallback(() => {
    commit(transitionSurfaceNoticeBack(stateRef.current, { fromBrowser: false }));
  }, [commit]);

  const returnToStopFromNotice = useCallback(() => {
    commit(transitionStopNoticeReturn(stateRef.current, {
      activeView: optionsRef.current.nav.activeViewRef.current,
    }));
  }, [commit]);

  const handleNoticesPanelBack = useCallback(() => {
    commit(transitionNoticesPanelBack(stateRef.current, {
      activeView: optionsRef.current.nav.activeViewRef.current,
    }));
  }, [commit]);

  const handleNoticesPanelClose = useCallback(() => {
    commit(transitionNoticesPanelClose(stateRef.current));
  }, [commit]);

  const getBrowserBackDisposition = useCallback((): SurfaceBrowserBackDisposition => {
    const current = optionsRef.current;
    return classifySurfaceBrowserBack(stateRef.current, {
      activeView: current.nav.activeViewRef.current,
      selectedNetwork: current.selectedNetwork,
    });
  }, []);

  const handleBrowserBack = useCallback((): boolean => {
    const current = optionsRef.current;
    const result = transitionSurfaceBrowserBack(stateRef.current, {
      activeView: current.nav.activeViewRef.current,
      selectedNetwork: current.selectedNetwork,
    });
    commit(result);
    return result.handled;
  }, [commit]);

  const canHandleDesktopEscape = useCallback((): boolean => (
    canHandleSurfaceDesktopEscape(stateRef.current)
  ), []);

  const handleDesktopEscape = useCallback((): boolean => {
    const result = transitionSurfaceDesktopEscape(stateRef.current, {
      activeView: optionsRef.current.nav.activeViewRef.current,
    });
    if (!result.handled) return false;
    commit(result);
    return true;
  }, [commit]);

  const stopRouteBack = derived.routeBackFor
    ? {
        route: derived.routeBackFor.route.route,
        name: derived.routeBackFor.route.name,
        onBack: returnToRoute,
      }
    : null;

  const stopCardBack = derived.cardBackFor
    ? { title: derived.cardBackFor.title, detail: derived.cardBackFor.detail, onBack: returnToCard }
    : null;

  const searchBack = state.searchReturn
    ? { query: state.searchReturn.query, onBack: returnToSearch }
    : null;

  const stopNoticeBack = state.noticeView
    ? { title: state.noticeView.notice.title, onBack: returnFromNotice }
    : null;

  const pastNoticeChip = derived.pastNoticeTitle
    ? { title: derived.pastNoticeTitle, onBack: returnFromNotice }
    : null;

  const mobileNoticeStrip = derived.mobileNoticeStrip
    ? { ...derived.mobileNoticeStrip, onBack: returnFromNotice }
    : null;

  const noticeListMapState = {
    mapNoticeId: derived.noticeListMapNoticeId,
    mapBackLabel: derived.noticeListMapBackLabel,
    onReturnFromMap: derived.noticeListReturnKind === "stop" ? returnToStopFromNotice : returnFromNotice,
  };

  return {
    // Derived state for rendering
    selectedStopCode: derived.selectedStopCode,
    visibleRoute: derived.visibleRoute,
    shownMapSelection: derived.shownMapSelection,
    /** The shown stop or route was stepped Back to: the Map View breathes it without the fast flash. */
    surfaceSelectionResumed: returnTrack.resumed,
    routeShownOnMap: derived.routeShownOnMap,
    /** The route whose live vehicles alone the Map View draws, while its View on Map is on. */
    vehicleFocus: derived.vehicleFocus,
    routePlace: state.routePlace,
    noticeRestore: state.noticeRestore,
    hasNoticeView: Boolean(state.noticeView),
    pastNoticePreviewId: derived.pastNoticePreviewId,
    stopRouteBack,
    stopCardBack,
    /** The map card a stop was opened from, kept marked on the map while the stop is open. */
    heldMapCard: derived.cardBackFor?.card ?? null,
    /** Set by Back to the card: the map reopens this card once. */
    mapCardReopen,
    searchBack,
    stopNoticeBack,
    pastNoticeChip,
    mobileNoticeStrip,
    noticeListMapState,

    // Entry & panel actions
    selectStop,
    clearStop,
    openStopFromStation,
    openStopFromSearch,
    openRouteFromSearch,
    openRouteFromMap,
    swapRoute,
    openStopFromRoute,
    openStopFromMapCard,
    selectStopOnMap,
    routePanelPlaceRef,
    toggleRouteOnMap,
    openStopDeepLink,
    applyNetworkChange,
    viewNoticeFromList,
    viewNoticeFromSearch,
    viewPastNotice,
    clearPastNoticeView,
    openNoticeFromRoute,
    openNoticeFromStop,

    // Close & Back actions
    closePanels,
    closeStopPanel,
    returnFromNotice,
    handleNoticesPanelBack,
    handleNoticesPanelClose,

    // Coordinator hooks (consumed by useNavigationBack)
    getBrowserBackDisposition,
    handleBrowserBack,
    canHandleDesktopEscape,
    handleDesktopEscape,
  };
}
