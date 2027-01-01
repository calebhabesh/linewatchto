import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { getAccessibilityOutages } from "../src/app/accessibility-outage-data.ts";
import { getAlertHistory } from "../src/app/alert-history-data.ts";
import { getTtcAnnouncements } from "../src/app/announcement-data.ts";
import { API_READ_TIMEOUT_MS, boundedRead } from "../src/app/api-read.ts";
import { getRegionalTripChanges } from "../src/app/regional-trip-changes.ts";
import { getStationSummaries } from "../src/app/station-data.ts";
import { getSurfaceArrivals } from "../src/app/surface-arrivals.ts";
import { getEstimatedTrainMarkers } from "../src/app/train-markers.ts";

const flush = () => new Promise((resolve) => setImmediate(resolve));
const never = () => new Promise(() => {});

/** Replies that stop before the headers, or partway through the body. Neither notices an abort. */
const STALLS = {
  "before the headers": never,
  "mid-body": async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{"fresh":')); },
  }), { status: 200 }),
};

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

/** The promise's result once it settles, without waiting for it. */
function watch(promise) {
  const seen = { settled: false, value: undefined, error: undefined };
  promise.then(
    (value) => Object.assign(seen, { settled: true, value }),
    (error) => Object.assign(seen, { settled: true, error }),
  );
  return seen;
}

describe("bounded API reads", () => {
  it("ends a read that never settles, aborts it, and names the reason", async () => {
    let signal;
    const seen = watch(boundedRead((given) => { signal = given; return never(); }));
    mock.timers.tick(API_READ_TIMEOUT_MS - 1);
    await flush();
    assert.equal(seen.settled, false);
    mock.timers.tick(1);
    await flush();
    assert.equal(seen.error.name, "TimeoutError");
    assert.equal(signal.aborted, true);
  });

  it("passes on the caller's abort at once, and never starts an aborted read", async () => {
    const controller = new AbortController();
    const seen = watch(boundedRead(never, controller.signal));
    controller.abort();
    await flush();
    assert.equal(seen.error.name, "AbortError");

    let started = false;
    const late = watch(boundedRead(() => { started = true; return never(); }, controller.signal));
    await flush();
    assert.equal(late.error.name, "AbortError");
    assert.equal(started, false);
  });

  it("does not abort a read that finished", async () => {
    let signal;
    assert.equal(await boundedRead(async (given) => { signal = given; return "done"; }), "done");
    mock.timers.tick(API_READ_TIMEOUT_MS);
    assert.equal(signal.aborted, false);
  });

  const feeds = {
    "accessibility outages": (fetcher) => getAccessibilityOutages(undefined, { fetcher }),
    announcements: (fetcher) => getTtcAnnouncements({ fetcher }),
    "GO trip changes": (fetcher) => getRegionalTripChanges({ fetcher, limit: 0 }),
  };
  for (const [where, fetcher] of Object.entries(STALLS)) {
    for (const [name, read] of Object.entries(feeds)) {
      it(`ends ${name} stalled ${where} as a timed-out fallback that claims nothing fresh`, async () => {
        const seen = watch(read(fetcher));
        await flush();
        assert.equal(seen.settled, false);
        mock.timers.tick(API_READ_TIMEOUT_MS);
        await flush();
        assert.equal(seen.value.source, "fallback");
        assert.equal(seen.value.timedOut, true);
        assert.equal(seen.value.data.fresh, false);
      });
    }

    it(`ends the station list and surface connections stalled ${where}`, async () => {
      const stations = watch(getStationSummaries({ fetcher }));
      const surface = watch(getSurfaceArrivals("ttc", "union", { fetcher }));
      await flush();
      mock.timers.tick(API_READ_TIMEOUT_MS);
      await flush();
      assert.equal(stations.value.source, "fallback");
      assert.equal(surface.value.availability, "unavailable");
    });
  }

  for (const [where, fetcher] of Object.entries(STALLS)) {
    it(`ends an Alert History read stalled ${where} in its failure state`, async (context) => {
      context.mock.method(globalThis, "fetch", fetcher);
      const seen = watch(getAlertHistory("30d", "ttc", "all"));
      await flush();
      mock.timers.tick(API_READ_TIMEOUT_MS);
      await flush();
      assert.equal(seen.value.source, "fallback");
      assert.deepEqual(seen.value.data.incidents, []);
    });
  }

  it("a failed read is not a timed-out one", async () => {
    const failed = await getAccessibilityOutages(undefined, { fetcher: async () => new Response("", { status: 503 }) });
    assert.equal(failed.source, "fallback");
    assert.equal(failed.timedOut, false);
  });

  it("train markers survive a 4 s reply and give up on a stalled one", async () => {
    const slow = watch(getEstimatedTrainMarkers({
      fetcher: () => new Promise((resolve) => {
        setTimeout(() => resolve(Response.json({ fresh: true, markers: [] })), 4_000);
      }),
    }));
    mock.timers.tick(4_000);
    await flush();
    assert.equal(slow.value.source, "backend");

    const stalled = watch(getEstimatedTrainMarkers({ fetcher: STALLS["mid-body"] }));
    await flush();
    mock.timers.tick(5_000);
    await flush();
    assert.equal(stalled.value.source, "fallback");
  });
});
