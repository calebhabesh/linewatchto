import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import {
  partitionCatalogFeatures,
  getStationCoordinates,
  getLinkCoordinates,
  getSegmentMidpoint,
  getImpactColor,
  getImpactPriority,
  getLineStationIds,
  isLinkInStationSpan,
  projectImpactedLinks,
  projectImpactedStations,
  projectImpactBadges,
  projectCommutePreview,
  projectCommutePreviewParts,
  commutePreviewCoordinates,
} from "../src/app/geographic-overlays.ts";

const ttcCatalogUrl = new URL("../public/assets/linewatch/geographic/ttc-catalog.json", import.meta.url);
const regionalCatalogUrl = new URL("../public/assets/linewatch/geographic/regional-catalog.json", import.meta.url);

const ttcCatalog = JSON.parse(readFileSync(ttcCatalogUrl, "utf8"));
const regionalCatalog = JSON.parse(readFileSync(regionalCatalogUrl, "utf8"));

describe("geographic overlays: catalog partitioning & coordinates", () => {
  it("partitions catalog features into links and stations", () => {
    const { links, stations } = partitionCatalogFeatures(regionalCatalog);
    assert.ok(links.features.length > 0, "Expected link features");
    assert.ok(stations.features.length > 0, "Expected station features");
    assert.equal(links.type, "FeatureCollection");
    assert.equal(stations.type, "FeatureCollection");
  });

  it("retrieves verified coordinates for regional and TTC stations", () => {
    const unionCoords = getStationCoordinates(regionalCatalog, "union");
    assert.ok(unionCoords);
    assert.ok(Math.abs(unionCoords[0] - -79.38) < 0.05);
    assert.ok(Math.abs(unionCoords[1] - 43.64) < 0.05);

    const kitchenerCoords = getStationCoordinates(regionalCatalog, "kitchener");
    assert.ok(kitchenerCoords);
    assert.ok(Math.abs(kitchenerCoords[0] - -80.48) < 0.05);

    const bloorYonge = getStationCoordinates(ttcCatalog, "bloor-yonge");
    assert.ok(bloorYonge);
    assert.ok(Math.abs(bloorYonge[0] - -79.38) < 0.05);
    assert.ok(Math.abs(bloorYonge[1] - 43.67) < 0.05);

    assert.equal(getStationCoordinates(regionalCatalog, "nonexistent-station"), null);
  });

  it("retrieves link coordinates for catalog segment ID", () => {
    const coords = getLinkCoordinates(regionalCatalog, "segment-br-aurora-newmarket");
    assert.ok(coords && coords.length > 2);
    assert.ok(Array.isArray(coords[0]));
    assert.equal(getLinkCoordinates(regionalCatalog, "invalid-segment"), null);
  });
});

describe("geographic overlays: geometry math & midpoints", () => {
  it("calculates accurate midpoint of straight line", () => {
    const line = [[0, 0], [10, 0]];
    const mid = getSegmentMidpoint(line);
    assert.deepEqual(mid, [5, 0]);
  });

  it("calculates accurate midpoint along multi-point polyline", () => {
    const polyline = [
      [0, 0],
      [4, 0],
      [4, 6],
    ];
    // Total length = 4 + 6 = 10. Half distance = 5.
    // 4 units on first leg, 1 unit into second leg: [4, 1].
    const mid = getSegmentMidpoint(polyline);
    assert.equal(mid[0], 4);
    assert.equal(mid[1], 1);
  });
});

describe("geographic overlays: route resolution & station spans", () => {
  it("identifies links within a multi-station span on TTC Line 1", () => {
    const line1Stations = getLineStationIds("ttc", "line-1");
    assert.ok(line1Stations.length > 20);

    // Bloor-Yonge to Rosedale is adjacent on Line 1
    const inSpan = isLinkInStationSpan("bloor-yonge", "rosedale", "queen", "eglinton", line1Stations);
    assert.equal(inSpan, true);

    // Finch to North York Centre is outside Queen-Eglinton span
    const outOfSpan = isLinkInStationSpan("finch", "north-york-centre", "queen", "eglinton", line1Stations);
    assert.equal(outOfSpan, false);
  });

  it("resolves regional line station sequences", () => {
    const brStations = getLineStationIds("regional", "regional-br");
    assert.ok(brStations.includes("union"));
    assert.ok(brStations.includes("allandale-waterfront"));
    assert.equal(brStations[0], "union");
  });
});

describe("geographic overlays: live disruption & alert projection", () => {
  it("maintains canonical impact priority order", () => {
    assert.ok(getImpactPriority("suspension") > getImpactPriority("delay"));
    assert.ok(getImpactPriority("delay") > getImpactPriority("planned-closure"));
    assert.ok(getImpactPriority("reduced-speed-zone") > getImpactPriority("planned-closure"));
  });

  it("returns canonical impact colors matching network styling", () => {
    assert.equal(getImpactColor("suspension", "ttc"), "#ef4444");
    assert.equal(getImpactColor("suspension", "regional"), "#ef4444");
    assert.equal(getImpactColor("delay", "regional"), "#0ea5e9");
    assert.equal(getImpactColor("delay", "ttc"), "#f59e0b");
    assert.equal(getImpactColor("planned-closure"), "#3b82f6");
    assert.equal(getImpactColor("reduced-speed-zone"), "#d97706");
  });

  it("projects active segment delays onto regional catalog links", () => {
    const mockSegments = [
      {
        id: "segment-br-aurora-newmarket",
        lineId: "regional-br",
        label: "Aurora to Newmarket",
        overlay: "delay",
        impacts: [
          {
            kind: "delay",
            cardId: "delay-br-1",
            travelDirection: "forward",
            sourceAlertIds: ["alt-1"],
          },
        ],
      },
    ];

    const projected = projectImpactedLinks(regionalCatalog, mockSegments, "regional");
    assert.equal(projected.type, "FeatureCollection");
    assert.equal(projected.features.length, 1);

    const feat = projected.features[0];
    assert.equal(feat.properties.segmentId, "segment-br-aurora-newmarket");
    assert.equal(feat.properties.impactKind, "delay");
    assert.equal(feat.properties.impactColor, "#0ea5e9");
    assert.equal(feat.properties.impactCardId, "delay-br-1");
  });

  it("projects multi-station span closure onto TTC catalog links", () => {
    const mockSegments = [
      {
        id: "line-1-bloor-yonge-st-clair",
        lineId: "line-1",
        label: "Bloor-Yonge to St. Clair",
        stationAId: "bloor-yonge",
        stationBId: "st-clair",
        overlay: "suspension",
        impacts: [
          {
            kind: "suspension",
            cardId: "susp-1",
            travelDirection: "bidirectional",
            sourceAlertIds: ["alert-close"],
          },
        ],
      },
    ];

    const projected = projectImpactedLinks(ttcCatalog, mockSegments, "ttc");
    assert.ok(projected.features.length >= 3, "Should project multiple links between Bloor-Yonge and St. Clair");
    assert.ok(projected.features.every((f) => f.properties.impactKind === "suspension"));
    assert.ok(projected.features.every((f) => f.properties.impactColor === "#ef4444"));
  });

  it("projects station node impacts onto catalog stations", () => {
    const mockStationImpacts = [
      {
        stationId: "union",
        kind: "delay",
        cardId: "sta-delay-1",
        title: "Union Station Track Delay",
      },
    ];

    const projected = projectImpactedStations(regionalCatalog, mockStationImpacts, "regional");
    assert.equal(projected.features.length, 1);
    assert.equal(projected.features[0].properties.stationId, "union");
    assert.equal(projected.features[0].properties.impactKind, "delay");
    assert.equal(projected.features[0].properties.impactColor, "#0ea5e9");
  });

  it("projects disruption badges at segment midpoints", () => {
    const mockSegments = [
      {
        id: "segment-br-aurora-newmarket",
        lineId: "regional-br",
        label: "Aurora to Newmarket",
        overlay: "delay",
        impacts: [
          { kind: "delay", cardId: "d1", travelDirection: "forward", sourceAlertIds: ["1"] },
          { kind: "delay", cardId: "d2", travelDirection: "forward", sourceAlertIds: ["2"] },
        ],
      },
    ];

    const impactedLinks = projectImpactedLinks(regionalCatalog, mockSegments, "regional");
    const badges = projectImpactBadges(regionalCatalog, impactedLinks.features, [], "regional");

    assert.equal(badges.features.length, 1);
    const badge = badges.features[0];
    assert.equal(badge.properties.targetType, "segment");
    assert.equal(badge.properties.targetId, "segment-br-aurora-newmarket");
    assert.equal(badge.properties.count, 2);
    assert.equal(badge.properties.label, "D");
  });
});

describe("geographic overlays: overlap badges", () => {
  const impact = (kind, cardId) => ({ kind, cardId, travelDirection: "bidirectional", sourceAlertIds: [cardId] });
  // Downtown Line 1, Wellesley to Osgoode, in travel order.
  const loop = [
    ["college", "wellesley"], ["tmu", "college"], ["queen", "tmu"], ["king", "queen"],
    ["union", "king"], ["st-andrew", "union"], ["osgoode", "st-andrew"],
  ];
  const badgesFor = (impactsAt) => {
    const segments = loop.flatMap(([a, b], index) => {
      const impacts = impactsAt(index);
      return impacts.length > 0
        ? [{ id: `line-1-${a}-${b}`, lineId: "line-1", label: `${a} to ${b}`, stationAId: a, stationBId: b, overlay: impacts[0].kind, impacts }]
        : [];
    });
    const links = projectImpactedLinks(ttcCatalog, segments, "ttc");
    assert.equal(links.features.length, segments.length, "every stretch projects onto the catalog");
    return projectImpactBadges(ttcCatalog, links.features, [], "ttc").features
      .map((badge) => badge.properties.rawImpacts.map((item) => item.cardId).sort().join("+"))
      .sort();
  };

  it("draws one badge for a run of touching overlaps that share an alert", () => {
    const advisory = impact("planned-closure", "advisory");
    assert.deepEqual(badgesFor((index) => (index >= 1 && index <= 5
      ? [advisory, impact("reduced-speed-zone", `zone-${index}`)]
      : [])), ["advisory+zone-1+zone-2+zone-3+zone-4+zone-5"]);
  });

  it("keeps overlaps apart that only a long closure's lone stretches join", () => {
    // One closure from Wellesley to Osgoode, with a delay inside it at each end.
    const closure = impact("suspension", "closure");
    assert.deepEqual(badgesFor((index) => [
      closure,
      ...(index === 1 ? [impact("delay", "near-college")] : []),
      ...(index === 5 ? [impact("delay", "near-union")] : []),
    ]), [
      "closure",
      "closure",
      "closure",
      "closure+near-college",
      "closure+near-union",
    ]);
  });

  it("keeps touching overlaps apart when they share no alert", () => {
    assert.deepEqual(badgesFor((index) => (index === 2
      ? [impact("delay", "d1"), impact("delay", "d2")]
      : index === 3 ? [impact("delay", "d3"), impact("delay", "d4")] : [])), ["d1+d2", "d3+d4"]);
  });
});

describe("geographic overlays: commute preview & selection bounds", () => {
  it("projects commute preview links and origin/destination stations", () => {
    const preview = {
      id: "commute-1",
      commuteId: "c1",
      legId: "outbound",
      label: "Morning Commute",
      routeLabel: "Barrie Line to Union",
      stationIds: ["aurora", "newmarket"],
      segmentIds: ["segment-br-aurora-newmarket"],
    };

    const result = projectCommutePreview(regionalCatalog, preview);
    assert.equal(result.links.features.length, 1);
    assert.equal(result.stations.features.length, 2);

    assert.equal(result.stations.features[0].properties.isOrigin, true);
    assert.equal(result.stations.features[1].properties.isDestination, true);
  });

  it("returns empty feature collections when commute preview is null", () => {
    const result = projectCommutePreview(regionalCatalog, null);
    assert.equal(result.links.features.length, 0);
    assert.equal(result.stations.features.length, 0);
  });

  it("draws a TTC segment whose route id lists its stations the other way round from the catalog", () => {
    // The network map data calls it "line-1-king-union"; the catalog link is "line-1-union-king".
    const result = projectCommutePreview(ttcCatalog, {
      id: "c", commuteId: "c", legId: "outbound", label: "Work", routeLabel: "Union → Queen",
      stationIds: ["union", "king", "queen"],
      segmentIds: ["line-1-king-union", "line-1-queen-king"],
    });
    assert.deepEqual(result.links.features.map((link) => link.properties.segmentId).sort(), ["line-1-king-queen", "line-1-union-king"]);
  });
});

describe("geographic overlays: cross-network commute in Map View", () => {
  const preview = {
    id: "commute_work-outbound", commuteId: "commute_work", legId: "outbound", label: "Work",
    routeLabel: "Union → Queen", stationIds: ["union", "king", "queen"], segmentIds: ["line-1-king-union", "line-1-queen-king"],
    networkId: "ttc", legRouteLabel: "Kipling → Queen",
    parts: [
      { networkId: "regional", routeLabel: "Kipling → Union", stationIds: ["kipling", "union"], segmentIds: ["segment-mi-union-kipling"], walkOnly: false },
      { networkId: "ttc", routeLabel: "Union → Queen", stationIds: ["union", "king", "queen"], segmentIds: ["line-1-king-union", "line-1-queen-king"], walkOnly: false },
    ],
    transferWalk: { fromNetworkId: "regional", fromStationId: "union", toNetworkId: "ttc", toStationId: "union", outdoor: false },
  };
  const both = (networkId) => (networkId === "ttc" ? ttcCatalog : regionalCatalog);

  it("draws every part from its own network's catalog, with the whole route's ends and the walk", () => {
    const result = projectCommutePreviewParts(both, preview);
    assert.deepEqual([...new Set(result.links.features.map((link) => link.properties.lineId))], ["regional-mi", "line-1"]);
    assert.equal(result.links.features.length, 3);
    const ends = result.stations.features
      .filter((station) => station.properties.isOrigin || station.properties.isDestination)
      .map((station) => [station.properties.networkId, station.properties.stationId, station.properties.isOrigin ? "origin" : "destination"]);
    assert.deepEqual(ends, [["regional", "kipling", "origin"], ["ttc", "queen", "destination"]]);
    // Both Union stations are marked as the transfer, and nothing else is.
    const transfers = result.stations.features
      .filter((station) => station.properties.isTransfer)
      .map((station) => [station.properties.networkId, station.properties.stationId]);
    assert.deepEqual(transfers, [["regional", "union"], ["ttc", "union"]]);
    // Union GO to Union subway: a short line between the two stations.
    assert.equal(result.walk.features.length, 1);
    assert.deepEqual(result.walk.features[0].geometry.coordinates, [
      getStationCoordinates(regionalCatalog, "union"),
      getStationCoordinates(ttcCatalog, "union"),
    ]);
  });

  it("leaves out a part whose catalog has not loaded, and frames every part it can place", () => {
    const ttcOnly = projectCommutePreviewParts((networkId) => (networkId === "ttc" ? ttcCatalog : null), preview);
    assert.deepEqual([...new Set(ttcOnly.links.features.map((link) => link.properties.lineId))], ["line-1"]);
    assert.equal(ttcOnly.walk.features.length, 0);
    assert.equal(commutePreviewCoordinates(both, preview, ttcCatalog).length, 5);
    assert.equal(commutePreviewCoordinates((networkId) => (networkId === "ttc" ? ttcCatalog : null), preview, ttcCatalog).length, 3);
  });

  it("draws a walk-only starting part with its station, the transfer walk, and the ride part", () => {
    const walkStartPreview = {
      id: "commute_walk-outbound", commuteId: "commute_walk", legId: "outbound", label: "Kipling to Union",
      routeLabel: "Kipling → Union", stationIds: ["kipling", "union"], segmentIds: ["segment-mi-union-kipling"],
      networkId: "regional", legRouteLabel: "Kipling → Union",
      parts: [
        { networkId: "ttc", routeLabel: "Kipling · 4 min Walk to GO & UP", stationIds: ["kipling"], segmentIds: [], walkOnly: true },
        { networkId: "regional", routeLabel: "Kipling → Union", stationIds: ["kipling", "union"], segmentIds: ["segment-mi-union-kipling"], walkOnly: false },
      ],
      transferWalk: { fromNetworkId: "ttc", fromStationId: "kipling", toNetworkId: "regional", toStationId: "kipling", outdoor: false },
    };
    const result = projectCommutePreviewParts(both, walkStartPreview);
    assert.equal(result.links.features.length, 1);
    assert.equal(result.links.features[0].properties.lineId, "regional-mi");
    assert.equal(result.stations.features.length, 3);
    const ends = result.stations.features
      .filter((station) => station.properties.isOrigin || station.properties.isDestination)
      .map((station) => [station.properties.networkId, station.properties.stationId, station.properties.isOrigin ? "origin" : "destination"]);
    assert.deepEqual(ends, [["ttc", "kipling", "origin"], ["regional", "union", "destination"]]);
    assert.equal(result.walk.features.length, 1);
    assert.deepEqual(result.walk.features[0].geometry.coordinates, [
      getStationCoordinates(ttcCatalog, "kipling"),
      getStationCoordinates(regionalCatalog, "kipling"),
    ]);
  });
});
