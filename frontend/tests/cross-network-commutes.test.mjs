import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  commuteLegParts,
  commuteMatchesNetworkFilter,
  commuteNetworkIds,
  commutePartIsWalkOnly,
  commutePathPreviewFromCommute,
  commutePreviewOnNetwork,
  impactCommutes,
  normalizeSavedCommute,
} from "../src/app/commute-data.ts";
import {
  crossNetworkStationKey,
  crossNetworkStationNetwork,
  crossNetworkStations,
  draftCommuteNetworkId,
  isTransferPointPair,
  parseCrossNetworkStationKey,
  searchCrossNetworkStations,
  sharedNameNetworkCaptions,
  transferPointWalkLabel,
} from "../src/app/cross-network-draft.ts";
import { commuteRouteCaption, commuteTimingParts, crossNetworkTimingNote } from "../src/app/commute-timing.ts";
import { formatEventTypes, notificationEventOptionsForNetwork, scopeNotificationRuleToNetwork } from "../src/app/commute-notification-edit-model.ts";
import { buildStationLineGroups, lineNetworkId, networkOrder } from "../src/app/station-search.ts";

const union = {
  id: "union", name: "Union", regionalStationId: "union", regionalStationName: "Union",
  ttcStationId: "union", ttcStationName: "Union", walkSeconds: 420, outdoor: false, chosen: false,
};
const bloor = {
  id: "bloor-dundas-west", name: "Bloor GO and Dundas West", regionalStationId: "bloor", regionalStationName: "Bloor",
  ttcStationId: "dundas-west", ttcStationName: "Dundas West", walkSeconds: 420, outdoor: true, chosen: false,
};

function path(stationIds, lineId, overrides = {}) {
  return {
    status: "available",
    stationIds,
    segmentIds: stationIds.slice(1).map((to, index) => `${lineId}:${stationIds[index]}-${to}`),
    segmentHops: [],
    lineIds: [lineId],
    transferStationIds: [],
    estimatedTravelSeconds: 600,
    weightSource: lineId.startsWith("regional-") ? "regional-gtfs-timetable" : "gtfs-scheduled-median",
    summary: "",
    timing: { rideSeconds: 600, waitSeconds: 0, walkSeconds: 0, basis: lineId.startsWith("regional-") ? "timetable" : "trip-times", waitsIncluded: true },
    transfers: [],
    ...overrides,
  };
}

function impact(matchedImpacts = []) {
  return { status: "clear", severity: "clear", statusLabel: "Clear", detail: "", matchedImpacts };
}

function crossCommute(parts) {
  const goPart = { networkId: "regional", fromStationId: "milton", fromStationName: "Milton", toStationId: "union", toStationName: "Union",
    path: path(["milton", "kipling", "union"], "regional-mi"), impact: impact([{ id: "go-delay", status: "current", lineId: "regional-mi" }]) };
  const ttcPart = { networkId: "ttc", fromStationId: "union", fromStationName: "Union", toStationId: "dundas", toStationName: "Dundas",
    path: path(["union", "king", "queen", "dundas"], "line-1"), impact: impact() };
  const legParts = parts ?? [goPart, ttcPart];
  const combined = path([...legParts.flatMap((part) => part.path.stationIds)], "line-1", {
    weightSource: "cross-network",
    segmentIds: legParts.flatMap((part) => part.path.segmentIds),
    timing: { rideSeconds: 1800, waitSeconds: 180, walkSeconds: 420, basis: "trip-times", waitsIncluded: true },
  });
  const leg = {
    id: "outbound", routeLabel: "Milton -> Dundas", fromStationId: "milton", fromStationName: "Milton",
    toStationId: "dundas", toStationName: "Dundas", path: combined,
    impact: impact(legParts.flatMap((part) => part.impact.matchedImpacts)),
    parts: legParts,
    crossTransfer: { id: "union", name: "Union", fromNetworkId: "regional", fromStationId: "union", fromStationName: "Union",
      toNetworkId: "ttc", toStationId: "union", toStationName: "Union", walkSeconds: 420, outdoor: false, walkSource: "reviewed-estimate" },
  };
  return normalizeSavedCommute({
    id: "commute_x", label: "Work", networkId: "cross", originNetworkId: "regional", destinationNetworkId: "ttc",
    originStationId: "milton", originStationName: "Milton", destinationStationId: "dundas", destinationStationName: "Dundas",
    routeLabel: "Milton -> Dundas", watchReturnTrip: false, outboundLeg: leg, returnLeg: null, path: combined, impact: leg.impact,
    transferPoint: union, createdAt: "2026-11-29T00:00:00Z", updatedAt: "2026-11-29T00:00:00Z",
  });
}

describe("cross-network My Commutes", () => {
  it("keys each station by its network so shared ids never collide", () => {
    assert.equal(crossNetworkStationKey("regional", "union"), "regional:union");
    assert.deepEqual(parseCrossNetworkStationKey("ttc:union"), { networkId: "ttc", stationId: "union" });
    assert.equal(parseCrossNetworkStationKey("union"), null);
    assert.equal(parseCrossNetworkStationKey("bus:union"), null);

    const stations = crossNetworkStations({
      ttc: [{ id: "union", name: "Union", lineIds: ["line-1"] }, { id: "eglinton", name: "Eglinton", lineIds: ["line-1", "line-5"] }],
      regional: [{ id: "union", name: "Union", lineIds: ["regional-mi"] }, { id: "eglinton", name: "Eglinton", lineIds: ["regional-le"] },
        { id: "milton", name: "Milton", lineIds: ["regional-mi"] }],
    });
    assert.deepEqual(stations.map((station) => [station.id, station.name]), [
      ["ttc:union", "Union"],
      ["ttc:eglinton", "Eglinton"],
      ["regional:union", "Union"],
      ["regional:eglinton", "Eglinton"],
      ["regional:milton", "Milton"],
    ]);
    // A name both networks use gets a network caption; the rest have line badges only.
    assert.deepEqual([...sharedNameNetworkCaptions(stations)], [
      ["ttc:union", "TTC"],
      ["ttc:eglinton", "TTC"],
      ["regional:union", "GO & UP"],
      ["regional:eglinton", "GO & UP"],
    ]);
    assert.equal(sharedNameNetworkCaptions([{ id: "union", name: "Union", lineIds: ["line-1"] }]).size, 0);
  });

  it("orders a both-network station list along each line", () => {
    const stations = crossNetworkStations({
      ttc: [{ id: "union", name: "Union", lineIds: ["line-1"] }, { id: "king", name: "King", lineIds: ["line-1"] }],
      regional: [],
    });
    const lineOne = buildStationLineGroups(stations).find((group) => group.line.id === "line-1");
    assert.ok(lineOne);
    // Line order (Vaughan side first: Union, then King), not the alphabetical fallback.
    assert.deepEqual(lineOne.stations.map((station) => station.id), ["ttc:union", "ttc:king"]);
  });

  it("makes the commute network from the chosen ends, with no network choice in the editor", () => {
    const ttc = (stationId) => ({ networkId: "ttc", stationId });
    const regional = (stationId) => ({ networkId: "regional", stationId });
    assert.equal(draftCommuteNetworkId(null, null), null);
    assert.equal(draftCommuteNetworkId(regional("milton"), null), null);
    assert.equal(draftCommuteNetworkId(ttc("king"), ttc("finch")), "ttc");
    assert.equal(draftCommuteNetworkId(regional("milton"), regional("union")), "regional");
    assert.equal(draftCommuteNetworkId(regional("milton"), ttc("king")), "cross");
    assert.equal(draftCommuteNetworkId(ttc("king"), regional("milton")), "cross");
  });

  it("sections a both-network station search by network, the current map's first", () => {
    const stations = crossNetworkStations({
      ttc: [{ id: "union", name: "Union", lineIds: ["line-1"] }, { id: "king", name: "King", lineIds: ["line-1"] }],
      regional: [{ id: "union", name: "Union", lineIds: ["regional-mi"] }, { id: "unionville", name: "Unionville", lineIds: ["regional-st"] }],
    });
    const sections = (currentNetwork, limit = 10) => searchCrossNetworkStations(stations, "union", currentNetwork, limit)
      .map((group) => [group.networkId, group.results.map((result) => result.station.id)]);

    assert.deepEqual(sections("ttc"), [["ttc", ["ttc:union"]], ["regional", ["regional:union", "regional:unionville"]]]);
    assert.deepEqual(sections("regional"), [["regional", ["regional:union", "regional:unionville"]], ["ttc", ["ttc:union"]]]);
    // An equally good match on the current map wins a place over the other network's.
    assert.deepEqual(sections("ttc", 1), [["ttc", ["ttc:union"]]]);
    assert.deepEqual(sections("regional", 1), [["regional", ["regional:union"]]]);
    assert.deepEqual(searchCrossNetworkStations(stations, "zzz", "ttc", 10), []);
    assert.equal(crossNetworkStationNetwork({ id: "regional:union" }), "regional");
    assert.equal(crossNetworkStationNetwork({ id: "union" }), null);
  });

  it("keeps a single-network station search as one unsectioned list", () => {
    const stations = [{ id: "union", name: "Union", lineIds: ["line-1"] }, { id: "king", name: "King", lineIds: ["line-1"] }];
    const groups = searchCrossNetworkStations(stations, "union", "regional", 8);
    assert.deepEqual(groups.map((group) => [group.networkId, group.results.map((result) => result.station.id)]), [[null, ["union"]]]);
  });

  it("orders networks with the current map first and tells lines apart by network", () => {
    assert.deepEqual(networkOrder("ttc"), ["ttc", "regional"]);
    assert.deepEqual(networkOrder("regional"), ["regional", "ttc"]);
    assert.equal(lineNetworkId("line-1"), "ttc");
    assert.equal(lineNetworkId("regional-mi"), "regional");
  });

  it("refuses the two stations of one transfer point and labels street walks", () => {
    assert.equal(isTransferPointPair([union], { networkId: "regional", stationId: "union" }, { networkId: "ttc", stationId: "union" }), true);
    assert.equal(isTransferPointPair([union], { networkId: "regional", stationId: "milton" }, { networkId: "ttc", stationId: "union" }), false);
    assert.equal(isTransferPointPair([union], { networkId: "ttc", stationId: "union" }, { networkId: "ttc", stationId: "union" }), false);
    assert.equal(transferPointWalkLabel(union), "7 min Walk");
    assert.equal(transferPointWalkLabel(bloor), "7 min Street Walk");
  });

  it("lists a cross-network commute under both networks", () => {
    const commute = crossCommute();
    assert.deepEqual(commuteNetworkIds(commute), ["regional", "ttc"]);
    assert.equal(commuteMatchesNetworkFilter(commute, "ttc"), true);
    assert.equal(commuteMatchesNetworkFilter(commute, "regional"), true);
    assert.equal(commuteMatchesNetworkFilter(commute, "all"), true);
    const ttcOnly = normalizeSavedCommute({ ...commute, networkId: "ttc", originNetworkId: undefined, destinationNetworkId: undefined });
    assert.deepEqual(commuteNetworkIds(ttcOnly), ["ttc"]);
    assert.equal(ttcOnly.originNetworkId, "ttc");
    assert.equal(commuteMatchesNetworkFilter(ttcOnly, "regional"), false);
  });

  it("draws one network's part on that network's map", () => {
    const commute = crossCommute();
    const onTtc = commutePathPreviewFromCommute(commute, "outbound", "ttc");
    assert.equal(onTtc.networkId, "ttc");
    assert.deepEqual(onTtc.stationIds, ["union", "king", "queen", "dundas"]);
    assert.equal(onTtc.routeLabel, "Union → Dundas");
    assert.equal(onTtc.id, "commute_x-outbound");
    const onGo = commutePathPreviewFromCommute(commute, "outbound", "regional");
    assert.equal(onGo.networkId, "regional");
    assert.deepEqual(onGo.stationIds, ["milton", "kipling", "union"]);
    // With no network asked for, the first part with a ride.
    assert.equal(commutePathPreviewFromCommute(commute, "outbound").networkId, "regional");
  });

  it("carries every part so either network's map can show its own, and Map View the whole route", () => {
    const preview = commutePathPreviewFromCommute(crossCommute(), "outbound", "ttc");
    assert.deepEqual(preview.parts.map((part) => [part.networkId, part.routeLabel, part.walkOnly]), [
      ["regional", "Milton → Union", false],
      ["ttc", "Union → Dundas", false],
    ]);
    assert.equal(preview.legRouteLabel, "Milton → Dundas");
    assert.deepEqual(preview.transferWalk, { fromNetworkId: "regional", fromStationId: "union", toNetworkId: "ttc", toStationId: "union", outdoor: false, walkSeconds: 420 });

    // Switching network swaps the part drawn and keeps the same route on view.
    const onGo = commutePreviewOnNetwork(preview, "regional");
    assert.equal(onGo.id, preview.id);
    assert.equal(onGo.networkId, "regional");
    assert.equal(onGo.routeLabel, "Milton → Union");
    assert.deepEqual(onGo.stationIds, ["milton", "kipling", "union"]);
    assert.deepEqual(commutePreviewOnNetwork(onGo, "ttc").stationIds, ["union", "king", "queen", "dundas"]);
  });

  it("drops a single-network commute's preview on the other network's map", () => {
    const single = { id: "c-outbound", commuteId: "c", legId: "outbound", label: "Work", routeLabel: "King → Union",
      stationIds: ["king", "union"], segmentIds: ["line-1-king-union"], networkId: "ttc" };
    assert.equal(commutePreviewOnNetwork(single, "regional"), null);
    assert.equal(commutePreviewOnNetwork(single, "ttc"), single);
    assert.equal(commutePreviewOnNetwork(null, "ttc"), null);
  });

  it("shows a part with no ride as its station and the walk, but opens on the part with a ride", () => {
    const walk = { networkId: "ttc", fromStationId: "kipling", fromStationName: "Kipling", toStationId: "kipling", toStationName: "Kipling",
      path: path(["kipling"], "line-2", { segmentIds: [] }), impact: impact() };
    const ride = { networkId: "regional", fromStationId: "kipling", fromStationName: "Kipling", toStationId: "milton", toStationName: "Milton",
      path: path(["kipling", "dixie", "milton"], "regional-mi"), impact: impact() };
    const commute = crossCommute([walk, ride]);
    commute.outboundLeg.crossTransfer = { ...commute.outboundLeg.crossTransfer, fromNetworkId: "ttc", fromStationId: "kipling",
      toNetworkId: "regional", toStationId: "kipling", walkSeconds: 240 };
    // Asked for on the TTC map, it still opens on the GO part, where the ride is.
    const preview = commutePathPreviewFromCommute(commute, "outbound", "ttc");
    assert.equal(preview.networkId, "regional");
    const onTtc = commutePreviewOnNetwork(preview, "ttc");
    assert.deepEqual(onTtc.stationIds, ["kipling"]);
    assert.deepEqual(onTtc.segmentIds, []);
    assert.equal(onTtc.routeLabel, "Kipling · 4 min Walk to GO & UP");
    assert.equal(preview.parts[0].walkOnly, true);
    // Map View's itinerary names each part's ends (a walk-only part, its one station) and the walk.
    assert.deepEqual(preview.parts.map((part) => [part.fromStationName, part.toStationName]), [["Kipling", "Kipling"], ["Kipling", "Milton"]]);
    // Its line badges: none for the walk, the line ridden for the ride.
    assert.deepEqual(preview.parts.map((part) => part.lineIds), [[], ["regional-mi"]]);
    assert.equal(preview.transferWalk.walkSeconds, 240);

    // Ending with a street walk names the direction ("from") and outdoor walk type.
    const rideIn = { networkId: "regional", fromStationId: "milton", fromStationName: "Milton", toStationId: "bloor", toStationName: "Bloor",
      path: path(["milton", "bloor"], "regional-mi"), impact: impact() };
    const walkOut = { networkId: "ttc", fromStationId: "dundas-west", fromStationName: "Dundas West", toStationId: "dundas-west", toStationName: "Dundas West",
      path: path(["dundas-west"], "line-2", { segmentIds: [] }), impact: impact() };
    const endWalkCommute = crossCommute([rideIn, walkOut]);
    endWalkCommute.outboundLeg.crossTransfer = {
      ...endWalkCommute.outboundLeg.crossTransfer,
      fromNetworkId: "regional", fromStationId: "bloor", toNetworkId: "ttc", toStationId: "dundas-west",
      walkSeconds: 420, outdoor: true,
    };
    const endWalkPreview = commutePathPreviewFromCommute(endWalkCommute, "outbound", "ttc");
    assert.equal(endWalkPreview.networkId, "regional");
    assert.equal(commutePreviewOnNetwork(endWalkPreview, "ttc").routeLabel, "Dundas West · 7 min Street Walk from GO & UP");
    assert.equal(endWalkPreview.parts[1].walkOnly, true);
  });

  it("skips a part with no ride when drawing and says so in the parts", () => {
    const walk = { networkId: "regional", fromStationId: "union", fromStationName: "Union", toStationId: "union", toStationName: "Union",
      path: path(["union"], "regional-mi", { segmentIds: [] }), impact: impact() };
    const ride = { networkId: "ttc", fromStationId: "union", fromStationName: "Union", toStationId: "dundas", toStationName: "Dundas",
      path: path(["union", "king", "queen", "dundas"], "line-1"), impact: impact() };
    const commute = crossCommute([walk, ride]);
    assert.equal(commutePartIsWalkOnly(commuteLegParts(commute, commute.outboundLeg)[0]), true);
    assert.equal(commutePathPreviewFromCommute(commute, "outbound", "regional").networkId, "ttc");
  });

  it("links each network's alerts to the commute", () => {
    const byImpact = impactCommutes([crossCommute()]);
    assert.deepEqual(byImpact.get("go-delay"), [{ id: "commute_x", label: "Work", outsideTripTimes: false }]);
  });

  it("captions and explains a cross-network leg's time", () => {
    const commute = crossCommute();
    const leg = commute.outboundLeg;
    assert.equal(
      commuteRouteCaption("cross", leg.path, null, "Union", leg.parts.map((part) => part.path)),
      "Scheduled Route · Change at Union",
    );
    const estimate = leg.parts.map((part, index) => index === 0 ? { ...part.path, weightSource: "regional-topology-estimate" } : part.path);
    assert.equal(commuteRouteCaption("cross", leg.path, null, "Union", estimate), "Planning Estimate · Change at Union");
    assert.deepEqual(commuteTimingParts("cross", leg.path).map((part) => part.label), ["Ride", "Wait", "Walk"]);
    const note = crossNetworkTimingNote(leg.parts, leg.crossTransfer);
    assert.match(note, /^From GO and UP trains during this leg's trip times, starting when your first train leaves, then TTC trains for when you reach them/);
    assert.match(note, /Includes about 7 min to walk between stations at Union, an estimate\./);
    assert.match(crossNetworkTimingNote(leg.parts, { ...leg.crossTransfer, outdoor: true }), /to walk outside between stations/);
  });

  it("offers both networks' alert types for a cross-network commute", () => {
    const keys = notificationEventOptionsForNetwork("cross").map((option) => option.key);
    assert.ok(keys.includes("tripCancellations"));
    assert.ok(keys.includes("reducedSpeedZones"));
    const rule = scopeNotificationRuleToNetwork(crossCommute().notificationRule, "cross");
    assert.equal(rule.eventTypes.reducedSpeedZones, true);
    assert.equal(formatEventTypes(rule, "cross"), "All Events");
  });
});
