import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  buildPinnedSurfaceGroups,
  filterActiveSurfaceArrivals,
  formatSurfaceArrivalClockTime,
  formatSurfaceArrivalTileLabel,
  getSurfaceArrivalDelayMinutes,
  getSurfaceArrivalGroupBayKey,
  getSurfaceArrivals,
  groupSurfaceArrivals,
  groupSurfaceArrivalsByBay,
  isSurfaceArrivalDue,
  isSurfaceArrivalExpired,
  parseSurfaceRouteDetails,
  shouldUseDetailedSurfaceArrivalCountdown,
  SURFACE_ARRIVAL_COUNTDOWN_TICK_MS,
  surfaceArrivalLabel,
  surfaceModeHeading,
  surfaceModeSections,
  surfaceSourceSummary,
} from "../src/app/surface-arrivals.ts";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";

const row = (overrides = {}) => ({
  agency: "TTC",
  mode: "streetcar",
  route: "504",
  routeName: "King",
  destination: "Dundas West Station",
  minutes: 5,
  predictedAt: "2026-08-14T12:05:00Z",
  scheduledAt: "2026-08-14T12:04:00Z",
  bayPlatform: "Bay 7",
  stopName: "Broadview Station at Bay 7",
  tripId: "trip-1",
  source: "TTC GTFS-RT bus and streetcar trip updates",
  status: "live",
  ...overrides,
});

describe("surface station arrivals", () => {
  it("counts down, orders and expires scheduled-only departures", () => {
    const first = row({ predictedAt: null, scheduledAt: "2026-08-14T12:05:00Z", status: "scheduled", minutes: 5, tripId: "s1" });
    const second = row({ predictedAt: null, scheduledAt: "2026-08-14T12:10:00Z", status: "scheduled", minutes: 10, tripId: "s2" });
    assert.deepEqual(groupSurfaceArrivals([second, first])[0].arrivals, [first, second]);
    assert.equal(formatSurfaceArrivalTileLabel(first, { now: Date.parse("2026-08-14T12:02:00Z") }), "3 min");
    assert.deepEqual(filterActiveSurfaceArrivals([first, second], Date.parse("2026-08-14T12:08:00Z")), [second]);
  });

  it("mounts the independently refreshed section in both station map modes", () => {
    const ttc = readFileSync(new URL("../src/components/StationDetailPanel.tsx", import.meta.url), "utf8");
    const regional = readFileSync(new URL("../src/components/RegionalStationDetailPanel.tsx", import.meta.url), "utf8");
    const section = readFileSync(new URL("../src/components/SurfaceConnectionsSection.tsx", import.meta.url), "utf8");
    assert.match(ttc, /SurfaceConnectionsSection networkId="ttc"/);
    assert.match(regional, /SurfaceConnectionsSection networkId="regional"/);
    assert.match(section, /data-station-section="surface-connections"/);
    assert.match(section, /Bay and platform labels are source-published and are never inferred by proximity/);
    assert.match(section, /<Bus size=\{20\}[\s\S]*?<span[^>]*>Surface Connections<\/span>/);
    assert.match(section, /ArrivalLinePinButton/);
    assert.match(section, /getSurfaceArrivalDelayMinutes/);
    assert.match(section, /<ArrivalDelayBadge delayMinutes=\{delayMinutes\}/);
    assert.match(section, /scheduledClockTime/);
    assert.match(section, /station-arrival-line-divider/);
    assert.match(section, /data-pinned-route/);
    assert.equal(SURFACE_ARRIVAL_COUNTDOWN_TICK_MS, 3000);
    assert.match(section, /window\.setInterval\(\(\) => setTick\(Date\.now\(\)\), SURFACE_ARRIVAL_COUNTDOWN_TICK_MS\)/);
  });

  it("uses network-scoped same-origin station endpoints", async () => {
    const paths = [];
    const fetcher = async (url) => {
      paths.push(url);
      return { ok: true, json: async () => ({ arrivals: [] }) };
    };
    await getSurfaceArrivals("ttc", "broadview", { fetcher });
    await getSurfaceArrivals("regional", "bramalea", { fetcher });
    assert.deepEqual(paths, [
      "/api/stations/broadview/surface-connections",
      "/api/regional/stations/bramalea/surface-connections",
    ]);
  });

  it("preserves all station surface connections even when arrivals expire or are outside window", () => {
    const all = [
      row({ route: "504", destination: "Dundas West Station", bayPlatform: "Bay 7", tripId: "t-1" }),
      row({ route: "32", destination: "Eglinton Station", bayPlatform: "Bay 2", tripId: "t-2" }),
    ];
    const active = [
      row({ route: "504", destination: "Dundas West Station", bayPlatform: "Bay 7", tripId: "t-1" }),
    ]; // 32 has no active arrivals right now

    const groups = groupSurfaceArrivals(all, active);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].route, "504");
    assert.equal(groups[0].arrivals.length, 1);
    assert.equal(groups[1].route, "32");
    assert.equal(groups[1].arrivals.length, 0);
  });


  it("cleans redundant route numbers and prefixes, formatting condensed route name and standalone destination", () => {
    const r1 = parseSurfaceRouteDetails({
      mode: "bus",
      route: "935",
      routeName: "Jane Express",
      destination: "North - 935 Jane Express towards Pioneer Village Station",
      bayPlatform: "Bay 4",
    }, "ttc");
    assert.equal(r1.displayRouteName, "Jane Express");
    assert.equal(r1.destinationTarget, "To Pioneer Village Station");
    assert.equal(r1.direction, "North");
    assert.equal(r1.metaSubtitle, "TTC Bus · North · Bay 4");

    const r2 = parseSurfaceRouteDetails({
      mode: "bus",
      route: "27",
      routeName: "Jane South",
      destination: "North - 27 Jane South towards Mount Dennis Station",
      bayPlatform: "Bay 5",
    }, "ttc");
    assert.equal(r2.displayRouteName, "Jane South");
    assert.equal(r2.destinationTarget, "To Mount Dennis Station");
    assert.equal(r2.direction, "North");
    assert.equal(r2.metaSubtitle, "TTC Bus · North · Bay 5");

    const r3 = parseSurfaceRouteDetails({
      mode: "bus",
      route: "149",
      routeName: "Etobicoke-Bloor",
      destination: "West - 149 Etobicoke-Bloor towards Highway 407 Station",
      bayPlatform: "Bay 2",
    }, "ttc");
    assert.equal(r3.displayRouteName, "Etobicoke-Bloor");
    assert.equal(r3.destinationTarget, "To Highway 407 Station");
    assert.equal(r3.direction, "West");
    assert.equal(r3.metaSubtitle, "TTC Bus · West · Bay 2");

    const r4 = parseSurfaceRouteDetails({
      mode: "bus",
      route: "26",
      routeName: "Dupont",
      destination: "East - 26 Dupont towards St George Station",
      bayPlatform: "Bay 3",
    }, "ttc");
    assert.equal(r4.displayRouteName, "Dupont");
    assert.equal(r4.destinationTarget, "To St George Station");
    assert.equal(r4.direction, "East");
    assert.equal(r4.metaSubtitle, "TTC Bus · East · Bay 3");

    const r5 = parseSurfaceRouteDetails({
      mode: "bus",
      route: "31",
      routeName: "Georgetown",
      destination: "North - 31 Guelph",
      bayPlatform: "5",
    }, "regional");
    assert.equal(r5.displayRouteName, "Georgetown");
    assert.equal(r5.destinationTarget, "To Guelph");
    assert.equal(r5.direction, "North");
    assert.equal(r5.metaSubtitle, "GO Bus · North · Bay 5");

    const r6 = parseSurfaceRouteDetails({
      mode: "streetcar",
      route: "510",
      routeName: "Spadina",
      destination: "South - 510 Spadina towards Union Station",
      bayPlatform: "Streetcar Platform",
    }, "ttc");
    assert.equal(r6.displayRouteName, "Spadina");
    assert.equal(r6.destinationTarget, "To Union Station");
    assert.equal(r6.direction, "South");
    assert.equal(r6.metaSubtitle, "TTC Streetcar · South · Platform");
  });

  it("groups arrivals by bay in bay order", () => {
    const groups = groupSurfaceArrivals([
      row({ route: "935", bayPlatform: "Bay 4", predictedAt: "2026-08-14T12:02:00Z" }),
      row({ route: "27", bayPlatform: "Bay 5", predictedAt: "2026-08-14T12:07:00Z" }),
      row({ route: "149", bayPlatform: "Bay 2", predictedAt: "2026-08-14T12:09:00Z" }),
      row({ route: "26", bayPlatform: "Bay 3", predictedAt: "2026-08-14T12:19:00Z" }),
      row({ route: "55", bayPlatform: "Bay 2", predictedAt: "2026-08-14T12:24:00Z" }),
    ]);

    // Natural numeric bay order: Bay 2, Bay 3, Bay 4, Bay 5
    const naturalBays = groupSurfaceArrivalsByBay(groups);
    assert.equal(naturalBays.length, 4);
    assert.equal(naturalBays[0].bayKey, "Bay 2");
    assert.equal(naturalBays[0].groups.length, 2);
    assert.equal(naturalBays[1].bayKey, "Bay 3");
    assert.equal(naturalBays[2].bayKey, "Bay 4");
    assert.equal(naturalBays[3].bayKey, "Bay 5");

    // getSurfaceArrivalGroupBayKey helper normalizes numbers and unspecified platforms
    assert.equal(getSurfaceArrivalGroupBayKey({ bayPlatform: "2" }), "Bay 2");
    assert.equal(getSurfaceArrivalGroupBayKey({ bayPlatform: "Bay 2" }), "Bay 2");
    assert.equal(getSurfaceArrivalGroupBayKey({ bayPlatform: "Platform" }), "Platform");
    assert.equal(getSurfaceArrivalGroupBayKey({ bayPlatform: "" }), "unspecified");
  });

  it("lists streetcars before buses whatever their times, and leaves out a mode with no routes", () => {
    const groups = groupSurfaceArrivals([
      row({ mode: "bus", route: "121", predictedAt: "2026-08-14T12:02:00Z" }),
      row({ mode: "streetcar", route: "510", predictedAt: "2026-08-14T12:20:00Z" }),
      row({ mode: "bus", route: "114", predictedAt: "2026-08-14T12:05:00Z" }),
    ]);
    assert.deepEqual(
      surfaceModeSections(groups).map(({ mode, items }) => [mode, items.map((group) => group.route)]),
      [["streetcar", ["510"]], ["bus", ["121", "114"]]],
    );
    assert.deepEqual(surfaceModeSections(groups.filter((group) => group.mode === "bus")).map(({ mode }) => mode), ["bus"]);
    // Starred rows sit above both lists, in the same order.
    const starred = buildPinnedSurfaceGroups(groups, [], ["surface:121", "surface:510"], "ttc");
    assert.deepEqual(starred.map((group) => group.route), ["510", "121"]);

    assert.equal(surfaceModeHeading("streetcar", "ttc"), "Streetcars");
    assert.equal(surfaceModeHeading("bus", "ttc"), "Buses");
    assert.equal(surfaceModeHeading("bus", "regional"), "GO Buses");
  });

  it("keeps routes with no times after the ones with times in a bay", () => {
    const [bay] = groupSurfaceArrivalsByBay(groupSurfaceArrivals([
      row({ route: "114", predictedAt: null, scheduledAt: null, minutes: null }),
      row({ route: "320", predictedAt: "2026-08-14T12:09:00Z" }),
      row({ route: "121", predictedAt: "2026-08-14T12:15:00Z" }),
    ]));
    assert.deepEqual(bay.groups.map((group) => group.route), ["320", "121", "114"]);
  });

  it("formats whole-minute ranges and clock times like trains", () => {
    const now = Date.parse("2026-08-14T12:00:00Z");
    const soonArrival = row({ predictedAt: "2026-08-14T12:01:15Z" }); // 75 seconds away

    assert.equal(shouldUseDetailedSurfaceArrivalCountdown(soonArrival, now), true);
    assert.equal(
      formatSurfaceArrivalTileLabel(soonArrival, { detailedCountdown: true, now }),
      "1–2 min",
    );

    const scheduledSoon = row({ predictedAt: "2026-08-14T12:01:15Z", status: "scheduled" });
    assert.equal(shouldUseDetailedSurfaceArrivalCountdown(scheduledSoon, now), false);
    assert.equal(formatSurfaceArrivalTileLabel(scheduledSoon, { detailedCountdown: true, now }), "2 min");

    const laterArrival = row({ predictedAt: "2026-08-14T12:08:00Z" });
    assert.equal(shouldUseDetailedSurfaceArrivalCountdown(laterArrival, now), false);
    assert.equal(formatSurfaceArrivalTileLabel(laterArrival, { now }), "8 min");

    const clock = formatSurfaceArrivalClockTime("2026-08-14T12:05:00Z");
    assert.match(clock, /8:05\s*AM/i); // America/Toronto is UTC-4 in summer
  });

  it("removes DUE arrival cards after the bus departure threshold so tiles move forward", () => {
    const arrivalTime = Date.parse("2026-08-14T12:00:00Z");
    const arr1 = row({ tripId: "trip-1", predictedAt: "2026-08-14T12:00:00Z" });
    const arr2 = row({ tripId: "trip-2", predictedAt: "2026-08-14T12:14:00Z" });

    // At exact arrival time: Due, not expired
    assert.equal(isSurfaceArrivalDue(arr1, arrivalTime), true);
    assert.equal(isSurfaceArrivalExpired(arr1, arrivalTime), false);
    assert.equal(filterActiveSurfaceArrivals([arr1, arr2], arrivalTime).length, 2);

    // 60 seconds after arrival: Still Due (boarding), not expired
    assert.equal(isSurfaceArrivalExpired(arr1, arrivalTime + 60_000), false);
    assert.equal(filterActiveSurfaceArrivals([arr1, arr2], arrivalTime + 60_000).length, 2);

    // 95 seconds after arrival (> 90s grace threshold): Expired and pruned, advancing arr2 to front!
    assert.equal(isSurfaceArrivalExpired(arr1, arrivalTime + 95_000), true);
    const remaining = filterActiveSurfaceArrivals([arr1, arr2], arrivalTime + 95_000);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].tripId, "trip-2");
  });

  it("updates minute labels from the absolute prediction time", () => {
    assert.equal(surfaceArrivalLabel(row(), Date.parse("2026-08-14T12:01:00Z")), "4 min");
    assert.equal(surfaceArrivalLabel(row(), Date.parse("2026-08-14T12:05:00Z")), "Due");
  });

  it("shows source-backed surface delays only inside the 30-minute arrival window", () => {
    const now = Date.parse("2026-08-14T12:00:00Z");
    assert.equal(getSurfaceArrivalDelayMinutes(row({
      predictedAt: "2026-08-14T12:20:00Z",
      scheduledAt: "2026-08-14T12:14:00Z",
    }), now), 6);
    assert.equal(getSurfaceArrivalDelayMinutes(row({
      predictedAt: "2026-08-14T12:20:00Z",
      scheduledAt: "2026-08-14T12:19:00Z",
    }), now), null);
    assert.equal(getSurfaceArrivalDelayMinutes(row({
      predictedAt: "2026-08-14T13:00:00Z",
      scheduledAt: "2026-08-14T12:45:00Z",
    }), now), null);
    assert.equal(getSurfaceArrivalDelayMinutes(row({ status: "scheduled" }), now), null);
    assert.equal(getSurfaceArrivalDelayMinutes(row({ scheduledAt: null }), now), null);
    assert.equal(getSurfaceArrivalDelayMinutes(row({
      agency: "GO Transit",
      predictedAt: "2026-08-14T12:20:00Z",
      scheduledAt: "2026-08-14T12:05:00Z",
    }), now), null);
    assert.equal(getSurfaceArrivalDelayMinutes(row({
      agency: "GO Transit",
      predictedAt: "2026-08-14T12:20:00Z",
      scheduledAt: "2026-08-14T12:04:00Z",
    }), now), 16);
  });

  it("does not describe route-only placeholders as scheduled departures", () => {
    const placeholder = row({ status: "scheduled", scheduledAt: null, predictedAt: null, minutes: null });
    assert.equal(surfaceSourceSummary({
      networkId: "ttc", availability: "available", arrivals: [placeholder],
    }), "Route connections · predictions unavailable");
    assert.equal(surfaceSourceSummary({
      networkId: "ttc", availability: "available", arrivals: [row(), placeholder],
    }), "TTC live surface estimates");
  });

  it("distinguishes mixed GO Bus data from TTC live estimates", () => {
    assert.equal(surfaceSourceSummary({
      networkId: "regional",
      availability: "available",
      arrivals: [row({ agency: "GO Transit", mode: "bus" }), row({ status: "scheduled" })],
    }), "Live estimates + scheduled departures");
    assert.equal(surfaceSourceSummary({
      networkId: "ttc",
      availability: "available",
      arrivals: [row()],
    }), "TTC live surface estimates");
  });

  it("builds pinned surface groups including empty placeholders for starred routes with no arrivals", () => {
    const active = groupSurfaceArrivals([
      row({ route: "504", routeName: "King", destination: "Dundas West Station", bayPlatform: "Bay 7" }),
    ]);
    const snapshotArrivals = [
      row({ route: "504", routeName: "King", destination: "Dundas West Station", bayPlatform: "Bay 7" }),
      row({ route: "935", routeName: "Jane Express", destination: "Pioneer Village Station", bayPlatform: "Bay 4" }),
    ];

    // Case 1: Pinned active route 504 + pinned off-peak route 935 with snapshot history
    const pinned1 = buildPinnedSurfaceGroups(active, snapshotArrivals, ["surface:504", "surface:935"], "ttc");
    assert.equal(pinned1.length, 2);
    assert.equal(pinned1[0].route, "504");
    assert.equal(pinned1[0].arrivals.length, 1);
    assert.equal(pinned1[1].route, "935");
    assert.equal(pinned1[1].routeName, "Jane Express");
    assert.equal(pinned1[1].bayPlatform, "Bay 4");
    assert.equal(pinned1[1].arrivals.length, 0);

    // Case 2: Pinned route that was never observed in snapshot
    const pinned2 = buildPinnedSurfaceGroups([], [], ["surface:999"], "ttc");
    assert.equal(pinned2.length, 1);
    assert.equal(pinned2[0].route, "999");
    assert.equal(pinned2[0].routeName, "Route 999");
    assert.equal(pinned2[0].arrivals.length, 0);

    // Case 3: Rapid transit pins like "line-1" and "regional-lakeshore-west" are ignored
    const pinned3 = buildPinnedSurfaceGroups(active, snapshotArrivals, ["line-1", "regional-lakeshore-west"], "ttc");
    assert.equal(pinned3.length, 0);
  });

  it("keeps the station panel's Surface Connections separate from the My Stations board's", () => {
    const myStations = readFileSync(new URL("../src/components/MyStationsPanel.tsx", import.meta.url), "utf8");
    const section = readFileSync(new URL("../src/components/SurfaceConnectionsSection.tsx", import.meta.url), "utf8");
    const board = readFileSync(new URL("../src/components/SavedStationSurfaceConnections.tsx", import.meta.url), "utf8");
    const css = readAppStylesheet();

    assert.doesNotMatch(myStations, /SurfaceConnectionsSection/);
    assert.match(myStations, /SavedStationSurfaceConnections/);
    assert.doesNotMatch(section, /saved-station/);
    // The board's rows reuse the board's tiles, each with its own source mark.
    assert.match(board, /<SavedStationBoardTile /);
    assert.match(board, /aria-expanded=\{open\}/);
    assert.match(board, /inert=\{!open\}/);
    // Stars are the station panel's pins, so starred rows always show; opening grows only the
    // other routes in below them. Each route and direction has its own star (see saved-station-board.test.mjs).
    assert.match(board, /<SavedStationBoardStar[\s\S]*?onToggle=\{\(\) => onTogglePin\(row\.pinToggleId\)\}/);
    assert.match(board, /\{starredRows\.length > 0 \? \([\s\S]*?group="starred"[\s\S]*?<SurfaceRows rows=\{starredRows\}/);
    assert.match(board, /rows\.filter\(\(row\) => !row\.pinned\)/);
    assert.match(board, /otherSections\.map\(/);
    // The station panel does the same: its starred cards are never hidden, and the body leaves them out.
    assert.match(section, /!loading && pinnedGroups\.length > 0/);
    assert.match(section, /section\.groups\.filter\(\(group\) => !isSurfaceGroupPinned\(group, pinnedLineIds\)\)/);
    assert.match(section, /modeSections\.map\(/);
    assert.doesNotMatch(css, /\.surface-connections-starred[^{}]*\{[^}]*(?:display:\s*none|visibility|opacity|height)/);
  });
});

describe("parseSurfaceRouteDetails branch code", () => {
  const code = (route, destination) => parseSurfaceRouteDetails({ mode: "bus", route, routeName: "Name", destination, bayPlatform: "" }, "ttc").branchCode;

  it("shows the full code on the trip's sign", () => {
    assert.equal(code("52", "West - 52F Lawrence West towards Royal York"), "52F");
    assert.equal(code("29", "South - 29C Dufferin towards Exhibition (Princes' Gates)"), "29C");
    assert.equal(code("18", "18G - Union Station"), "18G");
  });

  it("stays the route when the sign has no letter, names another route, or is blank", () => {
    assert.equal(code("27", "South - 27 Jane South towards Jane Station"), "27");
    assert.equal(code("52", "West - 152 Lawrence towards Somewhere"), "52");
    assert.equal(code("52", ""), "52");
  });
});
