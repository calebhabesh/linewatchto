import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GEOGRAPHIC_IMPACT_BADGE_MIN_HIT_DIAMETER_PX,
  impactBadgeAtPoint,
  impactTargetPress,
  resolveGeographicMapPress,
  stationAtPoint,
  surfaceRoutesFromFeatures,
} from "../src/components/geographic-map-press.ts";
import { STREETCAR_VEHICLE_LAYER } from "../src/components/geographic-streetcar-vehicles.ts";
import { BUS_VEHICLE_LAYER } from "../src/components/geographic-bus-vehicles.ts";
import { GO_BUS_VEHICLE_LAYER } from "../src/components/geographic-go-bus-vehicles.ts";
import { STATION_PLAN_BAY_LAYER } from "../src/components/geographic-station-plan-layers.ts";
import { STREETCAR_HIT_LAYER, STREETCAR_STOP_LAYER } from "../src/components/geographic-streetcar-layers.ts";
import { BUS_HIT_LAYER, BUS_STOP_LAYER } from "../src/components/geographic-bus-layers.ts";
import { GO_BUS_HIT_LAYER } from "../src/components/geographic-go-bus-layers.ts";
import { NIGHT_PRESS_LAYERS } from "../src/components/geographic-night-layers.ts";
import { createFakeMap } from "./helpers/fake-maplibre-map.mjs";

const AT = { x: 100, y: 100 };
const NO_BADGES = { impactBadges: { features: [] } };
const press = (features, { overlays = NO_BADGES, canSelectSurfaceStop = true, zoom } = {}) => resolveGeographicMapPress(
  createFakeMap({ features, zoom }).map,
  AT,
  [AT.x, AT.y],
  overlays,
  { canSelectSurfaceStop },
);
const badgeFeature = (targetId, { at = AT, kinds = 1, chooserOpen = false, rawImpacts, label = "Line 1" } = {}) => ({
  type: "Feature",
  id: targetId,
  geometry: { type: "Point", coordinates: [at.x, at.y] },
  properties: {
    targetType: "segment",
    targetId,
    impactKind: "delay",
    cardId: `${targetId}-card`,
    kindCounts: Array.from({ length: kinds }, (_, index) => ({ kind: index ? "suspension" : "delay", count: 1 })),
    chooserOpen,
    rawImpacts,
    label,
  },
});
const station = (stationId, extra = {}) => ({ layer: "transit-stations-hit", at: AT, properties: { stationId }, ...extra });

describe("Map View press resolution", () => {
  it("lets a drawn overlap badge take the press over the station under it", () => {
    const features = [
      { layer: "transit-impact-badges", at: AT, properties: { targetType: "segment", targetId: "seg-1" } },
      station("union"),
    ];
    assert.deepEqual(press(features), { kind: "impact-badge", targetType: "segment", targetId: "seg-1", coordinate: [100, 100] });
  });

  it("ignores the badge hidden behind its open chooser, so the station under it takes the press", () => {
    const features = [
      { layer: "transit-impact-badges", at: AT, properties: { targetType: "segment", targetId: "seg-1", chooserOpen: true } },
      station("union"),
    ];
    assert.deepEqual(press(features), { kind: "station", stationId: "union" });
  });

  it("gives a single-circle badge a 44 px target and a wider one its full-size pill, however small they draw", () => {
    const radius = GEOGRAPHIC_IMPACT_BADGE_MIN_HIT_DIAMETER_PX / 2;
    const map = createFakeMap().map;
    const near = { impactBadges: { features: [badgeFeature("near", { at: { x: AT.x + radius - 1, y: AT.y } })] } };
    const far = { impactBadges: { features: [badgeFeature("far", { at: { x: AT.x + radius + 1, y: AT.y } })] } };
    // Two kinds make a 64 x 34 px pill.
    const wide = (x, y) => ({ impactBadges: { features: [badgeFeature("wide", { at: { x: AT.x + x, y: AT.y + y }, kinds: 2 })] } });
    const hidden = { impactBadges: { features: [badgeFeature("hidden", { at: { x: AT.x + 4, y: AT.y }, chooserOpen: true })] } };
    assert.equal(impactBadgeAtPoint(map, AT, near)?.targetId, "near");
    assert.equal(impactBadgeAtPoint(map, AT, far), null);
    assert.equal(impactBadgeAtPoint(map, AT, wide(31, 0))?.targetId, "wide");
    assert.equal(impactBadgeAtPoint(map, AT, wide(33, 0)), null);
    assert.equal(impactBadgeAtPoint(map, AT, wide(0, 16))?.targetId, "wide");
    assert.equal(impactBadgeAtPoint(map, AT, wide(0, 18)), null);
    assert.equal(impactBadgeAtPoint(map, AT, hidden), null);
  });

  it("leaves a press on a station alert ring to the alert, and takes a station's from the line alert under it", () => {
    const ring = { layer: "transit-station-impacts", at: AT, properties: { stationId: "union" } };
    assert.equal(stationAtPoint(createFakeMap({ features: [ring, station("union")] }).map, AT, NO_BADGES), null);
    assert.deepEqual(press([ring, station("union")]), { kind: "none" });

    const line = { layer: "transit-impacts-line", at: AT, radius: 20, properties: { segmentId: "seg-1" } };
    assert.deepEqual(press([station("union"), line]), { kind: "station", stationId: "union" });
    assert.deepEqual(press([line]), { kind: "none" });
  });

  it("opens the topmost live vehicle: streetcars over buses over GO buses", () => {
    const vehicle = (layer, key) => ({ layer, at: AT, properties: { key } });
    const streetcar = vehicle(STREETCAR_VEHICLE_LAYER, "car-1");
    const bus = vehicle(BUS_VEHICLE_LAYER, "bus-1");
    const goBus = vehicle(GO_BUS_VEHICLE_LAYER, "go-1");
    assert.deepEqual(press([goBus, bus, streetcar]), { kind: "vehicle", card: "vehicle", key: "car-1" });
    assert.deepEqual(press([goBus, bus]), { kind: "vehicle", card: "bus-vehicle", key: "bus-1" });
    assert.deepEqual(press([goBus]), { kind: "vehicle", card: "go-bus-vehicle", key: "go-1" });
    // A station drawn there still wins.
    assert.deepEqual(press([streetcar, station("king")]), { kind: "station", stationId: "king" });
  });

  it("opens a stop's departures: a station plan's bus bay over streetcar stops over bus stops", () => {
    const stop = (layer, stopCode) => ({ layer, at: AT, properties: { stopCode } });
    const bay = stop(STATION_PLAN_BAY_LAYER, "bay-1");
    const streetcarStop = stop(STREETCAR_STOP_LAYER, "streetcar-1");
    const busStop = stop(BUS_STOP_LAYER, "bus-1");
    assert.deepEqual(press([busStop, streetcarStop, bay], { zoom: 18 }), { kind: "surface-stop", stopCode: "bay-1" });
    assert.deepEqual(press([busStop, streetcarStop]), { kind: "surface-stop", stopCode: "streetcar-1" });
    assert.deepEqual(press([busStop]), { kind: "surface-stop", stopCode: "bus-1" });
  });

  it("falls through a stop to its line when stops cannot be opened", () => {
    const features = [
      { layer: STREETCAR_STOP_LAYER, at: AT, properties: { stopCode: "streetcar-1" } },
      { layer: STREETCAR_HIT_LAYER, at: AT, properties: { routes: '["504","501"]' } },
    ];
    assert.deepEqual(press(features, { canSelectSurfaceStop: false }), {
      kind: "surface-routes", mode: "streetcar", routes: ["501", "504"], coordinate: [100, 100], nearestStop: null,
    });
  });

  it("shows a surface line's routes, streetcar over bus over night over GO bus, unless an alert is drawn there", () => {
    const line = (layer, routes) => ({ layer, at: AT, radius: 3, properties: { routes } });
    const result = (features) => {
      const resolved = press(features);
      return resolved.kind === "surface-routes" ? `${resolved.mode}:${resolved.routes.join(",")}` : resolved.kind;
    };
    const streetcar = line(STREETCAR_HIT_LAYER, ["510"]);
    const bus = line(BUS_HIT_LAYER, '["7","29","100"]');
    const night = line(NIGHT_PRESS_LAYERS[0], ["301"]);
    const goBus = line(GO_BUS_HIT_LAYER, ["40"]);
    assert.equal(result([goBus, night, bus, streetcar]), "streetcar:510");
    assert.equal(result([goBus, night, bus]), "bus:7,29,100");
    assert.equal(result([goBus, night]), "night:301");
    assert.equal(result([goBus]), "go-bus:40");
    const arrows = { layer: "transit-impact-arrows", at: AT, properties: { impactKind: "delay", impactCardId: "card" } };
    assert.equal(result([arrows, streetcar]), "none");
  });

  it("clears the selection only on the empty map", () => {
    assert.deepEqual(press([]), { kind: "background" });
    assert.deepEqual(press([{ layer: "transit-stations-outer", at: AT }]), { kind: "none" });
    assert.deepEqual(press([{ layer: "transit-station-labels", at: { x: 400, y: 400 }, properties: { stationId: "far" } }]), { kind: "background" });
  });

  it("reads surface routes from arrays or MapLibre's JSON strings, in route order", () => {
    assert.deepEqual(surfaceRoutesFromFeatures([
      { properties: { routes: '["504","10"]' } },
      { properties: { routes: ["504", "7"] } },
      { properties: { routes: "not json" } },
      { properties: null },
    ]), ["7", "10", "504"]);
  });
});

describe("Map View alert target press", () => {
  const impact = (cardId, kind = "delay") => ({ kind, cardId, travelDirection: "bidirectional", sourceAlertIds: [cardId] });
  const overlays = ({ linkImpacts = [], badges = [] } = {}) => ({
    impactedLinks: {
      features: [{
        type: "Feature",
        geometry: { type: "LineString", coordinates: [[0, 0], [1, 1]] },
        properties: {
          segmentId: "seg-1",
          impactKind: linkImpacts[0]?.kind ?? "delay",
          impactCardId: linkImpacts[0]?.cardId ?? "a",
          travelDirection: "bidirectional",
          allCardIds: linkImpacts.map((item) => item.cardId),
          rawImpacts: linkImpacts,
          label: "Line 1 Yonge-University",
        },
      }],
    },
    impactedStations: { features: [] },
    impactBadges: { features: badges },
  });

  it("selects a stretch's one alert, counting a repeated alert once", () => {
    assert.deepEqual(
      impactTargetPress(overlays({ linkImpacts: [impact("a"), impact("a")] }), "segment", "seg-1", [1, 2]),
      { kind: "select", selection: { kind: "delay", id: "a" } },
    );
  });

  it("opens the chooser over a stretch's overlapping alerts", () => {
    const result = impactTargetPress(overlays({ linkImpacts: [impact("a"), impact("b", "suspension")] }), "segment", "seg-1", [1, 2]);
    assert.equal(result?.kind, "chooser");
    assert.equal(result.chooser.markerId, "geographic-segment-seg-1");
    assert.deepEqual(result.chooser.coordinate, [1, 2]);
    assert.deepEqual(result.chooser.impacts.map((item) => item.cardId), ["a", "b"]);
  });

  it("lists every alert a badge counts, filling in missing directions and sources", () => {
    const badge = badgeFeature("seg-1", {
      rawImpacts: [{ kind: "delay", cardId: "a" }, { kind: "suspension", cardId: "c", travelDirection: "northbound", sourceAlertIds: ["c", "d"] }],
      label: "Joined",
    });
    const result = impactTargetPress(overlays({ linkImpacts: [impact("a")], badges: [badge] }), "segment", "seg-1", [5, 6], { badge: true });
    assert.equal(result?.kind, "chooser");
    assert.equal(result.chooser.label, "Joined");
    assert.deepEqual(result.chooser.impacts, [
      { kind: "delay", cardId: "a", travelDirection: "bidirectional", sourceAlertIds: ["a"] },
      { kind: "suspension", cardId: "c", travelDirection: "northbound", sourceAlertIds: ["c", "d"] },
    ]);
    const single = badgeFeature("seg-2", { rawImpacts: [{ kind: "delay", cardId: "z" }] });
    assert.deepEqual(
      impactTargetPress(overlays({ badges: [single] }), "segment", "seg-2", [0, 0], { badge: true }),
      { kind: "select", selection: { kind: "delay", id: "z" } },
    );
    assert.equal(impactTargetPress(overlays(), "station", "missing", [0, 0], { badge: true }), null);
  });
});
