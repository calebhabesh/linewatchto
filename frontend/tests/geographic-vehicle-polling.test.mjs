import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";

import { pollVehiclePositions, vehicleCardOutlives } from "../src/components/geographic-vehicle-polling.ts";
import { API_READ_TIMEOUT_MS } from "../src/app/api-read.ts";
import { busPositionsArea } from "../src/app/bus-positions.ts";
import { createFakeMap } from "./helpers/fake-maplibre-map.mjs";

// Plan 21, H7b: the one way the Map View reads its live vehicle feeds
// (streetcars S4, TTC buses S8, GO buses S9), over a fake map and clock.

class FakeDocument extends EventTarget {
  visibilityState = "visible";
  setVisibility(state) {
    this.visibilityState = state;
    this.dispatchEvent(new Event("visibilitychange"));
  }
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

function read({ state = "live", refreshSeconds = 15, vehicles = [{ key: "a" }] } = {}) {
  return { kind: "ok", read: { data: { state, refreshSeconds, vehicles }, receivedAt: 0 } };
}

/** A feed that answers each request from `answers` in turn (the last repeats), recording requests. */
function scriptedFeed(...answers) {
  const requests = [];
  const feed = async (request) => {
    requests.push(request);
    const answer = answers[Math.min(requests.length - 1, answers.length - 1)];
    if (answer instanceof Error) throw answer;
    return typeof answer === "function" ? answer(request) : answer;
  };
  return { feed, requests };
}

let fakeDocument;
beforeEach(() => {
  fakeDocument = new FakeDocument();
  globalThis.document = fakeDocument;
  mock.timers.enable({ apis: ["setTimeout"] });
});
afterEach(() => {
  mock.timers.reset();
  delete globalThis.document;
});

describe("vehicle positions polling", () => {
  it("reads at once, then again at the server's cadence", async () => {
    const { feed, requests } = scriptedFeed(read({ refreshSeconds: 10 }));
    const reads = [];
    const stop = pollVehiclePositions({ feed, onRead: (next) => reads.push(next) });
    await flush();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].area, null, "a citywide feed asks for no area");
    assert.equal(reads.length, 1);
    mock.timers.tick(9_999);
    await flush();
    assert.equal(requests.length, 1);
    mock.timers.tick(1);
    await flush();
    assert.equal(requests.length, 2);
    stop();
  });

  it("backs off after a failed read and stops asking a disabled source", async () => {
    const { feed, requests } = scriptedFeed({ kind: "error" }, read({ state: "disabled" }));
    const reads = [];
    const stop = pollVehiclePositions({ feed, onRead: (next) => reads.push(next) });
    await flush();
    assert.equal(reads.length, 0, "a failed read reports nothing");
    mock.timers.tick(30_000);
    await flush();
    assert.equal(requests.length, 2);
    assert.equal(reads.length, 1);
    mock.timers.tick(10 * 60_000);
    await flush();
    assert.equal(requests.length, 2, "a disabled source is not asked again");
    stop();
  });

  it("reads again after a reply that never ends, and after a read that throws", async () => {
    const { feed, requests } = scriptedFeed(() => new Promise(() => {}), new Error("bad payload"), read());
    const reads = [];
    const stop = pollVehiclePositions({ feed, onRead: (next) => reads.push(next) });
    await flush();
    mock.timers.tick(API_READ_TIMEOUT_MS);
    await flush();
    assert.equal(requests[0].signal.aborted, true, "the stalled request is dropped");
    assert.equal(requests.length, 1, "no retry storm: it waits as after any failed read");
    mock.timers.tick(30_000);
    await flush();
    assert.equal(requests.length, 2);
    mock.timers.tick(30_000);
    await flush();
    assert.equal(requests.length, 3);
    assert.equal(reads.length, 1);
    stop();
  });

  it("schedules nothing for a read it aborted itself", async () => {
    const { feed, requests } = scriptedFeed(() => new Promise(() => {}), read({ refreshSeconds: 3_600 }));
    const stop = pollVehiclePositions({ feed, onRead: () => {} });
    await flush();
    fakeDocument.setVisibility("visible");
    await flush();
    mock.timers.tick(10 * 60_000);
    await flush();
    assert.equal(requests.length, 2);
    stop();
  });

  it("reads nothing while the page is hidden, and at once when it shows again", async () => {
    fakeDocument.visibilityState = "hidden";
    const { feed, requests } = scriptedFeed(read());
    const stop = pollVehiclePositions({ feed, onRead: () => {} });
    await flush();
    assert.equal(requests.length, 0);
    fakeDocument.setVisibility("visible");
    await flush();
    assert.equal(requests.length, 1);
    stop();
  });

  it("drops a read that a newer one overtook, and aborts it", async () => {
    let resolveFirst;
    const first = new Promise((resolve) => { resolveFirst = resolve; });
    const { feed, requests } = scriptedFeed(() => first, read({ vehicles: [{ key: "new" }] }));
    const reads = [];
    const stop = pollVehiclePositions({ feed, onRead: (next) => reads.push(next) });
    await flush();
    fakeDocument.setVisibility("visible"); // a second read starts while the first is in flight
    await flush();
    assert.equal(requests.length, 2);
    assert.equal(requests[0].signal.aborted, true);
    resolveFirst(read({ vehicles: [{ key: "old" }] }));
    await flush();
    assert.deepEqual(reads.map((next) => next.data.vehicles[0].key), ["new"]);
    stop();
  });

  it("reads the area around the view, and again only when the view leaves it", async () => {
    const fake = createFakeMap({ bounds: [-79.42, 43.64, -79.38, 43.66] });
    const { feed, requests } = scriptedFeed(read());
    const stop = pollVehiclePositions({ feed, view: fake.map, onRead: () => {} });
    await flush();
    assert.deepEqual(requests[0].area, busPositionsArea([-79.42, 43.64, -79.38, 43.66]));
    assert.deepEqual(fake.registrations(), ["moveend"]);

    fake.setBounds([-79.415, 43.645, -79.385, 43.655]);
    fake.fire("moveend");
    await flush();
    assert.equal(requests.length, 1, "a view inside the area read is not read again");

    fake.setBounds([-79.60, 43.70, -79.56, 43.72]);
    fake.fire("moveend");
    await flush();
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1].area, busPositionsArea([-79.60, 43.70, -79.56, 43.72]));
    stop();
  });

  it("does not read a disabled area feed again when the view moves", async () => {
    const fake = createFakeMap({ bounds: [-79.42, 43.64, -79.38, 43.66] });
    const { feed, requests } = scriptedFeed(read({ state: "disabled" }));
    const stop = pollVehiclePositions({ feed, view: fake.map, onRead: () => {} });
    await flush();
    fake.setBounds([-79.60, 43.70, -79.56, 43.72]);
    fake.fire("moveend");
    await flush();
    assert.equal(requests.length, 1);
    stop();
  });

  it("stops reading, listening and waiting once stopped", async () => {
    const fake = createFakeMap({ bounds: [-79.42, 43.64, -79.38, 43.66] });
    let resolveRead;
    const { feed, requests } = scriptedFeed(() => new Promise((resolve) => { resolveRead = resolve; }));
    const reads = [];
    const stop = pollVehiclePositions({ feed, view: fake.map, onRead: (next) => reads.push(next) });
    await flush();
    stop();
    assert.equal(requests[0].signal.aborted, true);
    assert.deepEqual(fake.registrations(), []);
    resolveRead(read());
    await flush();
    assert.equal(reads.length, 0, "a read arriving after stop is dropped");
    fakeDocument.setVisibility("visible");
    mock.timers.tick(60_000);
    await flush();
    assert.equal(requests.length, 1);
  });
});

describe("vehicle card", () => {
  const positions = { vehicles: { a: { age: 10 }, old: { age: 999 } } };
  const find = (feed, key) => feed.vehicles[key] ?? null;
  const state = (vehicle) => (vehicle.age > 300 ? "expired" : "live");

  it("closes with its feed and when a read no longer reports the vehicle", () => {
    assert.equal(vehicleCardOutlives({ read: null, now: 0, cause: "off" }, "a", find, state), false);
    assert.equal(vehicleCardOutlives({ read: positions, now: 0, cause: "read" }, "a", find, state), true);
    assert.equal(vehicleCardOutlives({ read: positions, now: 0, cause: "read" }, "gone", find, state), false);
  });

  it("closes when the age tick finds the report expired, not on the read itself", () => {
    assert.equal(vehicleCardOutlives({ read: positions, now: 0, cause: "tick" }, "a", find, state), true);
    assert.equal(vehicleCardOutlives({ read: positions, now: 0, cause: "tick" }, "old", find, state), false);
    assert.equal(vehicleCardOutlives({ read: positions, now: 0, cause: "read" }, "old", find, state), true);
  });
});
