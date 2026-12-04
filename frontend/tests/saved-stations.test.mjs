import assert from "node:assert/strict";
import test from "node:test";

import { filterAndSortSavedStations, regionalOutageStationIds, summarizeSavedStationStatuses } from "../src/app/saved-stations.ts";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";

function saved(id, name, lineIds, options = {}) {
  return {
    networkId: options.networkId ?? "ttc",
    station: {
      id, name, lineIds, mapX: 0, mapY: 0, interchange: lineIds.length > 1,
      hasActiveImpact: options.impact ?? false,
      accessStatus: options.outage ? "outage" : "normal",
      accessOutageCounts: { elevator: options.outage ? 1 : 0, escalator: 0 },
    },
    savedAt: options.savedAt ?? "2026-07-23T12:00:00Z",
  };
}

test("saved station filtering includes interchanges on every served line", () => {
  const stations = [
    saved("sheppard-yonge", "Sheppard-Yonge", ["line-1", "line-4"]),
    saved("union", "Union", ["line-1"]),
  ];
  assert.deepEqual(
    filterAndSortSavedStations(stations, "sheppard", "line-4", "name").map((item) => item.station.id),
    ["sheppard-yonge"],
  );
});

test("needs-attention sort prioritizes service impacts then access outages", () => {
  const stations = [
    saved("union", "Union", ["line-1"]),
    saved("kennedy", "Kennedy", ["line-2", "line-5"], { outage: true }),
    saved("finch", "Finch", ["line-1"], { impact: true }),
  ];
  assert.deepEqual(
    filterAndSortSavedStations(stations, "", "all", "attention").map((item) => item.station.id),
    ["finch", "kennedy", "union"],
  );
});

test("saved date and line sorts are deterministic", () => {
  const stations = [
    saved("kennedy", "Kennedy", ["line-2", "line-5"], { savedAt: "2026-07-20T12:00:00Z" }),
    saved("union", "Union", ["line-1"], { savedAt: "2026-07-23T12:00:00Z" }),
  ];
  assert.deepEqual(filterAndSortSavedStations(stations, "", "all", "recent").map((item) => item.station.id), ["union", "kennedy"]);
  assert.deepEqual(filterAndSortSavedStations(stations, "", "all", "oldest").map((item) => item.station.id), ["kennedy", "union"]);
  assert.deepEqual(filterAndSortSavedStations(stations, "", "all", "line").map((item) => item.station.id), ["union", "kennedy"]);
});

test("line sort keeps TTC and regional routes in authored network order", () => {
  const stations = [
    saved("pearson-airport", "Pearson Airport", ["regional-up"], { networkId: "regional" }),
    saved("allandale-waterfront", "Allandale Waterfront", ["regional-br"], { networkId: "regional" }),
    saved("union", "Union", ["line-1"]),
  ];
  assert.deepEqual(
    filterAndSortSavedStations(stations, "", "all", "line").map((item) => `${item.networkId}:${item.station.id}`),
    ["ttc:union", "regional:allandale-waterfront", "regional:pearson-airport"],
  );
});

test("saved station notice toast uses max-content width so mobile toasts remain single-line unless constrained", () => {
  const css = readAppStylesheet();
  const noticeRuleMatch = css.match(/\.saved-station-global-notice\s*\{([^}]+)\}/);
  assert.ok(noticeRuleMatch, "found .saved-station-global-notice rule");
  const block = noticeRuleMatch[1];
  assert.match(block, /width:\s*max-content;/, "toast specifies width: max-content");
  assert.match(block, /max-width:\s*calc\(100vw\s*-\s*24px\);/, "toast specifies max-width constraint");
});

test("a GO/UP outage counts its saved station as affected, not clear", () => {
  const stations = ["danforth", "oshawa"].map((id) => ({ ...saved(id, id, ["regional-le"]), networkId: "regional" }));
  const response = (fresh) => ({ fresh, groups: [{ lineId: "regional-le", stations: [{ stationId: "danforth", outages: [{ id: "m1" }] }] }] });
  const catalogs = { regional: stations.map((entry) => entry.station) };

  assert.deepEqual(summarizeSavedStationStatuses(stations, catalogs, {}, regionalOutageStationIds(response(true))), { clear: 1, affectedNow: 1 });
  // A stale read says nothing, and a TTC station is not the GO station of the same id.
  assert.equal(regionalOutageStationIds(response(false)).size, 0);
  assert.equal(regionalOutageStationIds(null).size, 0);
  const ttc = [{ ...stations[0], networkId: "ttc" }];
  assert.equal(summarizeSavedStationStatuses(ttc, {}, {}, regionalOutageStationIds(response(true))).affectedNow, 0);
});
