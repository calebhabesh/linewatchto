import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  createVehicleGlide,
  sampleVehicleGlide,
  vehicleGlideBearing,
  vehicleGlideDurationMs,
  vehicleGlideMeters,
} from "../src/components/geographic-vehicle-glide.ts";

function car(key, lng, lat, bearing = 90, extra = {}) {
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: [lng, lat] },
    properties: { key, bearing, state: "live", ...extra },
  };
}

function collection(...features) {
  return { type: "FeatureCollection", features };
}

/** A glide on a hand-wound clock, recording what it draws. */
function harness({ reduced = false } = {}) {
  let time = 0;
  let pending = null;
  const writes = [];
  const glide = createVehicleGlide((data) => writes.push(data), {
    now: () => time,
    requestFrame: (callback) => {
      pending = callback;
      return 1;
    },
    cancelFrame: () => {
      pending = null;
    },
    reducedMotion: () => reduced,
  });
  return {
    glide,
    writes,
    last: () => writes.at(-1),
    /** Moves the clock on and runs the frame, if one is asked for. */
    frame(ms) {
      time += ms;
      const callback = pending;
      pending = null;
      callback?.();
    },
    framePending: () => pending !== null,
  };
}

const point = (data, key) => data.features.find((feature) => feature.properties.key === key);

describe("vehicle glide", () => {
  it("keeps the train markers' 650 to 1,200 ms by distance", () => {
    assert.equal(vehicleGlideDurationMs(20), 650);
    assert.equal(vehicleGlideDurationMs(300), 900);
    assert.equal(vehicleGlideDurationMs(900), 1_200);
    const meters = vehicleGlideMeters({ lng: -79.4, lat: 43.65 }, { lng: -79.4, lat: 43.651 });
    assert.ok(Math.abs(meters - 111) < 1, `${meters}`);
  });

  it("turns the short way round", () => {
    assert.equal(vehicleGlideBearing(350, 10, 0.5), 0);
    assert.equal(vehicleGlideBearing(10, 350, 0.25), 5);
    assert.equal(vehicleGlideBearing(90, 270, 1), 270);
    assert.equal(vehicleGlideBearing(null, 90, 0.5), 90);
    assert.equal(vehicleGlideBearing(90, null, 0.5), null);
  });

  it("glides a vehicle that moved, then rests on the report without asking for frames", () => {
    const run = harness();
    run.glide.set(collection(car("a", -79.4, 43.65)));
    assert.equal(run.framePending(), false, "a first report is drawn where it is");
    // About 111 m north: 650 ms.
    run.glide.set(collection(car("a", -79.4, 43.651, 0)));
    assert.equal(point(run.last(), "a").geometry.coordinates[1], 43.65, "starts where it was drawn");
    run.frame(325);
    const half = point(run.last(), "a");
    assert.ok(Math.abs(half.geometry.coordinates[1] - 43.6505) < 1e-9);
    assert.equal(half.properties.bearing, 45, "the point turns as it goes");
    assert.equal(half.properties.glideFade, 1);
    run.frame(400);
    const rest = point(run.last(), "a");
    assert.deepEqual(rest.geometry.coordinates, [-79.4, 43.651]);
    assert.equal(rest.properties.glideFade, undefined, "at rest the report is drawn as it came");
    assert.equal(run.framePending(), false, "nothing animates at rest");
  });

  it("fades a jump of more than a kilometre instead of racing across the map", () => {
    const run = harness();
    run.glide.set(collection(car("a", -79.4, 43.65)));
    run.glide.set(collection(car("a", -79.4, 43.67)));
    run.frame(125);
    let drawn = point(run.last(), "a");
    assert.deepEqual(drawn.geometry.coordinates, [-79.4, 43.65], "fades out where it was");
    assert.equal(drawn.properties.glideFade, 0.5);
    run.frame(250);
    drawn = point(run.last(), "a");
    assert.deepEqual(drawn.geometry.coordinates, [-79.4, 43.67], "fades in where it is");
    assert.equal(drawn.properties.glideFade, 0.5);
    run.frame(200);
    assert.equal(run.framePending(), false);
  });

  it("carries on through an age tick and starts a new report from where it is drawn", () => {
    const run = harness();
    run.glide.set(collection(car("a", -79.4, 43.65)));
    run.glide.set(collection(car("a", -79.4, 43.651)));
    run.frame(325);
    // An age tick: same place, stale now. The glide carries on, with the new state.
    run.glide.set(collection(car("a", -79.4, 43.651, 90, { state: "stale" })));
    let drawn = point(run.last(), "a");
    assert.ok(Math.abs(drawn.geometry.coordinates[1] - 43.6505) < 1e-9);
    assert.equal(drawn.properties.state, "stale");
    // A new report mid-glide: from the drawn spot, not the old report or the old target.
    run.glide.set(collection(car("a", -79.4, 43.652)));
    drawn = point(run.last(), "a");
    assert.ok(Math.abs(drawn.geometry.coordinates[1] - 43.6505) < 1e-9);
    run.frame(1_200);
    assert.deepEqual(point(run.last(), "a").geometry.coordinates, [-79.4, 43.652]);
  });

  it("jumps under Reduce Motion, and for vehicles it has not drawn", () => {
    const run = harness({ reduced: true });
    run.glide.set(collection(car("a", -79.4, 43.65)));
    run.glide.set(collection(car("a", -79.4, 43.651), car("b", -79.3, 43.7)));
    assert.equal(run.framePending(), false);
    assert.deepEqual(point(run.last(), "a").geometry.coordinates, [-79.4, 43.651]);
    assert.deepEqual(point(run.last(), "b").geometry.coordinates, [-79.3, 43.7]);
  });

  it("finishes as corrections after a stalled frame instead of replaying the travel", () => {
    const run = harness();
    run.glide.set(collection(car("a", -79.4, 43.65)));
    run.glide.set(collection(car("a", -79.4, 43.651)));
    run.frame(5_000);
    const drawn = point(run.last(), "a");
    assert.deepEqual(drawn.geometry.coordinates, [-79.4, 43.65], "fades out where it was last drawn");
    assert.equal(drawn.properties.glideFade, 1);
    run.frame(500);
    assert.deepEqual(point(run.last(), "a").geometry.coordinates, [-79.4, 43.651]);
  });

  it("draws a reset collection where it is", () => {
    const run = harness();
    run.glide.set(collection(car("a", -79.4, 43.65)));
    run.glide.set(collection(car("a", -79.4, 43.651)));
    run.glide.reset(collection(car("a", -79.4, 43.651)));
    assert.equal(run.framePending(), false);
    run.glide.set(collection(car("a", -79.4, 43.651)));
    assert.equal(run.framePending(), false, "the reset position is where it rests");
  });

  it("samples a correction as fade out, then in", () => {
    const move = { from: { lng: 0, lat: 0, bearing: 0 }, to: { lng: 1, lat: 1, bearing: 0 }, correction: true };
    assert.deepEqual(sampleVehicleGlide(move, 0), { placed: move.from, fade: 1 });
    assert.deepEqual(sampleVehicleGlide(move, 1), { placed: move.to, fade: 1 });
  });
});
