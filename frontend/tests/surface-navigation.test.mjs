import assert from "node:assert/strict";
import { describe, it } from "node:test";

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
  transitionSurfaceCardBack,
  transitionSurfaceDesktopEscape,
  transitionSurfaceNoticeBack,
  transitionSurfaceRouteBack,
  transitionSurfaceSearchBack,
  transitionSwapSurfaceRoute,
  transitionToggleRouteOnMap,
  transitionViewNoticeFromList,
  transitionViewNoticeFromSearch,
  transitionViewPastNotice,
} from "../src/app/surface-navigation.ts";
import {
  isDesktopEscapeSubView,
  resolveBrowserBackTarget,
  resolveDesktopEscapeTarget,
} from "../src/app/back-navigation.ts";

const TTC_ROUTE_29 = {
  network: "ttc",
  route: "29",
  name: "Dufferin",
  kind: "bus",
  drawn: true,
};

const TTC_ROUTE_929 = {
  network: "ttc",
  route: "929",
  name: "Dufferin Express",
  kind: "bus",
  drawn: true,
};

const GO_ROUTE_31 = {
  network: "regional",
  route: "31",
  name: "Georgetown",
  kind: "go-bus",
  drawn: true,
};

const NOTICE_TWO_STOPS = {
  id: "two-stops",
  category: "detour",
  routeType: "Bus",
  routeIds: ["41"],
  title: "41 Keele: Detour via Sheppard",
  description: "",
  location: "",
  stopIds: ["7897", "11321"],
  stops: [
    { stopId: "7897", stopName: "Keele St at Sheppard Ave W" },
    { stopId: "11321", stopName: "Keele St at Finch Ave W" },
  ],
  direction: null,
  cause: null,
  startAt: null,
  endAt: null,
  updatedAt: "2026-07-30T13:55:00Z",
  url: null,
  source: "TTC Live Alerts + GTFS-RT",
};

const NOTICE_ONE_STOP = {
  ...NOTICE_TWO_STOPS,
  id: "one-stop",
  routeIds: ["29"],
  title: "29 Dufferin: Buses not stopping at College",
  stopIds: ["2034"],
  stops: [{ stopId: "2034", stopName: "Dufferin St at College St" }],
};

const NOTICE_OTHER_AT_STOP = {
  ...NOTICE_ONE_STOP,
  id: "same-stop",
  routeIds: ["29C"],
  title: "29 Dufferin: Second notice at this stop",
};

const NOTICE_PLACE = {
  noticeId: "two-stops",
  query: "Filler",
  category: "all",
  serviceType: "all",
  route: "all",
  timing: "all",
  sortOrder: "importance",
  regionalContent: "bus",
  scrollTop: 320,
  data: null,
};

const ROUTE_PLACE = {
  direction: 1,
  variant: "29A",
  scrollTop: 180,
  filter: "2034",
};

describe("surface navigation transition table (plan 21, H4)", () => {
  it("E1 / E3 / E10: map tap, station bay, and ?stop= deep link open a stop with zero history entries", () => {
    const mapTap = transitionSelectSurfaceStop(INITIAL_SURFACE_NAVIGATION_STATE, {
      stopCode: "100",
      view: "map",
      network: "ttc",
    });
    assert.deepEqual(mapTap.state.stop, { code: "100", view: "map", network: "ttc" });
    assert.equal(mapTap.state.historyDepth, 0);
    assert.deepEqual(mapTap.effects.history, { type: "none" });
    assert.equal(mapTap.effects.clearRailSelection, true);
    assert.equal(
      classifySurfaceBrowserBack(mapTap.state, { activeView: "map", selectedNetwork: "ttc" }),
      "pass",
    );

    const bayStop = transitionOpenStopFromStation(INITIAL_SURFACE_NAVIGATION_STATE, {
      stopCode: "14999",
      network: "ttc",
    });
    assert.deepEqual(bayStop.state.stop, { code: "14999", view: "map", network: "ttc" });
    assert.equal(bayStop.state.historyDepth, 0);
    assert.equal(bayStop.effects.drilldownToMap, true);

    const deepLink = transitionOpenStopDeepLink(INITIAL_SURFACE_NAVIGATION_STATE, {
      code: "00008",
      network: "regional",
    });
    assert.deepEqual(deepLink.state.stop, { code: "00008", view: "map", network: "regional" });
    assert.equal(deepLink.state.historyDepth, 0);
    assert.equal(deepLink.effects.setMapView, "geographic");
    assert.equal(deepLink.effects.setActiveView, "map");
  });

  it("E4 / E5: stop from search pushes one entry, restores search on Back, and handles cross-network handoff", () => {
    const opened = transitionOpenStopFromSearch(INITIAL_SURFACE_NAVIGATION_STATE, {
      stopCode: "983",
      network: "ttc",
      selectedNetwork: "ttc",
      activeView: "search",
      searchQuery: "dufferin",
      mapViewPreference: "diagram",
    });
    assert.equal(opened.state.historyDepth, 1);
    assert.deepEqual(opened.state.searchReturn, { query: "dufferin" });
    assert.deepEqual(opened.effects.history, { type: "push" });
    assert.equal(opened.effects.setMapView, "geographic");
    assert.equal(opened.effects.drilldownToMap, true);

    // In-app Back consumes 1 entry and asks for search place restoration.
    const inAppBack = transitionSurfaceSearchBack(opened.state, { fromBrowser: false });
    assert.equal(inAppBack.state.stop, null);
    assert.equal(inAppBack.state.searchReturn, null);
    assert.equal(inAppBack.state.historyDepth, 0);
    assert.deepEqual(inAppBack.effects.history, { type: "consume", count: 1 });
    assert.deepEqual(inAppBack.effects.restoreSearchPlace, { fallbackQuery: "dufferin" });
    assert.deepEqual(inAppBack.effects.restoreMapDrilldown, {});

    // Browser Back does the same without consuming again.
    const browserBack = transitionSurfaceBrowserBack(opened.state, { activeView: "map", selectedNetwork: "ttc" });
    assert.equal(browserBack.handled, true);
    assert.equal(browserBack.state.stop, null);
    assert.equal(browserBack.state.historyDepth, 0);
    assert.deepEqual(browserBack.effects.history, { type: "none" });
    assert.deepEqual(browserBack.effects.restoreSearchPlace, { fallbackQuery: "dufferin" });

    // Cross-network stop from search stays pending through reconciliation until network commits.
    const cross = transitionOpenStopFromSearch(INITIAL_SURFACE_NAVIGATION_STATE, {
      stopCode: "00008",
      network: "regional",
      selectedNetwork: "ttc",
      activeView: "search",
      searchQuery: "00008",
      mapViewPreference: "geographic",
    });
    assert.equal(cross.effects.requestNetworkSwitch, "regional");
    assert.deepEqual(cross.state.pendingOpen, { network: "regional", stopCode: "00008" });

    const reconciledWhilePending = reconcileSurfaceNavigation(cross.state, {
      activeView: "map",
      selectedNetwork: "ttc",
      selectedStationId: null,
      selection: null,
      mapViewPreference: "geographic",
    });
    assert.equal(reconciledWhilePending.historyDepth, 1);
    assert.deepEqual(reconciledWhilePending.searchReturn, { query: "00008" });

    const applied = transitionApplySurfaceNetworkChange(reconciledWhilePending, "regional");
    assert.equal(applied.openedPending, true);
    assert.deepEqual(applied.state.stop, { code: "00008", view: "map", network: "regional" });
    assert.equal(applied.state.pendingOpen, null);
    assert.equal(applied.state.historyDepth, 1);
    assert.deepEqual(applied.state.searchReturn, { query: "00008" });
  });

  it("E6 / E8 / E9: search -> route -> swap express -> View on Map -> stop -> Back to route -> Back to search", () => {
    const routeOpen = transitionOpenRouteFromSearch(INITIAL_SURFACE_NAVIGATION_STATE, {
      route: TTC_ROUTE_29,
      selectedNetwork: "ttc",
      activeView: "search",
      searchQuery: "29",
      mapViewPreference: "geographic",
    });
    assert.equal(routeOpen.state.historyDepth, 1);
    assert.deepEqual(routeOpen.state.searchReturn, { query: "29" });
    // A route opens shown on the map, so the map frames it and draws only its vehicles.
    const opened = deriveSurfaceNavigation(routeOpen.state, { activeView: "map", selectedNetwork: "ttc" });
    assert.equal(opened.routeShownOnMap, true);
    assert.deepEqual(opened.shownMapSelection, { stopCodes: [], routes: [{ layer: "bus", route: "29" }] });
    assert.deepEqual(opened.vehicleFocus, { layer: "bus", route: "29" });

    // E8: swapping to express keeps searchReturn and historyDepth.
    const swapped = transitionSwapSurfaceRoute(routeOpen.state, { route: TTC_ROUTE_929, activeView: "map" });
    assert.equal(swapped.state.route?.route.route, "929");
    assert.deepEqual(swapped.state.searchReturn, { query: "29" });
    assert.equal(swapped.state.historyDepth, 1);
    assert.deepEqual(swapped.effects.history, { type: "none" });
    assert.deepEqual(
      deriveSurfaceNavigation(swapped.state, { activeView: "map", selectedNetwork: "ttc" }).vehicleFocus,
      { layer: "bus", route: "929" },
    );

    // Turn View on Map on for the route.
    const withMap = transitionToggleRouteOnMap(swapped.state, {
      show: true,
      branch: { id: "929A", direction: 1 },
      activeView: "map",
      selectedNetwork: "ttc",
    });
    const derivedRoute = deriveSurfaceNavigation(withMap, { activeView: "map", selectedNetwork: "ttc" });
    assert.equal(derivedRoute.routeShownOnMap, true);

    // E9: open a stop from the route panel -> historyDepth becomes 2.
    const stopOpen = transitionOpenStopFromRoute(withMap, {
      stopCode: "2034",
      place: ROUTE_PLACE,
      activeView: "map",
      selectedNetwork: "ttc",
    });
    assert.equal(stopOpen.state.historyDepth, 2);
    assert.deepEqual(stopOpen.effects.history, { type: "push" });
    assert.equal(stopOpen.state.routeReturn?.stopCode, "2034");
    assert.deepEqual(stopOpen.state.routeReturn?.place, ROUTE_PLACE);
    assert.ok(stopOpen.state.routeReturn?.shown);
    // The stop opened from a shown route keeps only that route's vehicles, and
    // its stops, on the map: the shown branch's.
    const stopReconciled = reconcileSurfaceNavigation(stopOpen.state, {
      activeView: "map", selectedNetwork: "ttc", selectedStationId: null, selection: null, mapViewPreference: "geographic",
    });
    assert.deepEqual(
      deriveSurfaceNavigation(stopReconciled, { activeView: "map", selectedNetwork: "ttc" }).vehicleFocus,
      { layer: "bus", route: "929", branch: { id: "929A", direction: 1 } },
    );
    // Hide ends the focus: every vehicle the layers show comes back.
    const hidden = transitionToggleRouteOnMap(withMap, { show: false, branch: undefined, activeView: "map", selectedNetwork: "ttc" });
    assert.equal(deriveSurfaceNavigation(hidden, { activeView: "map", selectedNetwork: "ttc" }).vehicleFocus, null);

    // In-app Back from stop steps back to route and consumes 1 history entry.
    const inAppBackToRoute = transitionSurfaceRouteBack(stopOpen.state, {
      fromBrowser: false,
      activeView: "map",
      selectedNetwork: "ttc",
    });
    assert.deepEqual(inAppBackToRoute.effects.history, { type: "consume", count: 1 });
    assert.equal(inAppBackToRoute.state.historyDepth, 1);
    assert.equal(inAppBackToRoute.state.route?.route.route, "929");
    assert.deepEqual(inAppBackToRoute.state.routePlace, ROUTE_PLACE);
    // Back to the route is a return (its selection breathes on); opening the stop was not.
    assert.equal(isSurfaceReturn(stopOpen.state, inAppBackToRoute.state), true);
    assert.equal(isSurfaceReturn(withMap, stopOpen.state), false);

    // Browser Back #1 steps back to the route panel and restores its map selection & place.
    const backToRoute = transitionSurfaceBrowserBack(stopOpen.state, { activeView: "map", selectedNetwork: "ttc" });
    assert.equal(backToRoute.handled, true);
    assert.equal(backToRoute.state.stop, null);
    assert.equal(backToRoute.state.route?.route.route, "929");
    assert.deepEqual(backToRoute.state.routePlace, ROUTE_PLACE);
    assert.equal(backToRoute.state.mapSelection?.owner, "route");
    assert.equal(backToRoute.state.historyDepth, 1);
    assert.deepEqual(backToRoute.state.searchReturn, { query: "29" });

    // Browser Back #2 steps back to Search.
    const backToSearch = transitionSurfaceBrowserBack(backToRoute.state, { activeView: "map", selectedNetwork: "ttc" });
    assert.equal(backToSearch.handled, true);
    assert.equal(backToSearch.state.route, null);
    assert.equal(backToSearch.state.historyDepth, 0);
    assert.deepEqual(backToSearch.effects.restoreSearchPlace, { fallbackQuery: "29" });

    // Close from stop consumes BOTH history entries at once.
    const closedFromStop = transitionCloseSurfacePanels(stopOpen.state);
    assert.deepEqual(closedFromStop.effects.history, { type: "consume", count: 2 });
    assert.equal(closedFromStop.state.historyDepth, 0);
    assert.equal(closedFromStop.state.stop, null);
    assert.equal(closedFromStop.state.routeReturn, null);
    assert.equal(closedFromStop.state.searchReturn, null);
  });

  it("E7: a GO route from TTC search opens shown once GO/UP commits, drawing only its buses", () => {
    const cross = transitionOpenRouteFromSearch(INITIAL_SURFACE_NAVIGATION_STATE, {
      route: GO_ROUTE_31,
      selectedNetwork: "ttc",
      activeView: "search",
      searchQuery: "31",
      mapViewPreference: "geographic",
    });
    assert.equal(cross.effects.requestNetworkSwitch, "regional");
    const applied = transitionApplySurfaceNetworkChange(cross.state, "regional");
    assert.equal(applied.state.mapSelection?.owner, "route");
    const derived = deriveSurfaceNavigation(applied.state, { activeView: "map", selectedNetwork: "regional" });
    assert.equal(derived.routeShownOnMap, true);
    assert.deepEqual(derived.vehicleFocus, { layer: "go-bus", route: "31" });
    // Not on the TTC map: nothing is focused there.
    assert.equal(deriveSurfaceNavigation(applied.state, { activeView: "map", selectedNetwork: "ttc" }).vehicleFocus, null);
  });

  it("E2: route from map card pushes only if depth is 0 and closes on browser Back", () => {
    const opened = transitionOpenRouteFromMap(INITIAL_SURFACE_NAVIGATION_STATE, {
      route: TTC_ROUTE_29,
      activeView: "status",
      selectedNetwork: "ttc",
    });
    assert.ok(opened);
    assert.equal(opened.state.historyDepth, 1);
    assert.deepEqual(opened.effects.history, { type: "push" });
    assert.equal(opened.state.mapSelection?.owner, "route");
    assert.equal(opened.state.mapSelection?.view, "status");

    // Opening a second map route reuses the open history entry.
    const second = transitionOpenRouteFromMap(opened.state, {
      route: TTC_ROUTE_929,
      activeView: "status",
      selectedNetwork: "ttc",
    });
    assert.ok(second);
    assert.equal(second.state.historyDepth, 1);
    assert.deepEqual(second.effects.history, { type: "none" });

    // Other network route is ignored.
    assert.equal(
      transitionOpenRouteFromMap(opened.state, { route: GO_ROUTE_31, activeView: "status", selectedNetwork: "ttc" }),
      null,
    );

    // Browser Back closes the map route panel (surfaceBackStep -> null -> close).
    const back = transitionSurfaceBrowserBack(second.state, { activeView: "status", selectedNetwork: "ttc" });
    assert.equal(back.handled, true);
    assert.equal(back.state.route, null);
    assert.equal(back.state.historyDepth, 0);
    assert.deepEqual(back.effects.history, { type: "none" });
  });

  it("E11 / E12: Service Notices View restores System Map & list place on Back, Escape, Close, and browser Back", () => {
    // E11: multi-stop notice opened from System Map on mobile.
    const viewed = transitionViewNoticeFromList(INITIAL_SURFACE_NAVIGATION_STATE, {
      notice: NOTICE_TWO_STOPS,
      target: { kind: "stops", stopCodes: ["7897", "11321"] },
      place: NOTICE_PLACE,
      isMobile: true,
      activeView: "surface-notices",
      selectedNetwork: "ttc",
      mapViewPreference: "diagram",
    });
    assert.equal(viewed.state.historyDepth, 1);
    assert.equal(viewed.effects.setMapView, "geographic");
    assert.equal(viewed.effects.drilldownToMap, true);
    assert.equal(viewed.state.noticeView?.restoreMapView, "diagram");
    assert.ok(viewed.effects.loadStretches);

    // Async stretch attachment succeeds only for the active selection reference.
    const withStretches = transitionAttachNoticeStretches(
      viewed.state,
      viewed.effects.loadStretches.selection,
      [{ route: "41", path: [[-79.48, 43.75], [-79.49, 43.76]] }],
    );
    assert.equal(withStretches.mapSelection?.selection.stretches?.length, 1);

    // Browser Back returns to the list with place and restores System Map.
    const back = transitionSurfaceBrowserBack(withStretches, { activeView: "map", selectedNetwork: "ttc" });
    assert.equal(back.handled, true);
    assert.equal(back.state.noticeView, null);
    assert.equal(back.state.mapSelection, null);
    assert.deepEqual(back.state.noticeRestore, NOTICE_PLACE);
    assert.equal(back.effects.setMapView, "diagram");
    assert.equal(back.effects.clearNoticeListFilters, true);
    assert.deepEqual(back.effects.restoreMapDrilldown, {});

    // Once Service Notices mounts with noticeRestore, reconciliation clears the one-shot place.
    const afterMount = reconcileSurfaceNavigation(back.state, {
      activeView: "surface-notices",
      selectedNetwork: "ttc",
      selectedStationId: null,
      selection: null,
      mapViewPreference: "diagram",
    });
    assert.equal(afterMount.noticeRestore, null);

    // E12: single-stop notice opens stop panel; Close (`X`) returns to the notice list too.
    const oneStop = transitionViewNoticeFromList(INITIAL_SURFACE_NAVIGATION_STATE, {
      notice: NOTICE_ONE_STOP,
      target: { kind: "stops", stopCodes: ["2034"] },
      place: { ...NOTICE_PLACE, noticeId: "one-stop" },
      isMobile: false,
      activeView: "surface-notices",
      selectedNetwork: "ttc",
      mapViewPreference: "geographic",
    });
    assert.deepEqual(oneStop.state.stop, { code: "2034", view: "surface-notices", network: "ttc" });
    assert.equal(oneStop.state.mapSelection, null);

    const closedStop = transitionCloseStopPanel(oneStop.state);
    assert.equal(closedStop.state.stop, null);
    assert.equal(closedStop.state.noticeView, null);
    assert.equal(closedStop.state.noticeRestore?.noticeId, "one-stop");
    assert.deepEqual(closedStop.effects.history, { type: "consume", count: 1 });

    // Desktop Escape closes notice view.
    assert.equal(canHandleSurfaceDesktopEscape(oneStop.state), true);
    const esc = transitionSurfaceDesktopEscape(oneStop.state, { activeView: "surface-notices" });
    assert.equal(esc.handled, true);
    assert.equal(esc.state.noticeView, null);
  });

  it("E13 / E14 / E15: Search notice View handles single stop, mobile strip, and desktop list card", () => {
    // E13: single stop opens as searched stop (searchReturn, no noticeView).
    const single = transitionViewNoticeFromSearch(INITIAL_SURFACE_NAVIGATION_STATE, {
      notice: NOTICE_ONE_STOP,
      target: { kind: "stops", stopCodes: ["2034"] },
      isMobile: false,
      activeView: "search",
      selectedNetwork: "ttc",
      searchQuery: "29",
      mapViewPreference: "geographic",
    });
    assert.deepEqual(single.state.stop, { code: "2034", view: "map", network: "ttc" });
    assert.equal(single.state.noticeView, null);
    assert.deepEqual(single.state.searchReturn, { query: "29" });

    // E14: mobile multi-stop opens map strip with searchReturn; Back restores search & diagram map.
    const mobile = transitionViewNoticeFromSearch(INITIAL_SURFACE_NAVIGATION_STATE, {
      notice: NOTICE_TWO_STOPS,
      target: { kind: "stops", stopCodes: ["7897", "11321"] },
      isMobile: true,
      activeView: "search",
      selectedNetwork: "ttc",
      searchQuery: "Keele",
      mapViewPreference: "diagram",
    });
    assert.equal(mobile.state.historyDepth, 1);
    assert.deepEqual(mobile.state.searchReturn, { query: "Keele" });
    const mobileBack = transitionSurfaceNoticeBack(mobile.state, { fromBrowser: false });
    assert.equal(mobileBack.effects.setMapView, "diagram");
    assert.deepEqual(mobileBack.effects.restoreSearchPlace, { fallbackQuery: "Keele" });
    assert.deepEqual(mobileBack.effects.history, { type: "consume", count: 1 });

    // E15: desktop multi-stop opens list with fromSearch: true and zero surface depth.
    const desktop = transitionViewNoticeFromSearch(INITIAL_SURFACE_NAVIGATION_STATE, {
      notice: NOTICE_TWO_STOPS,
      target: { kind: "stops", stopCodes: ["7897", "11321"] },
      isMobile: false,
      activeView: "search",
      selectedNetwork: "ttc",
      searchQuery: "Keele",
      mapViewPreference: "diagram",
    });
    assert.equal(desktop.state.historyDepth, 0);
    assert.equal(desktop.state.noticeView?.fromSearch, true);
    assert.equal(desktop.effects.openNoticeInList?.id, "two-stops");

    // Desktop Back button calls submenuBack and restores diagram.
    const desktopBack = transitionSurfaceNoticeBack(desktop.state, { fromBrowser: false });
    assert.equal(desktopBack.effects.submenuBack, true);
    assert.equal(desktopBack.effects.setMapView, "diagram");

    // Desktop browser Back restores diagram and falls through so primary nav pops surface-notices -> search.
    assert.equal(
      classifySurfaceBrowserBack(desktop.state, { activeView: "surface-notices", selectedNetwork: "ttc" }),
      "mark-and-fallthrough",
    );
    const desktopBrowserBack = transitionSurfaceBrowserBack(desktop.state, {
      activeView: "surface-notices",
      selectedNetwork: "ttc",
    });
    assert.equal(desktopBrowserBack.handled, false);
    assert.equal(desktopBrowserBack.effects.setMapView, "diagram");
    assert.equal(desktopBrowserBack.state.noticeView, null);
  });

  it("E16: Alert History past notice frames even one stop without opening a stop panel, and Back restores history", () => {
    const past = transitionViewPastNotice(INITIAL_SURFACE_NAVIGATION_STATE, {
      notice: NOTICE_ONE_STOP,
      target: { kind: "stops", stopCodes: ["2034"] },
      previewId: "history-past-1",
      isMobile: true,
      activeView: "alert-history",
      selectedNetwork: "ttc",
      mapViewPreference: "diagram",
    });
    assert.equal(past.state.stop, null);
    assert.equal(past.state.mapSelection?.owner, "notice");
    assert.equal(past.state.noticeView?.historyPreviewId, "history-past-1");
    const derived = deriveSurfaceNavigation(past.state, { activeView: "map", selectedNetwork: "ttc" });
    assert.equal(derived.pastNoticeTitle, NOTICE_ONE_STOP.title);
    assert.equal(derived.mobileNoticeStrip, null);

    const back = transitionSurfaceNoticeBack(past.state, { fromBrowser: false });
    assert.deepEqual(back.effects.restoreMapDrilldown, { back: true });
    assert.equal(back.effects.setMapView, "diagram");
    assert.deepEqual(back.effects.history, { type: "consume", count: 1 });

    // Replacing with another Alert History View clears preview & restores map view without consuming history.
    const cleared = transitionClearPastNoticeView(past.state);
    assert.equal(cleared.state.noticeView, null);
    assert.equal(cleared.state.mapSelection, null);
    assert.equal(cleared.effects.setMapView, "diagram");
    assert.deepEqual(cleared.effects.history, { type: "none" });
  });

  it("E17 / E18 / E19: Stop Impacts View Details returns to same notice, or detours to another notice/rail alert and restores stop", () => {
    // Open stop 2034 from Notice "one-stop" on desktop (stop.view === "surface-notices").
    const desktopStop = transitionViewNoticeFromList(INITIAL_SURFACE_NAVIGATION_STATE, {
      notice: NOTICE_ONE_STOP,
      target: { kind: "stops", stopCodes: ["2034"] },
      place: { ...NOTICE_PLACE, noticeId: "one-stop" },
      isMobile: false,
      activeView: "surface-notices",
      selectedNetwork: "ttc",
      mapViewPreference: "geographic",
    }).state;

    // E17: tapping the SAME notice returns directly to the notice list.
    const sameNotice = transitionStopOpenNotice(desktopStop, { notice: NOTICE_ONE_STOP, railAlertCopy: null });
    assert.equal(sameNotice.state.stop, null);
    assert.equal(sameNotice.state.noticeView, null);
    assert.equal(sameNotice.state.noticeRestore?.noticeId, "one-stop");

    // E18 (desktop, already on surface-notices): pushes its own entry and keeps noticeView.
    const detourDesktop = transitionStopOpenNotice(desktopStop, { notice: NOTICE_OTHER_AT_STOP, railAlertCopy: null });
    assert.equal(detourDesktop.state.stop, null);
    assert.equal(detourDesktop.state.stopNoticeReturn?.noticeId, "same-stop");
    assert.equal(detourDesktop.state.noticeView?.notice.id, "one-stop");
    assert.deepEqual(detourDesktop.effects.history, { type: "push" });
    assert.equal(detourDesktop.effects.openNoticeInList?.id, "same-stop");

    // Desktop in-app Back (or Escape) restores the stop directly and consumes 1 entry.
    const returnDesktop = transitionStopNoticeReturn(detourDesktop.state, { activeView: "surface-notices" });
    assert.deepEqual(returnDesktop.state.stop, desktopStop.stop);
    assert.equal(returnDesktop.state.stopNoticeReturn, null);
    assert.equal(returnDesktop.state.noticeView?.notice.id, "one-stop");
    assert.deepEqual(returnDesktop.effects.history, { type: "consume", count: 1 });

    // Desktop browser Back handles directly because stop sat over surface-notices.
    assert.equal(
      classifySurfaceBrowserBack(detourDesktop.state, { activeView: "surface-notices", selectedNetwork: "ttc" }),
      "handle",
    );
    const browserReturnDesktop = transitionSurfaceBrowserBack(detourDesktop.state, {
      activeView: "surface-notices",
      selectedNetwork: "ttc",
    });
    assert.equal(browserReturnDesktop.handled, true);
    assert.deepEqual(browserReturnDesktop.state.stop, desktopStop.stop);
    assert.equal(browserReturnDesktop.state.stopNoticeReturn, null);
    // Either Back returns to the stop the rider already saw flash; opening it from the list did not.
    assert.equal(isSurfaceReturn(detourDesktop.state, returnDesktop.state), true);
    assert.equal(isSurfaceReturn(detourDesktop.state, browserReturnDesktop.state), true);
    assert.equal(isSurfaceReturn(INITIAL_SURFACE_NAVIGATION_STATE, desktopStop), false);

    // E18 (mobile, stop.view === "map"): navigateForward pushes the entry, so no extra push here.
    const mobileStop = transitionViewNoticeFromList(INITIAL_SURFACE_NAVIGATION_STATE, {
      notice: NOTICE_ONE_STOP,
      target: { kind: "stops", stopCodes: ["2034"] },
      place: { ...NOTICE_PLACE, noticeId: "one-stop" },
      isMobile: true,
      activeView: "surface-notices",
      selectedNetwork: "ttc",
      mapViewPreference: "geographic",
    }).state;
    const detourMobile = transitionStopOpenNotice(mobileStop, { notice: NOTICE_OTHER_AT_STOP, railAlertCopy: null });
    assert.deepEqual(detourMobile.effects.history, { type: "none" });
    assert.equal(detourMobile.state.stopNoticeReturn?.stop.view, "map");

    // Mobile browser Back marks returning and falls through to primary nav to pop surface-notices -> map.
    assert.equal(
      classifySurfaceBrowserBack(detourMobile.state, { activeView: "surface-notices", selectedNetwork: "ttc" }),
      "mark-and-fallthrough",
    );
    const mobileBrowserMark = transitionSurfaceBrowserBack(detourMobile.state, {
      activeView: "surface-notices",
      selectedNetwork: "ttc",
    });
    assert.equal(mobileBrowserMark.handled, false);
    assert.equal(mobileBrowserMark.state.stopNoticeReturn?.returning, true);

    // Once activeView lands back on "map", reconciliation restores the stop and keeps noticeView!
    const mobileRestored = reconcileSurfaceNavigation(mobileBrowserMark.state, {
      activeView: "map",
      selectedNetwork: "ttc",
      selectedStationId: null,
      selection: null,
      mapViewPreference: "geographic",
    });
    assert.deepEqual(mobileRestored.stop, mobileStop.stop);
    assert.equal(mobileRestored.stopNoticeReturn, null);
    assert.equal(isSurfaceReturn(mobileBrowserMark.state, mobileRestored), true);
    assert.equal(mobileRestored.noticeView?.notice.id, "one-stop");

    // E19: GO rail alert copy stores alertId, skips desktop surface Escape (alert handles it), and reopens stop when cleared.
    const railAlert = { kind: "delay", id: "go-delay-1" };
    const goStop = transitionSelectSurfaceStop(INITIAL_SURFACE_NAVIGATION_STATE, {
      stopCode: "00008",
      view: "map",
      network: "regional",
    }).state;
    const railDetour = transitionStopOpenNotice(goStop, { notice: NOTICE_OTHER_AT_STOP, railAlertCopy: railAlert });
    assert.equal(railDetour.state.stopNoticeReturn?.alertId, "go-delay-1");
    assert.deepEqual(railDetour.effects.openRailAlertCopy, railAlert);
    assert.equal(canHandleSurfaceDesktopEscape(railDetour.state), false);

    // While alert is selected, stop clears but stopNoticeReturn survives.
    const whileAlertOpen = reconcileSurfaceNavigation(railDetour.state, {
      activeView: "delays",
      selectedNetwork: "regional",
      selectedStationId: null,
      selection: railAlert,
      mapViewPreference: "geographic",
    });
    assert.equal(whileAlertOpen.stop, null);
    assert.equal(whileAlertOpen.stopNoticeReturn?.alertId, "go-delay-1");

    // When alert Back clears selection and returns to stop.view ("map"), stop reopens.
    const afterAlertBack = reconcileSurfaceNavigation(whileAlertOpen, {
      activeView: "map",
      selectedNetwork: "regional",
      selectedStationId: null,
      selection: null,
      mapViewPreference: "geographic",
    });
    assert.deepEqual(afterAlertBack.stop, goStop.stop);
    assert.equal(afterAlertBack.stopNoticeReturn, null);
    assert.equal(isSurfaceReturn(whileAlertOpen, afterAlertBack), true);
    // Selecting another stop afresh is never a return.
    const otherStop = transitionSelectSurfaceStop(afterAlertBack, { stopCode: "00009", view: "map", network: "regional" }).state;
    assert.equal(isSurfaceReturn(afterAlertBack, otherStop), false);
  });

  it("Service Notices panel header Back and Close release surface history cleanly", () => {
    const viewed = transitionViewNoticeFromList(INITIAL_SURFACE_NAVIGATION_STATE, {
      notice: NOTICE_TWO_STOPS,
      target: { kind: "stops", stopCodes: ["7897", "11321"] },
      place: NOTICE_PLACE,
      isMobile: false,
      activeView: "surface-notices",
      selectedNetwork: "ttc",
      mapViewPreference: "geographic",
    }).state;

    const headerBack = transitionNoticesPanelBack(viewed, { activeView: "surface-notices" });
    assert.deepEqual(headerBack.effects.history, { type: "consume", count: 1 });
    assert.equal(headerBack.effects.submenuBack, true);
    assert.equal(headerBack.state.historyDepth, 0);

    const headerClose = transitionNoticesPanelClose(viewed);
    assert.deepEqual(headerClose.effects.history, { type: "consume", count: 1 });
    assert.equal(headerClose.effects.closePanel, true);
    assert.equal(headerClose.state.historyDepth, 0);
  });
});

describe("unified Back and Desktop Escape priority coordinator (plan 21, H4)", () => {
  it("Browser Back arbitrates account dialog -> layers sheet -> surface -> primary", () => {
    assert.equal(
      resolveBrowserBackTarget({ accountDialogOpen: true, mapLayersSheetOpen: true, surfaceDisposition: "handle" }),
      "account-dialog",
    );
    assert.equal(
      resolveBrowserBackTarget({ accountDialogOpen: false, mapLayersSheetOpen: true, surfaceDisposition: "handle" }),
      "map-layers-sheet",
    );
    assert.equal(
      resolveBrowserBackTarget({ accountDialogOpen: false, mapLayersSheetOpen: false, surfaceDisposition: "handle" }),
      "surface",
    );
    assert.equal(
      resolveBrowserBackTarget({ accountDialogOpen: false, mapLayersSheetOpen: false, surfaceDisposition: "mark-and-fallthrough" }),
      "surface-then-primary",
    );
    assert.equal(
      resolveBrowserBackTarget({ accountDialogOpen: false, mapLayersSheetOpen: false, surfaceDisposition: "pass" }),
      "primary",
    );
  });

  it("Desktop Escape arbitrates modal -> search -> surface -> station -> selection -> subview", () => {
    const base = {
      isMobile: false,
      modalDialogOpen: false,
      isSearchActive: false,
      defaultPrevented: false,
      surfaceEscapeActive: false,
      stationOpen: false,
      selectionOpen: false,
      activeView: "status",
    };

    assert.equal(resolveDesktopEscapeTarget({ ...base, isMobile: true, stationOpen: true }), "none");
    assert.equal(resolveDesktopEscapeTarget({ ...base, modalDialogOpen: true, isSearchActive: true }), "none");
    assert.equal(resolveDesktopEscapeTarget({ ...base, isSearchActive: true, defaultPrevented: true, surfaceEscapeActive: true }), "none");
    assert.equal(resolveDesktopEscapeTarget({ ...base, isSearchActive: true, surfaceEscapeActive: true }), "search");
    assert.equal(resolveDesktopEscapeTarget({ ...base, surfaceEscapeActive: true, stationOpen: true }), "surface");
    assert.equal(resolveDesktopEscapeTarget({ ...base, stationOpen: true, selectionOpen: true }), "station");
    assert.equal(resolveDesktopEscapeTarget({ ...base, selectionOpen: true, activeView: "delays" }), "selection");
    assert.equal(resolveDesktopEscapeTarget({ ...base, activeView: "delays" }), "submenu-back");
    assert.equal(resolveDesktopEscapeTarget({ ...base, activeView: "source-status" }), "submenu-back");
    assert.equal(resolveDesktopEscapeTarget({ ...base, activeView: "alert-history" }), "submenu-back");
    assert.equal(resolveDesktopEscapeTarget({ ...base, activeView: "status" }), "none");
    assert.equal(isDesktopEscapeSubView("source-status"), true);
    assert.equal(isDesktopEscapeSubView("commutes"), false);
  });
});

describe("stop from a map card (E21, 2026-12-21)", () => {
  const MAP = { activeView: "map", selectedNetwork: "ttc" };
  const RECONCILE = { ...MAP, selectedStationId: null, selection: null, mapViewPreference: "geographic" };
  const CARD = { kind: "bus-vehicle", key: "bus:8123", coordinate: [-79.4, 43.7] };

  it("Back reopens the card, and nothing else, when no route was open", () => {
    const opened = transitionOpenStopFromMapCard(INITIAL_SURFACE_NAVIGATION_STATE, {
      stopCode: "2034", card: CARD, title: "29 Dufferin", detail: "Back to Bus 8123", ...MAP,
    });
    assert.equal(opened.state.stop?.code, "2034");
    assert.equal(opened.state.historyDepth, 1);
    assert.deepEqual(opened.effects.history, { type: "push" });
    const reconciled = reconcileSurfaceNavigation(opened.state, RECONCILE);
    const derived = deriveSurfaceNavigation(reconciled, MAP);
    assert.equal(derived.cardBackFor?.card, CARD);
    assert.equal(derived.vehicleFocus, null);

    const back = transitionSurfaceCardBack(reconciled, { fromBrowser: false, ...MAP });
    assert.equal(back.state.stop, null);
    assert.equal(back.state.cardReturn, null);
    assert.equal(back.state.route, null);
    assert.equal(back.state.historyDepth, 0);
    assert.deepEqual(back.effects.history, { type: "consume", count: 1 });
    assert.equal(back.effects.reopenMapCard, CARD);
  });

  it("keeps the shown route's focus while the stop is open, and restores the route on Back", () => {
    const routeOpen = transitionOpenRouteFromSearch(INITIAL_SURFACE_NAVIGATION_STATE, {
      route: TTC_ROUTE_29,
      selectedNetwork: "ttc",
      activeView: "search",
      searchQuery: "29",
      mapViewPreference: "geographic",
    });
    const opened = transitionOpenStopFromMapCard(routeOpen.state, {
      stopCode: "2034", card: CARD, title: "29 Dufferin", detail: "Back to Bus 8123", ...MAP,
    });
    assert.equal(opened.state.route, null);
    assert.equal(opened.state.historyDepth, 2);
    const reconciled = reconcileSurfaceNavigation(opened.state, RECONCILE);
    assert.deepEqual(deriveSurfaceNavigation(reconciled, MAP).vehicleFocus, { layer: "bus", route: "29" });

    const back = transitionSurfaceCardBack(reconciled, { fromBrowser: false, ...MAP });
    assert.equal(back.state.route?.route.route, "29");
    assert.equal(back.state.historyDepth, 1);
    assert.equal(back.effects.reopenMapCard, CARD);
    const restored = deriveSurfaceNavigation(back.state, MAP);
    assert.equal(restored.routeShownOnMap, true);
    assert.deepEqual(restored.vehicleFocus, { layer: "bus", route: "29" });
    // Search Back still waits behind the route.
    assert.deepEqual(back.state.searchReturn, { query: "29" });
  });

  it("browser Back takes the same step without consuming history", () => {
    const opened = transitionOpenStopFromMapCard(INITIAL_SURFACE_NAVIGATION_STATE, {
      stopCode: "2034", card: CARD, title: "29 Dufferin", detail: "Back to Bus 8123", ...MAP,
    });
    const reconciled = reconcileSurfaceNavigation(opened.state, RECONCILE);
    const back = transitionSurfaceBrowserBack(reconciled, MAP);
    assert.equal(back.handled, true);
    assert.equal(back.state.stop, null);
    assert.deepEqual(back.effects.history, { type: "none" });
    assert.equal(back.effects.reopenMapCard, CARD);
  });

  it("another stop drops the way back to the card", () => {
    const opened = transitionOpenStopFromMapCard(INITIAL_SURFACE_NAVIGATION_STATE, {
      stopCode: "2034", card: CARD, title: "29 Dufferin", detail: "Back to Bus 8123", ...MAP,
    });
    const other = transitionSelectSurfaceStop(opened.state, { stopCode: "4410", view: "map", network: "ttc" });
    const reconciled = reconcileSurfaceNavigation(other.state, RECONCILE);
    assert.equal(reconciled.cardReturn, null);
    assert.equal(deriveSurfaceNavigation(reconciled, MAP).cardBackFor, null);
  });
});
