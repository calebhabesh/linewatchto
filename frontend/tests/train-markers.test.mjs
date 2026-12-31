import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  EMPTY_ESTIMATED_TRAIN_SNAPSHOT,
  EMPTY_REGIONAL_TRAIN_SNAPSHOT,
  createEstimatedTrainMarkerContinuityState,
  createEstimatedTrainMarkerMotionSampler,
  estimatedTrainMarkerLanePoint,
  estimatedTrainMarkerMotionDurationMs,
  createEstimatedTrainMarkerTransition,
  estimatedTrainMarkerMotionWaypoints,
  estimatedTrainMarkerObservationKey,
  estimatedTrainMarkerRenderKey,
  estimatedTrainMarkerRefreshMs,
  getEstimatedTrainMarkers,
  reconcileEstimatedTrainSnapshot,
  scheduleEstimatedTrainMarkerAnimation,
  wakeEstimatedTrainMarkerAnimations,
} from "../src/app/train-markers.ts";
import {
  TRAIN_MARKER_STEP_PX,
  trainMarkerDrawIntervalMs,
  trainMarkerNextDrawAt,
  trainMarkerTravel,
} from "../src/app/train-marker-steps.ts";

describe("estimated train marker frame scheduler", () => {
  it("uses one monotonic clock and isolates a failed marker from the shared cadence", () => {
    const originalWindow = globalThis.window;
    const frames = [];
    globalThis.window = {
      requestAnimationFrame(callback) {
        frames.push(callback);
        return frames.length;
      },
      cancelAnimationFrame() {},
    };

    try {
      const observedTimes = [];
      scheduleEstimatedTrainMarkerAnimation(() => {
        throw new Error("simulated mobile SVG geometry failure");
      });
      scheduleEstimatedTrainMarkerAnimation((now) => {
        observedTimes.push(now);
        return false;
      });

      const beforeFrame = performance.now();
      assert.doesNotThrow(() => frames.shift()(-1_000_000));
      assert.equal(observedTimes.length, 1);
      assert.ok(observedTimes[0] >= beforeFrame);
      assert.equal(frames.length, 0);
    } finally {
      if (originalWindow === undefined) {
        delete globalThis.window;
      } else {
        globalThis.window = originalWindow;
      }
    }
  });
});

describe("train marker frames nobody can see", () => {
  /** A window whose frames and timers run by hand. */
  function withFrames(run) {
    const originalWindow = globalThis.window;
    const frames = [];
    const timers = new Map();
    let nextTimer = 1;
    globalThis.window = {
      requestAnimationFrame: (callback) => frames.push(callback),
      cancelAnimationFrame: () => { frames.length = 0; },
      setTimeout: (callback, wait) => { timers.set(nextTimer, { callback, wait }); return nextTimer++; },
      clearTimeout: (id) => timers.delete(id),
    };
    try {
      run({ frames, timers });
    } finally {
      if (originalWindow === undefined) delete globalThis.window;
      else globalThis.window = originalWindow;
    }
  }

  it("waits on one timer, not a frame loop, until the earliest marker is due", () => withFrames(({ frames, timers }) => {
    const cancels = [900, 400, 600].map((wait) =>
      scheduleEstimatedTrainMarkerAnimation(() => false, performance.now() + wait));
    assert.equal(frames.length, 0);
    assert.equal(timers.size, 1);
    const [[id, { callback, wait }]] = timers;
    assert.ok(wait > 300 && wait <= 400, `waits ${wait} ms`);
    timers.delete(id);
    callback();
    assert.equal(frames.length, 1);
    cancels.forEach((cancel) => cancel());
    assert.equal(frames.length, 0);
    assert.equal(timers.size, 0);
  }));

  it("runs waiting markers in the next frame when the camera zooms in", () => withFrames(({ frames, timers }) => {
    let runs = 0;
    const cancel = scheduleEstimatedTrainMarkerAnimation(() => { runs += 1; return performance.now() + 500; }, performance.now() + 500);
    wakeEstimatedTrainMarkerAnimations();
    assert.equal(frames.length, 1);
    frames.shift()();
    assert.equal(runs, 1);
    assert.equal(frames.length, 0, "back to waiting, not looping");
    assert.equal(timers.size, 1);
    cancel();
    assert.equal(timers.size, 0);
  }));

  it("keeps a frame loop for a marker that changes every frame, without running the waiting ones", () => withFrames(({ frames }) => {
    let fast = 0;
    let slow = 0;
    const cancels = [
      scheduleEstimatedTrainMarkerAnimation(() => { fast += 1; return true; }),
      scheduleEstimatedTrainMarkerAnimation(() => { slow += 1; return true; }, performance.now() + 60_000),
    ];
    for (let i = 0; i < 5; i += 1) frames.shift()();
    assert.deepEqual([fast, slow], [5, 0]);
    cancels.forEach((cancel) => cancel());
  }));

  it("never steps further than a quarter pixel plus one frame's movement, at any speed or zoom", () => {
    const frame = 1000 / 60;
    for (const travel of [0.25, 0.4, 0.9, 2.6, 5, 8, 20, 200]) {
      for (const duration of [650, 1_000, 1_200]) {
        const speed = travel / duration;
        const interval = trainMarkerDrawIntervalMs(travel, duration);
        let drawnAt = 1_003.7;
        for (let now = drawnAt; now < 1_003.7 + duration; now += frame) {
          if (trainMarkerNextDrawAt(drawnAt, interval) > now) continue;
          const step = (now - drawnAt) * speed;
          assert.ok(step <= TRAIN_MARKER_STEP_PX + speed * frame + 1e-9, `${travel} px in ${duration} ms stepped ${step} px`);
          drawnAt = now;
        }
      }
    }
    assert.equal(trainMarkerDrawIntervalMs(20, 650), 0, "a fast marker draws every frame");
  });

  it("leaves a glide too short to see undrawn, until the zoom makes it visible", () => {
    assert.equal(trainMarkerDrawIntervalMs(0.2, 1_000), Infinity);
    assert.equal(trainMarkerDrawIntervalMs(0, 1_000), Infinity);
    assert.ok(Number.isFinite(trainMarkerDrawIntervalMs(0.2 * 8, 1_000)));
  });

  it("counts a turn on the spot as movement, the short way round", () => {
    const at = (angle) => ({ point: { x: 10, y: 10 }, angle });
    assert.equal(trainMarkerTravel(at(0), at(360), 1), 0);
    assert.ok(Math.abs(trainMarkerTravel(at(359), at(1), 1) - trainMarkerTravel(at(0), at(2), 1)) < 1e-9);
    assert.ok(trainMarkerTravel(at(0), at(90), 1.8) > 100);
  });
});

describe("estimated train marker directional lanes", () => {
  it("places opposing trains on opposite sides of horizontal and vertical paths", () => {
    assert.deepEqual(
      estimatedTrainMarkerLanePoint({ x: 100, y: 200 }, { x: 10, y: 0 }, "forward", 20),
      { x: 100, y: 220 },
    );
    assert.deepEqual(
      estimatedTrainMarkerLanePoint({ x: 100, y: 200 }, { x: 10, y: 0 }, "reverse", 20),
      { x: 100, y: 180 },
    );
    assert.deepEqual(
      estimatedTrainMarkerLanePoint({ x: 100, y: 200 }, { x: 0, y: 10 }, "forward", 20),
      { x: 80, y: 200 },
    );
    assert.deepEqual(
      estimatedTrainMarkerLanePoint({ x: 100, y: 200 }, { x: 0, y: 10 }, "reverse", 20),
      { x: 120, y: 200 },
    );
  });

  it("keeps bidirectional markers centered and curved-path lanes perpendicular", () => {
    const center = { x: 100, y: 200 };
    assert.equal(
      estimatedTrainMarkerLanePoint(center, { x: 3, y: 4 }, "bidirectional", 20),
      center,
    );

    const lanePoint = estimatedTrainMarkerLanePoint(center, { x: 3, y: 4 }, "forward", 20);
    assert.equal(Math.hypot(lanePoint.x - center.x, lanePoint.y - center.y), 20);
    assert.equal((lanePoint.x - center.x) * 3 + (lanePoint.y - center.y) * 4, 0);
  });
});

describe("estimated train marker data adapter", () => {
  it("returns backend marker snapshots", async () => {
    const result = await getEstimatedTrainMarkers({
      fetcher: async () => new Response(JSON.stringify({
        fresh: true,
        source: "TTC GTFS-RT subway trip updates",
        message: "Fresh TTC GTFS-RT subway trip updates are available.",
        disclaimer: "Estimated train markers are schematic placements inferred from TTC GTFS-RT trip updates and LineWatchTO topology. They are not physical train positions.",
        feedCreatedAt: "2026-07-02T09:59:50Z",
        generatedAt: "2026-07-02T10:00:00Z",
        markers: [{
          id: "line-2:126789:232:bay",
          lineId: "line-2",
          direction: "Eastbound",
          travelDirection: "forward",
          segmentId: "line-2-st-george-bay",
          fromStationId: "st-george",
          toStationId: "bay",
          nextStationId: "bay",
          progress: 0.333,
          segmentTravelSeconds: 120,
          predictedAt: "2026-07-02T10:01:20Z",
          vehicleId: "232",
          tripId: "126789",
          feedCreatedAt: "2026-07-02T09:59:50Z",
          updatedAt: "2026-07-02T10:00:00Z",
        }],
      }), { status: 200 }),
    });

    assert.equal(result.source, "backend");
    assert.equal(result.data.fresh, true);
    assert.equal(result.data.markers[0].segmentId, "line-2-st-george-bay");
  });

  it("falls back to an empty snapshot when the endpoint is unavailable", async () => {
    const result = await getEstimatedTrainMarkers({
      fetcher: async () => new Response("nope", { status: 503 }),
    });

    assert.equal(result.source, "fallback");
    assert.deepEqual(result.data, EMPTY_ESTIMATED_TRAIN_SNAPSHOT);
  });

  it("uses the regional endpoint and regional fallback state", async () => {
    let requestedUrl = "";
    const result = await getEstimatedTrainMarkers({
      network: "regional",
      apiBaseUrl: "http://backend.test",
      fetcher: async (input) => {
        requestedUrl = String(input);
        return new Response("nope", { status: 503 });
      },
    });

    assert.equal(requestedUrl, "http://backend.test/api/regional/trains");
    assert.equal(result.source, "fallback");
    assert.deepEqual(result.data, EMPTY_REGIONAL_TRAIN_SNAPSHOT);
  });

  it("uses a bounded refresh interval", () => {
    assert.equal(estimatedTrainMarkerRefreshMs("ttc", "9000"), 9000);
    assert.equal(estimatedTrainMarkerRefreshMs("ttc", "500"), 1000);
    assert.equal(estimatedTrainMarkerRefreshMs("ttc", "bad"), 1000);
    assert.equal(estimatedTrainMarkerRefreshMs("regional", "30000"), 30000);
    // Matches the backend's 10 s snapshot; markers advance by the clock in between.
    assert.equal(estimatedTrainMarkerRefreshMs("regional", "5000"), 10000);
    assert.equal(estimatedTrainMarkerRefreshMs("regional", "bad"), 10000);
  });

  it("uses stable render keys while the same train advances to the next station", () => {
    const baseMarker = {
      id: "line-2:126789:232:eastbound:bay",
      lineId: "line-2",
      direction: "Eastbound",
      travelDirection: "forward",
      segmentId: "line-2-st-george-bay",
      fromStationId: "st-george",
      toStationId: "bay",
      nextStationId: "bay",
      progress: 0.333,
      segmentTravelSeconds: 120,
      predictedAt: "2026-07-02T10:01:20Z",
      vehicleId: "232",
      tripId: "126789",
      feedCreatedAt: "2026-07-02T09:59:50Z",
      updatedAt: "2026-07-02T10:00:00Z",
    };

    assert.equal(
      estimatedTrainMarkerRenderKey(baseMarker),
      estimatedTrainMarkerRenderKey({
        ...baseMarker,
        id: "line-2:126789:232:eastbound:sherbourne",
        segmentId: "line-2-bay-sherbourne",
        fromStationId: "bay",
        toStationId: "sherbourne",
        nextStationId: "sherbourne",
        progress: 0.08,
      }),
    );
  });

  it("keeps a vehicle stable when the feed changes its trip id", () => {
    const marker = markerFixture();
    assert.equal(
      estimatedTrainMarkerRenderKey(marker),
      estimatedTrainMarkerRenderKey({ ...marker, id: "replacement-id", tripId: "replacement-trip" }),
    );
  });

  it("holds last-seen markers through a short browser polling outage, then expires them", () => {
    const state = createEstimatedTrainMarkerContinuityState();
    const marker = markerFixture();
    const fresh = reconcileEstimatedTrainSnapshot(state, {
      ...EMPTY_ESTIMATED_TRAIN_SNAPSHOT,
      fresh: true,
      markers: [marker],
    }, "ttc", 1_000);
    const held = reconcileEstimatedTrainSnapshot(state, {
      ...EMPTY_ESTIMATED_TRAIN_SNAPSHOT,
      message: "Request failed.",
    }, "ttc", 20_000);
    const expired = reconcileEstimatedTrainSnapshot(state, EMPTY_ESTIMATED_TRAIN_SNAPSHOT, "ttc", 31_001);

    assert.equal(fresh.markers.length, 1);
    assert.equal(held.fresh, false);
    assert.equal(held.availability, "stale");
    assert.equal(held.markers[0].vehicleId, "232");
    assert.match(held.message, /remain briefly visible/);
    assert.equal(expired.markers.length, 0);
  });

  it("clamps noisy same-segment corrections so a marker never moves backward", () => {
    const state = createEstimatedTrainMarkerContinuityState();
    const marker = markerFixture();
    reconcileEstimatedTrainSnapshot(state, {
      ...EMPTY_ESTIMATED_TRAIN_SNAPSHOT,
      fresh: true,
      markers: [{ ...marker, progress: 0.62 }],
    }, "ttc", 1_000);

    const corrected = reconcileEstimatedTrainSnapshot(state, {
      ...EMPTY_ESTIMATED_TRAIN_SNAPSHOT,
      fresh: true,
      markers: [{ ...marker, progress: 0.41, updatedAt: "2026-07-02T10:00:01Z" }],
    }, "ttc", 2_000);

    assert.equal(corrected.markers[0].progress, 0.62);
  });

  it("deduplicates direction changes for the same physical vehicle", () => {
    const state = createEstimatedTrainMarkerContinuityState();
    const marker = markerFixture();
    const result = reconcileEstimatedTrainSnapshot(state, {
      ...EMPTY_ESTIMATED_TRAIN_SNAPSHOT,
      fresh: true,
      markers: [marker, { ...marker, direction: "Westbound", progress: 0.7 }],
    }, "ttc", 1_000);

    assert.equal(result.markers.length, 1);
    assert.equal(
      estimatedTrainMarkerRenderKey(marker),
      estimatedTrainMarkerRenderKey({ ...marker, direction: "Westbound" }),
    );
  });

  it("preserves marker identity through an identical poll so motion is not restarted", () => {
    const state = createEstimatedTrainMarkerContinuityState();
    const marker = markerFixture();
    const first = reconcileEstimatedTrainSnapshot(state, {
      ...EMPTY_ESTIMATED_TRAIN_SNAPSHOT,
      fresh: true,
      markers: [marker],
    }, "ttc", 1_000);
    const duplicate = reconcileEstimatedTrainSnapshot(state, {
      ...EMPTY_ESTIMATED_TRAIN_SNAPSHOT,
      fresh: true,
      markers: [{ ...marker }],
    }, "ttc", 2_000);

    assert.equal(duplicate.markers[0], first.markers[0]);
    assert.equal(
      estimatedTrainMarkerObservationKey(duplicate.markers[0]),
      estimatedTrainMarkerObservationKey(marker),
    );
    assert.doesNotMatch(duplicate.message, /holding 0/i);
  });

  it("moves small updates gradually without backdating to an old source timestamp", () => {
    const previous = markerFixture();
    const target = { ...previous, progress: previous.progress + 0.005 };
    const transition = createEstimatedTrainMarkerTransition([previous, target], 0);
    assert.equal(transition(0).sample.progress, 0);
    const midway = transition(325);
    assert.ok(midway.sample.progress > 0 && midway.sample.progress < 1);
    assert.equal(midway.opacity, 1);
    assert.equal(transition(1_200).done, true);
  });

  it("fades a large correction instead of racing through the intervening track", () => {
    const previous = markerFixture();
    const target = { ...previous, progress: 0.9 };
    const transition = createEstimatedTrainMarkerTransition([previous, target], 0);
    assert.equal(transition(100).sample.progress, 0);
    assert.equal(transition(250).opacity, 0);
    assert.equal(transition(300).sample.progress, 1);
    assert.deepEqual(transition(500), {
      sample: { from: previous, to: target, progress: 1 }, opacity: 1, correction: true, done: true,
    });
  });

  it("resumes from the last displayed position with a fade after a background frame gap", () => {
    const previous = markerFixture();
    const target = { ...previous, progress: previous.progress + 0.005 };
    const transition = createEstimatedTrainMarkerTransition([previous, target], 0);
    const beforePause = transition(200);
    const resumed = transition(60_000);
    assert.deepEqual(resumed.sample, beforePause.sample);
    assert.equal(resumed.done, false);
    assert.equal(transition(60_250).opacity, 0);
    assert.equal(transition(60_500).done, true);
  });

  it("treats a new observation after a long feed gap as a correction even for small distances", () => {
    const previous = markerFixture();
    const target = { ...previous, progress: previous.progress + 0.005,
      updatedAt: "2026-07-02T10:02:00Z" };
    const transition = createEstimatedTrainMarkerTransition([previous, target], 0);
    assert.equal(transition(250).opacity, 0);
    assert.equal(transition(500).done, true);
  });

  it("builds a track-following motion plan across adjacent and skipped segments", () => {
    const previous = markerFixture();
    const target = {
      ...previous,
      id: "line-2:126789:232:eastbound:castle-frank",
      segmentId: "line-2-sherbourne-castle-frank",
      fromStationId: "sherbourne",
      toStationId: "castle-frank",
      nextStationId: "castle-frank",
      progress: 0.25,
    };
    const waypoints = estimatedTrainMarkerMotionWaypoints(previous, target, [
      { id: previous.segmentId, lineId: "line-2", stationAId: "st-george", stationBId: "bay" },
      { id: "line-2-bay-sherbourne", lineId: "line-2", stationAId: "bay", stationBId: "sherbourne" },
      { id: target.segmentId, lineId: "line-2", stationAId: "sherbourne", stationBId: "castle-frank" },
    ]);

    assert.deepEqual(
      waypoints.map((waypoint) => [waypoint.segmentId, waypoint.progress]),
      [
        [previous.segmentId, previous.progress],
        [previous.segmentId, 1],
        ["line-2-bay-sherbourne", 0],
        ["line-2-bay-sherbourne", 1],
        [target.segmentId, 0],
        [target.segmentId, target.progress],
      ],
    );
    assert.ok(estimatedTrainMarkerMotionDurationMs(waypoints) <= 1_200);
    const sampleMotion = createEstimatedTrainMarkerMotionSampler(waypoints);
    assert.equal(sampleMotion(-1).progress, 0);
    assert.equal(sampleMotion(2).progress, 1);
    const midway = sampleMotion(0.5);
    assert.equal(midway.from.segmentId, "line-2-bay-sherbourne");
    for (let step = 0; step <= 20; step += 1) {
      const sample = sampleMotion(step / 20);
      assert.equal(sample.from.segmentId, sample.to.segmentId);
    }
  });

  it("rejects backward and implausibly large segment jumps", () => {
    const previous = {
      ...markerFixture(),
      segmentId: "line-2-bay-sherbourne",
      fromStationId: "bay",
      toStationId: "sherbourne",
      nextStationId: "sherbourne",
      progress: 0.6,
    };
    const backward = markerFixture();
    const segments = [
      { id: backward.segmentId, lineId: "line-2", stationAId: "st-george", stationBId: "bay" },
      { id: previous.segmentId, lineId: "line-2", stationAId: "bay", stationBId: "sherbourne" },
    ];

    assert.deepEqual(estimatedTrainMarkerMotionWaypoints(previous, backward, segments), [previous]);

    const longSegments = Array.from({ length: 7 }, (_, index) => ({
      id: `segment-${index}`,
      lineId: "line-2",
      stationAId: `station-${index}`,
      stationBId: `station-${index + 1}`,
    }));
    const farPrevious = {
      ...previous,
      segmentId: "segment-0",
      fromStationId: "station-0",
      toStationId: "station-1",
    };
    const farTarget = {
      ...previous,
      segmentId: "segment-6",
      fromStationId: "station-6",
      toStationId: "station-7",
      nextStationId: "station-7",
    };
    assert.deepEqual(
      estimatedTrainMarkerMotionWaypoints(farPrevious, farTarget, longSegments),
      [farPrevious],
    );
  });

  it("rejects a non-adjacent correction that loops through the station just departed", () => {
    const previous = {
      ...markerFixture(),
      segmentId: "segment-a-b",
      fromStationId: "station-a",
      toStationId: "station-b",
      nextStationId: "station-b",
      progress: 0.7,
    };
    const backwardTarget = {
      ...previous,
      segmentId: "segment-d-e",
      fromStationId: "station-d",
      toStationId: "station-e",
      nextStationId: "station-e",
      progress: 0.2,
    };
    const segments = [
      { id: previous.segmentId, lineId: "line-2", stationAId: "station-a", stationBId: "station-b" },
      { id: "segment-b-c", lineId: "line-2", stationAId: "station-b", stationBId: "station-c" },
      { id: "segment-c-a", lineId: "line-2", stationAId: "station-c", stationBId: "station-a" },
      { id: "segment-a-d", lineId: "line-2", stationAId: "station-a", stationBId: "station-d" },
      { id: backwardTarget.segmentId, lineId: "line-2", stationAId: "station-d", stationBId: "station-e" },
    ];

    assert.deepEqual(
      estimatedTrainMarkerMotionWaypoints(previous, backwardTarget, segments),
      [previous],
    );
  });

  it("follows the authored Union loop through the adjacent branch without reversing", () => {
    const previous = {
      ...markerFixture(),
      lineId: "line-1",
      direction: "Northbound",
      segmentId: "line-1-st-andrew-union",
      fromStationId: "st-andrew",
      toStationId: "union",
      nextStationId: "union",
      progress: 0.85,
    };
    const target = {
      ...previous,
      segmentId: "line-1-king-queen",
      fromStationId: "king",
      toStationId: "queen",
      nextStationId: "queen",
      travelDirection: "reverse",
      progress: 0.2,
    };
    const waypoints = estimatedTrainMarkerMotionWaypoints(previous, target, [
      { id: previous.segmentId, lineId: "line-1", stationAId: "st-andrew", stationBId: "union" },
      { id: "line-1-king-union", lineId: "line-1", stationAId: "king", stationBId: "union" },
      { id: target.segmentId, lineId: "line-1", stationAId: "queen", stationBId: "king" },
    ]);

    assert.deepEqual(
      waypoints.map((waypoint) => [waypoint.segmentId, waypoint.fromStationId, waypoint.toStationId]),
      [
        [previous.segmentId, "st-andrew", "union"],
        [previous.segmentId, "st-andrew", "union"],
        ["line-1-king-union", "union", "king"],
        ["line-1-king-union", "union", "king"],
        [target.segmentId, "king", "queen"],
        [target.segmentId, "king", "queen"],
      ],
    );
  });
});

function markerFixture() {
  return {
    id: "line-2:126789:232:eastbound:bay",
    lineId: "line-2",
    direction: "Eastbound",
    travelDirection: "forward",
    segmentId: "line-2-st-george-bay",
    fromStationId: "st-george",
    toStationId: "bay",
    nextStationId: "bay",
    progress: 0.333,
    segmentTravelSeconds: 120,
    predictedAt: "2026-07-02T10:01:20Z",
    vehicleId: "232",
    tripId: "126789",
    feedCreatedAt: "2026-07-02T09:59:50Z",
    updatedAt: "2026-07-02T10:00:00Z",
  };
}

describe("advancing timed regional markers between snapshots", async () => {
  const { advanceEstimatedTrainMarkers, MAX_ADVANCED_TRAIN_PROGRESS } = await import("../src/app/train-markers.ts");
  const arrivesAt = Date.parse("2026-10-26T21:40:00Z");
  const timed = {
    id: "up-1", lineId: "regional-up", direction: "Eastbound", travelDirection: "reverse",
    segmentId: "segment-up-bloor-mount-dennis", fromStationId: "mount-dennis", toStationId: "bloor",
    nextStationId: "bloor", progress: 0.2, segmentTravelSeconds: 200,
    predictedAt: new Date(arrivesAt).toISOString(), moving: true, timed: true,
  };

  it("reaches the station when its predicted arrival says so, from the same clock as the arrival tile", () => {
    // 60 s before arrival on a 200 s link: 70% of the way.
    const [halfway] = advanceEstimatedTrainMarkers([timed], arrivesAt - 60_000);
    assert.equal(halfway.progress, 0.7);
    // Stops just short of the station until the feed reports the train there.
    const [due] = advanceEstimatedTrainMarkers([timed], arrivesAt + 30_000);
    assert.equal(due.progress, MAX_ADVANCED_TRAIN_PROGRESS);
  });

  it("never moves a marker backward (a later prediction holds it in place)", () => {
    const ahead = { ...timed, progress: 0.8 };
    const [held] = advanceEstimatedTrainMarkers([ahead], arrivesAt - 150_000);
    assert.equal(held, ahead);
  });

  it("leaves stopped, untimed, and TTC markers (and the array) untouched", () => {
    const stopped = { ...timed, moving: false };
    const untimed = { ...timed, timed: false, progress: 0.5 };
    const ttc = { ...timed, lineId: "line-1", timed: undefined, moving: undefined };
    const markers = [stopped, untimed, ttc];
    assert.equal(advanceEstimatedTrainMarkers(markers, arrivesAt - 10_000), markers);
  });

  it("ignores a marker without a usable prediction", () => {
    const broken = { ...timed, predictedAt: "not a time" };
    const zeroLength = { ...timed, segmentTravelSeconds: 0 };
    const markers = [broken, zeroLength];
    assert.equal(advanceEstimatedTrainMarkers(markers, arrivesAt), markers);
  });
});
