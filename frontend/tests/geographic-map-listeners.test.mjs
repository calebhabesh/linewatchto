import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { attachGeographicMapListeners } from "../src/components/geographic-map-listeners.ts";
import { getGeographicMapLifecycle } from "../src/app/geographic-lifecycle.ts";
import { createFakeMap } from "./helpers/fake-maplibre-map.mjs";

const AT = { x: 100, y: 100 };
let finePointer = true;
beforeEach(() => {
  finePointer = true;
  globalThis.window = Object.assign(globalThis.window ?? globalThis, {
    matchMedia: (query) => ({ matches: query.includes("pointer: fine") ? finePointer : false }),
    setTimeout: globalThis.setTimeout,
  });
});

/** Attaches the listeners to a fake map with a host that records what it is told. */
function attach(features = [], overrides = {}) {
  const fake = createFakeMap({ features });
  const calls = [];
  const record = (name) => (...args) => calls.push([name, ...args]);
  const state = {
    overlays: { impactedLinks: { features: [] }, impactedStations: { features: [] }, impactBadges: { features: [] } },
    selection: null,
    canSelectSurfaceStop: true,
  };
  const container = { dataset: {} };
  const slider = { value: "" };
  const host = {
    overlays: () => state.overlays,
    catalog: () => null,
    selectedStationId: () => null,
    selection: () => state.selection,
    reducedMotion: () => true,
    canSelectSurfaceStop: () => state.canSelectSurfaceStop,
    container: () => container,
    zoomSlider: () => slider,
    hoverAlert: record("hoverAlert"),
    hoverStationOverAlert: record("hoverStationOverAlert"),
    hoverBadge: record("hoverBadge"),
    hoverBadgeImpact: record("hoverBadgeImpact"),
    pressImpactTarget: record("pressImpactTarget"),
    selectImpact: record("selectImpact"),
    press: record("press"),
    cameraAdjustedByUser: record("cameraAdjustedByUser"),
    moveEnd: record("moveEnd"),
    ...overrides,
  };
  const listeners = attachGeographicMapListeners(fake.map, host);
  return { ...fake, calls, state, container, slider, listeners };
}

describe("Map View listeners", () => {
  it("listens to the alert layers a press acts on, and never to the decorative line badges", () => {
    const { registrations } = attach();
    for (const expected of [
      "click", "click transit-station-impacts", "click transit-impacts-line", "click transit-impact-arrows",
      "click transit-planned-station-selection", "mousemove transit-impact-badges", "mouseleave transit-impact-badges",
      "dragstart", "moveend",
    ]) assert.ok(registrations().includes(expected), `listens to ${expected}`);
    assert.equal(registrations().filter((name) => name.includes("transit-line-badges")).length, 0);
  });

  it("hands every press to the host resolved against the overlays drawn now", () => {
    const { fire, calls, state } = attach();
    fire("click", { point: AT });
    assert.deepEqual(calls.at(-1), ["press", { kind: "background" }, [100, 100]]);

    // A later poll's badge (taking presses by its 44 px minimum target, from
    // the data) is read at the next press, not when the listeners attached.
    state.overlays = {
      ...state.overlays,
      impactBadges: {
        features: [{
          geometry: { type: "Point", coordinates: [AT.x + 10, AT.y] },
          properties: { targetType: "station", targetId: "union", kindCounts: [{ kind: "delay", count: 1 }] },
        }],
      },
    };
    fire("click", { point: AT });
    assert.deepEqual(calls.at(-1), ["press", { kind: "impact-badge", targetType: "station", targetId: "union", coordinate: [110, 100] }, [100, 100]]);
  });

  it("acts on a line alert unless a station drawn over it takes the press", () => {
    const line = { layer: "transit-impacts-line", at: AT, radius: 30, properties: { segmentId: "seg-1" } };
    const first = attach([line]);
    first.fire("click", { point: AT });
    assert.deepEqual(first.calls.find(([name]) => name === "pressImpactTarget"), ["pressImpactTarget", "segment", "seg-1", [100, 100]]);

    const second = attach([{ layer: "transit-stations-hit", at: AT, properties: { stationId: "union" } }, line]);
    second.fire("click", { point: AT });
    assert.equal(second.calls.find(([name]) => name === "pressImpactTarget"), undefined);
    assert.deepEqual(second.calls.find(([name]) => name === "press")?.[1], { kind: "station", stationId: "union" });
  });

  it("reselects a planned closure from its station ring only while one is selected", () => {
    const ring = { layer: "transit-planned-station-selection", at: AT, properties: {} };
    const { fire, calls, state } = attach([ring]);
    fire("click", { point: AT });
    assert.equal(calls.filter(([name]) => name === "selectImpact").length, 0);
    state.selection = { kind: "planned-closure", id: "closure-1" };
    fire("click", { point: AT });
    assert.deepEqual(calls.find(([name]) => name === "selectImpact"), ["selectImpact", { kind: "planned-closure", id: "closure-1" }]);
  });

  it("outlines a hovered badge's alerts and raises its first, with a mouse only", () => {
    const badge = {
      layer: "transit-impact-badges",
      at: AT,
      properties: { targetType: "segment", targetId: "seg-1", rawImpacts: JSON.stringify([{ kind: "delay", cardId: "a" }]) },
    };
    const mouse = attach([badge]);
    mouse.fire("mousemove", { point: AT });
    assert.deepEqual(mouse.calls.filter(([name]) => name.startsWith("hoverBadge") || name === "hoverAlert"), [
      ["hoverAlert", { type: "segment", id: "seg-1" }],
      ["hoverBadge", "segment:seg-1"],
      ["hoverBadgeImpact", { kind: "delay", cardId: "a", travelDirection: "bidirectional", sourceAlertIds: ["a"] }],
    ]);
    assert.equal(mouse.canvas.style.cursor, "pointer");
    mouse.fire("mouseleave", { point: AT, layer: "transit-impact-badges" });
    assert.deepEqual(mouse.calls.slice(-3), [["hoverBadgeImpact", null], ["hoverAlert", null], ["hoverBadge", null]]);

    finePointer = false;
    const touch = attach([badge]);
    touch.fire("mousemove", { point: AT });
    assert.equal(touch.calls.filter(([name]) => name === "hoverBadge").length, 0, "a tap's emulated mousemove leaves no outline");
  });

  it("hovers the station under the pointer, over the line alert it is drawn on", () => {
    const { fire, calls, container, listeners } = attach([
      { layer: "transit-stations-hit", at: AT, properties: { stationId: "union" } },
      { layer: "transit-impacts-line", at: AT, radius: 30, properties: { segmentId: "seg-1" } },
    ]);
    fire("mousemove", { point: AT });
    assert.equal(container.dataset.hoveredStation, "union");
    assert.deepEqual(listeners.hoveredStation(), { stationId: "union", nameDrawn: false });
    assert.ok(calls.some(([name]) => name === "hoverStationOverAlert"));
    assert.equal(calls.some(([name, target]) => name === "hoverAlert" && target?.type === "segment"), false);
  });

  it("drops hover while dragging and reports camera changes", () => {
    const { fire, calls, slider, container } = attach([{ layer: "transit-stations-hit", at: AT, properties: { stationId: "union" } }]);
    fire("mousemove", { point: AT });
    fire("dragstart");
    assert.equal(container.dataset.hoveredStation, undefined);
    assert.ok(calls.some(([name, target]) => name === "hoverAlert" && target === null));
    const hoversBefore = calls.length;
    fire("mousemove", { point: AT });
    assert.equal(container.dataset.hoveredStation, undefined, "no hover mid-drag");
    assert.equal(calls.length, hoversBefore);

    fire("zoomstart", {});
    fire("zoomstart", { originalEvent: {} });
    assert.equal(calls.filter(([name]) => name === "cameraAdjustedByUser").length, 2, "a drag and a rider's zoom, not a scripted one");

    const lifecycle = getGeographicMapLifecycle();
    const before = lifecycle.events.filter((event) => event.type === "moveend").length;
    fire("moveend");
    assert.equal(slider.value, "14");
    assert.deepEqual(calls.at(-1), ["moveEnd", 14]);
    assert.equal(lifecycle.events.filter((event) => event.type === "moveend").length, before + 1);
  });
});
