import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createExpression, featureFilter } from "@maplibre/maplibre-gl-style-spec";

import {
  EMPTY_GEOJSON_FEATURE_COLLECTION,
  ensureBadgeImages,
  geographicImpactBadgeScale,
  lineBadgeOpacityExpression,
  lineBreadcrumbOpacityExpression,
  lineBreadcrumbSpriteExpression,
  updateGeographicDynamicSources,
  updateGeographicLineFilter,
  updateGeographicImpactFeatureState,
  updateGeographicStationSelection,
  updateGeographicStationHover,
  createGeographicStationHoverAnimator,
  createGeographicImpactHoverFade,
  GEOGRAPHIC_STATION_HOVER_EASE_MS,
  updateGeographicImpactSelection,
  updateGeographicSelectionStyling,
  applyGeographicDynamicState,
  applyDynamicDataAndFilters,
  installTransitLayers,
} from "../src/components/geographic-map-operations.ts";
import { getGeographicMapLifecycle } from "../src/app/geographic-lifecycle.ts";
import { MAP_HOVER_FADE_MS } from "../src/components/map-overlays/hover-fade.ts";

function evaluateOpacity(expression, properties = {}, networkOpacity = 1) {
  const compiled = createExpression(expression, "paint.opacity");
  assert.equal(compiled.result, "success", JSON.stringify(compiled.value));
  return compiled.value.evaluateWithoutErrorHandling(
    { zoom: 13, globalState: { "linewatch-network-opacity": networkOpacity } },
    { properties },
  );
}

describe("Geographic map operations", () => {
  // Polyfill window for node environment
  globalThis.window = globalThis;

  it("exports an empty GeoJSON FeatureCollection constant", () => {
    assert.deepEqual(EMPTY_GEOJSON_FEATURE_COLLECTION, {
      type: "FeatureCollection",
      features: [],
    });
  });

  describe("lineBadgeOpacityExpression", () => {
    it("returns base zoom interpolation when activeLine is null", () => {
      const expr = lineBadgeOpacityExpression(null);
      assert.equal(expr[0], "interpolate");
      assert.deepEqual(expr[1], ["linear"]);
      assert.deepEqual(expr[2], ["zoom"]);
    });

    it("returns active line opacity weighting expression when activeLine is set", () => {
      const expr = lineBadgeOpacityExpression("1");
      assert.equal(expr[0], "*");
      assert.equal(expr[1][0], "interpolate");
      assert.deepEqual(expr[2], ["case", ["==", ["get", "lineId"], "1"], 1, 0.2]);
    });
  });

  describe("ensureBadgeImages", () => {
    it("safely handles empty or missing badge keys", () => {
      let addImageCalled = false;
      const mockMap = {
        hasImage: () => false,
        addImage: () => {
          addImageCalled = true;
        },
      };

      ensureBadgeImages(mockMap, [
        { type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: {} },
        { type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: { badgeImageKey: "" } },
      ]);

      assert.equal(addImageCalled, false);
    });

    it("skips images that the map already has", () => {
      let addImageCalled = false;
      const mockMap = {
        hasImage: (key) => key === "overlap-2-suspension",
        addImage: () => {
          addImageCalled = true;
        },
      };

      ensureBadgeImages(mockMap, [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [0, 0] },
          properties: { badgeImageKey: "overlap-2-suspension" },
        },
      ]);

      assert.equal(addImageCalled, false);
    });

    it("also loads each badge's hover outline image, once per key, so a hover swaps without a blank frame", () => {
      const checked = [];
      const mockMap = {
        hasImage: (key) => {
          checked.push(key);
          return true;
        },
        addImage: () => {},
      };
      const badge = {
        type: "Feature",
        geometry: { type: "Point", coordinates: [0, 0] },
        properties: {
          badgeImageKey: "overlap-badge:dark:0:suspension.1_delay.1",
          badgeHighlightImageKey: "overlap-badge:dark:1:suspension.1_delay.1",
        },
      };

      ensureBadgeImages(mockMap, [badge, badge]);

      assert.deepEqual(checked, [
        "overlap-badge:dark:0:suspension.1_delay.1",
        "overlap-badge:dark:1:suspension.1_delay.1",
      ]);
    });
  });

  describe("updateGeographicImpactFeatureState", () => {
    it("raises one alert, with its arrows in place of the drawn ones, by feature state alone", () => {
      const states = [];
      let cleared = [];
      const mockMap = {
        getSource: () => ({}),
        removeFeatureState: ({ source }) => cleared.push(source),
        setFeatureState: ({ source, id }, state) => states.push({ source, id, state }),
        setFilter: () => assert.fail("no filter change"),
        setPaintProperty: () => assert.fail("no paint change"),
      };
      const data = {
        impactedLinks: { features: [
          { properties: { segmentId: "a", allCardIds: ["sus", "pc"] } },
          { properties: { segmentId: "b", allCardIds: ["sus"] } },
        ] },
        impactedStations: { features: [{ properties: { stationId: "union", allCardIds: ["pc"] } }] },
        impactArrows: { features: [
          { properties: { arrowId: "a-0", targetId: "a", cardId: "sus" } },
          { properties: { arrowId: "a-pc-0", targetId: "a", cardId: "pc" } },
          { properties: { arrowId: "b-0", targetId: "b", cardId: "sus" } },
        ] },
      };
      updateGeographicImpactFeatureState(mockMap, data, {
        raised: { kind: "planned-closure", id: "pc" }, raisedArrows: true,
      });
      assert.deepEqual(cleared, ["transit-impacts", "transit-impact-stations", "transit-impact-arrows"]);
      assert.deepEqual(states, [
        { source: "transit-impacts", id: "a", state: { raised: "planned-closure" } },
        { source: "transit-impact-stations", id: "union", state: { raised: "planned-closure" } },
        // On the raised alert's segment only: its arrows show, the drawn alert's hide.
        { source: "transit-impact-arrows", id: "a-0", state: { shown: false } },
        { source: "transit-impact-arrows", id: "a-pc-0", state: { shown: true } },
      ]);

      // A selection is raised too, but its arrows are already the defaults; nothing raised clears all.
      states.length = 0;
      updateGeographicImpactFeatureState(mockMap, data, {
        raised: { kind: "suspension", id: "sus" }, raisedArrows: false,
      });
      assert.deepEqual(states.map(({ id, state }) => [id, state]), [["a", { raised: "suspension" }], ["b", { raised: "suspension" }]]);
      states.length = 0;
      cleared = [];
      updateGeographicImpactFeatureState(mockMap, data, {
        raised: null, raisedArrows: false,
      });
      assert.equal(cleared.length, 3);
      assert.deepEqual(states, []);
    });
  });

  describe("updateGeographicDynamicSources", () => {
    it("updates all 7 dynamic sources in-place via setData and records lifecycle update", () => {
      const stats = getGeographicMapLifecycle();
      stats.reset();

      const setDataCalls = [];
      const createMockSource = (name) => ({
        setData: (data) => setDataCalls.push({ name, data }),
      });

      const sources = {
        "transit-impacts": createMockSource("transit-impacts"),
        "transit-impact-stations": createMockSource("transit-impact-stations"),
        "transit-impact-badges": createMockSource("transit-impact-badges"),
        "transit-impact-arrows": createMockSource("transit-impact-arrows"),
        "transit-train-markers": createMockSource("transit-train-markers"),
        "transit-commute-links": createMockSource("transit-commute-links"),
        "transit-commute-stations": createMockSource("transit-commute-stations"),
        "transit-commute-walk": createMockSource("transit-commute-walk"),
      };

      const mockMap = {
        getSource: (id) => sources[id],
        hasImage: () => true,
      };

      const overlayData = {
        impactedLinks: { type: "FeatureCollection", features: [{ id: "l1" }] },
        impactedStations: { type: "FeatureCollection", features: [{ id: "s1" }] },
        impactBadges: { type: "FeatureCollection", features: [] },
        impactArrows: { type: "FeatureCollection", features: [{ id: "a1" }] },
        trainMarkers: { type: "FeatureCollection", features: [{ id: "t1" }] },
        commuteLinks: { type: "FeatureCollection", features: [{ id: "c1" }] },
        commuteStations: { type: "FeatureCollection", features: [{ id: "cs1" }] },
        commuteWalk: { type: "FeatureCollection", features: [{ id: "w1" }] },
      };

      updateGeographicDynamicSources(mockMap, overlayData);

      assert.equal(stats.sourceUpdates, 1);
      assert.equal(stats.events.at(-1)?.type, "sourceUpdate");
      assert.equal(setDataCalls.length, 8);
      assert.equal(setDataCalls.find((c) => c.name === "transit-impacts")?.data, overlayData.impactedLinks);
      assert.equal(setDataCalls.find((c) => c.name === "transit-impact-stations")?.data, overlayData.impactedStations);
      assert.equal(setDataCalls.find((c) => c.name === "transit-impact-badges")?.data, overlayData.impactBadges);
      assert.equal(setDataCalls.find((c) => c.name === "transit-impact-arrows")?.data, overlayData.impactArrows);
      assert.equal(setDataCalls.find((c) => c.name === "transit-train-markers")?.data, overlayData.trainMarkers);
      assert.equal(setDataCalls.find((c) => c.name === "transit-commute-links")?.data, overlayData.commuteLinks);
      assert.equal(setDataCalls.find((c) => c.name === "transit-commute-stations")?.data, overlayData.commuteStations);
      // A cross-network commute's walk between its two transfer stations.
      assert.equal(setDataCalls.find((c) => c.name === "transit-commute-walk")?.data, overlayData.commuteWalk);

      // A new route sets which alert segments are drawn again over its band.
      const filters = [];
      const mapWithLayers = {
        ...mockMap,
        getLayer: () => ({}),
        setFilter: (id, filter) => filters.push({ id, filter }),
      };
      const routed = {
        ...overlayData,
        commuteLinks: { type: "FeatureCollection", features: [{ properties: { segmentId: "segment-st-union-kennedy" } }] },
      };
      updateGeographicDynamicSources(mapWithLayers, routed);
      const routeLineFilter = filters.find((call) => call.id === "transit-commute-impacts-line")?.filter;
      assert.deepEqual(filters.find((call) => call.id === "transit-commute-impacts-keyline")?.filter, routeLineFilter);
      const onRoute = featureFilter(routeLineFilter, "filter");
      assert.equal(onRoute.filter({ zoom: 12 }, { type: 2, properties: { segmentId: "segment-st-union-kennedy" } }), true);
      // Another line's alert on the same track stays under the band.
      assert.equal(onRoute.filter({ zoom: 12 }, { type: 2, properties: { segmentId: "segment-le-union-danforth" } }), false);
      updateGeographicDynamicSources(mockMap, overlayData);

      // A hover changes only the arrows: only they are sent again, not every alert's geometry.
      setDataCalls.length = 0;
      const hovered = { ...overlayData, impactArrows: { type: "FeatureCollection", features: [{ id: "a2" }] } };
      updateGeographicDynamicSources(mockMap, hovered);
      assert.deepEqual(setDataCalls.map((call) => call.name), ["transit-impact-arrows"]);
      assert.equal(stats.sourceUpdates, 4);
    });

    it("suppresses regular station labels for commute endpoints so bold endpoint labels do not duplicate", () => {
      const filters = [];
      const commuteSource = { setData() {} };
      const mockMap = {
        getSource: (id) => (id === "transit-commute-stations" ? commuteSource : undefined),
        getLayer: (id) => id === "transit-station-labels",
        setFilter: (id, filter) => filters.push({ id, filter }),
        hasImage: () => true,
      };
      const base = {
        impactedLinks: EMPTY_GEOJSON_FEATURE_COLLECTION,
        impactedStations: EMPTY_GEOJSON_FEATURE_COLLECTION,
        impactBadges: EMPTY_GEOJSON_FEATURE_COLLECTION,
        impactArrows: EMPTY_GEOJSON_FEATURE_COLLECTION,
        trainMarkers: EMPTY_GEOJSON_FEATURE_COLLECTION,
        commuteLinks: EMPTY_GEOJSON_FEATURE_COLLECTION,
        commuteWalk: EMPTY_GEOJSON_FEATURE_COLLECTION,
      };
      updateGeographicDynamicSources(mockMap, {
        ...base,
        commuteStations: {
          type: "FeatureCollection",
          features: [
            { type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: { stationId: "old-elm", isOrigin: true, isDestination: false } },
            { type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: { stationId: "kennedy", isOrigin: false, isDestination: false } },
            { type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: { stationId: "st-patrick", isOrigin: false, isDestination: true } },
          ],
        },
      });
      assert.deepEqual(filters.at(-1), {
        id: "transit-station-labels",
        filter: ["!", ["in", ["get", "stationId"], ["literal", ["old-elm", "st-patrick"]]]],
      });
      updateGeographicDynamicSources(mockMap, { ...base, commuteStations: EMPTY_GEOJSON_FEATURE_COLLECTION });
      assert.deepEqual(filters.at(-1), { id: "transit-station-labels", filter: null });
    });

    it("handles missing sources gracefully without throwing", () => {
      const mockMap = {
        getSource: () => undefined,
        hasImage: () => true,
      };

      const overlayData = {
        impactedLinks: EMPTY_GEOJSON_FEATURE_COLLECTION,
        impactedStations: EMPTY_GEOJSON_FEATURE_COLLECTION,
        impactBadges: EMPTY_GEOJSON_FEATURE_COLLECTION,
        impactArrows: EMPTY_GEOJSON_FEATURE_COLLECTION,
        trainMarkers: EMPTY_GEOJSON_FEATURE_COLLECTION,
        commuteLinks: EMPTY_GEOJSON_FEATURE_COLLECTION,
        commuteStations: EMPTY_GEOJSON_FEATURE_COLLECTION,
      };

      assert.doesNotThrow(() => {
        updateGeographicDynamicSources(mockMap, overlayData);
      });
    });
  });

  describe("updateGeographicLineFilter", () => {
    it("sets selective opacity expressions across transit and train layers when active line is filtered", () => {
      const paintCalls = [];
      const layerIds = [
        "transit-routes",
        "transit-line-badges",
        "transit-stations-outer",
        "transit-stations-inner",
        "transit-impact-arrows",
        "transit-impact-arrows-casing",
        "transit-train-markers-halo",
        "transit-train-markers-symbol",
        "transit-train-markers-label",
      ];

      const mockMap = {
        getLayer: (id) => layerIds.includes(id),
        setPaintProperty: (layerId, prop, value) => {
          paintCalls.push({ layerId, prop, value });
        },
      };

      updateGeographicLineFilter(mockMap, "line-1");

      // Verify every listed layer was updated
      const updatedLayers = new Set(paintCalls.map((c) => c.layerId));
      for (const id of layerIds) {
        assert.ok(updatedLayers.has(id), `Layer ${id} should be updated on line filter`);
      }

      // The network fade must preserve line filtering throughout the animation.
      const routesCall = paintCalls.find((c) => c.layerId === "transit-routes" && c.prop === "line-opacity");
      assert.equal(evaluateOpacity(routesCall?.value, { lineId: "line-1" }), 1);
      assert.equal(evaluateOpacity(routesCall?.value, { lineId: "line-2" }), 0.2);
      assert.equal(evaluateOpacity(routesCall?.value, { lineId: "line-2" }, 0.5), 0.1);
      assert.equal(evaluateOpacity(routesCall?.value, { lineId: "line-1" }, 0), 0);

      const stationsCall = paintCalls.find((c) => c.layerId === "transit-stations-outer" && c.prop === "circle-opacity");
      assert.equal(evaluateOpacity(stationsCall?.value, { lineIds: ["line-1"] }), 1);
      assert.equal(evaluateOpacity(stationsCall?.value, { lineIds: ["line-2"] }), 0.25);
      assert.equal(evaluateOpacity(stationsCall?.value, { lineIds: ["line-2"] }, 0.5), 0.125);

      // Check line badges icon opacity uses expression
      const badgeCall = paintCalls.find((c) => c.layerId === "transit-line-badges" && c.prop === "icon-opacity");
      assert.ok(Array.isArray(badgeCall?.value));
    });

    it("restores full opacity when line filter is cleared to null", () => {
      const paintCalls = [];
      const layerIds = [
        "transit-routes",
        "transit-line-badges",
        "transit-stations-outer",
        "transit-stations-inner",
        "transit-impact-arrows",
        "transit-impact-arrows-casing",
        "transit-train-markers-halo",
        "transit-train-markers-symbol",
        "transit-train-markers-label",
      ];

      const mockMap = {
        getLayer: (id) => layerIds.includes(id),
        setPaintProperty: (layerId, prop, value) => {
          paintCalls.push({ layerId, prop, value });
        },
      };

      updateGeographicLineFilter(mockMap, null);

      const routesCall = paintCalls.find((c) => c.layerId === "transit-routes" && c.prop === "line-opacity");
      assert.equal(evaluateOpacity(routesCall?.value), 1);
      assert.equal(evaluateOpacity(routesCall?.value, {}, 0.5), 0.5);

      const stationsOuterCall = paintCalls.find((c) => c.layerId === "transit-stations-outer" && c.prop === "circle-opacity");
      assert.equal(evaluateOpacity(stationsOuterCall?.value), 1);

      const casingCall = paintCalls.find((c) => c.layerId === "transit-impact-arrows-casing" && c.prop === "icon-opacity");
      assert.equal(evaluateOpacity(casingCall?.value), 0.98);
    });
  });

  describe("updateGeographicStationSelection", () => {
    it("sets station filter when selectedStationId is provided", () => {
      const filterCalls = [];
      const mockMap = {
        getLayer: (id) => id === "transit-station-selection",
        setFilter: (id, filter) => filterCalls.push({ id, filter }),
      };

      updateGeographicStationSelection(mockMap, "bloor-yonge");
      assert.deepEqual(filterCalls, [
        { id: "transit-station-selection", filter: ["==", ["get", "stationId"], "bloor-yonge"] },
      ]);
    });

    it("clears station filter when selectedStationId is null", () => {
      const filterCalls = [];
      const mockMap = {
        getLayer: (id) => id === "transit-station-selection",
        setFilter: (id, filter) => filterCalls.push({ id, filter }),
      };

      updateGeographicStationSelection(mockMap, null);
      assert.deepEqual(filterCalls, [
        { id: "transit-station-selection", filter: ["==", ["get", "stationId"], ""] },
      ]);
    });
  });

  describe("updateGeographicStationHover", () => {
    const hover = (hoveredStationId, selectedStationId, options) => {
      const filters = {};
      const mockMap = {
        getLayer: (id) => id === "transit-station-hover" || id === "transit-station-labels-hover",
        setFilter: (id, filter) => { filters[id] = filter; },
      };
      updateGeographicStationHover(mockMap, hoveredStationId, selectedStationId, options);
      return filters;
    };

    it("rings every station but the selected one, so a selected station shows no hover ring", () => {
      assert.deepEqual(hover("laird", "laird", { nameDrawn: true })["transit-station-hover"], ["!=", ["get", "stationId"], "laird"]);
    });

    it("draws a hovered name's copy only when its own name lost a collision", () => {
      assert.deepEqual(hover("laird", null, { nameDrawn: false })["transit-station-labels-hover"], ["==", ["get", "stationId"], "laird"]);
      assert.deepEqual(hover("laird", null, { nameDrawn: true })["transit-station-labels-hover"], ["==", ["get", "stationId"], ""]);
    });

    it("leaves the copy on its station when hover ends, so it can fade out", () => {
      assert.equal(hover(null, null)["transit-station-labels-hover"], undefined);
    });
  });

  describe("createGeographicStationHoverAnimator", () => {
    const setup = (reducedMotion = false) => {
      let time = 0;
      const frames = [];
      const states = new Map();
      const map = {
        getSource: () => ({}),
        setFeatureState: ({ id }, { hover }) => states.set(id, hover),
      };
      const animator = createGeographicStationHoverAnimator(map, {
        reducedMotion: () => reducedMotion,
        now: () => time,
        requestFrame: (callback) => frames.push(callback),
        cancelFrame: () => {},
      });
      const advance = (ms) => {
        time += ms;
        const pending = frames.splice(0);
        pending.forEach((callback) => callback(time));
      };
      return { animator, states, advance };
    };

    it("eases hover in and out over the System Map's 120 ms", () => {
      const { animator, states, advance } = setup();
      animator.setHovered("laird");
      advance(GEOGRAPHIC_STATION_HOVER_EASE_MS / 2);
      assert.equal(states.get("laird"), 0.5, "halfway, eased in and out symmetrically");
      advance(GEOGRAPHIC_STATION_HOVER_EASE_MS / 2);
      assert.equal(states.get("laird"), 1);

      animator.setHovered("leaside");
      advance(GEOGRAPHIC_STATION_HOVER_EASE_MS / 4);
      assert.ok(states.get("laird") > 0.5 && states.get("laird") < 1, "the old station fades out");
      assert.ok(states.get("leaside") > 0 && states.get("leaside") < 0.5, "the new one fades in");
      advance(GEOGRAPHIC_STATION_HOVER_EASE_MS);
      assert.equal(states.get("laird"), 0);
      assert.equal(states.get("leaside"), 1);
    });

    it("changes at once under reduced motion", () => {
      const { animator, states } = setup(true);
      animator.setHovered("laird");
      assert.equal(states.get("laird"), 1);
      animator.setHovered(null);
      assert.equal(states.get("laird"), 0);
    });
  });

  describe("createGeographicImpactHoverFade", () => {
    const setup = (reducedMotion = false) => {
      let time = 0;
      const frames = [];
      const states = new Map();
      const map = {
        getSource: () => ({}),
        setFeatureState: ({ source, id }, { hover }) => states.set(`${source}:${id}`, hover),
      };
      const fade = createGeographicImpactHoverFade(map, {
        reducedMotion: () => reducedMotion,
        now: () => time,
        requestFrame: (callback) => frames.push(callback),
        cancelFrame: () => {},
      });
      const advance = (ms) => {
        time += ms;
        frames.splice(0).forEach((callback) => callback(time));
      };
      return { fade, states, advance, frames };
    };
    const segment = (id) => `transit-impacts:${id}`;

    it("fades hovered outlines in and out over the System Map's timing, crossfading between alerts", () => {
      const { fade, states, advance, frames } = setup();
      fade.setHovered({ segmentIds: ["a", "b"], stationIds: ["union"] });
      advance(MAP_HOVER_FADE_MS / 4);
      const early = states.get(segment("a"));
      assert.ok(early > 0 && early < 1, "fading in");
      assert.equal(states.get("transit-impact-stations:union"), early, "stations fade with their segments");
      advance(MAP_HOVER_FADE_MS);
      assert.equal(states.get(segment("a")), 1);
      assert.equal(frames.length, 0, "no frames once settled");

      // A chooser row moving to another alert: "b" stays, "a" fades out as "c" fades in.
      fade.setHovered({ segmentIds: ["b", "c"], stationIds: [] });
      advance(MAP_HOVER_FADE_MS / 2);
      const out = states.get(segment("a"));
      const into = states.get(segment("c"));
      assert.ok(out > 0 && out < 1 && into > 0 && into < 1);
      assert.ok(Math.abs(out + into - 1) < 1e-9, "the two outlines cross over evenly");
      assert.equal(states.get(segment("b")), 1, "a segment in both stays lit");
      advance(MAP_HOVER_FADE_MS);
      assert.equal(states.get(segment("a")), 0);
      assert.equal(states.get(segment("c")), 1);
      assert.equal(states.get("transit-impact-stations:union"), 0);
    });

    it("turns back from where it is, and rewrites its values after the sources' state is cleared", () => {
      const { fade, states, advance } = setup();
      fade.setHovered({ segmentIds: ["a"], stationIds: [] });
      advance(MAP_HOVER_FADE_MS / 2);
      const midway = states.get(segment("a"));
      fade.setHovered({ segmentIds: [], stationIds: [] });
      advance(0);
      assert.equal(states.get(segment("a")), midway, "no jump when reversed");
      advance(MAP_HOVER_FADE_MS);
      assert.equal(states.get(segment("a")), 0);

      fade.setHovered({ segmentIds: ["a"], stationIds: [] });
      advance(MAP_HOVER_FADE_MS);
      // updateGeographicImpactFeatureState cleared every feature state; the next update restores the outline.
      states.clear();
      fade.setHovered({ segmentIds: ["a"], stationIds: [] });
      assert.equal(states.get(segment("a")), 1);
    });

    it("changes at once under reduced motion", () => {
      const { fade, states, frames } = setup(true);
      fade.setHovered({ segmentIds: ["a"], stationIds: [] });
      assert.equal(states.get(segment("a")), 1);
      fade.setHovered({ segmentIds: [], stationIds: [] });
      assert.equal(states.get(segment("a")), 0);
      assert.equal(frames.length, 0);
    });
  });

  describe("updateGeographicImpactSelection", () => {
    it("sets impact selection filters across link and station layers", () => {
      const filterCalls = [];
      const paintCalls = [];
      const mockMap = {
        getLayer: (id) => [
          "transit-impacts-selection",
          "transit-station-impacts-selection",
          "transit-planned-station-selection",
        ].includes(id),
        setFilter: (id, filter) => filterCalls.push({ id, filter }),
        setPaintProperty: (id, prop, val) => paintCalls.push({ id, prop, val }),
      };

      updateGeographicImpactSelection(mockMap, { kind: "delay", id: "alert-123" });

      assert.deepEqual(
        filterCalls.find((c) => c.id === "transit-impacts-selection")?.filter,
        ["in", "alert-123", ["get", "allCardIds"]],
      );
      assert.deepEqual(
        filterCalls.find((c) => c.id === "transit-station-impacts-selection")?.filter,
        ["in", "alert-123", ["get", "allCardIds"]],
      );
    });

    it("configures planned station selection and stroke color for planned closures", () => {
      const filterCalls = [];
      const paintCalls = [];
      const mockMap = {
        getLayer: () => true,
        setFilter: (id, filter) => filterCalls.push({ id, filter }),
        setPaintProperty: (id, prop, val) => paintCalls.push({ id, prop, val }),
      };

      const plannedClosures = [
        {
          id: "closure-1",
          previewStationIds: ["stn-a", "stn-b"],
          activeNow: true,
        },
      ];

      updateGeographicImpactSelection(mockMap, { kind: "planned-closure", id: "closure-1" }, plannedClosures);

      const plannedFilter = filterCalls.find((c) => c.id === "transit-planned-station-selection");
      assert.deepEqual(plannedFilter?.filter, ["in", ["get", "stationId"], ["literal", ["stn-a", "stn-b"]]]);

      const strokeCall = paintCalls.find((c) => c.id === "transit-planned-station-selection" && c.prop === "circle-stroke-color");
      assert.equal(strokeCall?.val, "#ef4444", "Active-now planned closure uses red stroke");
    });

    it("clears impact selection when selection is null", () => {
      const filterCalls = [];
      const mockMap = {
        getLayer: () => true,
        setFilter: (id, filter) => filterCalls.push({ id, filter }),
        setPaintProperty: () => {},
      };

      updateGeographicImpactSelection(mockMap, null);

      assert.deepEqual(
        filterCalls.find((c) => c.id === "transit-impacts-selection")?.filter,
        ["==", ["get", "impactCardId"], ""],
      );
      assert.deepEqual(
        filterCalls.find((c) => c.id === "transit-station-impacts-selection")?.filter,
        ["==", ["get", "cardId"], ""],
      );
      assert.deepEqual(
        filterCalls.find((c) => c.id === "transit-planned-station-selection")?.filter,
        ["==", ["get", "stationId"], ""],
      );
    });
  });

  describe("updateGeographicSelectionStyling", () => {
    it("coordinates station and impact selection styling together", () => {
      const filterCalls = [];
      const mockMap = {
        getLayer: () => true,
        setFilter: (id, filter) => filterCalls.push({ id, filter }),
        setPaintProperty: () => {},
      };

      updateGeographicSelectionStyling(mockMap, {
        selectedStationId: "union",
        selection: { kind: "delay", id: "delay-456" },
      });

      assert.deepEqual(
        filterCalls.find((c) => c.id === "transit-station-selection")?.filter,
        ["==", ["get", "stationId"], "union"],
      );
      assert.deepEqual(
        filterCalls.find((c) => c.id === "transit-impacts-selection")?.filter,
        ["in", "delay-456", ["get", "allCardIds"]],
      );
    });
  });

  describe("applyGeographicDynamicState and applyDynamicDataAndFilters", () => {
    it("applies dynamic sources, line filter, and selection in a single call", () => {
      const sourcesUpdated = [];
      const paintCalls = [];
      const filterCalls = [];

      const mockMap = {
        getSource: (id) => ({
          setData: (data) => sourcesUpdated.push({ id, data }),
        }),
        getLayer: () => true,
        setPaintProperty: (id, prop, val) => paintCalls.push({ id, prop, val }),
        setFilter: (id, filter) => filterCalls.push({ id, filter }),
        hasImage: () => true,
      };

      const overlayData = {
        impactedLinks: { type: "FeatureCollection", features: [] },
        impactedStations: { type: "FeatureCollection", features: [] },
        impactBadges: { type: "FeatureCollection", features: [] },
        impactArrows: { type: "FeatureCollection", features: [] },
        trainMarkers: { type: "FeatureCollection", features: [] },
        commuteLinks: { type: "FeatureCollection", features: [] },
        commuteStations: { type: "FeatureCollection", features: [] },
      };

      applyGeographicDynamicState(mockMap, {
        overlayData,
        activeFilteredLine: "line-2",
        selectedStationId: "st-george",
        selection: { kind: "suspension", id: "susp-789" },
      });

      assert.equal(sourcesUpdated.length, 8);
      assert.ok(paintCalls.some((c) => c.id === "transit-routes" && c.prop === "line-opacity"));
      assert.ok(filterCalls.some((c) => c.id === "transit-station-selection"));
      assert.ok(filterCalls.some((c) => c.id === "transit-impacts-selection"));
    });

    it("applyDynamicDataAndFilters preserves positional argument contract", () => {
      const sourcesUpdated = [];
      const filterCalls = [];

      const mockMap = {
        getSource: (id) => ({
          setData: (data) => sourcesUpdated.push({ id, data }),
        }),
        getLayer: () => true,
        setPaintProperty: () => {},
        setFilter: (id, filter) => filterCalls.push({ id, filter }),
        hasImage: () => true,
      };

      const overlay = {
        impactedLinks: { type: "FeatureCollection", features: [] },
        impactedStations: { type: "FeatureCollection", features: [] },
        impactBadges: { type: "FeatureCollection", features: [] },
        impactArrows: { type: "FeatureCollection", features: [] },
        trainMarkers: { type: "FeatureCollection", features: [] },
        commuteLinks: { type: "FeatureCollection", features: [] },
        commuteStations: { type: "FeatureCollection", features: [] },
      };

      applyDynamicDataAndFilters(mockMap, overlay, "line-1", "finch", "card-1");

      assert.equal(sourcesUpdated.length, 8);
      assert.deepEqual(
        filterCalls.find((c) => c.id === "transit-station-selection")?.filter,
        ["==", ["get", "stationId"], "finch"],
      );
      assert.deepEqual(
        filterCalls.find((c) => c.id === "transit-impacts-selection")?.filter,
        ["in", "card-1", ["get", "allCardIds"]],
      );
    });
  });

  describe("installTransitLayers", () => {
    it("registers static and dynamic sources, installs 34 layers, and is idempotent", () => {
      const addedSources = {};
      const addedLayers = [];

      const mockMap = {
        getSource: (id) => addedSources[id],
        addSource: (id, config) => {
          addedSources[id] = { ...config, setData: (data) => { addedSources[id].data = data; } };
        },
        getLayer: (id) => addedLayers.find((l) => l.id === id),
        addLayer: (layer, beforeId) => {
          const index = beforeId ? addedLayers.findIndex((l) => l.id === beforeId) : -1;
          if (index >= 0) addedLayers.splice(index, 0, layer);
          else addedLayers.push(layer);
        },
        moveLayer: () => {},
        hasImage: () => false,
        addImage: () => {},
      };

      const mockCatalog = {
        features: [
          {
            type: "Feature",
            geometry: { type: "LineString", coordinates: [[0, 0], [1, 1]] },
            properties: { featureType: "link", lineId: "line-1", segmentId: "seg-1", stationAId: "stn-1", stationBId: "stn-2" },
          },
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: [0, 0] },
            properties: { featureType: "station", stationId: "stn-1", lineIds: ["line-1"], name: "Station 1" },
          },
        ],
      };

      installTransitLayers(mockMap, mockCatalog, "ttc", false, false);

      // Verify static sources added
      assert.ok(addedSources["transit-links"]);
      assert.ok(addedSources["transit-stations"]);
      assert.ok(addedSources["transit-line-badges"]);

      // Verify dynamic sources added
      assert.ok(addedSources["transit-impacts"]);
      assert.ok(addedSources["transit-impact-stations"]);
      assert.ok(addedSources["transit-impact-badges"]);
      assert.ok(addedSources["transit-commute-links"]);
      assert.ok(addedSources["transit-commute-stations"]);
      assert.ok(addedSources["transit-commute-walk"]);
      assert.ok(addedSources["transit-impact-arrows"]);
      assert.ok(addedSources["transit-train-markers"]);

      // Verify key layers added
      assert.ok(addedLayers.find((l) => l.id === "transit-routes"));
      assert.ok(addedLayers.find((l) => l.id === "transit-stations-outer"));
      assert.ok(addedLayers.find((l) => l.id === "transit-impacts-line"));
      assert.ok(addedLayers.find((l) => l.id === "transit-impact-badges"));
      assert.ok(addedLayers.find((l) => l.id === "transit-station-labels"));
      assert.ok(addedLayers.find((l) => l.id === "transit-train-markers-halo"));

      const layerCount = addedLayers.length;
      assert.equal(layerCount, 42, "Should install exactly 42 transit layers");
      // The commute route is an opaque cased band over every rest alert, so another line's alert
      // on shared track is covered; the route's own alerts are drawn again over it in a keyline,
      // under selected/raised alerts.
      const ids = addedLayers.map((l) => l.id);
      const walkLayer = addedLayers.find((l) => l.id === "transit-commute-walk");
      const commuteGlow = addedLayers.find((l) => l.id === "transit-commute-glow");
      const commuteCasing = addedLayers.find((l) => l.id === "transit-commute-casing");
      const commuteLine = addedLayers.find((l) => l.id === "transit-commute-line");
      const routeImpactKeyline = addedLayers.find((l) => l.id === "transit-commute-impacts-keyline");
      const routeImpactLine = addedLayers.find((l) => l.id === "transit-commute-impacts-line");
      const impactCasing = addedLayers.find((l) => l.id === "transit-impacts-casing");
      // Walking is drawn as round dots.
      assert.deepEqual(walkLayer?.paint["line-dasharray"], [0, 1.8]);
      assert.equal(walkLayer?.layout["line-cap"], "round");
      assert.equal(commuteLine.paint["line-opacity"], undefined, "the route band is opaque");
      // Each stretch is drawn in its own line's colour, as the base routes are.
      const routeColor = addedLayers.find((l) => l.id === "transit-routes").paint["line-color"];
      assert.deepEqual(commuteLine.paint["line-color"], routeColor);
      assert.deepEqual(commuteGlow.paint["line-color"], routeColor);
      assert.ok(ids.indexOf("transit-impacts-line") < ids.indexOf("transit-commute-glow"));
      assert.ok(ids.indexOf("transit-commute-glow") < ids.indexOf("transit-commute-casing"));
      assert.ok(ids.indexOf("transit-commute-casing") < ids.indexOf("transit-commute-line"));
      assert.ok(ids.indexOf("transit-commute-line") < ids.indexOf("transit-commute-walk"));
      assert.ok(ids.indexOf("transit-commute-walk") < ids.indexOf("transit-commute-impacts-keyline"));
      assert.ok(ids.indexOf("transit-commute-impacts-keyline") < ids.indexOf("transit-commute-impacts-line"));
      assert.ok(ids.indexOf("transit-commute-impacts-line") < ids.indexOf("transit-impacts-selection-glow"));
      // With no route on view, no alert is copied over the band.
      const routeFilter = featureFilter(routeImpactLine.filter, "layers[0].filter");
      assert.equal(routeFilter.filter({ zoom: 12 }, { type: 2, properties: { segmentId: "seg-1" } }), false);
      assert.deepEqual(routeImpactKeyline.filter, routeImpactLine.filter);
      // Transfer markers sit over the station dots and never on the route's ends.
      assert.ok(ids.indexOf("transit-stations-inner") < ids.indexOf("transit-commute-transfers"));
      const transferFilter = featureFilter(addedLayers.find((l) => l.id === "transit-commute-transfers").filter, "layers[0].filter");
      assert.equal(transferFilter.filter({ zoom: 12 }, { type: 1, properties: { isTransfer: true } }), true);
      assert.equal(transferFilter.filter({ zoom: 12 }, { type: 1, properties: { isTransfer: true, isDestination: true } }), false);
      assert.equal(transferFilter.filter({ zoom: 12 }, { type: 1, properties: {} }), false);
      assert.ok(ids.indexOf("transit-commute-stops") < ids.indexOf("transit-stations-outer"));

      // The selected alert's glow sits under its band, and both are wider than
      // the alert line so the selection shows beside its glyphs.
      const glow = addedLayers.find((l) => l.id === "transit-impacts-selection-glow");
      const band = addedLayers.find((l) => l.id === "transit-impacts-selection");
      assert.ok(addedLayers.indexOf(glow) < addedLayers.indexOf(band));
      const widthAt = (layer, zoom) => createExpression(layer.paint["line-width"], "paint.line-width").value
        .evaluateWithoutErrorHandling({ zoom }, { properties: {} });
      const line = addedLayers.find((l) => l.id === "transit-impacts-line");
      for (const zoom of [9, 14, 17]) {
        assert.ok(widthAt(band, zoom) >= 2.5 * widthAt(line, zoom), `band at zoom ${zoom}`);
        assert.ok(widthAt(glow, zoom) > widthAt(band, zoom), `glow at zoom ${zoom}`);
        assert.ok(widthAt(commuteLine, zoom) > widthAt(impactCasing, zoom), `commute line wider than alert casing at zoom ${zoom}`);
        assert.ok(widthAt(commuteCasing, zoom) > widthAt(commuteLine, zoom), `commute casing wider than commute line at zoom ${zoom}`);
        assert.ok(widthAt(commuteGlow, zoom) > widthAt(commuteCasing, zoom), `commute glow wider than commute casing at zoom ${zoom}`);
        // The route's own alert shows inside the band with blue on both sides of its keyline.
        assert.ok(widthAt(routeImpactKeyline, zoom) > widthAt(routeImpactLine, zoom), `route alert keyline at zoom ${zoom}`);
        assert.ok(widthAt(commuteLine, zoom) - widthAt(routeImpactKeyline, zoom) >= 4, `band edge beside the route alert at zoom ${zoom}`);
      }
      // Commute start/end markers and bold labels sit at the very top of the stack (above alert
      // overlap badges, line badges, vehicles, and regular station labels) and render only for
      // origin and destination stations.
      assert.ok(ids.indexOf("transit-impact-badges") < ids.indexOf("transit-commute-stations"));
      assert.ok(ids.indexOf("transit-commute-stations") < ids.indexOf("transit-commute-endpoints"));
      assert.ok(ids.indexOf("transit-commute-endpoints") < ids.indexOf("transit-commute-endpoint-labels"));
      const endpointFilter = featureFilter(
        addedLayers.find((l) => l.id === "transit-commute-stations").filter,
        "layers[0].filter",
      );
      assert.equal(endpointFilter.filter({ zoom: 12 }, { properties: { isOrigin: true, isDestination: false } }), true);
      assert.equal(endpointFilter.filter({ zoom: 12 }, { properties: { isOrigin: false, isDestination: true } }), true);
      assert.equal(endpointFilter.filter({ zoom: 12 }, { properties: { isOrigin: false, isDestination: false } }), false);
      const endpointLayer = addedLayers.find((l) => l.id === "transit-commute-endpoints");
      const endpointImage = createExpression(endpointLayer.layout["icon-image"], "layout.icon-image");
      assert.equal(endpointImage.result, "success");
      assert.equal(endpointImage.value.evaluateWithoutErrorHandling({ zoom: 12 }, { properties: { isOrigin: true, isDestination: false } }), "commute-endpoint-origin");
      assert.equal(endpointImage.value.evaluateWithoutErrorHandling({ zoom: 12 }, { properties: { isOrigin: false, isDestination: true } }), "commute-endpoint-destination");
      const endpointLabels = addedLayers.find((l) => l.id === "transit-commute-endpoint-labels");
      assert.equal(endpointLabels.layout["text-allow-overlap"], true);
      assert.equal(endpointLabels.layout["text-ignore-placement"], false);
      assert.equal(createExpression(endpointLabels.layout["text-radial-offset"], "layout.text-radial-offset").result, "success");

      // Station names take their placement from the station, and alert badges keep names clear.
      assert.ok(addedSources["transit-stations"].data.features[0].properties.labelPlacements.length >= 2);
      assert.equal(addedSources["transit-stations"].promoteId, "stationId");
      assert.equal(addedLayers.find((l) => l.id === "transit-impact-badges").layout["icon-ignore-placement"], false);

      // Alert badges draw small at a phone's Center view (zoom 9) and full size from desktop's (10.56),
      // and the chooser measures them as drawn.
      const badgeSize = createExpression(addedLayers.find((l) => l.id === "transit-impact-badges").layout["icon-size"], "layout.icon-size");
      assert.equal(badgeSize.result, "success");
      for (const [zoom, scale] of [[8, 0.6], [9, 0.6], [9.75, 0.8], [10.5, 1], [14, 1]]) {
        assert.ok(Math.abs(badgeSize.value.evaluate({ zoom }) - scale) < 1e-9, `badge size at zoom ${zoom}`);
        assert.ok(Math.abs(geographicImpactBadgeScale("ttc", zoom) - scale) < 1e-9, `badge scale at zoom ${zoom}`);
      }
      // GO/UP's whole network fits further out: zoom 7 on a phone, 8.07 on desktop.
      assert.equal(geographicImpactBadgeScale("regional", 7), 0.6);
      assert.equal(geographicImpactBadgeScale("regional", 8.07), 1);

      // The raised alert (a hovered chooser row's, else the selected one) draws
      // over the alert line and under its arrows. Its layers' paint never
      // changes: feature state shows the alert's own colour and dash at once.
      assert.ok(ids.indexOf("transit-impacts-line") < ids.indexOf("transit-impacts-raised-base"));
      assert.ok(ids.indexOf("transit-impacts-raised-base") < ids.indexOf("transit-impacts-raised"));
      assert.ok(ids.indexOf("transit-impacts-raised-planned") < ids.indexOf("transit-impact-arrows-casing"));
      assert.equal(addedSources["transit-impacts"].promoteId, "segmentId");
      assert.equal(addedSources["transit-impact-stations"].promoteId, "stationId");
      assert.equal(addedSources["transit-impact-arrows"].promoteId, "arrowId");
      const paintAt = (layerId, name, featureState, properties = {}) => createExpression(
        addedLayers.find((l) => l.id === layerId).paint[name], `paint.${name}`,
      ).value.evaluateWithoutErrorHandling({ zoom: 14 }, { properties }, featureState);
      assert.equal(paintAt("transit-impacts-raised", "line-opacity", {}), 0);
      assert.equal(paintAt("transit-impacts-raised", "line-opacity", { raised: "delay" }), 1);
      assert.equal(paintAt("transit-impacts-raised-planned", "line-opacity", { raised: "delay" }), 0);
      assert.equal(paintAt("transit-impacts-raised-planned", "line-opacity", { raised: "planned-closure" }), 1);
      assert.equal(paintAt("transit-impacts-raised-base", "line-opacity", { raised: "planned-closure" }), 1);
      assert.deepEqual(addedLayers.find((l) => l.id === "transit-impacts-raised-planned").paint["line-dasharray"], [2.5, 1.8]);
      // Hover outlines draw at their eased `hover` amount (createGeographicImpactHoverFade).
      for (const layerId of ["transit-impacts-hover-edge", "transit-impacts-hover-core"]) {
        assert.equal(paintAt(layerId, "line-opacity", {}), 0);
        assert.equal(paintAt(layerId, "line-opacity", { hover: 0.4 }), 0.4);
        assert.equal(paintAt(layerId, "line-opacity", { hover: 1 }), 1);
      }
      assert.equal(paintAt("transit-station-impacts-hover", "circle-stroke-opacity", {}), 0);
      assert.equal(paintAt("transit-station-impacts-hover", "circle-stroke-opacity", { hover: 1 }), 0.95);
      assert.ok(Math.abs(paintAt("transit-station-impacts-hover", "circle-stroke-opacity", { hover: 0.5 }) - 0.475) < 1e-9);
      // A route's own alert keyline turns from its dark keyline to white as it fades in.
      const keyline = (hover) => paintAt("transit-commute-impacts-keyline", "line-color", { hover });
      assert.deepEqual([keyline(0).r, keyline(1).r], [keyline(0).r, 248 / 255]);
      assert.ok(keyline(0.5).r > keyline(0).r && keyline(0.5).r < keyline(1).r);
      assert.equal(paintAt("transit-station-impacts-raised", "circle-stroke-opacity", { raised: "suspension" }), 0.95);
      // An arrow shows by default only if it is the drawn alert's, unless feature state says otherwise.
      assert.equal(paintAt("transit-impact-arrows", "icon-opacity", {}, { isDefault: false, isSelected: false }), 0);
      assert.equal(paintAt("transit-impact-arrows", "icon-opacity", {}, { isDefault: true, isSelected: false }), 0.85);
      assert.equal(paintAt("transit-impact-arrows", "icon-opacity", { shown: true }, { isDefault: false, isSelected: false }), 0.85);
      assert.equal(paintAt("transit-impact-arrows", "icon-opacity", { shown: false }, { isDefault: true, isSelected: false }), 0);

      // Station hover: a ring under the station marker, a lifted name that
      // always draws, and a pointer target a little larger than the marker.
      assert.ok(ids.indexOf("transit-station-hover") < ids.indexOf("transit-stations-outer"));
      const hoverLabel = addedLayers.find((l) => l.id === "transit-station-labels-hover");
      assert.ok(ids.indexOf("transit-station-labels") < ids.indexOf("transit-station-labels-hover"));
      assert.equal(hoverLabel.layout["text-allow-overlap"], true);
      assert.deepEqual(hoverLabel.layout["text-size"], addedLayers.find((l) => l.id === "transit-station-labels").layout["text-size"]);
      assert.ok(addedLayers.find((l) => l.id === "transit-station-labels").layout["text-variable-anchor-offset"]);
      const hit = addedLayers.find((l) => l.id === "transit-stations-hit");
      assert.equal(hit.paint["circle-opacity"], 0);

      // Line breadcrumbs: each line's authored badge along it, under station markers.
      const breadcrumbs = addedLayers.find((l) => l.id === "transit-line-breadcrumbs");
      assert.equal(breadcrumbs.source, "transit-line-breadcrumbs");
      assert.ok(addedSources["transit-line-breadcrumbs"]);
      // Always drawn, so collisions never thin them unevenly.
      assert.equal(breadcrumbs.layout["icon-allow-overlap"], true);
      // Only the current zoom level's set shows.
      const filter = featureFilter(breadcrumbs.filter, "layers[0].filter");
      const showsLevel = (zoom, level) => filter.filter({ zoom }, { properties: { level } });
      assert.equal(showsLevel(9.5, 0), true);
      assert.equal(showsLevel(9.5, 1), false);
      assert.equal(showsLevel(12.7, 3), true);
      assert.equal(showsLevel(12.7, 2), false);
      assert.equal(showsLevel(19, 8), true);
      const sprite = (expression, lineId) => createExpression(expression, "layout.icon-image").value
        .evaluateWithoutErrorHandling({ zoom: 12 }, { properties: { lineId } });
      assert.equal(sprite(breadcrumbs.layout["icon-image"], "line-1"), "line-badge-1");
      assert.equal(sprite(lineBreadcrumbSpriteExpression("regional"), "regional-ki"), "line-badge-KI");
      // Dimmed with the other lines under a line filter (evaluated at zoom 13, fully faded in).
      assert.equal(evaluateOpacity(lineBreadcrumbOpacityExpression("line-1"), { lineId: "line-2" }), 0.2);
      assert.equal(evaluateOpacity(lineBreadcrumbOpacityExpression("line-1"), { lineId: "line-1" }), 1);

      // Station names show sooner and larger (TTC from zoom 10.5).
      const labels = addedLayers.find((l) => l.id === "transit-station-labels");
      assert.equal(labels.minzoom, 10.5);

      // Verify idempotency on second call
      installTransitLayers(mockMap, mockCatalog, "ttc", false, false);
      assert.equal(addedLayers.length, layerCount, "Second call should not re-add existing layers");
    });

    it("scopes line badges to the active network, caches sprite ImageData, and defers commute pins and train markers", () => {
      const previousDocument = globalThis.document;
      let canvasesCreated = 0;
      const stubContext = () => ({
        scale() {},
        save() {},
        restore() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        arc() {},
        roundRect() {},
        ellipse() {},
        bezierCurveTo() {},
        closePath() {},
        stroke() {},
        fill() {},
        fillText() {},
        createLinearGradient: () => ({ addColorStop() {} }),
        getImageData: (_x, _y, width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      });
      globalThis.document = {
        createElement: (tag) => {
          if (tag === "canvas") canvasesCreated += 1;
          return { width: 0, height: 0, getContext: () => stubContext() };
        },
      };

      const makeMockMap = () => {
        const addedSources = {};
        const addedLayers = [];
        const addedImages = new Map();
        return {
          addedImages,
          getSource: (id) => addedSources[id],
          addSource: (id, config) => {
            addedSources[id] = { ...config, setData: (data) => { addedSources[id].data = data; } };
          },
          getLayer: (id) => addedLayers.find((l) => l.id === id),
          addLayer: (layer) => { addedLayers.push(layer); },
          moveLayer: () => {},
          hasImage: (id) => addedImages.has(id),
          addImage: (id, data, options) => { addedImages.set(id, { data, options }); },
          getContainer: () => null,
        };
      };

      const ttcCatalog = {
        network: "ttc",
        features: [
          {
            type: "Feature",
            geometry: { type: "LineString", coordinates: [[-79.38, 43.65], [-79.38, 43.66]] },
            properties: { featureType: "link", lineId: "line-1", segmentId: "seg-1", stationAId: "stn-1", stationBId: "stn-2" },
          },
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: [-79.38, 43.65] },
            properties: { featureType: "station", stationId: "stn-1", lineIds: ["line-1"], name: "Station 1" },
          },
        ],
      };

      try {
        // 1. TTC mount: registers arrows + 5 TTC badges only (no regional badges, no commute pins, no train markers).
        const map1 = makeMockMap();
        installTransitLayers(map1, ttcCatalog, "ttc", false, false);
        assert.ok(map1.addedImages.has("direction-arrow"));
        assert.ok(map1.addedImages.has("direction-arrow-bidirectional"));
        assert.ok(map1.addedImages.has("line-badge-1"));
        assert.ok(!map1.addedImages.has("line-badge-LW"), "TTC mount must not register regional line badges");
        assert.ok(!map1.addedImages.has("commute-endpoint-origin"), "commute pins deferred when no commute preview");
        assert.ok(!map1.addedImages.has("commute-endpoint-destination"));

        // 2. Second TTC mount: reuses cached sprite ImageData without drawing any new canvases.
        const canvasesAfterFirstMount = canvasesCreated;
        const map2 = makeMockMap();
        installTransitLayers(map2, ttcCatalog, "ttc", true, false);
        assert.equal(canvasesCreated, canvasesAfterFirstMount, "second mount reuses cached static sprite ImageData");
        assert.ok(map2.addedImages.has("line-badge-1"));

        // 3. Commute pins register lazily when commute stations data arrives.
        updateGeographicDynamicSources(map2, {
          impactedLinks: EMPTY_GEOJSON_FEATURE_COLLECTION,
          impactedStations: EMPTY_GEOJSON_FEATURE_COLLECTION,
          impactBadges: EMPTY_GEOJSON_FEATURE_COLLECTION,
          impactArrows: EMPTY_GEOJSON_FEATURE_COLLECTION,
          trainMarkers: EMPTY_GEOJSON_FEATURE_COLLECTION,
          commuteLinks: EMPTY_GEOJSON_FEATURE_COLLECTION,
          commuteStations: {
            type: "FeatureCollection",
            features: [{ type: "Feature", geometry: { type: "Point", coordinates: [-79.38, 43.65] }, properties: { stationId: "stn-1", isOrigin: true } }],
          },
          commuteWalk: EMPTY_GEOJSON_FEATURE_COLLECTION,
        });
        assert.ok(map2.addedImages.has("commute-endpoint-origin"));
        assert.ok(map2.addedImages.has("commute-endpoint-destination"));
      } finally {
        globalThis.document = previousDocument;
      }
    });
  });
});
