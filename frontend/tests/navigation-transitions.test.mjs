import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  INITIAL_NAVIGATION_STATE,
  transitionNavigateForward,
  transitionClosePanel,
  transitionSelectImpact,
  transitionSelectImpactDetails,
  transitionImpactRevisit,
  transitionNavigateRoot,
  transitionSubmenuBack,
  transitionSelectStation,
  transitionCloseStation,
  transitionSelectStationImpact,
  transitionPreviewCommute,
  transitionStartSearch,
  transitionCloseSearch,
  transitionCrossNetworkStation,
  transitionApplyNetworkChange,
  transitionBrowserBack,
  transitionDesktopEscape,
  resolveLineDeepLink,
  parseNavigationDeepLinks,
  searchReturnDestinationAndLabel,
  isStatusSubView,
  defaultSubmenuBackFallback,
  impactReturnContext,
  mobileInspectorBackTarget,
  impactStepBackLabel,
  transitionCloseImpactToMap,
} from "../src/app/navigation-transitions.ts";

describe("mobile split view Back and Close", () => {
  const statusList = () => {
    const status = transitionNavigateRoot(INITIAL_NAVIGATION_STATE, "status").nextState;
    return transitionNavigateForward(status, "closures").nextState;
  };
  const backTarget = (state) => mobileInspectorBackTarget(impactReturnContext(state), state.mobileImpactReturnView);

  it("names the list an impact was opened from and closes to the plain map", () => {
    const opened = transitionSelectImpact(statusList(), {
      selection: { kind: "planned-closure", id: "advisory" }, targetView: "closures", isMobile: true,
    }).nextState;
    assert.deepEqual(backTarget(opened), { kind: "impact-step", label: "Back to Planned Advisories" });

    const current = transitionSelectImpact(opened, {
      selection: { kind: "suspension", id: "child" }, targetView: "alerts", isMobile: true, related: true,
    }).nextState;
    assert.deepEqual(backTarget(current), { kind: "impact-step", label: "Back to Previous Impact" });

    const closed = transitionCloseImpactToMap(current);
    assert.equal(closed.activeView, "map");
    assert.equal(closed.selection, null);
    assert.deepEqual(closed.viewHistory, []);
    assert.deepEqual(closed.impactHistory, []);
    // Back steps one impact at a time instead.
    const back = transitionSubmenuBack(current, { isMobile: true }).nextState;
    assert.deepEqual(back.selection, { kind: "planned-closure", id: "advisory" });
  });

  it("opens an active alert from Alert History in its list, and Back returns to Alert History", () => {
    const history = transitionNavigateRoot(INITIAL_NAVIGATION_STATE, "alert-history").nextState;
    const opened = transitionSelectImpactDetails(history, { kind: "reduced-speed-zone", id: "rsz-1" }, "reduced-speed-zones").nextState;
    assert.equal(opened.activeView, "reduced-speed-zones");
    assert.deepEqual(backTarget(opened), { kind: "impact-step", label: "Back to Alert History" });
    for (const isMobile of [false, true]) {
      const back = transitionSubmenuBack(opened, { isMobile }).nextState;
      assert.equal(back.activeView, "alert-history");
      assert.equal(back.selection, null);
    }
  });

  it("hides Back when it would only repeat Close", () => {
    const onMap = transitionSelectImpact(INITIAL_NAVIGATION_STATE, {
      selection: { kind: "delay", id: "a" }, targetView: "delays", isMobile: true,
    }).nextState;
    assert.equal(backTarget(onMap), null);
    const closed = transitionCloseImpactToMap(onMap);
    assert.equal(closed.activeView, "map");
    assert.equal(closed.selection, null);
    assert.deepEqual(
      mobileInspectorBackTarget(null, "my-stations"),
      { kind: "my-stations", label: "Back to My Stations" },
    );
  });

  it("hopping advisory and current impact never stacks Back steps", () => {
    const list = statusList();
    const current = transitionSelectImpactDetails(list, { kind: "suspension", id: "child" }, "alerts").nextState;
    const advisory = transitionSelectImpactDetails(current, { kind: "planned-closure", id: "advisory" }, "closures").nextState;
    const again = transitionImpactRevisit(advisory, { kind: "suspension", id: "child" });
    assert.equal(again.count, 1);
    assert.equal(again.nextState.activeView, "alerts");
    const back = transitionSubmenuBack(again.nextState, { isMobile: true }).nextState;
    assert.equal(back.activeView, "closures");
    assert.equal(back.selection, null);
  });
});

it("browser Back from View in List restores the same selected map impact", () => {
  const selection = { kind: "reduced-speed-zone", id: "zone-a" };
  const map = transitionSelectImpact(INITIAL_NAVIGATION_STATE, {
    selection, targetView: "reduced-speed-zones", isMobile: true,
  }).nextState;
  const list = transitionNavigateForward(map, "reduced-speed-zones").nextState;
  const back = transitionBrowserBack(list, { isMobile: true }).nextState;
  assert.equal(back.activeView, "map");
  assert.deepEqual(back.selection, selection);
  assert.deepEqual(back.viewHistory, map.viewHistory);
});

it("overlapping list details restore the previous alert before leaving the list", () => {
  const list = transitionNavigateForward(INITIAL_NAVIGATION_STATE, "delays").nextState;
  const a = transitionSelectImpactDetails(list, { kind: "delay", id: "a" }, "delays").nextState;
  const b = transitionSelectImpactDetails(a, { kind: "delay", id: "b" }, "delays").nextState;
  const backToA = transitionSubmenuBack(b, { isMobile: true }).nextState;
  assert.deepEqual(backToA.selection, a.selection);
  assert.equal(backToA.activeView, "delays");
  assert.equal(backToA.impactHistory.length, 1);
  const backToList = transitionBrowserBack(backToA, { isMobile: true }).nextState;
  assert.equal(backToList.activeView, "delays");
  assert.equal(backToList.selection, null);
  assert.equal(backToList.impactHistory.length, 0);
});

it("overlapping map details restore the previous alert on browser Back", () => {
  const a = transitionSelectImpact(INITIAL_NAVIGATION_STATE, {
    selection: { kind: "delay", id: "a" }, targetView: "delays", isMobile: true,
  }).nextState;
  const b = transitionSelectImpact(a, {
    selection: { kind: "planned-closure", id: "b" }, targetView: "closures", isMobile: true, related: true,
  });
  assert.equal(b.historyEffect.type, "push");
  const back = transitionBrowserBack(b.nextState, { isMobile: true }).nextState;
  assert.equal(back.activeView, "map");
  assert.deepEqual(back.selection, a.selection);
  assert.deepEqual(back.impactHistory, a.impactHistory);
});

it("picking sibling cards in a list replaces the Back step instead of stacking", () => {
  const list = transitionNavigateForward(transitionNavigateRoot(INITIAL_NAVIGATION_STATE, "status").nextState, "reduced-speed-zones").nextState;
  const pick = (state, id) => transitionSelectImpact(state, {
    selection: { kind: "reduced-speed-zone", id }, targetView: "reduced-speed-zones", isMobile: false,
  });
  const a = pick(list, "a");
  assert.equal(a.historyEffect.type, "push");
  const b = pick(a.nextState, "b");
  const c = pick(b.nextState, "c");
  assert.equal(b.historyEffect.type, "none");
  assert.equal(c.historyEffect.type, "none");
  assert.equal(c.nextState.impactHistory.length, 1);

  const cardBack = transitionSubmenuBack(c.nextState, { isMobile: false, stepOnly: true });
  assert.equal(cardBack.nextState.activeView, "reduced-speed-zones");
  assert.equal(cardBack.nextState.selection, null);
  assert.deepEqual(cardBack.historyEffect, { type: "consume", count: 1 });

  const browserBack = transitionBrowserBack(c.nextState, { isMobile: false }).nextState;
  assert.equal(browserBack.activeView, "reduced-speed-zones");
  assert.equal(browserBack.selection, null);
});

it("desktop header Back leaves a list in one press while a card is selected", () => {
  const list = transitionNavigateForward(transitionNavigateRoot(INITIAL_NAVIGATION_STATE, "status").nextState, "reduced-speed-zones").nextState;
  const selected = transitionSelectImpact(list, {
    selection: { kind: "reduced-speed-zone", id: "a" }, targetView: "reduced-speed-zones", isMobile: false,
  }).nextState;
  const back = transitionSubmenuBack(selected, { isMobile: false });
  assert.equal(back.nextState.activeView, "status");
  assert.equal(back.nextState.selection, null);
  assert.equal(back.nextState.impactHistory.length, 0);
  assert.deepEqual(back.historyEffect, { type: "consume", count: 2 });
});

it("desktop header Back still unwinds a related hop before leaving the list", () => {
  const list = transitionNavigateForward(transitionNavigateRoot(INITIAL_NAVIGATION_STATE, "status").nextState, "delays").nextState;
  const a = transitionSelectImpact(list, { selection: { kind: "delay", id: "a" }, targetView: "delays", isMobile: false }).nextState;
  const b = transitionSelectImpactDetails(a, { kind: "delay", id: "b" }, "delays").nextState;
  const backToA = transitionSubmenuBack(b, { isMobile: false });
  assert.deepEqual(backToA.nextState.selection, a.selection);
  assert.deepEqual(backToA.historyEffect, { type: "consume", count: 1 });
  const leave = transitionSubmenuBack(backToA.nextState, { isMobile: false }).nextState;
  assert.equal(leave.activeView, "status");
});

it("tapping another map marker on mobile keeps Back pointed at the list it came from", () => {
  const list = transitionNavigateForward(INITIAL_NAVIGATION_STATE, "delays").nextState;
  const a = transitionSelectImpact(list, { selection: { kind: "delay", id: "a" }, targetView: "delays", isMobile: true }).nextState;
  const b = transitionSelectImpact(a, { selection: { kind: "planned-closure", id: "b" }, targetView: "closures", isMobile: true });
  assert.equal(b.historyEffect.type, "none");
  const back = transitionBrowserBack(b.nextState, { isMobile: true }).nextState;
  assert.equal(back.activeView, "delays");
  assert.equal(back.selection, null);
});

it("tapping an impact while a map-opened station is shown reuses the station's Back step", () => {
  const station = transitionSelectStation(INITIAL_NAVIGATION_STATE, "st-clair").nextState;
  const impact = transitionSelectImpact(station, { selection: { kind: "delay", id: "a" }, targetView: "delays", isMobile: true });
  assert.equal(impact.historyEffect.type, "none");
  const fromDetails = transitionSelectStationImpact(station, { selection: { kind: "delay", id: "a" }, targetView: "delays", isMobile: true });
  assert.equal(fromDetails.historyEffect.type, "push");
});

it("hopping back to an impact already in the trail returns to it instead of stacking", () => {
  const alert = { kind: "suspension", id: "alert" };
  const advisory = { kind: "planned-closure", id: "advisory" };
  const list = transitionNavigateForward(INITIAL_NAVIGATION_STATE, "closures").nextState;
  const a = transitionSelectImpactDetails(list, alert, "alerts").nextState;
  const b = transitionSelectImpactDetails(a, advisory, "closures").nextState;
  assert.equal(transitionImpactRevisit(a, advisory), null);

  const revisit = transitionImpactRevisit(b, alert);
  assert.equal(revisit.count, 1);
  assert.deepEqual(revisit.nextState.selection, alert);
  assert.equal(revisit.nextState.activeView, "alerts");
  assert.deepEqual(revisit.nextState.impactHistory, a.impactHistory);

  const backToList = transitionSubmenuBack(revisit.nextState, { isMobile: false }).nextState;
  assert.equal(backToList.activeView, "closures");
  assert.equal(backToList.selection, null);
  assert.equal(backToList.impactHistory.length, 0);
});

it("root navigation discards alert drilldown history", () => {
  const detail = transitionSelectImpactDetails(INITIAL_NAVIGATION_STATE, { kind: "delay", id: "a" }, "delays").nextState;
  assert.equal(transitionNavigateRoot(detail, "status").nextState.impactHistory.length, 0);
  assert.equal(transitionClosePanel(detail).nextState.impactHistory.length, 0);
});

it("opening list details records a browser step even from a station context", () => {
  const station = transitionSelectStation(INITIAL_NAVIGATION_STATE, "st-clair").nextState;
  const detail = transitionSelectImpactDetails(station, { kind: "delay", id: "a" }, "delays");
  assert.equal(detail.historyEffect.type, "push");
  assert.equal(detail.nextState.activeView, "delays");
});

describe("Navigation Transition Table — Required Rows", () => {
  // Row 1: map → station → impact → back
  it("Row 1: preserves station drilldown origin when selecting an impact from station, and restores station on back", () => {
    // 1. Initial on map
    let state = INITIAL_NAVIGATION_STATE;
    assert.equal(state.activeView, "map");
    assert.equal(state.selectedStationId, null);

    // 2. Select station "st-clair"
    const stationSelect = transitionSelectStation(state, "st-clair");
    state = stationSelect.nextState;
    assert.equal(stationSelect.historyEffect.type, "push");
    assert.equal(state.selectedStationId, "st-clair");
    assert.equal(state.stationDrilldownOrigin, null);

    // 3. Select impact from station (e.g. delay) on desktop
    const impactSelectDesktop = transitionSelectStationImpact(state, {
      selection: { kind: "delay", id: "delay-st-clair" },
      targetView: "delays",
      isMobile: false,
    });
    assert.equal(impactSelectDesktop.nextState.stationDrilldownOrigin, "st-clair");
    assert.equal(impactSelectDesktop.nextState.selectedStationId, null);
    assert.deepEqual(impactSelectDesktop.nextState.selection, { kind: "delay", id: "delay-st-clair" });
    assert.equal(impactSelectDesktop.nextState.activeView, "delays");

    // 4. Submenu back from the impact view restores the originating station
    const backResult = transitionSubmenuBack(impactSelectDesktop.nextState, { isMobile: false });
    assert.equal(backResult.historyEffect.type, "consume");
    assert.equal(backResult.nextState.activeView, "map");
    assert.equal(backResult.nextState.selectedStationId, "st-clair");
    assert.equal(backResult.nextState.stationDrilldownOrigin, null);
    assert.equal(backResult.nextState.selection, null);

    // 5. Back again closes the station
    const closeStationResult = transitionCloseStation(backResult.nextState, "st-clair");
    assert.equal(closeStationResult.historyEffect.type, "consume");
    assert.equal(closeStationResult.nextState.selectedStationId, null);
  });

  // Row 1 (Mobile): map → station → impact → back
  it("Row 1 (Mobile): keeps mobile view on map drilldown and restores station on browser back", () => {
    let state = transitionSelectStation(INITIAL_NAVIGATION_STATE, "queen").nextState;
    assert.equal(state.selectedStationId, "queen");

    const impactSelectMobile = transitionSelectStationImpact(state, {
      selection: { kind: "planned-closure", id: "closure-1" },
      targetView: "closures",
      isMobile: true,
    });
    state = impactSelectMobile.nextState;
    assert.equal(state.activeView, "map");
    assert.equal(state.stationDrilldownOrigin, "queen");
    assert.equal(state.selectedStationId, null);

    const back = transitionBrowserBack(state, { isMobile: true });
    assert.equal(back.actionTaken, "clear-impact");
    assert.equal(back.nextState.activeView, "map");
    assert.equal(back.nextState.selectedStationId, "queen");
    assert.equal(back.nextState.stationDrilldownOrigin, null);
    assert.equal(back.nextState.selection, null);
  });

  // Row 2: search → station → back
  it("Row 2: records search return context, navigates to station, and supports clean return", () => {
    // 1. User is on "status" view
    let state = transitionNavigateForward(INITIAL_NAVIGATION_STATE, "status").nextState;
    assert.equal(state.activeView, "status");

    // 2. Open search with return context
    const searchCtx = {
      activeView: "status",
      selectedStationId: null,
      selectedNetwork: "ttc",
    };
    state = transitionStartSearch(state, searchCtx).nextState;
    assert.equal(state.activeView, "search");
    assert.deepEqual(state.searchReturnContext, searchCtx);

    const { destination, label } = searchReturnDestinationAndLabel(state.searchReturnContext);
    assert.equal(destination, "status");
    assert.equal(label, "Back to Status");

    // The "more" destination is Settings in the desktop rail and More on phones.
    const fromMore = { activeView: "more", selectedStationId: null, selectedNetwork: "ttc" };
    assert.equal(searchReturnDestinationAndLabel(fromMore).label, "Back to More");
    assert.equal(searchReturnDestinationAndLabel(fromMore, { desktop: true }).label, "Back to Settings");

    // Every page goes by the title its own header shows.
    const fromNotices = { activeView: "surface-notices", selectedStationId: null };
    assert.equal(searchReturnDestinationAndLabel({ ...fromNotices, selectedNetwork: "ttc" }).label, "Back to Streetcar & Bus Notices");
    assert.equal(searchReturnDestinationAndLabel({ ...fromNotices, selectedNetwork: "regional" }).label, "Back to Service Notices");
    const fromStatusPage = { activeView: "source-status", selectedStationId: null };
    assert.equal(searchReturnDestinationAndLabel({ ...fromStatusPage, selectedNetwork: "ttc" }).label, "Back to TTC Source Status");
    assert.equal(searchReturnDestinationAndLabel({ ...fromStatusPage, selectedNetwork: "regional" }).label, "Back to GO / UP Source Status");
    for (const [activeView, title] of [
      ["accessibility-outages", "Accessibility Outages"],
      ["announcements", "TTC Announcements"],
      ["analytics", "Reliability Analytics"],
      ["feedback", "Leave Feedback"],
      ["release-notes", "What's New"],
      ["privacy-acknowledgements", "Privacy & Acknowledgements"],
    ]) {
      assert.equal(searchReturnDestinationAndLabel({ activeView, selectedStationId: null, selectedNetwork: "ttc" }).label, `Back to ${title}`);
    }

    // 3. User selects station and closes search
    const closeSearch = transitionCloseSearch(state, {
      destination: "status",
      stationToRestore: "dundas",
      currentDepth: 2,
    });
    state = closeSearch.nextState;
    assert.equal(state.activeView, "status");
    assert.equal(state.selectedStationId, "dundas");
    assert.equal(state.searchReturnContext, null);

    // 4. Closing the station leaves the user on status view
    const closeStation = transitionCloseStation(state, "dundas");
    state = closeStation.nextState;
    assert.equal(state.activeView, "status");
    assert.equal(state.selectedStationId, null);
  });

  // Row 3: commute → preview → back
  it("Row 3: previews commute on map, and back restores commutes view with focused commute ID", () => {
    // 1. User opens commutes
    let state = transitionNavigateForward(INITIAL_NAVIGATION_STATE, "commutes").nextState;
    assert.equal(state.activeView, "commutes");

    // 2. User previews commute
    const mockPreview = {
      id: "commute-123",
      commuteId: "commute-123",
      name: "Work Commute",
      networkId: "ttc",
      originStationId: "finch",
      destinationStationId: "union",
      legs: [],
    };
    const previewResult = transitionPreviewCommute(state, mockPreview);
    state = previewResult.nextState;
    assert.equal(previewResult.historyEffect.type, "push");
    assert.equal(state.activeView, "map");
    assert.deepEqual(state.commutePathPreview, mockPreview);

    // 3. Submenu back restores commutes and focuses the previewed commute
    const back = transitionSubmenuBack(state, { isMobile: false });
    assert.equal(back.historyEffect.type, "consume");
    assert.equal(back.nextState.activeView, "commutes");
    assert.equal(back.nextState.commutePathPreview, null);
    assert.equal(back.nextState.commutesFocusedCommuteId, "commute-123");
  });

  // Row 4: cross-network station selection
  it("Row 4: handles cross-network station selection and applies network change cleanly", () => {
    let state = INITIAL_NAVIGATION_STATE;
    assert.equal(state.crossNetworkStationSelection, null);

    // 1. Pick a regional station from search while on TTC
    const crossNetResult = transitionCrossNetworkStation(state, {
      networkId: "regional",
      stationId: "oakville",
    });
    state = crossNetResult.nextState;
    assert.equal(crossNetResult.historyEffect.type, "push");
    assert.equal(state.activeView, "map");
    assert.deepEqual(state.crossNetworkStationSelection, {
      networkId: "regional",
      stationId: "oakville",
    });

    // 2. Network transition completes for "regional"
    const applyResult = transitionApplyNetworkChange(state, "regional");
    state = applyResult.nextState;
    assert.equal(state.selectedStationId, "oakville");
    assert.equal(state.crossNetworkStationSelection, null);
    assert.equal(state.selection, null);
    assert.equal(state.commutePathPreview, null);
  });

  // Row 5: close versus submenu back
  it("Row 5: close panel empties history and clears selection, whereas submenu back pops one entry", () => {
    // Drill into menu -> status -> delays
    let state = transitionNavigateForward(INITIAL_NAVIGATION_STATE, "status").nextState;
    state = transitionNavigateForward(state, "delays").nextState;
    assert.equal(state.activeView, "delays");
    assert.deepEqual(state.viewHistory, ["map", "status"]);

    // Case A: Submenu back goes back to "status"
    const backResult = transitionSubmenuBack(state, { isMobile: false });
    assert.equal(backResult.nextState.activeView, "status");
    assert.deepEqual(backResult.nextState.viewHistory, ["map"]);

    // Case B: Close panel completely resets to map and clears history
    const closeResult = transitionClosePanel(state, { currentDepth: 3 });
    assert.equal(closeResult.historyEffect.type, "consume");
    assert.equal(closeResult.historyEffect.count, 3);
    assert.equal(closeResult.nextState.activeView, "map");
    assert.deepEqual(closeResult.nextState.viewHistory, []);
    assert.equal(closeResult.nextState.selectedStationId, null);
  });

  // Row 6: browser Back and Escape
  it("Row 6: browser Back pops priority surfaces: dialog -> station -> commute preview -> view -> impact", () => {
    // 1. Station open -> popstate closes station
    const stationState = {
      ...INITIAL_NAVIGATION_STATE,
      selectedStationId: "bloor",
    };
    const back1 = transitionBrowserBack(stationState, { isMobile: false });
    assert.equal(back1.actionTaken, "close-station");
    assert.equal(back1.nextState.selectedStationId, null);

    // 2. Commute preview open -> popstate closes preview and restores commutes
    const previewState = {
      ...INITIAL_NAVIGATION_STATE,
      commutePathPreview: { id: "c-1", commuteId: "c-1" },
    };
    const back2 = transitionBrowserBack(previewState, { isMobile: false });
    assert.equal(back2.actionTaken, "close-commute-preview");
    assert.equal(back2.nextState.activeView, "commutes");
    assert.equal(back2.nextState.commutePathPreview, null);

    // 2b. A past alert's preview (Alert History's View) returns to Alert History, not My Commutes
    const historyPreviewState = {
      ...INITIAL_NAVIGATION_STATE,
      commutesFocusedCommuteId: "saved-1",
      commutePathPreview: { id: "alert-history-a", commuteId: "alert-history-a", returnView: "alert-history" },
    };
    const back2b = transitionBrowserBack(historyPreviewState, { isMobile: true });
    assert.equal(back2b.actionTaken, "close-commute-preview");
    assert.equal(back2b.nextState.activeView, "alert-history");
    assert.equal(back2b.nextState.commutePathPreview, null);
    assert.equal(back2b.nextState.commutesFocusedCommuteId, "saved-1");
    const submenuBack = transitionSubmenuBack({ ...historyPreviewState, activeView: "map" }, { isMobile: true });
    assert.equal(submenuBack.nextState.activeView, "alert-history");
    assert.equal(submenuBack.nextState.commutePathPreview, null);

    // 3. Subview open -> popstate navigates view back
    const subviewState = {
      ...INITIAL_NAVIGATION_STATE,
      activeView: "delays",
      viewHistory: ["status"],
    };
    const back3 = transitionBrowserBack(subviewState, { isMobile: false });
    assert.equal(back3.actionTaken, "navigate-view");
    assert.equal(back3.nextState.activeView, "status");

    // 4. Impact open on map -> popstate clears impact
    const impactState = {
      ...INITIAL_NAVIGATION_STATE,
      activeView: "map",
      selection: { kind: "delay", id: "d-1" },
    };
    const back4 = transitionBrowserBack(impactState, { isMobile: false });
    assert.equal(back4.actionTaken, "clear-impact");
    assert.equal(back4.nextState.selection, null);
  });

  it("Row 6: Desktop Escape closes search -> station -> selection -> subview in priority order", () => {
    // Priority 1: Search active
    const searchEsc = transitionDesktopEscape(INITIAL_NAVIGATION_STATE, {
      isSearchActive: true,
      isMobile: false,
    });
    assert.equal(searchEsc.consumed, true);

    // Priority 2: Station open
    const stationEsc = transitionDesktopEscape(
      { ...INITIAL_NAVIGATION_STATE, selectedStationId: "union" },
      { isSearchActive: false, isMobile: false },
    );
    assert.equal(stationEsc.consumed, true);
    assert.equal(stationEsc.nextState.selectedStationId, null);

    // Priority 3: Selection active
    const selectEsc = transitionDesktopEscape(
      { ...INITIAL_NAVIGATION_STATE, selection: { kind: "alert", id: "a-1" } },
      { isSearchActive: false, isMobile: false },
    );
    assert.equal(selectEsc.consumed, true);
    assert.equal(selectEsc.nextState.selection, null);

    // Priority 4: Subview active (e.g. closures) -> back to status
    const subviewEsc = transitionDesktopEscape(
      { ...INITIAL_NAVIGATION_STATE, activeView: "closures", viewHistory: ["status"] },
      { isSearchActive: false, isMobile: false },
    );
    assert.equal(subviewEsc.consumed, true);
    assert.equal(subviewEsc.nextState.activeView, "status");

    // Not consumed if already on root map without selections
    const rootEsc = transitionDesktopEscape(INITIAL_NAVIGATION_STATE, {
      isSearchActive: false,
      isMobile: false,
    });
    assert.equal(rootEsc.consumed, false);
  });

  // Row 7: URL parameters and deep links
  it("Row 7: parses panel, line/lineId, station, impact, and OAuth URL parameters", () => {
    // 1. Line deep link for Line 1
    const p1 = new URLSearchParams("line=1&network=ttc");
    const d1 = parseNavigationDeepLinks(p1);
    assert.equal(d1.requestedNetwork, "ttc");
    assert.deepEqual(d1.lineDeepLink, { lineId: "line-1", network: "ttc" });
    assert.equal(d1.shouldReplaceUrl, true);
    assert.equal(d1.cleanedParams.has("line"), false);

    // 2. Regional line deep link for Lakeshore West
    const p2 = new URLSearchParams("lineId=lakeshore-west");
    const d2 = parseNavigationDeepLinks(p2);
    assert.deepEqual(d2.lineDeepLink, { lineId: "regional-lw", network: "regional" });

    // 3. Station deep link
    const p3 = new URLSearchParams("station=spadina&network=ttc");
    const d3 = parseNavigationDeepLinks(p3);
    assert.deepEqual(d3.stationDeepLink, { stationId: "spadina", network: "ttc" });

    // 4. Concrete impact deep link
    const p4 = new URLSearchParams("impactKind=delay&impactId=delay-sheppard&panel=delays");
    const d4 = parseNavigationDeepLinks(p4);
    assert.deepEqual(d4.impactSelection, { kind: "delay", id: "delay-sheppard" });
    assert.equal(d4.shouldReplaceUrl, true);
    assert.equal(d4.cleanedParams.has("panel"), false);

    // 5. Panel deep link
    const p5 = new URLSearchParams("panel=commutes");
    const d5 = parseNavigationDeepLinks(p5);
    assert.equal(d5.panelView, "commutes");
    assert.equal(d5.shouldReplaceUrl, true);

    // 5b. A reconnection catch-up summary opens Alert History
    const p5b = new URLSearchParams("panel=alert-history");
    const d5b = parseNavigationDeepLinks(p5b);
    assert.equal(d5b.panelView, "alert-history");
    assert.equal(d5b.cleanedParams.has("panel"), false);

    // 6. OAuth error parameter
    const p6 = new URLSearchParams("account_error=google_oauth_failed");
    const d6 = parseNavigationDeepLinks(p6);
    assert.equal(d6.accountError?.message, "Could not complete Google sign-in. Try again.");
    assert.equal(d6.shouldReplaceUrl, true);
    assert.equal(d6.cleanedParams.has("account_error"), false);

    // 7. Google link success parameter
    const p7 = new URLSearchParams("account_linked=google");
    const d7 = parseNavigationDeepLinks(p7);
    assert.equal(d7.accountLinked, true);
    assert.equal(d7.shouldReplaceUrl, true);
    assert.equal(d7.cleanedParams.has("account_linked"), false);
  });

  it("resolves all standard line deep link aliases for TTC and Regional networks", () => {
    assert.deepEqual(resolveLineDeepLink("1"), { lineId: "line-1", network: "ttc" });
    assert.deepEqual(resolveLineDeepLink("2"), { lineId: "line-2", network: "ttc" });
    assert.deepEqual(resolveLineDeepLink("4"), { lineId: "line-4", network: "ttc" });
    assert.deepEqual(resolveLineDeepLink("5"), { lineId: "line-5", network: "ttc" });
    assert.deepEqual(resolveLineDeepLink("6"), { lineId: "line-6", network: "ttc" });
    assert.deepEqual(resolveLineDeepLink("kitchener"), { lineId: "regional-ki", network: "regional" });
    assert.deepEqual(resolveLineDeepLink("barrie"), { lineId: "regional-br", network: "regional" });
    assert.deepEqual(resolveLineDeepLink("up-express"), { lineId: "regional-up", network: "regional" });
    assert.equal(resolveLineDeepLink("invalid-line"), null);
    assert.equal(resolveLineDeepLink(null), null);
  });

  it("classifies status subviews and provides mobile-aware back fallbacks", () => {
    assert.equal(isStatusSubView("alerts"), true);
    assert.equal(isStatusSubView("delays"), true);
    assert.equal(isStatusSubView("closures"), true);
    assert.equal(isStatusSubView("reduced-speed-zones"), true);
    assert.equal(isStatusSubView("accessibility-outages"), true);
    assert.equal(isStatusSubView("more"), false);
    assert.equal(isStatusSubView("commutes"), false);

    assert.equal(defaultSubmenuBackFallback("alerts", true), "status");
    assert.equal(defaultSubmenuBackFallback("commutes", true), "map");
    // Root tabs on phones leave for the map, never for another tab.
    assert.equal(defaultSubmenuBackFallback("status", true), "map");
    assert.equal(defaultSubmenuBackFallback("more", true), "map");
    assert.equal(defaultSubmenuBackFallback("notifications", true), "more");
    assert.equal(defaultSubmenuBackFallback("alerts", false), "status");
    assert.equal(defaultSubmenuBackFallback("notifications", false), "more");
  });
});

describe("impact card Back label", () => {
  it("names the list a hop returns to, and the map only when it returns to the map", () => {
    const delays = transitionNavigateForward(transitionNavigateRoot(INITIAL_NAVIGATION_STATE, "status").nextState, "delays").nextState;
    const delay = transitionSelectImpactDetails(delays, { kind: "delay", id: "child" }, "delays").nextState;
    const advisory = transitionSelectImpactDetails(delay, { kind: "planned-closure", id: "advisory" }, "closures").nextState;
    assert.equal(impactStepBackLabel(impactReturnContext(advisory)), "Back to Delays");
    assert.equal(transitionSubmenuBack(advisory, { isMobile: false }).nextState.activeView, "delays");

    const history = transitionNavigateRoot(INITIAL_NAVIGATION_STATE, "alert-history").nextState;
    const fromHistory = transitionSelectImpactDetails(history, { kind: "delay", id: "a" }, "delays").nextState;
    assert.equal(impactStepBackLabel(impactReturnContext(fromHistory)), "Back to Alert History");
    assert.equal(impactStepBackLabel(null), "Back to Map");
  });
});
