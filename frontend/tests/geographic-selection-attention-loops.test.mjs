import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createGeographicSelectionAttention } from "../src/components/geographic-selection-attention-loops.ts";
import { SURFACE_SELECTION_PREFIXES } from "../src/components/geographic-surface-selection-sync.ts";
import { surfaceSelectionLayerIds } from "../src/components/geographic-surface-selection-layers.ts";
import {
  ATTENTION_BREATHE_HIGH_OPACITY,
  ATTENTION_INTRO_DURATION_MS,
  ATTENTION_PEAK_OPACITY,
  ATTENTION_STATIC_OPACITY,
} from "../src/app/geographic-selection-attention.ts";
import { announceMapSelectionIntro, forgetMapSelectionIntro, whenMapSelectionIntroStarts } from "../src/app/selection-intro-sync.ts";
import { createFakeMap } from "./helpers/fake-maplibre-map.mjs";

// Plan 21, H7c: the Map View's selection flash and breathe (docs/map-renderer-parity.md
// rules 6 and 15), driven over a fake map with a hand-run display clock.

// selection-intro-sync checks for a card's waiter a frame late; run that frame at once.
globalThis.window = {
  requestAnimationFrame: (callback) => { callback(0); return 0; },
  cancelAnimationFrame: () => undefined,
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (id) => clearTimeout(id),
};

const RAIL_BAND = "transit-impacts-selection";
const RAIL_LAYERS = [RAIL_BAND, "transit-impacts-selection-glow", "transit-station-impacts-selection"];
const BUS = surfaceSelectionLayerIds("transit-bus");

/** Display frames the loops ask for, run by hand. */
function displayFrames() {
  let nextId = 1;
  const queue = new Map();
  return {
    request(callback) {
      const id = nextId;
      nextId += 1;
      queue.set(id, callback);
      return id;
    },
    cancel: (id) => queue.delete(id),
    get waiting() {
      return queue.size;
    },
    run(now) {
      const callbacks = [...queue.values()];
      queue.clear();
      for (const callback of callbacks) callback(now);
    },
  };
}

function setup({ ready = true, selection = null } = {}) {
  const fake = createFakeMap({ layers: [...RAIL_LAYERS, BUS.outline, BUS.stopRing] });
  const frames = displayFrames();
  const clock = { now: 1000 };
  const state = { ready, selection };
  const attention = createGeographicSelectionAttention({
    map: () => fake.map,
    ready: () => state.ready,
    selection: () => state.selection,
  }, { surfacePrefixes: SURFACE_SELECTION_PREFIXES, frames, now: () => clock.now });
  /** The last opacity written to a layer (unwrapped from the network fade). */
  const opacity = (layer, property = "line-opacity") => {
    const write = fake.paint.findLast((entry) => entry.layer === layer && entry.property === property);
    return write ? write.value[2] : undefined;
  };
  /** Runs display frames every 16 ms up to `until`. */
  const runUntil = (until) => {
    while (frames.waiting > 0 && clock.now < until) {
      clock.now += 16;
      frames.run(clock.now);
    }
  };
  return { fake, frames, clock, state, attention, opacity, runUntil };
}

/** When the selected alert's card is told its glow starts, as the card waits for it. */
function watchCard(selection) {
  announceMapSelectionIntro(selection);
  const told = [];
  const cancel = whenMapSelectionIntroStarts(selection, (startTime) => told.push(startTime));
  return { told, done: () => { cancel(); forgetMapSelectionIntro(selection); } };
}

/** What a card selected now would be told: the flash's start, or null for none. */
function askCard(selection) {
  let told;
  whenMapSelectionIntroStarts(selection, (startTime) => { told = startTime; })();
  return told;
}

const DELAY = { kind: "delay", id: "delay-1" };
const select = (overrides = {}) => ({
  key: "delay:delay-1:1", generation: 1, introKey: "delay-1", hasCameraFlight: false,
  introduced: false, staticFallback: false, ...overrides,
});

describe("the selected alert's attention", () => {
  it("is drawn at nothing while its camera flies, and flashes once the camera lands", () => {
    const { attention, frames, clock, opacity, runUntil, state } = setup({ selection: DELAY });
    const card = watchCard(DELAY);
    const frame = attention.rail.select(DELAY, select({ hasCameraFlight: true }));
    assert.equal(frame.state, "camera-flight");
    assert.equal(opacity(RAIL_BAND), 0, "nothing drawn during the flight");
    assert.equal(opacity("transit-station-impacts-selection", "circle-stroke-opacity"), 0);
    assert.equal(frames.waiting, 0, "no frame loop during the flight");
    assert.deepEqual(card.told, [], "the card waits for the landing");

    clock.now = 1800;
    attention.landed();
    assert.deepEqual(card.told, [1800], "the card glows from the landing");
    assert.equal(frames.waiting, 1, "the intro runs");
    runUntil(1800 + 500);
    assert.ok(opacity(RAIL_BAND) > 0.9, `flashing at ${opacity(RAIL_BAND)}`);
    runUntil(1800 + ATTENTION_INTRO_DURATION_MS + 1200);
    assert.equal(opacity(RAIL_BAND), ATTENTION_BREATHE_HIGH_OPACITY, "then breathes");
    assert.equal(frames.waiting, 1, "the breathe keeps running while selected");

    state.selection = null;
    attention.rail.deselect();
    assert.equal(frames.waiting, 0, "closing it stops the loop");
    assert.equal(opacity(RAIL_BAND), 0, "and hides the band at once");
    card.done();
  });

  it("flashes at once when the camera is already there, and tells the card once", () => {
    const { attention, frames, clock, opacity } = setup({ selection: DELAY });
    const card = watchCard(DELAY);
    const frame = attention.rail.select(DELAY, select());
    assert.equal(frame.state, "intro");
    assert.equal(opacity(RAIL_BAND), 0, "the intro eases in from nothing");
    assert.deepEqual(card.told, [1000]);
    assert.equal(frames.waiting, 1);

    // A poll redraws the same selection: no new intro, and the card is not told again.
    clock.now = 1500;
    frames.run(clock.now);
    const flashing = opacity(RAIL_BAND);
    assert.equal(attention.rail.select(DELAY, select()).state, "intro");
    assert.equal(opacity(RAIL_BAND), flashing, "the cadence carries on");
    assert.equal(askCard(DELAY), 1000, "the card is not told again");

    // A landing with no flight waiting changes nothing.
    attention.landed();
    assert.deepEqual(card.told, [1000]);
    card.done();
  });

  it("goes straight to the breathe for a selection introduced on the System Map", () => {
    const { attention, opacity } = setup({ selection: DELAY });
    const card = watchCard(DELAY);
    const frame = attention.rail.select(DELAY, select({ introduced: true }));
    assert.equal(frame.state, "breathe");
    assert.ok(opacity(RAIL_BAND) > 0, "no ease in from nothing");
    assert.deepEqual(card.told, [null], "no flash for the card to follow");
    card.done();
  });

  it("keeps its cadence through a linked hop, flight included", () => {
    const { attention, frames, clock, opacity } = setup({ selection: DELAY });
    attention.rail.select(DELAY, select());
    clock.now = 1000 + ATTENTION_INTRO_DURATION_MS + 300;
    frames.run(clock.now);
    const before = opacity(RAIL_BAND);

    const planned = { kind: "planned-closure", id: "planned-1" };
    const card = watchCard(planned);
    const frame = attention.rail.select(planned, select({
      key: "planned-closure:planned-1:2", generation: 2, introKey: "delay-1", hasCameraFlight: true,
    }));
    assert.equal(frame.state, "breathe", "no intro and no wait for the flight");
    assert.equal(opacity(RAIL_BAND), before);
    assert.equal(frames.waiting, 1);
    assert.deepEqual(card.told, [null], "the card glows on its own");
    attention.landed();
    assert.equal(opacity(RAIL_BAND), before, "the landing restarts nothing");
    card.done();
  });

  it("is drawn still under reduced motion, on phones and on a hidden page, with no frame loop", () => {
    const { attention, frames, opacity } = setup({ selection: DELAY });
    const card = watchCard(DELAY);
    const frame = attention.rail.select(DELAY, select({ staticFallback: true }));
    assert.equal(frame.state, "static-fallback");
    assert.equal(opacity(RAIL_BAND), ATTENTION_STATIC_OPACITY);
    assert.equal(frames.waiting, 0);
    assert.deepEqual(card.told, [null]);

    // The page shown again on desktop: the breathe joins.
    attention.rail.refresh(DELAY, 1, false);
    assert.equal(frames.waiting, 1);
    attention.rail.refresh(DELAY, 1, true);
    assert.equal(frames.waiting, 0, "hidden again: the loop stops");
    card.done();
  });

  it("waits for no landing on a phone: drawn still at once, flight or not", () => {
    const { attention, frames, fake } = setup({ selection: DELAY });
    const frame = attention.rail.select(DELAY, select({ hasCameraFlight: true, staticFallback: true }));
    assert.equal(frame.state, "static-fallback");
    const writes = fake.paint.length;
    attention.landed();
    assert.equal(fake.paint.length, writes, "the landing draws nothing more");
    assert.equal(frames.waiting, 0);
  });

  it("tells the card when the page hid during the flight, at the landing", () => {
    const { attention, frames, opacity } = setup({ selection: DELAY });
    const card = watchCard(DELAY);
    attention.rail.select(DELAY, select({ hasCameraFlight: true }));
    attention.rail.refresh(DELAY, 1, true);
    assert.equal(opacity(RAIL_BAND), ATTENTION_STATIC_OPACITY);
    attention.landed();
    assert.deepEqual(card.told, [null], "no flash, so the card glows on its own");
    assert.equal(frames.waiting, 0);
    card.done();
  });

  it("starts over for another network's layers, and draws nothing before the map is ready", () => {
    const { attention, frames, opacity, state, fake } = setup({ selection: DELAY, ready: false });
    attention.rail.select(DELAY, select());
    assert.equal(fake.paint.length, 0, "not ready: nothing written");
    state.ready = true;
    attention.rail.reset();
    assert.equal(frames.waiting, 0);
    attention.rail.select(DELAY, select());
    assert.equal(opacity(RAIL_BAND), 0, "a fresh intro, from nothing");
    assert.equal(frames.waiting, 1);
    attention.surface.select("stop:100", { cameraFlying: false, introduced: false, staticFallback: false });
    assert.equal(frames.waiting, 2);
    attention.stop();
    assert.equal(frames.waiting, 0, "unmounting stops every loop");
  });
});

describe("the selected surface route or stop's attention", () => {
  const surface = { cameraFlying: false, introduced: false, staticFallback: false };

  it("waits for the camera like an alert, then flashes and breathes until closed", () => {
    const { attention, frames, clock, opacity, runUntil } = setup();
    attention.surface.select("route:bus:29", { ...surface, cameraFlying: true });
    assert.equal(opacity(BUS.outline), 0, "nothing drawn during the flight");
    assert.equal(opacity(BUS.stopRing, "circle-stroke-opacity"), 0);
    assert.equal(frames.waiting, 0);

    // The same selection asked for again (a file loading) is not a new one.
    attention.surface.select("route:bus:29", { ...surface, cameraFlying: false });
    assert.equal(frames.waiting, 0, "still waiting for its landing");

    clock.now = 2000;
    attention.landed();
    assert.equal(frames.waiting, 1);
    runUntil(2000 + 500);
    assert.ok(opacity(BUS.outline) > 0.95 * ATTENTION_PEAK_OPACITY, `flashing at ${opacity(BUS.outline)}`);
    runUntil(2000 + ATTENTION_INTRO_DURATION_MS + 1200);
    assert.equal(opacity(BUS.outline), ATTENTION_BREATHE_HIGH_OPACITY);
    assert.equal(attention.surface.frame().state, "breathe", "a freshly drawn layer starts in step");

    attention.surface.deselect();
    assert.equal(frames.waiting, 0);
    assert.equal(attention.surface.frame().state, "idle");
  });

  it("flashes again for a new selection, and goes straight to the breathe for an inherited one", () => {
    const { attention, frames } = setup();
    assert.equal(attention.surface.select("stop:100", surface).state, "intro");
    assert.equal(attention.surface.select("stop:200", { ...surface, introduced: true }).state, "breathe");
    assert.equal(frames.waiting, 1, "one loop, not two");
    assert.equal(attention.surface.select("stop:300", { ...surface, staticFallback: true }).state, "static-fallback");
    assert.equal(frames.waiting, 0, "still on phones and under reduced motion");
  });

  it("lands apart from the alert: each waits only for its own flight", () => {
    const { attention, frames } = setup({ selection: DELAY });
    attention.rail.select(DELAY, select());
    attention.surface.select("stop:100", { ...surface, cameraFlying: true });
    assert.equal(frames.waiting, 1, "the alert flashes, the stop waits");
    attention.landed();
    assert.equal(frames.waiting, 2, "the stop's flash joins");
  });
});
