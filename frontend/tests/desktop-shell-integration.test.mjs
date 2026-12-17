import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";
import { readShellSource } from "./helpers/shell-source.mjs";
import { readRegionalMapSource, readTtcMapSource } from "./helpers/map-source.mjs";
import { resolveDesktopEscapeTarget } from "../src/app/back-navigation.ts";
import {
  INITIAL_NAVIGATION_STATE,
  transitionDesktopEscape,
} from "../src/app/navigation-transitions.ts";

const shellSource = readShellSource();
const navSource = readFileSync(new URL("../src/hooks/useNavigationTransitions.ts", import.meta.url), "utf8");
const regionalMapSource = readRegionalMapSource();
const ttcMapSource = readTtcMapSource();
const panZoomSource = readFileSync(new URL("../src/hooks/usePanZoom.ts", import.meta.url), "utf8");
const framingSource = readFileSync(new URL("../src/components/map-camera/useMapFraming.ts", import.meta.url), "utf8");
const globalCss = readAppStylesheet();

describe("desktop shell layout & geometry integration (Session 1)", () => {
  it("renders DesktopNavRail and desktop sidebar container when not mobile", () => {
    assert.match(shellSource, /!isMobile \? \(\s*<div className="linewatch-desktop-layout">/);
    assert.match(shellSource, /<DesktopNavRail[\s\S]*?activeDestination=\{[\s\S]*?desktopRailDestinationForView\(activeView\)[\s\S]*?\}/);
    assert.match(shellSource, /id="desktop-sidebar-container"/);
    assert.match(shellSource, /desktop-sidebar-container--docked/);
    assert.match(shellSource, /desktop-sidebar-container--overlay/);
    assert.match(shellSource, /desktop-sidebar-container--collapsed/);
    assert.match(shellSource, /className="desktop-map-workspace"/);
  });

  it("wires category counts and direct destinations into the desktop rail", () => {
    assert.match(shellSource, /activeAlertCount=\{activeAlerts\.length\}/);
    assert.match(shellSource, /delayCount=\{delays\.length\}/);
    assert.match(shellSource, /reducedSpeedZoneCount=\{reducedSpeedZoneCount\}/);
    assert.match(shellSource, /plannedClosureCount=\{plannedClosures\.length\}/);
    assert.match(shellSource, /tripChangeCount=\{regionalTripChangeCount \?\? 0\}/);
    assert.match(shellSource, /case "alerts":[\s\S]*?case "closures":[\s\S]*?navigateRoot\(dest\)/);
    assert.match(shellSource, /case "trip-changes":[\s\S]*?setSurfaceNoticeInitialContent\("trip-changes"\)[\s\S]*?navigateRoot\("surface-notices"\)/);
    assert.match(shellSource, /activeView === "surface-notices"[\s\S]*?surfaceNoticeInitialContent === "trip-changes"[\s\S]*?\? "trip-changes"/);
  });

  it("initializes activeView deterministically and syncs status on desktop mount", () => {
    assert.match(navSource, /const \[activeView, setActiveView\] = useState<ActiveView>\("map"\);/);
    assert.match(shellSource, /setActiveView\(\(curr\) => \(curr === "map" \? "status" : curr\)\);/);
  });

  it("expands desktop sidebar in-memory when station or impact is selected on map", () => {
    assert.match(shellSource, /if \(!isMobile && desktopSidebarCollapsed\) \{\s*setDesktopSidebarCollapsed\(false\);\s*\}/);
    assert.match(shellSource, /if \(desktopSidebarCollapsed\) \{\s*setDesktopSidebarCollapsed\(false\);\s*\}/);
  });

  it("toggles desktop sidebar in-memory for active session", () => {
    assert.match(shellSource, /const handleToggleDesktopSidebar = useCallback\(\(\) => \{\s*setDesktopSidebarCollapsed\(\(prev\) => !prev\);\s*\}, \[\]\);/);
  });

  it("keeps default camera fitting independent from the sidebar and uses its inset only for focused targets", () => {
    assert.doesNotMatch(panZoomSource, /readDesktopOverlayInsets|readDesktopLeftOcclusion/);
    // Both maps keep focused targets clear of the sidebar through the shared framing.
    assert.match(framingSource, /readDesktopLeftOcclusion/);
    assert.match(ttcMapSource, /useMapFraming\(/);
    assert.match(regionalMapSource, /useMapFraming\(/);
    assert.doesNotMatch(regionalMapSource, /observer\.observe\(sidebar\)/);
    assert.doesNotMatch(panZoomSource, /observer\.observe\(sidebar\)/);
  });

  it("centers selected station in unoccluded viewport area on desktop", () => {
    assert.match(
      framingSource,
      /focusX = isMobile \? logicalWidth \/ 2 : \(logicalWidth \+ insets\.left - insets\.right\) \/ 2;/,
    );
  });

  it("defines correct CSS layout classes for desktop rail, sidebar, and workspace", () => {
    assert.match(globalCss, /\.linewatch-desktop-layout\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*row;/s);
    assert.match(globalCss, /\.desktop-nav-rail\s*\{[^}]*width:\s*var\(--desktop-rail-width,\s*80px\);/s);
    assert.match(globalCss, /\.desktop-sidebar-container\s*\{[^}]*position:\s*absolute;/s);
    assert.match(globalCss, /\.desktop-sidebar-container--docked\s*\{/);
    assert.match(globalCss, /\.desktop-sidebar-container--overlay\s*\{/);
    assert.match(globalCss, /\.desktop-sidebar-container--collapsed\s*\{/);
    assert.match(globalCss, /\.desktop-map-workspace\s*\{[^}]*flex:\s*1 1 0;[^}]*position:\s*relative;/s);
  });

  it("renders an animated transit accent strip transitioning between collapsed and expanded portions with curved edges", () => {
    assert.match(shellSource, /className=\{`linewatch-transit-accent-strip desktop-sidebar-accent-strip/);
    assert.match(globalCss, /\.linewatch-transit-accent-strip\.desktop-sidebar-accent-strip\s*\{[^}]*border-top:\s*5px solid transparent/s);
    assert.match(globalCss, /\.linewatch-transit-accent-strip\.desktop-sidebar-accent-strip\s*\{[^}]*border-right:\s*1\.8px solid transparent/s);
    assert.match(globalCss, /\.linewatch-transit-accent-strip\.desktop-sidebar-accent-strip\s*\{[^}]*border-top-right-radius:\s*16px/s);
    assert.match(globalCss, /\.linewatch-transit-accent-strip\.desktop-sidebar-accent-strip\s*\{[^}]*border-bottom-right-radius:\s*1\.8px/s);
    assert.match(globalCss, /\.desktop-nav-rail\s*\{[^}]*border-top-right-radius:\s*0;/s);
    assert.match(globalCss, /\.desktop-nav-rail\[data-collapsed="true"\]\s*\{[^}]*border-top-right-radius:\s*16px;/s);
    assert.match(globalCss, /\.desktop-sidebar-container\s*\{[^}]*border-top-right-radius:\s*16px;/s);
  });

  it("hides desktop rail, sidebar, accent strip, and notices under mobile viewports to prevent layout leakage", () => {
    assert.match(
      globalCss,
      /@media\s*\([^)]*max-width:\s*767px[^)]*\)[^{]*\{[\s\S]*?\.desktop-nav-rail[\s\S]*?\.desktop-sidebar-container[\s\S]*?display:\s*none/s,
    );
    assert.match(
      globalCss,
      /@media\s*\([^)]*max-width:\s*767px[^)]*\)[^{]*\{[\s\S]*?\.desktop-sidebar-accent-strip[\s\S]*?display:\s*none/s,
    );
  });

  describe("desktop keyboard shortcuts and accessibility announcements", () => {
    it("dismisses search, surface notices, stations, selections, and subviews on Escape in priority order", () => {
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

      assert.equal(resolveDesktopEscapeTarget({ ...base, isSearchActive: true, stationOpen: true }), "search");
      assert.equal(resolveDesktopEscapeTarget({ ...base, surfaceEscapeActive: true, stationOpen: true }), "surface");
      assert.equal(resolveDesktopEscapeTarget({ ...base, stationOpen: true, selectionOpen: true }), "station");
      assert.equal(resolveDesktopEscapeTarget({ ...base, selectionOpen: true, activeView: "delays" }), "selection");
      assert.equal(resolveDesktopEscapeTarget({ ...base, activeView: "delays" }), "submenu-back");
      assert.equal(resolveDesktopEscapeTarget(base), "none");

      const closedStation = transitionDesktopEscape(
        { ...INITIAL_NAVIGATION_STATE, selectedStationId: "union" },
        { isSearchActive: false, isMobile: false },
      );
      assert.equal(closedStation.consumed, true);
      assert.equal(closedStation.nextState.selectedStationId, null);

      const clearedSelection = transitionDesktopEscape(
        { ...INITIAL_NAVIGATION_STATE, selection: { kind: "delay", id: "d-1" } },
        { isSearchActive: false, isMobile: false },
      );
      assert.equal(clearedSelection.consumed, true);
      assert.equal(clearedSelection.nextState.selection, null);

      const backedSubview = transitionDesktopEscape(
        { ...INITIAL_NAVIGATION_STATE, activeView: "delays", viewHistory: ["status"] },
        { isSearchActive: false, isMobile: false },
      );
      assert.equal(backedSubview.consumed, true);
      assert.equal(backedSubview.nextState.activeView, "status");
    });

    it("mounts dedicated ARIA live region announcing sidebar state and navigation", () => {
      const combinedSource = shellSource + navSource;
      assert.match(shellSource, /className="desktop-live-region"/);
      assert.match(shellSource, /role="status"/);
      assert.match(shellSource, /aria-live="polite"/);
      assert.match(shellSource, /aria-atomic="true"/);
      assert.match(shellSource, /announceDesktop\(desktopSidebarCollapsed \? "Sidebar collapsed" : "Sidebar expanded"\)/);
      assert.match(shellSource, /announceDesktop\("System status overview"\)/);
      assert.match(shellSource, /announceDesktop\("My Stations"\)/);
      assert.match(shellSource, /announceDesktop\("My Commutes"\)/);
      assert.match(shellSource, /Switched to GO Transit and UP Express network/);
      assert.match(shellSource, /Switched to TTC Subway and LRT network/);
      assert.match(combinedSource, /announceDesktop\("Station details opened"\)/);
      assert.match(combinedSource, /announceDesktop\("Station details closed"\)/);
    });
  });

  describe("desktop notice ownership and priority", () => {
    it("prioritizes connection notices over operating notices in desktopNotice", () => {
      const desktopNoticeStart = shellSource.indexOf("const desktopNotice: DesktopNotice | null = useMemo(");
      assert.notEqual(desktopNoticeStart, -1, "desktopNotice must be defined in LineWatchShell");

      // Wording and priority rules live in app/shell-service-notices.ts (tests/shell-service-notices.test.mjs).
      const connectionCheckIdx = shellSource.indexOf("serviceConnectionNotice(", desktopNoticeStart);
      const operatingCheckIdx = shellSource.indexOf("serviceOperatingNotice(", desktopNoticeStart);

      assert.ok(connectionCheckIdx > -1, "desktopNotice must check connection priority");
      assert.ok(operatingCheckIdx > -1, "desktopNotice must check operating priority");
      assert.ok(connectionCheckIdx < operatingCheckIdx, "Connection notice must precede operating notice");
    });

    it("renders desktop notice in status overview and collapsed map anchor", () => {
      assert.match(shellSource, /<DesktopStatusOverview[\s\S]*?notice=\{/);
      assert.match(
        shellSource,
        /<div\s+className="desktop-map-workspace"[^>]*>[\s\S]*?desktopSidebarCollapsed && desktopNotice \?\s*\(\s*<div className="desktop-collapsed-map-notice-anchor">/,
      );
      assert.match(
        globalCss,
        /\.desktop-collapsed-map-notice-anchor\s*\{[^}]*bottom:\s*20px;[^}]*left:\s*50%;/s,
      );
    });
  });
});
