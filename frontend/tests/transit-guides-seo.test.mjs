import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  guideRouteStops,
  regionalGuideRoutes,
  regionalGuideStations,
  stationsForGuideRoute,
  transitGuideSitemapPages,
  ttcGuideRoutes,
  ttcGuideStations,
} from "../src/app/transit-guide-data.ts";

describe("crawlable transit guides", () => {
  it("generates network, line, corridor, station, and reliability sitemap entries", () => {
    const pages = transitGuideSitemapPages();
    const paths = pages.map((page) => page.path);
    assert.equal(ttcGuideRoutes.length, 5);
    assert.equal(regionalGuideRoutes.length, 8);
    assert.equal(ttcGuideStations.length, 109);
    assert.equal(regionalGuideStations.length, 72);
    assert.equal(paths.length, 204);
    assert.ok(paths.includes("/ttc/analytics"));
    assert.ok(paths.includes("/go-up/analytics"));
    assert.equal(new Set(paths).size, paths.length, "sitemap paths must be unique");
    assert.ok(paths.includes("/ttc/stations/greenwood"));
    assert.ok(paths.includes("/ttc/stations/o-connor"));
    assert.ok(paths.includes("/go-up/corridors/lakeshore-west"));
    assert.ok(paths.every((path) => !path.includes("greenwoood") && !path.includes("_")));

    for (const route of [...ttcGuideRoutes, ...regionalGuideRoutes]) {
      assert.equal(stationsForGuideRoute(route).length, route.stationIds.length);
    }
  });

  it("places a branch stop after the station it leaves the line at", () => {
    for (const route of [...ttcGuideRoutes, ...regionalGuideRoutes]) {
      const stops = guideRouteStops(route);
      assert.deepEqual(stops.map((stop) => stop.station.id).sort(), [...route.stationIds].sort());
      const branches = stops.flatMap((stop, index) => (stop.branchFrom ? [[stop.station.id, stop.branchFrom.id, stops[index - 1].station.id]] : []));
      assert.deepEqual(branches, route.id === "regional-lw" ? [["hamilton", "aldershot", "aldershot"]] : []);
    }
  });
});
