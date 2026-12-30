import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BOARD_TILE_SLOTS,
  boardHeaderBadges,
  buildRegionalBoardRows,
  buildSurfaceBoardRows,
  buildTtcBoardRows,
  capBoardRows,
  compactClock,
  directionHeading,
  fitTileLabel,
  surfaceBayLabel,
} from "../src/app/saved-station-board.ts";
import { buildPinnedSurfaceGroups, groupSurfaceArrivals, surfaceRowPinId } from "../src/app/surface-arrivals.ts";

const NOW = Date.parse("2026-11-30T22:00:00Z");
const at = (ms) => new Date(NOW + ms).toISOString();
const MIN = 60_000;

const line1 = { id: "line-1", number: "1", name: "Yonge-University", color: "#F8C300", platformLabel: "Northbound / Southbound", wheelchairAccessible: true, hasElevator: true };
const line2 = { id: "line-2", number: "2", name: "Bloor-Danforth", color: "#00923F", platformLabel: "Eastbound / Westbound", wheelchairAccessible: true, hasElevator: true };

function ttc(lineId, direction, ms, status = "live") {
  const minutes = Math.ceil(ms / MIN);
  return { lineId, direction, minutes, predictedAt: at(ms), label: minutes <= 0 ? "Due" : `${minutes} min`, source: status === "live" ? "TTC GTFS-RT" : "TTC Scheduled Service", status };
}

function go(direction, ms, { status = "live", delay = 0, platform = "3", trip = String(ms) } = {}) {
  return {
    lineId: "regional-lw", lineNumber: "LW", lineName: "Lakeshore West", direction,
    minutes: Math.floor(ms / MIN), predictedAt: at(ms), scheduledAt: at(ms - delay * MIN), delayMinutes: delay,
    platform, tripNumber: trip, coachCount: 12, source: "Metrolinx", status,
  };
}

describe("station board tiles", () => {
  it("fits the short labels and falls back to the clock for longer ones", () => {
    assert.deepEqual(fitTileLabel("Due", "4:41 PM"), { value: "Due", unit: null, showsClock: false });
    assert.deepEqual(fitTileLabel("<1 min", "4:41 PM"), { value: "<1", unit: "min", showsClock: false });
    assert.deepEqual(fitTileLabel("1–2 min", "4:41 PM"), { value: "1–2", unit: "min", showsClock: false });
    assert.deepEqual(fitTileLabel("59 min", "5:40 PM"), { value: "59", unit: "min", showsClock: false });
    // A clock time always says AM or PM: at 3:47 AM, "5:53" alone could be evening.
    assert.deepEqual(fitTileLabel("1 hr 5 min", "12:59 PM"), { value: "12:59", unit: "PM", showsClock: true });
    assert.deepEqual(fitTileLabel("6:04 PM", "6:04 PM"), { value: "6:04", unit: "PM", showsClock: true });
    assert.deepEqual(fitTileLabel("2 hr 6 min", "Tomorrow, 5:53 AM"), { value: "5:53", unit: "AM", showsClock: true });
    assert.deepEqual(fitTileLabel("5:53 AM", null), { value: "5:53", unit: "AM", showsClock: true });
    assert.equal(compactClock("Tomorrow, 5:04 AM"), "5:04");
  });

  it("always renders three slots per direction, empty slots included", () => {
    const rows = buildTtcBoardRows([
      ttc("line-1", "Northbound to Finch", 4 * MIN),
      ttc("line-2", "Eastbound to Kennedy", 2 * MIN),
      ttc("line-2", "Eastbound to Kennedy", 9 * MIN),
    ], [line1, line2], { stationId: "bloor-yonge", now: NOW, pinnedLineIds: [] });
    for (const row of rows) assert.equal(row.tiles.length, BOARD_TILE_SLOTS);
    const finch = rows.find((row) => row.destination === "To Finch");
    assert.deepEqual(finch.tiles.map((tile) => tile === null), [false, true, true]);
  });

  it("marks a live direction with no trains instead of inventing tiles", () => {
    const rows = buildTtcBoardRows([ttc("line-1", "Northbound to Finch", 4 * MIN)], [line1], {
      stationId: "bloor-yonge", now: NOW, pinnedLineIds: [],
    });
    const empty = rows.find((row) => row.tiles.every((tile) => tile === null));
    assert.ok(empty, "an empty live direction is listed");
    assert.equal(empty.noTrains, true);
    assert.equal(empty.tiles.length, BOARD_TILE_SLOTS);
  });

  it("shows clock times for arrivals an hour or more away on both networks", () => {
    const [ttcRow] = buildTtcBoardRows([
      ttc("line-1", "Northbound to Finch", 65 * MIN),
    ], [line1], { stationId: "bloor-yonge", now: NOW, pinnedLineIds: [] });
    assert.equal(ttcRow.tiles[0].showsClock, true);
    assert.match(ttcRow.tiles[0].value, /^\d{1,2}:\d{2}$/);

    const [goRow] = buildRegionalBoardRows([go("Union Station", 90 * MIN, { status: "scheduled" })], {
      stationId: "oakville", now: NOW, pinnedLineIds: [],
    });
    assert.equal(goRow.tiles[0].showsClock, true);
    assert.match(goRow.tiles[0].value, /^\d{1,2}:\d{2}$/);
  });

  it("gives every tile its own live or scheduled mark and spoken source", () => {
    const rows = buildTtcBoardRows([
      ttc("line-1", "Northbound to Finch", 3 * MIN, "live"),
      ttc("line-1", "Northbound to Finch", 8 * MIN, "scheduled"),
    ], [line1], { stationId: "bloor-yonge", now: NOW, pinnedLineIds: [] });
    const tiles = rows.flatMap((row) => row.tiles).filter(Boolean);
    assert.deepEqual(tiles.map((tile) => tile.source), ["live", "scheduled"]);
    assert.match(tiles[0].accessibleName, /Live$/);
    assert.match(tiles[1].accessibleName, /Scheduled$/);
  });

  it("names a late GO train's timetable time, platform and source", () => {
    const [row] = buildRegionalBoardRows([go("Union Station", 7 * MIN, { delay: 6, platform: "3" })], {
      stationId: "oakville", now: NOW, pinnedLineIds: [],
    });
    const [tile] = row.tiles;
    assert.equal(tile.delayMinutes, 6);
    assert.equal(row.platform, "3");
    assert.match(tile.accessibleName, /Platform 3/);
    assert.match(tile.accessibleName, /6 min late: scheduled \d{1,2}:\d{2} [AP]M, expected \d{1,2}:\d{2} [AP]M/);
    assert.match(tile.accessibleName, /Live$/);
  });

  it("emphasises the first tile, Due in red, and a near live arrival as soon", () => {
    const [row] = buildTtcBoardRows([
      ttc("line-1", "Northbound to Finch", -5_000),
      ttc("line-1", "Northbound to Finch", 6 * MIN),
    ], [line1], { stationId: "bloor-yonge", now: NOW, pinnedLineIds: [] });
    assert.equal(row.tiles[0].first, true);
    assert.equal(row.tiles[0].due, true);
    assert.equal(row.tiles[0].value, "Due");
    assert.equal(row.tiles[1].first, false);

    const [near] = buildTtcBoardRows([ttc("line-1", "Northbound to Finch", 50_000)], [line1], {
      stationId: "bloor-yonge", now: NOW, pinnedLineIds: [],
    });
    assert.equal(near.tiles[0].soon, true);
    assert.equal(near.tiles[0].value, "<1");
  });
});

describe("station board rows", () => {
  it("heads each row with its direction, the destination under it", () => {
    const [row] = buildTtcBoardRows([ttc("line-1", "Northbound to Finch", 4 * MIN)], [line1], {
      stationId: "bloor-yonge", now: NOW, pinnedLineIds: [],
    });
    assert.equal(row.heading, "Northbound");
    assert.equal(row.destination, "To Finch");
    assert.match(row.accessibleName, /Northbound to Finch/);
    assert.equal(directionHeading("Westbound"), "Westbound");
    assert.equal(directionHeading("eastbound to Kennedy"), "Eastbound");
    assert.equal(directionHeading("To Union"), null);
  });

  it("caps a board at four rows, starred lines first, then the soonest, in board order", () => {
    const rows = ["a", "b", "c", "d", "e", "f"].map((key, index) => ({
      key, lineId: index < 2 ? "line-1" : "line-2", pinned: false, soonestMs: [9, 1, 8, 2, 3, 7][index] * MIN,
      tiles: [null, null, null],
    }));
    const uncapped = capBoardRows(rows.slice(0, 4));
    assert.equal(uncapped.hiddenCount, 0);
    assert.equal(uncapped.rows.length, 4);

    const capped = capBoardRows(rows);
    assert.equal(capped.hiddenCount, 2);
    assert.deepEqual(capped.rows.map((row) => row.key), ["b", "d", "e", "f"]);

    const starred = capBoardRows(rows.map((row) => ({ ...row, pinned: row.key === "a" || row.key === "c" })));
    assert.deepEqual(starred.rows.map((row) => row.key), ["a", "b", "c", "d"]);
  });

  it("shows at most three header badges, then a count", () => {
    assert.deepEqual(boardHeaderBadges(["line-1", "line-2"]), { shown: ["line-1", "line-2"], more: 0 });
    const union = boardHeaderBadges(["regional-lw", "regional-mi", "regional-ki", "regional-br", "regional-rh", "regional-st", "regional-le", "regional-up"]);
    assert.equal(union.shown.length, 3);
    assert.equal(union.more, 5);
  });
});

function bus(route, destination, ms, { bayPlatform = "", status = "live", delay = 0, routeName = "", mode = "bus", agency = "TTC" } = {}) {
  return {
    agency, mode, route, routeName, destination, minutes: Math.ceil(ms / MIN),
    predictedAt: at(ms), scheduledAt: at(ms - delay * MIN), bayPlatform, stopName: "", tripId: `${route}-${ms}`,
    source: status === "live" ? "TTC GTFS-RT" : "TTC GTFS", status,
  };
}

describe("station board surface connections", () => {
  it("builds one row per route and direction with three tiles, by bay", () => {
    const arrivals = [
      bus("45", "North - 45A Kipling towards Steeles", 6 * MIN, { bayPlatform: "Bay 3", routeName: "Kipling" }),
      bus("45", "North - 45A Kipling towards Steeles", 14 * MIN, { bayPlatform: "Bay 3", routeName: "Kipling", status: "scheduled" }),
      bus("46", "North - 46 Martin Grove towards Steeles", 9 * MIN, { bayPlatform: "2", routeName: "Martin Grove" }),
      bus("504", "East - 504A King towards Distillery", 3 * MIN, { bayPlatform: "Streetcar Platform", routeName: "King", mode: "streetcar" }),
    ];
    const rows = buildSurfaceBoardRows(groupSurfaceArrivals(arrivals), { networkId: "ttc", now: NOW, pinnedLineIds: [] });
    assert.deepEqual(rows.map((row) => row.route), ["504", "46", "45"]);
    const kipling = rows.find((row) => row.route === "45");
    assert.equal(kipling.badge, "45A");
    assert.equal(kipling.name, "Kipling");
    assert.equal(kipling.destination, "To Steeles");
    assert.equal(kipling.bay, "Bay 3");
    assert.equal(kipling.tiles.length, BOARD_TILE_SLOTS);
    assert.deepEqual(kipling.tiles.map((tile) => tile?.source ?? null), ["live", "scheduled", null]);
    assert.equal(rows.find((row) => row.route === "46").bay, "Bay 2");
    assert.equal(rows.find((row) => row.route === "504").bay, "Platform");
    // The station panel's meta line, bay included, sits under each route.
    assert.equal(kipling.meta, "TTC Bus · North · Bay 3");
    assert.deepEqual([kipling.metaMode, kipling.metaDirection, kipling.metaBay], ["TTC Bus", "North", "Bay 3"]);
    assert.equal(rows.find((row) => row.route === "504").meta, "TTC Streetcar · East · Platform");
    assert.match(kipling.accessibleName, /^Bus 45A Kipling, To Steeles, Bay 3$/);
  });

  it("treats a missing bay (null from the API) as unpublished rather than failing", () => {
    // The surface API sends bayPlatform: null for a route without a published bay.
    const arrivals = [{ ...bus("52", "West - 52 Lawrence West towards Westwood", 4 * MIN), bayPlatform: null }];
    const [row] = buildSurfaceBoardRows(groupSurfaceArrivals(arrivals), { networkId: "ttc", now: NOW, pinnedLineIds: [] });
    assert.equal(row.bay, null);
    assert.equal(row.meta, "TTC Bus · West · Bay Unknown");
    assert.equal(surfaceBayLabel(undefined), null);
    assert.equal(surfaceBayLabel(" 7 "), "Bay 7");
  });

  it("keeps bay order when a route is starred, and keeps a starred route with nothing listed", () => {
    const arrivals = [
      bus("46", "North - 46 Martin Grove towards Steeles", 9 * MIN, { bayPlatform: "2" }),
      bus("111", "North - 111 East Mall towards Eglinton", 5 * MIN, { bayPlatform: "7" }),
    ];
    const groups = groupSurfaceArrivals(arrivals);
    const rows = buildSurfaceBoardRows(groups, { networkId: "ttc", now: NOW, pinnedLineIds: ["surface:111"] });
    assert.deepEqual(rows.map((row) => [row.route, row.pinned]), [["46", false], ["111", true]]);

    const starred = buildPinnedSurfaceGroups(groups, arrivals, ["surface:111", "surface:900"], "ttc");
    assert.deepEqual(starred.map((group) => group.route), ["111", "900"]);
    const [, placeholder] = buildSurfaceBoardRows(starred, { networkId: "ttc", now: NOW, pinnedLineIds: ["surface:111", "surface:900"] });
    assert.equal(placeholder.noDepartures, true);
    assert.deepEqual(placeholder.tiles, [null, null, null]);
  });

  it("stars one route and direction at a time, not every branch of the route", () => {
    // Bloor-Yonge's 320 runs four signed branches; starring 320A To Steeles stars only that row.
    const arrivals = [
      bus("320", "North - 320A Yonge towards Steeles", 4 * MIN, { routeName: "Yonge" }),
      bus("320", "South - 320 Yonge towards Queens Quay", 6 * MIN, { routeName: "Yonge" }),
      bus("320", "North - 320B Yonge towards York Mills Station", 9 * MIN, { routeName: "Yonge" }),
    ];
    const groups = groupSurfaceArrivals(arrivals);
    const steeles = groups.find((group) => group.destination.includes("Steeles"));
    const rowStar = surfaceRowPinId(steeles);
    assert.equal(rowStar, "surface:320|North - 320A Yonge towards Steeles");

    const rows = buildSurfaceBoardRows(groups, { networkId: "ttc", now: NOW, pinnedLineIds: [rowStar] });
    assert.deepEqual(rows.filter((row) => row.pinned).map((row) => row.badge), ["320A"]);
    assert.equal(rows[0].badge, "320A", "the starred row comes first");
    assert.equal(rows[0].pinToggleId, rowStar);
    assert.equal(rows[0].pinLabel, "Route 320A To Steeles");
    // Two rows of one route have different star names.
    assert.equal(new Set(rows.map((row) => row.pinLabel)).size, rows.length);

    // Collapsed, only the starred row shows.
    assert.deepEqual(buildPinnedSurfaceGroups(groups, arrivals, [rowStar], "ttc").map((group) => group.destination), [steeles.destination]);
  });

  it("keeps an older route-wide star working, and its row stars toggle it off", () => {
    const arrivals = [
      bus("320", "North - 320A Yonge towards Steeles", 4 * MIN, { routeName: "Yonge" }),
      bus("320", "South - 320 Yonge towards Queens Quay", 6 * MIN, { routeName: "Yonge" }),
    ];
    const rows = buildSurfaceBoardRows(groupSurfaceArrivals(arrivals), { networkId: "ttc", now: NOW, pinnedLineIds: ["surface:320"] });
    assert.deepEqual(rows.map((row) => row.pinned), [true, true]);
    assert.deepEqual(rows.map((row) => row.pinToggleId), ["surface:320", "surface:320"]);
  });

  it("keeps a starred row in view with None Listed when nothing is listed for it now", () => {
    const arrivals = [bus("320", "North - 320A Yonge towards Steeles", 4 * MIN, { routeName: "Yonge", bayPlatform: "2" })];
    const starred = buildPinnedSurfaceGroups(groupSurfaceArrivals(arrivals), arrivals, ["surface:320|South - 320 Yonge towards Queens Quay"], "ttc");
    assert.equal(starred.length, 1);
    assert.equal(starred[0].destination, "South - 320 Yonge towards Queens Quay");
    assert.equal(starred[0].arrivals.length, 0);
  });

  it("names a late bus's timetable time and keeps its delay on the tile", () => {
    const [row] = buildSurfaceBoardRows(groupSurfaceArrivals([
      bus("31", "Guelph", 12 * MIN, { delay: 20, agency: "GO Transit", routeName: "Georgetown" }),
    ]), { networkId: "regional", now: NOW, pinnedLineIds: [] });
    const [tile] = row.tiles;
    assert.equal(tile.delayMinutes, 20);
    assert.match(tile.accessibleName, /20 min late: scheduled .+, expected .+, Live$/);
    assert.match(row.accessibleName, /^GO Bus 31 /);
  });
});
