import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";
import { readShellSource } from "./helpers/shell-source.mjs";

const shellSource = readShellSource();
const panelSource = readFileSync(new URL("../src/components/SurfaceNoticesPanel.tsx", import.meta.url), "utf8");
const noticeBadgeSource = readFileSync(new URL("../src/components/SurfaceNoticeMapStrip.tsx", import.meta.url), "utf8");
const statusSheetSource = readFileSync(new URL("../src/components/MobileStatusSheet.tsx", import.meta.url), "utf8");
const overviewSource = readFileSync(new URL("../src/components/DesktopStatusOverview.tsx", import.meta.url), "utf8");
const stylesSource = readAppStylesheet();

describe("surface notices panel and routing source verification", () => {
  it("verifies LineWatchShell.tsx includes surface-notices view and routing", () => {
    assert.match(shellSource, /"surface-notices"/);
    assert.match(shellSource, /<SurfaceNoticesPanel/);
    assert.match(shellSource, /surfaceNoticeCount/);
  });

  it("verifies SurfaceNoticesPanel includes search input, category controls, and compact route groups", () => {
    assert.match(panelSource, /type="text"/);
    assert.match(panelSource, /Search route, stop, or notice/);
    assert.match(panelSource, /setCategory/);
    assert.match(panelSource, /groupSurfaceNoticesByRoute/);
    assert.match(panelSource, /surface-notice-route-group/);
    assert.match(panelSource, /surface-notice-stop-row/);
    assert.match(panelSource, /Routes Affected/);
  });

  it("verifies SurfaceNoticesPanel uses a dynamic Stop or Stops field heading", () => {
    assert.match(panelSource, /stopFieldHeading/);
    assert.match(panelSource, /displayStops\.length > 1 \? "Stops" : "Stop"/);
    assert.match(panelSource, /renderCompactField\(stopFieldHeading\(notice\), stopFieldLabel\(notice\)/);
    assert.match(panelSource, /`\$\{stop\.stopId\} \$\{stop\.stopName\}`/);
  });

  it("shows full notice details above metadata with a plain footnote", () => {
    assert.match(panelSource, /surface-notice-description/);
    assert.match(panelSource, /surface-notice-footnote/);
    assert.doesNotMatch(panelSource, /More Details|Less Details|line-clamp-3|expandedNoticeIds/);
    assert.ok(panelSource.indexOf('className="surface-notice-description') < panelSource.indexOf('<dl className='));
    assert.match(panelSource, /Sort notices/);
    assert.match(panelSource, /Most Recent/);
  });

  it("uses compact timestamp formatting for notice update fields and day-aware formatting for active windows", () => {
    assert.match(panelSource, /formatImpactTimestamp/);
    assert.match(panelSource, /formatNoticeWindow/);
    assert.match(panelSource, /formatNoticeStart/);
    assert.doesNotMatch(panelSource, /formatRelativeImpactTime/);
    assert.doesNotMatch(panelSource, /const formatAbsoluteTime/);
  });

  it("verifies source detail links use target='_blank' and rel='noreferrer'", () => {
    assert.match(panelSource, /target="_blank"/);
    assert.match(panelSource, /rel="noreferrer"/);
    assert.match(panelSource, /View \{regional \? "Metrolinx" : "TTC"\} details/);
  });

  it("verifies MobileStatusSheet includes surface notices entry", () => {
    assert.match(statusSheetSource, /"surface-notices"/);
    assert.match(statusSheetSource, /mobile-status-btn-surface/);
    assert.doesNotMatch(statusSheetSource, /!regional \? <button[^>]+mobile-status-btn-surface/);
  });

  it("uses network-aware regional notice labels and requests", () => {
    assert.match(panelSource, /networkId/);
    assert.match(panelSource, /REGIONAL_NOTICE_TITLES\[regionalContent\]/);
    assert.match(shellSource, /networkId=\{selectedNetwork\}/);
    assert.match(panelSource, /Metrolinx notices/);
    assert.match(panelSource, /Search line, station, or notice/);
    assert.match(panelSource, /REGIONAL_STATION_SEARCH_LINES/);
    assert.match(panelSource, /visibleCategories/);
    assert.match(panelSource, /<NoticeRouteIdentity key=\{routeId\} routeId=\{routeId\} regional=\{regional\} \/>/);
    assert.match(noticeBadgeSource, /regional-line-identity/);
    // Dots separate the routes of one row; a wrapped row's leading dot is clipped.
    assert.match(panelSource, /className="regional-notice-route"/);
    assert.match(stylesSource, /\.regional-notice-routes \{[^}]*overflow-x: clip;/);
    assert.match(stylesSource, /\.regional-notice-route \+ \.regional-notice-route::before/);
    assert.doesNotMatch(noticeBadgeSource, /regional-line-identity[^\n]+rounded border/);
    assert.match(panelSource, /Station \/ Lines Affected/);
    assert.match(panelSource, /displayRouteGroups/);
    assert.match(panelSource, /notices: \[notice\]/);
    assert.match(panelSource, /group\.routeType !== "GO Bus"/);
    assert.match(noticeBadgeSource, /goBusRouteColor\(routeId\)/);
    assert.match(panelSource, /regional \? "pt-3" : ""/);
    // The tabs split bus notices from the rest; there is no service filter on GO/UP.
    assert.doesNotMatch(panelSource, /Filter GO \/ UP notices by service/);
  });

  it("opens train, station and GO Bus notices from one Service Notices entry, Trip Changes from its own", () => {
    // A slider between the two notice lists, in Alert History's order; Trip Changes is not one of its sides.
    assert.match(panelSource, /\{ value: "notices", label: "Train & Station", Icon: TrainFront \},\s*\{ value: "bus", label: "GO Bus", Icon: Bus \},\s*\] as const/);
    assert.match(panelSource, /regional && !scopedRoute && !tripChangesShown \?/);
    assert.match(panelSource, /regionalTabCounts\[value\]/);
    for (const content of ["notices", "bus"]) {
      assert.match(stylesSource, new RegExp(`\\.regional-notices-filter\\[data-content="${content}"\\] \\.regional-notices-glider`));
    }
    assert.doesNotMatch(stylesSource, /\.regional-notices-filter\[data-content="trip-changes"\]/);
    // One entry, one combined count, wherever the notices are offered.
    for (const source of [statusSheetSource, overviewSource, shellSource]) {
      assert.doesNotMatch(source, /goBusNoticeCount/);
    }
    assert.doesNotMatch(statusSheetSource, /go-bus-notices/);
    assert.match(shellSource, /openMobileShortcut\("surface-notices", selectedNetwork === "regional" \? readServiceNoticesList\(\) : "bus"\)\}>.*Service Notices<\/button>/);
    // A side the rider picks is remembered for the next plain entry.
    assert.match(panelSource, /showRegionalContent\(value\);\s*saveServiceNoticesList\(value\);/);
    // The GO Bus preview's links still open the GO Bus side.
    assert.match(overviewSource, /const surfaceView = regional \? "go-bus-notices" : "surface-notices"/);
    assert.match(panelSource, /regional-notices-filter/);
    assert.match(panelSource, /regional-notices-glider/);
    assert.match(stylesSource, /\.regional-notices-filter/);
    assert.match(stylesSource, /\.regional-notices-glider/);
    assert.match(panelSource, /getRegionalTripChanges/);
    assert.match(panelSource, /Search train, corridor, or station/);
    assert.match(panelSource, /<RegionalTripChangesList/);
    assert.match(panelSource, /initialRegionalContent/);
    assert.match(shellSource, /openRegionalTripChanges/);
    assert.match(shellSource, /Trip Changes/);
    assert.match(statusSheetSource, /mobile-status-btn-trip-changes/);
  });

  it("titles both notice lists Service Notices, in the notices' green", () => {
    assert.match(statusSheetSource, /\{regional \? "Service Notices" : "Streetcar & Bus Notices"\}/);
    assert.doesNotMatch(statusSheetSource, /mobile-status-btn-train-station/);
    assert.match(panelSource, /REGIONAL_NOTICE_TITLES\[regionalContent\]/);
    assert.match(panelSource, /\) : regional \? \(\s*<Megaphone className="w-4 h-4 sm:w-6 sm:h-6 shrink-0 text-emerald-600 dark:text-emerald-400" \/>/);
  });

  it("styles the filter reset button as a flat button with no border outline", () => {
    assert.match(stylesSource, /\.filter-reset-button\s*\{[^}]*border:\s*none;/s);
    assert.doesNotMatch(stylesSource, /\.dark\s+\.filter-reset-button\s*\{[^}]*border-color:/s);
  });

  it("labels untagged regional notices clearly and highlights a directly opened notice", () => {
    assert.doesNotMatch(overviewSource, /Route not (?:specified|listed)/);
    assert.doesNotMatch(overviewSource, /regional \? "GO" : "TTC"/);
    assert.match(panelSource, /initialNoticeId/);
    assert.match(panelSource, /surface-notice-selection-glow/);
    assert.match(panelSource, /group\.notices\.some\(notice => notice\.id === initialNoticeId\)/);
    assert.match(stylesSource, /surface-notice-selection-glow[\s\S]*station-impact-card-highlight-pulse/);
  });
});
