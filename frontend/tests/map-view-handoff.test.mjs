import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, mock } from "node:test";
import {
  holdMapViewSwitch,
  MAP_VIEW_SWITCH_LATE_MS,
  mapViewSwitchShown,
  mapViewSwitchState,
  markMapViewSwitchPressed,
  subscribeMapViewSwitch,
} from "../src/app/map-view-handoff.ts";
import {
  MAP_VIEW_OPENED_KEY,
  mapViewOpenedBefore,
  rememberMapViewOpened,
  requestMapViewBuild,
  subscribeMapViewBuildRequests,
} from "../src/app/map-view-build-ahead.ts";
import { canSweepMapView, mapViewSweepMask } from "../src/components/map-view-sweep.ts";

const settledWithin = async (promise) => {
  let settled = false;
  void promise.then(() => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return settled;
};

describe("map view switch hold", () => {
  it("lets chrome change at once when no switch is waiting", async () => {
    assert.equal(await settledWithin(mapViewSwitchShown()), true);
  });

  it("holds chrome until the switch shows its new view", async () => {
    const release = holdMapViewSwitch();
    const shown = mapViewSwitchShown();
    assert.equal(await settledWithin(shown), false);
    release();
    assert.equal(await settledWithin(shown), true);
    assert.equal(await settledWithin(mapViewSwitchShown()), true);
  });

  it("waits for every hold, and a release counts once", async () => {
    const first = holdMapViewSwitch();
    const second = holdMapViewSwitch();
    const shown = mapViewSwitchShown();
    first();
    first();
    assert.equal(await settledWithin(shown), false);
    second();
    assert.equal(await settledWithin(shown), true);
  });
});

describe("map view toggle switch state", () => {
  const withTimers = (run) => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      run();
    } finally {
      mock.timers.reset();
    }
  };

  it("shows a press at once, before the switch holds", () => withTimers(() => {
    let notified = 0;
    const stop = subscribeMapViewSwitch(() => { notified += 1; });
    markMapViewSwitchPressed();
    assert.deepEqual(mapViewSwitchState(), { switching: true, waiting: false });
    assert.equal(notified, 1);
    const release = holdMapViewSwitch();
    release();
    assert.deepEqual(mapViewSwitchState(), { switching: false, waiting: false });
    stop();
  }));

  it("shows the spinner for as long as a switch waits for a view still being built", () => withTimers(() => {
    markMapViewSwitchPressed();
    const release = holdMapViewSwitch();
    assert.deepEqual(mapViewSwitchState(), { switching: true, waiting: true });
    mock.timers.tick(5000);
    assert.deepEqual(mapViewSwitchState(), { switching: true, waiting: true });
    release();
    assert.deepEqual(mapViewSwitchState(), { switching: false, waiting: false });
  }));

  it("shows the spinner for a parked view only once it runs late", () => withTimers(() => {
    markMapViewSwitchPressed();
    const release = holdMapViewSwitch({ parked: true });
    mock.timers.tick(MAP_VIEW_SWITCH_LATE_MS - 1);
    assert.deepEqual(mapViewSwitchState(), { switching: true, waiting: false });
    mock.timers.tick(1);
    assert.deepEqual(mapViewSwitchState(), { switching: true, waiting: true });
    release();
    assert.deepEqual(mapViewSwitchState(), { switching: false, waiting: false });
    // One that showed in time leaves no spinner behind for the next.
    holdMapViewSwitch({ parked: true })();
    mock.timers.tick(5000);
    assert.deepEqual(mapViewSwitchState(), { switching: false, waiting: false });
  }));

  it("lets go of a press that started no switch", () => withTimers(() => {
    markMapViewSwitchPressed();
    mock.timers.tick(1000);
    assert.deepEqual(mapViewSwitchState(), { switching: false, waiting: false });
  }));
});

describe("map view sweep", () => {
  it("is one soft edge shared by every part of the map, wherever the part starts", () => {
    const at = (left) => [...mapViewSweepMask(left, 700).matchAll(/rgb\(0 0 0 \/ ([\d.]+)\) calc\(var\(--map-view-sweep-edge\) - (-?\d+)px\)/g)]
      .map(([, alpha, offset]) => ({ alpha: Number(alpha), offset: Number(offset) }));
    const stops = at(0);
    assert.equal(stops.length, 9);
    assert.deepEqual(stops[0], { alpha: 1, offset: 700 });
    assert.deepEqual(stops.at(-1), { alpha: 0, offset: 0 });
    for (let index = 1; index < stops.length; index += 1) {
      assert.ok(stops[index].alpha < stops[index - 1].alpha, "eases one way");
      assert.ok(stops[index].offset < stops[index - 1].offset, "stops stay in order");
    }
    assert.deepEqual(at(250).map(stop => stop.offset), stops.map(stop => stop.offset + 250));
  });

  it("is not offered where its edge cannot animate", () => {
    assert.equal(canSweepMapView(), false);
    // Declared in the stylesheet, not registered from script: that restyled the page at the first sweep.
    const motion = readFileSync(new URL("../src/styles/utilities/motion.css", import.meta.url), "utf8");
    assert.match(motion, /@property --map-view-sweep-edge \{\s*syntax: "<length>";\s*inherits: false;/);
  });
});

describe("building the Map View ahead of its first open", () => {
  const memory = (entries = {}) => {
    const values = new Map(Object.entries(entries));
    return { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } };
  };

  it("at idle only where this device has opened it before", () => {
    const storage = memory();
    assert.equal(mapViewOpenedBefore(() => storage), false);
    rememberMapViewOpened(() => storage);
    assert.equal(storage.getItem(MAP_VIEW_OPENED_KEY), "true");
    assert.equal(mapViewOpenedBefore(() => storage), true);
  });

  it("treats blocked storage as never opened", () => {
    const blocked = () => { throw new DOMException("denied", "SecurityError"); };
    assert.equal(mapViewOpenedBefore(blocked), false);
    assert.doesNotThrow(() => rememberMapViewOpened(blocked));
  });

  it("tells the map about each request until it stops listening", () => {
    let requests = 0;
    const stop = subscribeMapViewBuildRequests(() => { requests += 1; });
    requestMapViewBuild();
    stop();
    requestMapViewBuild();
    assert.equal(requests, 1);
  });
});
