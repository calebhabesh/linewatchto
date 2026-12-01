import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BOARD_TILE_SLOTS,
  boardHasNonLiveTile,
  boardHeaderBadges,
  buildRegionalBoardRows,
  buildTtcBoardRows,
  capBoardRows,
  compactClock,
  compassLetter,
  fitTileLabel,
} from "../src/app/saved-station-board.ts";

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
    assert.deepEqual(fitTileLabel("1 hr 5 min", "12:59 PM"), { value: "12:59", unit: null, showsClock: true });
    assert.deepEqual(fitTileLabel("6:04 PM", "6:04 PM"), { value: "6:04", unit: null, showsClock: true });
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
    assert.equal(boardHasNonLiveTile(rows), true);
    assert.equal(boardHasNonLiveTile(rows.map((row) => ({ ...row, tiles: [row.tiles[0], null, null] }))), false);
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
  it("names each row with its compass direction and destination", () => {
    const [row] = buildTtcBoardRows([ttc("line-1", "Northbound to Finch", 4 * MIN)], [line1], {
      stationId: "bloor-yonge", now: NOW, pinnedLineIds: [],
    });
    assert.equal(row.compass, "N");
    assert.equal(row.destination, "To Finch");
    assert.match(row.accessibleName, /Northbound to Finch/);
    assert.equal(compassLetter("Westbound"), "W");
    assert.equal(compassLetter("To Union"), null);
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
