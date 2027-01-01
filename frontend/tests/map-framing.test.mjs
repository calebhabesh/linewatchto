import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mapFocusTargetKey, selectedMapElements } from "../src/app/map-selection-framing.ts";

globalThis.CSS ??= { escape: (value) => String(value) };

/** A root that records the selectors it is asked for and returns one element per selector. */
function recordingRoot() {
  const queries = [];
  return {
    queries,
    querySelectorAll(selector) {
      queries.push(selector);
      return selector.split(", ").map((part) => ({ selector: part }));
    },
    querySelector(selector) {
      queries.push(selector);
      return { selector };
    },
  };
}

const alert = { kind: "delay", id: "delay-1" };
const commute = { id: "commute-1", legId: "leg-2" };

describe("System Map selection framing", () => {
  it("keys framing by what is selected, and frames again when an alert is reselected", () => {
    const state = { selection: alert, selectedStationId: "union", commutePathPreview: commute };
    assert.equal(mapFocusTargetKey(state, 0), "delay:delay-1:0");
    assert.equal(mapFocusTargetKey(state, 1), "delay:delay-1:1");
    assert.equal(mapFocusTargetKey({ ...state, selection: null }, 4), "station:union");
    assert.equal(
      mapFocusTargetKey({ selection: null, selectedStationId: null, commutePathPreview: commute }, 0),
      "commute:commute-1:leg-2",
    );
    assert.equal(mapFocusTargetKey({ selection: null, selectedStationId: null }, 0), null);
  });

  it("frames an alert by its tubes, emphasis and station markers, never its moving glyphs", () => {
    const root = recordingRoot();
    const elements = selectedMapElements(root, { selection: alert, selectedStationId: null });
    assert.deepEqual(elements.map((element) => element.selector), [
      '[data-selected-impact-emphasis="delay-1"]',
      '[data-map-impact-id="delay-1"] > .asset-alert-path',
      '[data-station-impact-selection-id="delay-1"]',
    ]);
  });

  it("adds a commute's highlighted alert copy while a commute preview is open", () => {
    const root = recordingRoot();
    const elements = selectedMapElements(root, {
      selection: alert,
      selectedStationId: null,
      commutePathPreview: commute,
    });
    assert.ok(elements.some((element) => element.selector === '[data-selected-commute-impact-overlay="delay-1"]'));
  });

  it("frames every anchor of a selected station, then a commute route", () => {
    const station = recordingRoot();
    selectedMapElements(station, { selection: null, selectedStationId: "bloor-yonge" });
    assert.deepEqual(station.queries, ['[data-map-selected-station-id="bloor-yonge"]']);

    const route = recordingRoot();
    selectedMapElements(route, { selection: null, selectedStationId: null, commutePathPreview: commute });
    assert.deepEqual(route.queries, ['[data-commute-path-preview="commute-1"]']);
  });

  it("frames a one-station preview (a past station alert) by its end marker, which draws no route", () => {
    const blip = { selector: "blip" };
    const root = {
      querySelector: () => null,
      querySelectorAll: (selector) => (selector === '[data-commute-path-preview-endpoint="alert-history-x"]' ? [blip] : []),
    };
    const preview = { id: "alert-history-x", legId: "outbound" };
    assert.deepEqual(selectedMapElements(root, { selection: null, selectedStationId: null, commutePathPreview: preview }), [blip]);
  });
});

