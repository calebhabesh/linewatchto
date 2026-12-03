import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { holdMapViewSwitch, mapViewSwitchShown } from "../src/app/map-view-handoff.ts";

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
