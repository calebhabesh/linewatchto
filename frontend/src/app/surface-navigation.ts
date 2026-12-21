/**
 * Pure surface navigation state machine and transition table (plan 21, H4).
 *
 * Owns all navigation state and transitions for surface stops, surface routes,
 * surface notice map views, stop-to-notice return flows, and their browser
 * history depth.
 *
 * ============================================================================
 * TRANSITION TABLE — WAYS INTO A SURFACE STOP, ROUTE, OR NOTICE
 * ============================================================================
 *
 * | #   | Entry path                               | History pushed | State set / preserved                                    | View / map / network effect                     |
 * | --- | ---------------------------------------- | -------------- | -------------------------------------------------------- | ----------------------------------------------- |
 * | E1  | Map tap on stop                          | 0              | `stop` on current view & network; E9 while a route's open| Clear station & impact; expand sidebar; sheet   |
 * | E2  | Map tap on route card                    | +1 if depth=0  | `route` + its `mapSelection` on current view; clears stop| Clear station & impact; expand sidebar          |
 * | E3  | Station bay → stop                       | 0              | `stop` on `"map"`                                        | Drilldown to `"map"`; clear station & impact    |
 * | E4  | Search / Near Me / Recent → stop (same)  | +1 (depth=1)   | `stop` on `"map"`, `searchReturn` if from `"search"`     | Close search UI; Map View; drilldown to `"map"` |
 * | E5  | Search / Near Me / Recent → stop (other) | +1 (depth=1)   | `pendingOpen`, `searchReturn` if from `"search"`         | Close search UI; Map View; drilldown; net swap  |
 * | E6  | Search → route (same network)            | +1 (depth=1)   | `route` + `mapSelection` on `"map"`, `searchReturn`      | Close search UI; Map View; drilldown to `"map"` |
 * | E7  | Search → route (other network)           | +1 (depth=1)   | `pendingOpen`, `searchReturn` if from `"search"`         | Close search UI; Map View; drilldown; net swap  |
 * | E8  | Route panel → linked express/regular     | 0              | Swaps `route` in place; keeps `searchReturn` & depth     | Shows the new route on the map; clears routePlace|
 * | E9  | Route panel → stop                       | +1 (depth+=1)  | `stop`, `routeReturn` (place + View on Map); keeps srch  | Clears route & map selection; sheet; sidebar    |
 * | E10 | Launch / URL deep link `/?stop=`         | 0              | `stop` on `"map"`, clears `route`                        | Map View; `activeView="map"`; sidebar; sheet    |
 * | E11 | Service Notices → View (multi-stop/rte)  | +1 (depth=1)   | `noticeView` (saves `place` & `restoreMapView`), `mapSel`| Map View; mobile drilldown; async stretches     |
 * | E12 | Service Notices → View (single stop)     | +1 (depth=1)   | `noticeView` (saves `place` & `restoreMapView`), `stop`  | Map View; mobile drilldown; sheet; sidebar      |
 * | E13 | Search → View notice (single stop)       | Same as E4     | Delegates to E4 (`searchReturn`, NOT `noticeView`)       | Same as E4                                      |
 * | E14 | Search → View notice (multi, mobile)     | +1 (depth=1)   | `searchReturn`, `noticeView`, `mapSelection` on `"map"`  | Close search UI; Map View; drilldown to `"map"` |
 * | E15 | Search → View notice (multi, desktop)    | 0 (+1 nav fwd) | `noticeView` (`fromSearch: true`), `mapSelection`        | Open notice in `"surface-notices"`; Map View    |
 * | E16 | Alert History → View past notice         | +1 (depth=1)   | `noticeView` (`historyPreviewId`), `mapSelection`        | Map View; mobile drilldown; never opens stop    |
 * | E17 | Stop Impacts → View Details (same notice)| Consumes depth | Delegates to Notice Back (returns to saved list place)   | Restores list place & map view                  |
 * | E18 | Stop Impacts → View Details (other ntc)  | +1 (self/nav)  | `stopNoticeReturn` (no `alertId`); keeps route/search/nv | Opens notice in `"surface-notices"`             |
 * | E19 | Stop Impacts → View Details (rail alert) | +1 (impact)    | `stopNoticeReturn` (`alertId`); keeps route/search/nv    | Opens GO/UP rail alert card                     |
 * | E20 | Route Impacts → View Details             | +1 (nav/alert) | Leaves route panel (reconciliation clears route)         | Opens rail alert copy or `"surface-notices"`    |
 * | E21 | Map card (vehicle, line) → stop          | +1 (depth+=1)  | `stop`, `cardReturn` (card + any shown route); keeps srch| Clears route & map selection; sheet; sidebar    |
 *
 * ============================================================================
 * TRANSITION TABLE — EXITS (BACK, BROWSER BACK, DESKTOP ESCAPE, CLOSE)
 * ============================================================================
 *
 * | State                                        | In-app Back                 | Browser Back (`popstate`)                    | Desktop Escape       | Close (`X`)                     |
 * | -------------------------------------------- | --------------------------- | -------------------------------------------- | -------------------- | ------------------------------- |
 * | Stop from Notice View (`noticeView` + `stop`)| Notice Back (restores list) | Consumes 1 depth -> Notice Back              | Notice Back          | Notice Back (returns to list)   |
 * | Notice map View from list (`!fromSearch`)    | Notice Back (restores list) | Consumes 1 depth -> Notice Back              | Notice Back          | Panel Close (consumes depth)    |
 * | Notice map View from Search (mobile, E14)    | Notice Back -> Search Back  | Consumes 1 depth -> Notice Back -> Search    | N/A (mobile)         | N/A (strip has Back only)       |
 * | Notice map View from Search (desktop, E15)   | Notice Back -> submenuBack  | Restores map view; falls through to primary  | Notice Back          | Panel Close (consumes depth)    |
 * | Past notice from Alert History (`historyId`) | Notice Back (`back: true`)  | Consumes 1 depth -> Notice Back (`back:true`)| Notice Back          | N/A (chip has Back only)        |
 * | Notice card from Stop (`stopNoticeReturn`)   | Return to Stop (same/sub)   | Same view: restores stop; other: fallthrough | Return to Stop       | Panel Close (clears return)     |
 * | Rail alert from Stop (`stopNoticeReturn.aid`)| Primary Back -> effect open | Primary Back -> reconciliation reopens stop  | Primary -> reopen    | Primary Close (clears return)   |
 * | Stop from Map card (`cardReturn`)            | Card Back (reopens the card)| Consumes 1 depth -> `surfaceBackStep="card"` | Not handled (pass)   | Close all (consumes full depth) |
 * | Stop from Route (`routeReturn`, opt search)  | Route Back (keeps search)   | Consumes 1 depth -> `surfaceBackStep="route"`| Not handled (pass)   | Close all (consumes full depth) |
 * | Stop from Search (`searchReturn`, no route)  | Search Back (restores place)| Consumes 1 depth -> `surfaceBackStep="search"`| Not handled (pass)  | Close all (consumes full depth) |
 * | Route from Search (`searchReturn`)           | Search Back (restores place)| Consumes 1 depth -> `surfaceBackStep="search"`| Not handled (pass)  | Close all (consumes full depth) |
 * | Route from Map card (no `searchReturn`)      | None                        | Consumes 1 depth -> `surfaceBackStep=null`->X| Not handled (pass)   | Close all (consumes full depth) |
 * | Stop from Map / Station / `?stop=` (depth=0) | None (station link if bay)  | Not handled (`depth===0`, falls through)     | Not handled (pass)   | Close all (consumes 0)          |
 *
 * Opening a route (E2, E6, E7, E8) turns its View on Map on: the map frames
 * it and, while it is shown (or its stop opened from it, `routeReturn.shown`),
 * draws only its live vehicles (`vehicleFocus`). Hide or closing the route
 * ends both. A stop opened from a map card while a route was shown keeps that
 * focus, and Back from it brings back the route with the card.
 */

import type { ActiveView } from "./navigation-transitions.ts";
import type { ImpactSelection } from "./linewatch-data.ts";
import type { NetworkId } from "./regional-data.ts";
import type { MapViewPreference } from "./visual-preferences.ts";
import type { SurfaceNoticeDetail } from "./surface-notice-data.ts";
import type { SurfaceNoticeMapTarget } from "./surface-notice-target.ts";
import { surfaceRouteSelection, type SurfaceMapSelection, type SurfaceSelectionRoute, type SurfaceSelectionStretch } from "./surface-map-selection.ts";
import type { SurfaceSearchRoute } from "./surface-search.ts";
import { surfaceBackStep } from "./search-return.ts";
import type { SurfaceNoticePlace } from "../components/SurfaceNoticesPanel.tsx";
import type { SurfaceRoutePanelPlace } from "../components/SurfaceRoutePanel.tsx";

export interface SelectedSurfaceStop {
  code: string;
  view: ActiveView;
  network: NetworkId;
}

export interface SelectedSurfaceRoute {
  route: SurfaceSearchRoute;
  view: ActiveView;
}

export interface SurfaceNoticeViewState {
  notice: SurfaceNoticeDetail;
  badgeRoutes: string[];
  place: SurfaceNoticePlace | null;
  fromSearch: boolean;
  /** The System Map View switched away from; Back returns to it. */
  restoreMapView: MapViewPreference | null;
  /** A past notice from Alert History (plan 18): its card's preview id; Back returns to the history. */
  historyPreviewId: string | null;
}

export interface SurfaceStopNoticeReturn {
  stop: SelectedSurfaceStop;
  noticeId: string;
  returning: boolean;
  alertId?: string;
}

export interface SurfaceMapSelectionState {
  selection: SurfaceMapSelection;
  owner: "route" | "notice";
  view: ActiveView;
  network: NetworkId;
}

export interface SurfaceRouteReturn {
  route: SurfaceSearchRoute;
  /** The page the route panel sits over: the map, or a desktop page beside it. */
  view: ActiveView;
  place: SurfaceRoutePanelPlace;
  /** What View on Map was drawing, redrawn on Back; null when it was off. */
  shown: SurfaceSelectionRoute | null;
  stopCode: string;
}

/**
 * A map card a stop was opened from (E21): Back reopens it. The map owns the
 * card's shape; navigation only keeps it.
 */
export type SurfaceReturnCard = { readonly kind: string };

export interface SurfaceCardReturn {
  card: SurfaceReturnCard;
  /** The Back link's words: what the card showed, and where Back goes. */
  title: string;
  detail: string;
  view: ActiveView;
  network: NetworkId;
  stopCode: string;
  /** The route panel open beside the card, reopened on Back. */
  route: SurfaceSearchRoute | null;
  /** What that route's View on Map was drawing; it stays drawn while the stop is open. */
  shown: SurfaceSelectionRoute | null;
}

export interface PendingSurfaceOpen {
  network: NetworkId;
  stopCode?: string;
  route?: SurfaceSearchRoute;
}

export interface SurfaceNavigationState {
  stop: SelectedSurfaceStop | null;
  route: SelectedSurfaceRoute | null;
  noticeView: SurfaceNoticeViewState | null;
  noticeRestore: SurfaceNoticePlace | null;
  stopNoticeReturn: SurfaceStopNoticeReturn | null;
  mapSelection: SurfaceMapSelectionState | null;
  routeReturn: SurfaceRouteReturn | null;
  cardReturn: SurfaceCardReturn | null;
  routePlace: SurfaceRoutePanelPlace | null;
  searchReturn: { query: string } | null;
  pendingOpen: PendingSurfaceOpen | null;
  historyDepth: number;
}

export const INITIAL_SURFACE_NAVIGATION_STATE: SurfaceNavigationState = {
  stop: null,
  route: null,
  noticeView: null,
  noticeRestore: null,
  stopNoticeReturn: null,
  mapSelection: null,
  routeReturn: null,
  cardReturn: null,
  routePlace: null,
  searchReturn: null,
  pendingOpen: null,
  historyDepth: 0,
};

export type SurfaceHistoryEffect =
  | { type: "none" }
  | { type: "push" }
  | { type: "consume"; count: number };

export interface SurfaceNavigationEffects {
  history: SurfaceHistoryEffect;
  setMapView?: MapViewPreference;
  clearRailSelection?: boolean;
  closeSearchUi?: boolean;
  drilldownToMap?: boolean;
  restoreMapDrilldown?: { back?: boolean };
  submenuBack?: boolean;
  closePanel?: boolean;
  setActiveView?: ActiveView;
  clearNoticeListFilters?: boolean;
  restoreSearchPlace?: { fallbackQuery: string };
  /** Reopen the map card a stop was opened from (Back, E21). */
  reopenMapCard?: SurfaceReturnCard;
  ensureDesktopSidebarOpen?: boolean;
  prepareStopSheet?: boolean;
  recordPwaEngagement?: boolean;
  requestNetworkSwitch?: NetworkId;
  openNoticeInList?: SurfaceNoticeDetail;
  openRailAlertCopy?: NonNullable<ImpactSelection>;
  loadStretches?: { notice: SurfaceNoticeDetail; selection: SurfaceMapSelection };
}

export interface SurfaceTransitionResult {
  state: SurfaceNavigationState;
  effects: SurfaceNavigationEffects;
}

export interface SurfaceReconcileEnv {
  activeView: ActiveView;
  selectedNetwork: NetworkId;
  selectedStationId: string | null;
  selection: ImpactSelection;
  mapViewPreference: MapViewPreference;
}

export interface DerivedSurfaceNavigation {
  selectedStopCode: string | null;
  visibleRoute: SurfaceSearchRoute | null;
  shownMapSelection: SurfaceMapSelection | null;
  routeShownOnMap: boolean;
  /**
   * The route whose live vehicles alone the map draws, and whose stops it
   * marks, while its View on Map is on (and while a stop opened from it is).
   */
  vehicleFocus: SurfaceSelectionRoute | null;
  routeBackFor: SurfaceRouteReturn | null;
  cardBackFor: SurfaceCardReturn | null;
  pastNoticePreviewId: string | null;
  pastNoticeTitle: string | null;
  mobileNoticeStrip: { notice: SurfaceNoticeDetail; routeIds: string[] } | null;
  noticeListMapNoticeId: string | null;
  noticeListMapBackLabel: string;
  noticeListReturnKind: "stop" | "notice";
}

export const NO_SURFACE_EFFECTS: SurfaceNavigationEffects = { history: { type: "none" } };

function consumeEffect(requested: number, available: number): { history: SurfaceHistoryEffect; remaining: number } {
  const taken = Math.min(requested, available);
  return taken > 0
    ? { history: { type: "consume", count: taken }, remaining: available - taken }
    : { history: { type: "none" }, remaining: available };
}

export function deriveSurfaceNavigation(
  state: SurfaceNavigationState,
  env: { activeView: ActiveView; selectedNetwork: NetworkId },
): DerivedSurfaceNavigation {
  const selectedStopCode = state.stop?.view === env.activeView && state.stop.network === env.selectedNetwork
    ? state.stop.code
    : null;
  const visibleRoute = state.route?.view === env.activeView && state.route.route.network === env.selectedNetwork
    ? state.route.route
    : null;
  const shownMapSelection = state.mapSelection?.view === env.activeView && state.mapSelection.network === env.selectedNetwork
    ? state.mapSelection.selection
    : null;
  const routeShownOnMap = Boolean(
    visibleRoute && state.mapSelection?.owner === "route" && shownMapSelection?.routes.length,
  );
  const routeBackFor = state.routeReturn
    && state.routeReturn.stopCode === selectedStopCode
    && state.routeReturn.route.network === env.selectedNetwork
    ? state.routeReturn
    : null;
  const cardBackFor = state.cardReturn
    && state.cardReturn.stopCode === selectedStopCode
    && state.cardReturn.network === env.selectedNetwork
    ? state.cardReturn
    : null;
  const focused = routeShownOnMap
    ? shownMapSelection?.routes[0] ?? null
    : routeBackFor?.shown ?? cardBackFor?.shown ?? null;
  const vehicleFocus = focused;
  const pastNoticePreviewId = state.noticeView?.historyPreviewId ?? null;
  const pastNoticeTitle = state.noticeView?.historyPreviewId && state.mapSelection?.owner === "notice"
    ? state.noticeView.notice.title
    : null;
  const mobileNoticeStrip = state.noticeView && !state.noticeView.historyPreviewId && state.mapSelection?.owner === "notice"
    ? { notice: state.noticeView.notice, routeIds: state.noticeView.badgeRoutes }
    : null;
  const noticeListMapNoticeId = state.stopNoticeReturn?.noticeId ?? state.noticeView?.notice.id ?? null;
  const noticeListMapBackLabel = state.stopNoticeReturn
    ? `Back to Stop ${state.stopNoticeReturn.stop.code}`
    : state.noticeView?.fromSearch
      ? "Back to Search Results"
      : "Back to Notice List";
  const noticeListReturnKind = state.stopNoticeReturn ? "stop" : "notice";

  return {
    selectedStopCode,
    visibleRoute,
    shownMapSelection,
    routeShownOnMap,
    vehicleFocus,
    routeBackFor,
    cardBackFor,
    pastNoticePreviewId,
    pastNoticeTitle,
    mobileNoticeStrip,
    noticeListMapNoticeId,
    noticeListMapBackLabel,
    noticeListReturnKind,
  };
}

/**
 * Single deterministic reconciliation pass replacing the scattered cleanup effects.
 * Returns the original `state` reference when nothing changed.
 */
export function reconcileSurfaceNavigation(
  state: SurfaceNavigationState,
  env: SurfaceReconcileEnv,
): SurfaceNavigationState {
  let {
    stop,
    route,
    noticeView,
    noticeRestore,
    stopNoticeReturn,
    mapSelection,
    routeReturn,
    cardReturn,
    searchReturn,
    historyDepth,
  } = state;
  const { routePlace, pendingOpen } = state;

  // 1. Reconcile stop-to-notice return flows first so restored stops survive the checks below.
  if (stopNoticeReturn) {
    if (!stopNoticeReturn.alertId) {
      if (stopNoticeReturn.returning && env.activeView === stopNoticeReturn.stop.view) {
        stop = stopNoticeReturn.stop;
        stopNoticeReturn = null;
      } else if (env.activeView !== "surface-notices") {
        stopNoticeReturn = null;
      }
    } else if (env.selection?.id !== stopNoticeReturn.alertId) {
      if (!env.selection && env.activeView === stopNoticeReturn.stop.view) {
        stop = stopNoticeReturn.stop;
      }
      stopNoticeReturn = null;
    }
  }

  // 2. A station, alert, network change, or leaving the stop's view closes the stop.
  if (stop && (
    env.selectedStationId
    || env.selection
    || env.selectedNetwork !== stop.network
    || stop.view !== env.activeView
  )) {
    stop = null;
  }

  // 3. A station, alert, stop, network change, or leaving the route's view closes the route.
  if (route && (
    env.selectedStationId
    || env.selection
    || stop
    || env.selectedNetwork !== route.route.network
    || route.view !== env.activeView
  )) {
    route = null;
  }

  // 4. Map selection lasts only while its owning panel/notice and Map View stay active.
  if (mapSelection && (
    env.selectedStationId
    || env.selection
    || stop
    || (mapSelection.owner === "route" && !route)
    || (mapSelection.owner === "notice" && (!noticeView || env.mapViewPreference !== "geographic"))
    || env.selectedNetwork !== mapSelection.network
    || mapSelection.view !== env.activeView
  )) {
    mapSelection = null;
  }

  // 5. Route Back applies only while its stop (or a detour to a notice from that stop) is open.
  if (routeReturn && !stopNoticeReturn && stop?.code !== routeReturn.stopCode) {
    routeReturn = null;
  }
  // 5b. Card Back likewise, for a stop opened from a map card.
  if (cardReturn && !stopNoticeReturn && stop?.code !== cardReturn.stopCode) {
    cardReturn = null;
  }

  // 6. Notice View ends once both its map selection and stop (and any stop-notice detour) are gone.
  if (noticeView && mapSelection?.owner !== "notice" && !stop && !stopNoticeReturn) {
    noticeView = null;
  }

  // 7. Once nothing surface-related is open or pending, search Back and surface history end.
  if (!stop && !route && !noticeView && !stopNoticeReturn && !pendingOpen) {
    historyDepth = 0;
    searchReturn = null;
  }

  // 8. One-shot list place restoration is cleared after Service Notices has mounted with it.
  if (noticeRestore && env.activeView === "surface-notices") {
    noticeRestore = null;
  }

  if (
    stop === state.stop
    && route === state.route
    && noticeView === state.noticeView
    && noticeRestore === state.noticeRestore
    && stopNoticeReturn === state.stopNoticeReturn
    && mapSelection === state.mapSelection
    && routeReturn === state.routeReturn
    && cardReturn === state.cardReturn
    && routePlace === state.routePlace
    && searchReturn === state.searchReturn
    && pendingOpen === state.pendingOpen
    && historyDepth === state.historyDepth
  ) {
    return state;
  }

  return {
    stop,
    route,
    noticeView,
    noticeRestore,
    stopNoticeReturn,
    mapSelection,
    routeReturn,
    cardReturn,
    routePlace,
    searchReturn,
    pendingOpen,
    historyDepth,
  };
}

/** E1: Map tap (or programmatic stop clear/select). */
export function transitionSelectSurfaceStop(
  state: SurfaceNavigationState,
  options: { stopCode: string | null; view: ActiveView; network: NetworkId },
): SurfaceTransitionResult {
  if (!options.stopCode) {
    return {
      state: state.stop ? { ...state, stop: null } : state,
      effects: NO_SURFACE_EFFECTS,
    };
  }
  return {
    state: {
      ...state,
      stop: { code: options.stopCode, view: options.view, network: options.network },
    },
    effects: {
      history: { type: "none" },
      clearRailSelection: true,
      prepareStopSheet: true,
      ensureDesktopSidebarOpen: true,
      recordPwaEngagement: true,
    },
  };
}

/** E3: Bay sign in a station's Surface Connections. */
export function transitionOpenStopFromStation(
  state: SurfaceNavigationState,
  options: { stopCode: string; network: NetworkId },
): SurfaceTransitionResult {
  const selected = transitionSelectSurfaceStop(state, {
    stopCode: options.stopCode,
    view: "map",
    network: options.network,
  });
  return {
    state: selected.state,
    effects: {
      ...selected.effects,
      drilldownToMap: true,
    },
  };
}

/** E4 / E5: Stop from Search, Stops Near Me, or Recent Stops (same or other network). */
export function transitionOpenStopFromSearch(
  state: SurfaceNavigationState,
  options: {
    stopCode: string;
    network: NetworkId;
    selectedNetwork: NetworkId;
    activeView: ActiveView;
    searchQuery: string;
    mapViewPreference: MapViewPreference;
  },
): SurfaceTransitionResult {
  const searchReturn = options.activeView === "search" ? { query: options.searchQuery } : null;
  const switchMapView = options.mapViewPreference !== "geographic" ? "geographic" as const : undefined;

  if (options.network !== options.selectedNetwork) {
    return {
      state: {
        ...state,
        searchReturn,
        historyDepth: 1,
        pendingOpen: { network: options.network, stopCode: options.stopCode },
      },
      effects: {
        history: { type: "push" },
        closeSearchUi: true,
        setMapView: switchMapView,
        drilldownToMap: true,
        recordPwaEngagement: true,
        requestNetworkSwitch: options.network,
      },
    };
  }

  return {
    state: {
      ...state,
      stop: { code: options.stopCode, view: "map", network: options.network },
      route: null,
      routeReturn: null,
      cardReturn: null,
      searchReturn,
      pendingOpen: null,
      historyDepth: 1,
    },
    effects: {
      history: { type: "push" },
      closeSearchUi: true,
      setMapView: switchMapView,
      drilldownToMap: true,
      clearRailSelection: true,
      prepareStopSheet: true,
      ensureDesktopSidebarOpen: true,
      recordPwaEngagement: true,
    },
  };
}

/** A route opens with View on Map on (E2, E6, E7, E8); null when the route is not drawn. */
function routeMapSelection(route: SurfaceSearchRoute, view: ActiveView): SurfaceMapSelectionState | null {
  const shown = surfaceRouteSelection(route);
  return shown ? { selection: { stopCodes: [], routes: [shown] }, owner: "route", view, network: route.network } : null;
}

/** E6 / E7: Route from Search (same or other network). */
export function transitionOpenRouteFromSearch(
  state: SurfaceNavigationState,
  options: {
    route: SurfaceSearchRoute;
    selectedNetwork: NetworkId;
    activeView: ActiveView;
    searchQuery: string;
    mapViewPreference: MapViewPreference;
  },
): SurfaceTransitionResult {
  const searchReturn = options.activeView === "search" ? { query: options.searchQuery } : null;
  const switchMapView = options.mapViewPreference !== "geographic" ? "geographic" as const : undefined;

  if (options.route.network !== options.selectedNetwork) {
    return {
      state: {
        ...state,
        searchReturn,
        historyDepth: 1,
        pendingOpen: { network: options.route.network, route: options.route },
      },
      effects: {
        history: { type: "push" },
        closeSearchUi: true,
        setMapView: switchMapView,
        drilldownToMap: true,
        recordPwaEngagement: true,
        requestNetworkSwitch: options.route.network,
      },
    };
  }

  return {
    state: {
      ...state,
      stop: null,
      route: { route: options.route, view: "map" },
      mapSelection: routeMapSelection(options.route, "map"),
      routeReturn: null,
      cardReturn: null,
      routePlace: null,
      searchReturn,
      pendingOpen: null,
      historyDepth: 1,
    },
    effects: {
      history: { type: "push" },
      closeSearchUi: true,
      setMapView: switchMapView,
      drilldownToMap: true,
      clearRailSelection: true,
      ensureDesktopSidebarOpen: true,
      recordPwaEngagement: true,
    },
  };
}

/** Fulfils or clears cross-network pending surface opens when a network switch commits. */
export function transitionApplySurfaceNetworkChange(
  state: SurfaceNavigationState,
  network: NetworkId,
): { state: SurfaceNavigationState; openedPending: boolean } {
  const pending = state.pendingOpen?.network === network ? state.pendingOpen : null;
  if (pending) {
    return {
      openedPending: true,
      state: {
        ...state,
        pendingOpen: null,
        stop: pending.stopCode ? { code: pending.stopCode, view: "map", network } : null,
        route: pending.route ? { route: pending.route, view: "map" } : null,
        mapSelection: pending.route && !pending.stopCode ? routeMapSelection(pending.route, "map") : null,
        noticeView: null,
        stopNoticeReturn: null,
        routeReturn: null,
        cardReturn: null,
        routePlace: null,
      },
    };
  }
  return {
    openedPending: false,
    state: {
      ...INITIAL_SURFACE_NAVIGATION_STATE,
    },
  };
}

/** E2: Route opened from a map card; reuses an open surface history entry when already held. */
export function transitionOpenRouteFromMap(
  state: SurfaceNavigationState,
  options: { route: SurfaceSearchRoute; activeView: ActiveView; selectedNetwork: NetworkId },
): SurfaceTransitionResult | null {
  if (options.route.network !== options.selectedNetwork) return null;
  const needsPush = state.historyDepth === 0;
  return {
    state: {
      ...state,
      stop: null,
      route: { route: options.route, view: options.activeView },
      mapSelection: routeMapSelection(options.route, options.activeView),
      noticeView: null,
      routeReturn: null,
      cardReturn: null,
      routePlace: null,
      searchReturn: null,
      historyDepth: needsPush ? 1 : state.historyDepth,
    },
    effects: {
      history: needsPush ? { type: "push" } : { type: "none" },
      clearRailSelection: true,
      ensureDesktopSidebarOpen: true,
      recordPwaEngagement: true,
    },
  };
}

/** E8: Jump between a regular route and its express counterpart; keeps Search Back & depth. */
export function transitionSwapSurfaceRoute(
  state: SurfaceNavigationState,
  options: { route: SurfaceSearchRoute; activeView: ActiveView },
): SurfaceTransitionResult {
  return {
    state: {
      ...state,
      route: { route: options.route, view: options.activeView },
      mapSelection: routeMapSelection(options.route, options.activeView),
      routePlace: null,
      routeReturn: null,
      cardReturn: null,
    },
    effects: NO_SURFACE_EFFECTS,
  };
}

/** E9: Stop opened from a route panel; saves the route's place and map toggle for Back. */
export function transitionOpenStopFromRoute(
  state: SurfaceNavigationState,
  options: {
    stopCode: string;
    place: SurfaceRoutePanelPlace;
    activeView: ActiveView;
    selectedNetwork: NetworkId;
  },
): SurfaceTransitionResult {
  const derived = deriveSurfaceNavigation(state, {
    activeView: options.activeView,
    selectedNetwork: options.selectedNetwork,
  });
  if (!derived.visibleRoute) {
    return { state, effects: NO_SURFACE_EFFECTS };
  }
  return {
    state: {
      ...state,
      stop: { code: options.stopCode, view: options.activeView, network: options.selectedNetwork },
      route: null,
      routePlace: null,
      routeReturn: {
        route: derived.visibleRoute,
        view: options.activeView,
        place: options.place,
        shown: derived.routeShownOnMap ? derived.shownMapSelection?.routes[0] ?? null : null,
        stopCode: options.stopCode,
      },
      historyDepth: state.historyDepth + 1,
    },
    effects: {
      history: { type: "push" },
      clearRailSelection: true,
      prepareStopSheet: true,
      ensureDesktopSidebarOpen: true,
      recordPwaEngagement: true,
    },
  };
}

/**
 * E21: a stop opened from a map card (a live vehicle's nearest stop, or a
 * line's). Saves the card, and any route shown beside it, for Back.
 */
export function transitionOpenStopFromMapCard(
  state: SurfaceNavigationState,
  options: {
    stopCode: string;
    card: SurfaceReturnCard;
    title: string;
    detail: string;
    activeView: ActiveView;
    selectedNetwork: NetworkId;
  },
): SurfaceTransitionResult {
  const derived = deriveSurfaceNavigation(state, {
    activeView: options.activeView,
    selectedNetwork: options.selectedNetwork,
  });
  return {
    state: {
      ...state,
      stop: { code: options.stopCode, view: options.activeView, network: options.selectedNetwork },
      route: null,
      routePlace: null,
      routeReturn: null,
      cardReturn: {
        card: options.card,
        title: options.title,
        detail: options.detail,
        view: options.activeView,
        network: options.selectedNetwork,
        stopCode: options.stopCode,
        route: derived.visibleRoute,
        shown: derived.routeShownOnMap ? derived.shownMapSelection?.routes[0] ?? null : null,
      },
      historyDepth: state.historyDepth + 1,
    },
    effects: {
      history: { type: "push" },
      clearRailSelection: true,
      prepareStopSheet: true,
      ensureDesktopSidebarOpen: true,
      recordPwaEngagement: true,
    },
  };
}

/** Toggle a route panel's View on Map selection. */
export function transitionToggleRouteOnMap(
  state: SurfaceNavigationState,
  options: {
    show: boolean;
    branch: SurfaceSelectionRoute["branch"];
    activeView: ActiveView;
    selectedNetwork: NetworkId;
  },
): SurfaceNavigationState {
  const derived = deriveSurfaceNavigation(state, {
    activeView: options.activeView,
    selectedNetwork: options.selectedNetwork,
  });
  if (!derived.visibleRoute) return state;
  const shown = options.show ? surfaceRouteSelection(derived.visibleRoute) : null;
  return {
    ...state,
    mapSelection: shown
      ? {
          selection: { stopCodes: [], routes: [{ ...shown, ...(options.branch ? { branch: options.branch } : {}) }] },
          owner: "route",
          view: options.activeView,
          network: options.selectedNetwork,
        }
      : null,
  };
}

/** E10: Launch / URL `?stop=` deep link once its network is active. */
export function transitionOpenStopDeepLink(
  state: SurfaceNavigationState,
  options: { code: string; network: NetworkId },
): SurfaceTransitionResult {
  return {
    state: {
      ...state,
      route: null,
      stop: { code: options.code, view: "map", network: options.network },
    },
    effects: {
      history: { type: "none" },
      setMapView: "geographic",
      prepareStopSheet: true,
      ensureDesktopSidebarOpen: true,
      setActiveView: "map",
    },
  };
}

/** Shared helper for E11, E12, E14, E15, E16: display a notice's map target or single stop. */
function buildShowNoticeTransition(
  state: SurfaceNavigationState,
  options: {
    notice: SurfaceNoticeDetail;
    target: SurfaceNoticeMapTarget;
    place: SurfaceNoticePlace | null;
    view: ActiveView;
    network: NetworkId;
    mapViewPreference: MapViewPreference;
    fromSearch: boolean;
    historyPreviewId: string | null;
    history: SurfaceHistoryEffect;
    historyDepth: number;
    searchReturn?: { query: string } | null;
    closeSearchUi?: boolean;
    drilldownToMap?: boolean;
    openNoticeInList?: SurfaceNoticeDetail;
  },
): SurfaceTransitionResult {
  if (options.target.kind === "none") {
    return { state, effects: NO_SURFACE_EFFECTS };
  }

  const noticeView: SurfaceNoticeViewState = {
    notice: options.notice,
    badgeRoutes: options.target.kind === "routes"
      ? options.target.routes.map((route) => route.route)
      : options.notice.routeIds,
    place: options.place,
    fromSearch: options.fromSearch,
    // Another notice shown in its place keeps the System Map that View left.
    restoreMapView: options.mapViewPreference !== "geographic"
      ? options.mapViewPreference
      : state.noticeView?.restoreMapView ?? null,
    historyPreviewId: options.historyPreviewId,
  };

  const switchMapView = options.mapViewPreference !== "geographic" ? "geographic" as const : undefined;

  if (options.target.kind === "stops" && options.target.stopCodes.length === 1 && !options.historyPreviewId) {
    return {
      state: {
        ...state,
        stop: { code: options.target.stopCodes[0], view: options.view, network: options.network },
        route: null,
        routeReturn: null,
        cardReturn: null,
        mapSelection: null,
        noticeView,
        stopNoticeReturn: null,
        ...(options.searchReturn !== undefined ? { searchReturn: options.searchReturn } : {}),
        historyDepth: options.historyDepth,
      },
      effects: {
        history: options.history,
        setMapView: switchMapView,
        clearRailSelection: true,
        closeSearchUi: options.closeSearchUi,
        drilldownToMap: options.drilldownToMap,
        openNoticeInList: options.openNoticeInList,
        prepareStopSheet: true,
        ensureDesktopSidebarOpen: true,
        recordPwaEngagement: true,
      },
    };
  }

  const shown: SurfaceMapSelection = options.target.kind === "routes"
    ? { stopCodes: [], routes: options.target.routes }
    : { stopCodes: options.target.stopCodes, routes: [] };

  return {
    state: {
      ...state,
      stop: null,
      route: null,
      routeReturn: null,
      cardReturn: null,
      noticeView,
      stopNoticeReturn: null,
      mapSelection: { selection: shown, owner: "notice", view: options.view, network: options.network },
      ...(options.searchReturn !== undefined ? { searchReturn: options.searchReturn } : {}),
      historyDepth: options.historyDepth,
    },
    effects: {
      history: options.history,
      setMapView: switchMapView,
      clearRailSelection: true,
      closeSearchUi: options.closeSearchUi,
      drilldownToMap: options.drilldownToMap,
      openNoticeInList: options.openNoticeInList,
      recordPwaEngagement: true,
      ...(options.target.kind === "stops" ? { loadStretches: { notice: options.notice, selection: shown } } : {}),
    },
  };
}

/** E11 / E12: Service Notices card View button. */
export function transitionViewNoticeFromList(
  state: SurfaceNavigationState,
  options: {
    notice: SurfaceNoticeDetail;
    target: SurfaceNoticeMapTarget;
    place: SurfaceNoticePlace;
    isMobile: boolean;
    activeView: ActiveView;
    selectedNetwork: NetworkId;
    mapViewPreference: MapViewPreference;
  },
): SurfaceTransitionResult {
  if (options.target.kind === "none") {
    return { state, effects: NO_SURFACE_EFFECTS };
  }
  return buildShowNoticeTransition(state, {
    notice: options.notice,
    target: options.target,
    place: options.place,
    view: options.isMobile ? "map" : options.activeView,
    network: options.selectedNetwork,
    mapViewPreference: options.mapViewPreference,
    fromSearch: false,
    historyPreviewId: null,
    history: { type: "push" },
    historyDepth: 1,
    drilldownToMap: options.isMobile,
  });
}

/** E13 / E14 / E15: Search notice row View button. */
export function transitionViewNoticeFromSearch(
  state: SurfaceNavigationState,
  options: {
    notice: SurfaceNoticeDetail;
    target: SurfaceNoticeMapTarget;
    isMobile: boolean;
    activeView: ActiveView;
    selectedNetwork: NetworkId;
    searchQuery: string;
    mapViewPreference: MapViewPreference;
  },
): SurfaceTransitionResult {
  if (options.target.kind === "none") {
    return { state, effects: NO_SURFACE_EFFECTS };
  }
  // E13: One stop opens as a searched stop, with Back to Search.
  if (options.target.kind === "stops" && options.target.stopCodes.length === 1) {
    return transitionOpenStopFromSearch(state, {
      stopCode: options.target.stopCodes[0],
      network: options.selectedNetwork,
      selectedNetwork: options.selectedNetwork,
      activeView: options.activeView,
      searchQuery: options.searchQuery,
      mapViewPreference: options.mapViewPreference,
    });
  }
  // E14: Mobile goes to the map with the notice strip and Back to Search.
  if (options.isMobile) {
    const searchReturn = options.activeView === "search" ? { query: options.searchQuery } : null;
    return buildShowNoticeTransition(state, {
      notice: options.notice,
      target: options.target,
      place: null,
      view: "map",
      network: options.selectedNetwork,
      mapViewPreference: options.mapViewPreference,
      fromSearch: false,
      historyPreviewId: null,
      history: { type: "push" },
      historyDepth: 1,
      searchReturn,
      closeSearchUi: true,
      drilldownToMap: true,
    });
  }
  // E15: Desktop opens the notice list at that card with Back to Search Results.
  return buildShowNoticeTransition(state, {
    notice: options.notice,
    target: options.target,
    place: null,
    view: "surface-notices",
    network: options.selectedNetwork,
    mapViewPreference: options.mapViewPreference,
    fromSearch: true,
    historyPreviewId: null,
    history: { type: "none" },
    historyDepth: state.historyDepth,
    openNoticeInList: options.notice,
  });
}

/** E16: Alert History View on a past notice (frames stops/routes, never opens stop panel). */
export function transitionViewPastNotice(
  state: SurfaceNavigationState,
  options: {
    notice: SurfaceNoticeDetail;
    target: SurfaceNoticeMapTarget;
    previewId: string;
    isMobile: boolean;
    activeView: ActiveView;
    selectedNetwork: NetworkId;
    mapViewPreference: MapViewPreference;
  },
): SurfaceTransitionResult {
  if (options.target.kind === "none") {
    return { state, effects: NO_SURFACE_EFFECTS };
  }
  return buildShowNoticeTransition(state, {
    notice: options.notice,
    target: options.target,
    place: null,
    view: options.isMobile ? "map" : options.activeView,
    network: options.selectedNetwork,
    mapViewPreference: options.mapViewPreference,
    fromSearch: false,
    historyPreviewId: options.previewId,
    history: { type: "push" },
    historyDepth: 1,
    drilldownToMap: options.isMobile,
  });
}

/** Clears an Alert History past-notice preview before another Alert History View runs. */
export function transitionClearPastNoticeView(
  state: SurfaceNavigationState,
): SurfaceTransitionResult {
  if (!state.noticeView?.historyPreviewId) {
    return { state, effects: NO_SURFACE_EFFECTS };
  }
  const restoreMapView = state.noticeView.restoreMapView ?? undefined;
  return {
    state: {
      ...state,
      noticeView: null,
      mapSelection: null,
    },
    effects: {
      history: { type: "none" },
      setMapView: restoreMapView,
    },
  };
}

/** Attaches asynchronously traced route stretches only if the same notice selection is still open. */
export function transitionAttachNoticeStretches(
  state: SurfaceNavigationState,
  shown: SurfaceMapSelection,
  stretches: readonly SurfaceSelectionStretch[],
): SurfaceNavigationState {
  if (stretches.length === 0 || state.mapSelection?.selection !== shown) return state;
  return {
    ...state,
    mapSelection: {
      ...state.mapSelection,
      selection: { ...shown, stretches },
    },
  };
}

/**
 * True when `next` steps Back to the stop or route `previous` kept to return
 * to: a stop from one of its notices or GO/UP alert copies (E17–E19 Back), a
 * route from one of its stops (E9 Back). The rider already saw its selection
 * flash, so the Map View goes on breathing it.
 */
export function isSurfaceReturn(previous: SurfaceNavigationState, next: SurfaceNavigationState): boolean {
  if (next.stop && next.stop !== previous.stop && next.stop === previous.stopNoticeReturn?.stop) return true;
  return Boolean(!next.stop && next.route && next.route.route !== previous.route?.route
    && (previous.routeReturn?.route ?? previous.cardReturn?.route) === next.route.route);
}

/** E17 / E18 / E19: Stop Impacts card View Details inside a surface stop panel. */
export function transitionStopOpenNotice(
  state: SurfaceNavigationState,
  options: {
    notice: SurfaceNoticeDetail;
    railAlertCopy: ImpactSelection;
  },
): SurfaceTransitionResult {
  // E17: The notice whose View opened this stop returns to its card where it was.
  if (state.noticeView?.notice.id === options.notice.id) {
    return transitionSurfaceNoticeBack(state, { fromBrowser: false });
  }
  if (!state.stop) {
    return { state, effects: NO_SURFACE_EFFECTS };
  }
  // E19: GO rail alert copy opens the live GO/UP alert card; alert Back restores the stop.
  if (options.railAlertCopy) {
    return {
      state: {
        ...state,
        stopNoticeReturn: {
          stop: state.stop,
          noticeId: options.notice.id,
          returning: false,
          alertId: options.railAlertCopy.id,
        },
      },
      effects: {
        history: { type: "none" },
        openRailAlertCopy: options.railAlertCopy,
      },
    };
  }
  // E18: Already on the notice list (desktop stop over list), opening the card changes
  // no view, so Back needs its own history entry; from any other view, navigateForward pushes one.
  const needsEntry = state.stop.view === "surface-notices";
  return {
    state: {
      ...state,
      stop: null,
      stopNoticeReturn: {
        stop: state.stop,
        noticeId: options.notice.id,
        returning: false,
      },
    },
    effects: {
      history: needsEntry ? { type: "push" } : { type: "none" },
      openNoticeInList: options.notice,
    },
  };
}

/** Close all open surface stop/route panels and release their history entries. */
export function transitionCloseSurfacePanels(
  state: SurfaceNavigationState,
): SurfaceTransitionResult {
  const { history } = consumeEffect(state.historyDepth, state.historyDepth);
  return {
    state: {
      ...state,
      stop: null,
      route: null,
      mapSelection: null,
      routePlace: null,
      routeReturn: null,
      cardReturn: null,
      searchReturn: null,
      historyDepth: 0,
    },
    effects: { history },
  };
}

/** Back from a stop opened inside a route panel (in-app Back or browser Back). */
export function transitionSurfaceRouteBack(
  state: SurfaceNavigationState,
  options: { fromBrowser: boolean; activeView: ActiveView; selectedNetwork: NetworkId },
): SurfaceTransitionResult {
  const back = deriveSurfaceNavigation(state, {
    activeView: options.activeView,
    selectedNetwork: options.selectedNetwork,
  }).routeBackFor;
  if (!back) return { state, effects: NO_SURFACE_EFFECTS };

  const consumed = options.fromBrowser
    ? { history: { type: "none" as const }, remaining: state.historyDepth }
    : consumeEffect(1, state.historyDepth);

  return {
    state: {
      ...state,
      stop: null,
      routeReturn: null,
      cardReturn: null,
      routePlace: back.place,
      route: { route: back.route, view: back.view },
      mapSelection: back.shown
        ? { selection: { stopCodes: [], routes: [back.shown] }, owner: "route", view: back.view, network: back.route.network }
        : null,
      historyDepth: consumed.remaining,
    },
    effects: { history: consumed.history },
  };
}

/** Back from a stop opened from a map card (in-app Back or browser Back): the card, and any route beside it. */
export function transitionSurfaceCardBack(
  state: SurfaceNavigationState,
  options: { fromBrowser: boolean; activeView: ActiveView; selectedNetwork: NetworkId },
): SurfaceTransitionResult {
  const back = deriveSurfaceNavigation(state, {
    activeView: options.activeView,
    selectedNetwork: options.selectedNetwork,
  }).cardBackFor;
  if (!back) return { state, effects: NO_SURFACE_EFFECTS };

  const consumed = options.fromBrowser
    ? { history: { type: "none" as const }, remaining: state.historyDepth }
    : consumeEffect(1, state.historyDepth);

  return {
    state: {
      ...state,
      stop: null,
      cardReturn: null,
      routePlace: null,
      route: back.route ? { route: back.route, view: back.view } : null,
      mapSelection: back.route && back.shown
        ? { selection: { stopCodes: [], routes: [back.shown] }, owner: "route", view: back.view, network: back.network }
        : null,
      historyDepth: consumed.remaining,
    },
    effects: { history: consumed.history, reopenMapCard: back.card },
  };
}

/** Back to Search from a stop, route, or mobile notice strip opened in Search. */
export function transitionSurfaceSearchBack(
  state: SurfaceNavigationState,
  options: { fromBrowser: boolean },
): SurfaceTransitionResult {
  const back = state.searchReturn;
  if (!back) return { state, effects: NO_SURFACE_EFFECTS };

  const consumed = options.fromBrowser
    ? { history: { type: "none" as const }, remaining: state.historyDepth }
    : consumeEffect(1, state.historyDepth);

  return {
    state: {
      ...state,
      stop: null,
      route: null,
      mapSelection: null,
      routePlace: null,
      routeReturn: null,
      cardReturn: null,
      searchReturn: null,
      historyDepth: consumed.remaining,
    },
    effects: {
      history: consumed.history,
      restoreSearchPlace: { fallbackQuery: back.query },
      ensureDesktopSidebarOpen: true,
      restoreMapDrilldown: {},
    },
  };
}

/** Back from a notice's View (card, strip, stop panel, past-notice chip, Escape, or browser Back). */
export function transitionSurfaceNoticeBack(
  state: SurfaceNavigationState,
  options: { fromBrowser: boolean },
): SurfaceTransitionResult {
  const shown = state.noticeView;
  if (!shown) return { state, effects: NO_SURFACE_EFFECTS };

  const restoreMapView = shown.restoreMapView ?? undefined;

  if (shown.historyPreviewId) {
    const consumed = options.fromBrowser
      ? { history: { type: "none" as const }, remaining: state.historyDepth }
      : consumeEffect(state.historyDepth, state.historyDepth);
    return {
      state: {
        ...state,
        noticeView: null,
        mapSelection: null,
        stop: null,
        historyDepth: consumed.remaining,
      },
      effects: {
        history: consumed.history,
        setMapView: restoreMapView,
        restoreMapDrilldown: { back: true },
      },
    };
  }

  if (state.searchReturn) {
    const searchBack = transitionSurfaceSearchBack(
      { ...state, noticeView: null },
      { fromBrowser: options.fromBrowser },
    );
    return {
      state: searchBack.state,
      effects: {
        ...searchBack.effects,
        setMapView: restoreMapView,
      },
    };
  }

  const consumed = options.fromBrowser
    ? { history: { type: "none" as const }, remaining: state.historyDepth }
    : consumeEffect(state.historyDepth, state.historyDepth);

  if (shown.fromSearch) {
    return {
      state: {
        ...state,
        noticeView: null,
        mapSelection: null,
        stop: null,
        historyDepth: consumed.remaining,
      },
      effects: {
        history: consumed.history,
        setMapView: restoreMapView,
        submenuBack: true,
      },
    };
  }

  return {
    state: {
      ...state,
      noticeView: null,
      mapSelection: null,
      stop: null,
      noticeRestore: shown.place,
      historyDepth: consumed.remaining,
    },
    effects: {
      history: consumed.history,
      setMapView: restoreMapView,
      clearNoticeListFilters: true,
      restoreMapDrilldown: {},
    },
  };
}

/** In-app Back or Escape from a notice card opened via a stop's Stop Impacts. */
export function transitionStopNoticeReturn(
  state: SurfaceNavigationState,
  options: { activeView: ActiveView },
): SurfaceTransitionResult {
  const pending = state.stopNoticeReturn;
  if (!pending) return { state, effects: NO_SURFACE_EFFECTS };

  if (pending.stop.view === options.activeView) {
    // Stop sat over the notice list itself: restore stop directly and release its history entry.
    return {
      state: {
        ...state,
        stop: pending.stop,
        stopNoticeReturn: null,
      },
      effects: { history: { type: "consume", count: 1 } },
    };
  }

  return {
    state: {
      ...state,
      stopNoticeReturn: { ...pending, returning: true },
    },
    effects: {
      history: { type: "none" },
      submenuBack: true,
    },
  };
}

/** Service Notices panel header Back button. */
export function transitionNoticesPanelBack(
  state: SurfaceNavigationState,
  options: { activeView: ActiveView },
): SurfaceTransitionResult {
  if (state.stopNoticeReturn) {
    return transitionStopNoticeReturn(state, options);
  }
  const consumed = consumeEffect(state.historyDepth, state.historyDepth);
  return {
    state: { ...state, historyDepth: consumed.remaining },
    effects: {
      history: consumed.history,
      submenuBack: true,
    },
  };
}

/** Service Notices panel Close button. */
export function transitionNoticesPanelClose(
  state: SurfaceNavigationState,
): SurfaceTransitionResult {
  const consumed = consumeEffect(state.historyDepth, state.historyDepth);
  return {
    state: { ...state, historyDepth: consumed.remaining },
    effects: {
      history: consumed.history,
      closePanel: true,
    },
  };
}

/** Stop panel Close button: returns to the notice list when opened by a notice's View. */
export function transitionCloseStopPanel(
  state: SurfaceNavigationState,
): SurfaceTransitionResult {
  return state.noticeView
    ? transitionSurfaceNoticeBack(state, { fromBrowser: false })
    : transitionCloseSurfacePanels(state);
}

export type SurfaceBrowserBackDisposition = "handle" | "mark-and-fallthrough" | "pass";

/**
 * Classifies how browser Back (`popstate`) interacts with surface navigation,
 * used by the unified Back coordinator (`back-navigation.ts`).
 */
export function classifySurfaceBrowserBack(
  state: SurfaceNavigationState,
  options: { activeView: ActiveView; selectedNetwork: NetworkId },
): SurfaceBrowserBackDisposition {
  if (state.stopNoticeReturn && options.activeView === "surface-notices") {
    return state.stopNoticeReturn.stop.view === options.activeView
      ? "handle"
      : "mark-and-fallthrough";
  }
  if (state.historyDepth <= 0) {
    return state.noticeView?.fromSearch ? "mark-and-fallthrough" : "pass";
  }
  if (state.noticeView) return "handle";
  const derived = deriveSurfaceNavigation(state, options);
  const stopOpen = Boolean(derived.selectedStopCode);
  const routeOpen = Boolean(derived.visibleRoute) && !stopOpen;
  return stopOpen || routeOpen ? "handle" : "pass";
}

/** Browser Back (`popstate`) transition for surface state. */
export function transitionSurfaceBrowserBack(
  state: SurfaceNavigationState,
  options: { activeView: ActiveView; selectedNetwork: NetworkId },
): SurfaceTransitionResult & { handled: boolean } {
  if (state.stopNoticeReturn && options.activeView === "surface-notices") {
    if (state.stopNoticeReturn.stop.view === options.activeView) {
      return {
        handled: true,
        state: {
          ...state,
          stop: state.stopNoticeReturn.stop,
          stopNoticeReturn: null,
        },
        effects: NO_SURFACE_EFFECTS,
      };
    }
    return {
      handled: false,
      state: {
        ...state,
        stopNoticeReturn: { ...state.stopNoticeReturn, returning: true },
      },
      effects: NO_SURFACE_EFFECTS,
    };
  }

  if (state.historyDepth <= 0) {
    if (state.noticeView?.fromSearch) {
      const restoreMapView = state.noticeView.restoreMapView ?? undefined;
      return {
        handled: false,
        state: {
          ...state,
          noticeView: null,
          mapSelection: null,
          stop: null,
        },
        effects: {
          history: { type: "none" },
          setMapView: restoreMapView,
        },
      };
    }
    return { handled: false, state, effects: NO_SURFACE_EFFECTS };
  }

  if (state.noticeView) {
    const decremented = { ...state, historyDepth: state.historyDepth - 1 };
    return {
      handled: true,
      ...transitionSurfaceNoticeBack(decremented, { fromBrowser: true }),
    };
  }

  const derived = deriveSurfaceNavigation(state, options);
  const stopOpen = Boolean(derived.selectedStopCode);
  const routeOpen = Boolean(derived.visibleRoute) && !stopOpen;
  if (!stopOpen && !routeOpen) {
    return { handled: false, state, effects: NO_SURFACE_EFFECTS };
  }

  const decremented = { ...state, historyDepth: state.historyDepth - 1 };
  const step = surfaceBackStep({
    stopOpen,
    routeOpen,
    routeReturn: Boolean(derived.routeBackFor),
    searchReturn: Boolean(state.searchReturn),
    cardReturn: Boolean(derived.cardBackFor),
  });
  if (step === "card") {
    return {
      handled: true,
      ...transitionSurfaceCardBack(decremented, {
        fromBrowser: true,
        activeView: options.activeView,
        selectedNetwork: options.selectedNetwork,
      }),
    };
  }
  if (step === "route") {
    return {
      handled: true,
      ...transitionSurfaceRouteBack(decremented, {
        fromBrowser: true,
        activeView: options.activeView,
        selectedNetwork: options.selectedNetwork,
      }),
    };
  }
  if (step === "search") {
    return {
      handled: true,
      ...transitionSurfaceSearchBack(decremented, { fromBrowser: true }),
    };
  }
  return {
    handled: true,
    ...transitionCloseSurfacePanels(decremented),
  };
}

/** Whether Desktop Escape is handled by surface navigation state. */
export function canHandleSurfaceDesktopEscape(state: SurfaceNavigationState): boolean {
  return Boolean((state.stopNoticeReturn && !state.stopNoticeReturn.alertId) || state.noticeView);
}

/** Desktop Escape transition for surface notice views and stop-notice returns. */
export function transitionSurfaceDesktopEscape(
  state: SurfaceNavigationState,
  options: { activeView: ActiveView },
): SurfaceTransitionResult & { handled: boolean } {
  // An alert opened from the stop closes as alerts do; the stop follows via reconciliation.
  if (state.stopNoticeReturn && !state.stopNoticeReturn.alertId) {
    return {
      handled: true,
      ...transitionStopNoticeReturn(state, options),
    };
  }
  if (!state.noticeView) {
    return { handled: false, state, effects: NO_SURFACE_EFFECTS };
  }
  return {
    handled: true,
    ...transitionSurfaceNoticeBack(state, { fromBrowser: false }),
  };
}
