import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import {
  holdMapViewSwitch,
  MAP_VIEW_CROSSFADE,
  MAP_VIEW_SWITCH_WAIT_INDICATOR_MS,
  mapViewSwitchShown,
  mapViewSwitchState,
  markMapViewSwitchPressed,
  shouldDelayMapViewToggle,
  subscribeMapViewSwitch,
} from "../src/app/map-view-handoff.ts";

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
    markMapViewSwitchPressed(1000);
    assert.deepEqual(mapViewSwitchState(), { switching: true, waiting: false });
    assert.equal(notified, 1);
    const release = holdMapViewSwitch({}, 1016);
    release();
    assert.deepEqual(mapViewSwitchState(), { switching: false, waiting: false });
    stop();
  }));

  it("shows the spinner once a switch has waited the threshold since the press", () => withTimers(() => {
    markMapViewSwitchPressed(1000);
    const release = holdMapViewSwitch({}, 1020);
    mock.timers.tick(MAP_VIEW_SWITCH_WAIT_INDICATOR_MS - 21);
    assert.equal(mapViewSwitchState().waiting, false);
    mock.timers.tick(1);
    assert.deepEqual(mapViewSwitchState(), { switching: true, waiting: true });
    release();
    assert.deepEqual(mapViewSwitchState(), { switching: false, waiting: false });
  }));

  it("never shows the spinner for a parked view, however long it takes", () => withTimers(() => {
    markMapViewSwitchPressed(1000);
    const release = holdMapViewSwitch({ parked: true }, 1016);
    mock.timers.tick(5000);
    assert.deepEqual(mapViewSwitchState(), { switching: true, waiting: false });
    release();
  }));

  it("times a switch with no press (a notice's View) from its hold", () => withTimers(() => {
    const release = holdMapViewSwitch({}, 5000);
    mock.timers.tick(MAP_VIEW_SWITCH_WAIT_INDICATOR_MS - 1);
    assert.equal(mapViewSwitchState().waiting, false);
    mock.timers.tick(1);
    assert.equal(mapViewSwitchState().waiting, true);
    release();
  }));

  it("lets go of a press that started no switch", () => withTimers(() => {
    markMapViewSwitchPressed(1000);
    mock.timers.tick(1000);
    assert.deepEqual(mapViewSwitchState(), { switching: false, waiting: false });
  }));
});

describe("map view toggle delay and crossfade timing", () => {
  it("switches immediately when entering Map View or without a desktop layer-deck exit handler", () => {
    assert.equal(
      shouldDelayMapViewToggle({ nextView: "geographic", hasTransitionStart: false, reducedMotion: false }),
      false,
    );
    assert.equal(
      shouldDelayMapViewToggle({ nextView: "geographic", hasTransitionStart: true, reducedMotion: false }),
      false,
    );
    assert.equal(
      shouldDelayMapViewToggle({ nextView: "diagram", hasTransitionStart: false, reducedMotion: false }),
      false,
    );
    assert.equal(
      shouldDelayMapViewToggle({ nextView: "diagram", hasTransitionStart: true, reducedMotion: true }),
      false,
    );
  });

  it("keeps the desktop exit delay only when leaving Map View with motion enabled", () => {
    assert.equal(
      shouldDelayMapViewToggle({ nextView: "diagram", hasTransitionStart: true, reducedMotion: false }),
      true,
    );
  });

  it("uses a tight crossfade duration", () => {
    assert.ok(typeof MAP_VIEW_CROSSFADE.duration === "number");
    assert.ok(MAP_VIEW_CROSSFADE.duration >= 120 && MAP_VIEW_CROSSFADE.duration <= 160);
  });
});
