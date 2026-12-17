import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { desktopSidebarKey, desktopSidebarPanel, statusCategoryTarget } from "../src/app/status-categories.ts";

describe("what a Status or Current Service entry opens", () => {
  it("opens a line's panel, on Possible Impacts or Service Notices for its notice pills", () => {
    assert.deepEqual(statusCategoryTarget("line-impacts", "line-1"), { kind: "line", lineId: "line-1" });
    assert.deepEqual(statusCategoryTarget("line-advisories", "regional-lw"), { kind: "line", lineId: "regional-lw", section: "possible-impacts" });
    assert.deepEqual(statusCategoryTarget("line-service-notices", "regional-lw"), { kind: "line", lineId: "regional-lw", section: "notices" });
  });

  it("opens nothing for a notice pill without a line", () => {
    assert.deepEqual(statusCategoryTarget("line-advisories"), { kind: "none" });
    assert.deepEqual(statusCategoryTarget("line-service-notices"), { kind: "none" });
  });

  it("opens an impact category, scoped to the line when one is given", () => {
    for (const view of ["alerts", "delays", "reduced-speed-zones", "closures"]) {
      assert.deepEqual(statusCategoryTarget(view, "line-2"), { kind: "impact-category", view, lineId: "line-2" });
      assert.deepEqual(statusCategoryTarget(view), { kind: "impact-category", view, lineId: undefined });
    }
  });

  it("opens Trip Changes, the notice lists and the remaining views by name", () => {
    assert.deepEqual(statusCategoryTarget("trip-changes"), { kind: "trip-changes" });
    assert.deepEqual(statusCategoryTarget("surface-notices"), { kind: "service-notices", view: "surface-notices" });
    assert.deepEqual(statusCategoryTarget("go-bus-notices"), { kind: "service-notices", view: "go-bus-notices" });
    assert.deepEqual(statusCategoryTarget("accessibility-outages"), { kind: "view", view: "accessibility-outages" });
    assert.deepEqual(statusCategoryTarget("announcements"), { kind: "view", view: "announcements" });
    assert.deepEqual(statusCategoryTarget("line-impacts"), { kind: "view", view: "line-impacts" });
  });
});

describe("the desktop sidebar's panel", () => {
  it("shows a stop or route over any view, unless a station is open", () => {
    assert.equal(desktopSidebarPanel({ surfaceOpen: true, stationOpen: false, activeView: "alerts" }), "surface");
    assert.equal(desktopSidebarPanel({ surfaceOpen: true, stationOpen: true, activeView: "alerts" }), "station");
    assert.equal(desktopSidebarPanel({ surfaceOpen: false, stationOpen: true, activeView: "search" }), "station");
  });

  it("shows Status beside the Map View, and each other view's own panel", () => {
    const panel = (activeView) => desktopSidebarPanel({ surfaceOpen: false, stationOpen: false, activeView });
    assert.equal(panel("map"), "status");
    assert.equal(panel("status"), "status");
    assert.equal(panel("search"), "search");
    assert.equal(panel("source-status"), "source-status");
    assert.equal(panel("more"), "more");
    assert.equal(panel("commutes"), "view");
    assert.equal(panel("alert-history"), "view");
  });

  it("remounts for a new station, stop or view, but not between the Map View and Status", () => {
    const key = (selectedStationId, selectedSurfaceStopCode, activeView) => desktopSidebarKey({ selectedStationId, selectedSurfaceStopCode, activeView });
    assert.equal(key("union", "1234", "alerts"), "station-union");
    assert.equal(key(null, "1234", "alerts"), "surface-stop-1234");
    assert.equal(key(null, null, "map"), key(null, null, "status"));
    assert.equal(key(null, null, "delays"), "delays");
  });
});
