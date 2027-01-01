import { apiUrl } from "./api-client.ts";
import { boundedRead } from "./api-read.ts";

export type EstimatedTrainMarker = {
  id: string;
  lineId: string;
  direction: string;
  travelDirection: "forward" | "reverse" | "bidirectional";
  segmentId: string;
  fromStationId: string;
  toStationId: string;
  nextStationId: string;
  progress: number;
  segmentTravelSeconds: number;
  /** Predicted arrival at the next station (for timed markers). */
  predictedAt: string;
  /** False while the train is stopped at a station. */
  moving?: boolean;
  /** Progress comes from `predictedAt`, so it can be advanced between snapshots. */
  timed?: boolean;
  vehicleId?: string | null;
  tripId?: string | null;
  feedCreatedAt?: string | null;
  updatedAt?: string | null;
};

export type EstimatedTrainSnapshot = {
  fresh: boolean;
  availability?: "available" | "disabled" | "stale" | "partial-source" | "unavailable";
  source: string;
  message: string;
  disclaimer: string;
  feedCreatedAt?: string | null;
  generatedAt?: string | null;
  markers: EstimatedTrainMarker[];
};

type EstimatedTrainDataResult = {
  source: "backend" | "fallback";
  data: EstimatedTrainSnapshot;
};

type EstimatedTrainFetchOptions = {
  fetcher?: typeof fetch;
  apiBaseUrl?: string;
  network?: "ttc" | "regional";
};

type EstimatedTrainMarkerSegment = {
  stationAId?: string;
  stationBId?: string;
  stationAAnchorId?: string;
  stationBAnchorId?: string;
};

type EstimatedTrainMarkerSegmentDirection = {
  fromStationId: string;
  toStationId: string;
  fromAnchorId: string;
  toAnchorId: string;
};

type EstimatedTrainMarkerContinuityState = {
  markers: Map<string, { marker: EstimatedTrainMarker; lastSeenAt: number }>;
};

type EstimatedTrainMarkerMotionSegment = {
  id: string;
  lineId: string;
  stationAId?: string;
  stationBId?: string;
};

type EstimatedTrainMarkerMotionSample = {
  from: EstimatedTrainMarker;
  to: EstimatedTrainMarker;
  progress: number;
};

/** False when finished; true to run in the next frame; a `performance.now()` time to run again then. */
type EstimatedTrainMarkerAnimationStep = boolean | number;
type EstimatedTrainMarkerAnimation = {
  callback: (now: number) => EstimatedTrainMarkerAnimationStep;
  dueAt: number;
};

export const TRAIN_MARKER_BODY_PATH =
  "M -21 -15 H 14 L 36 0 L 14 15 H -21 A 15 15 0 0 1 -36 0 A 15 15 0 0 1 -21 -15 Z";
export const TRAIN_MARKER_ARROW_PATH = "M 13 -8 L 27 0 L 13 8 Z";
export const TRAIN_MARKER_WINDOWS = [
  { x: -27, y: -6, width: 8, height: 12, rx: 1.5 },
  { x: -15, y: -6, width: 8, height: 12, rx: 1.5 },
  { x: -3, y: -6, width: 8, height: 12, rx: 1.5 },
] as const;

export const EMPTY_ESTIMATED_TRAIN_SNAPSHOT: EstimatedTrainSnapshot = {
  fresh: false,
  source: "TTC GTFS-RT subway trip updates",
  message: "Estimated train markers are unavailable.",
  disclaimer: "Estimated train markers are schematic placements inferred from TTC GTFS-RT trip updates and LineWatchTO topology. They are not physical train positions.",
  feedCreatedAt: null,
  generatedAt: null,
  markers: [],
};

export const EMPTY_REGIONAL_TRAIN_SNAPSHOT: EstimatedTrainSnapshot = {
  fresh: false,
  availability: "unavailable",
  source: "Metrolinx GTFS-RT vehicle positions",
  message: "Regional estimated train markers are unavailable.",
  disclaimer: "Estimated regional train markers are schematic placements derived from Metrolinx GTFS-RT vehicle positions and LineWatchTO topology. UP Express direction and station timing are reconciled with the matching TripUpdates trip. Markers are not exact physical train locations.",
  feedCreatedAt: null,
  generatedAt: null,
  markers: [],
};

const TTC_TRAIN_MARKER_REFRESH_MS = 1_000;
// The Metrolinx feeds change every 10-20 s; markers advance between polls
// (advanceEstimatedTrainMarkers).
const REGIONAL_TRAIN_MARKER_REFRESH_MS = 10_000;
const TTC_TRAIN_MARKER_RETENTION_MS = 30_000;
const REGIONAL_TRAIN_MARKER_RETENTION_MS = 90_000;
const MAX_TRAIN_MARKER_SKIPPED_SEGMENTS = 4;
// The marker motion rhythm, which live vehicle bubbles share (geographic-vehicle-glide.ts).
export const MIN_TRAIN_MARKER_MOTION_MS = 650;
export const MAX_TRAIN_MARKER_MOTION_MS = 1_200;
export const TRAIN_MARKER_CORRECTION_FADE_MS = 500;
const estimatedTrainMarkerAnimations = new Map<number, EstimatedTrainMarkerAnimation>();
let nextEstimatedTrainMarkerAnimationId = 1;
let estimatedTrainMarkerAnimationFrame: number | null = null;
let estimatedTrainMarkerAnimationTimer: { id: number; dueAt: number } | null = null;
/** A wait shorter than this is the next frame's: a timer would only add to it. */
const TRAIN_MARKER_TIMER_MIN_MS = 24;

export function scheduleEstimatedTrainMarkerAnimation(
  callback: (now: number) => EstimatedTrainMarkerAnimationStep,
  dueAt = 0,
) {
  if (typeof window === "undefined") return () => undefined;
  const animationId = nextEstimatedTrainMarkerAnimationId++;
  estimatedTrainMarkerAnimations.set(animationId, { callback, dueAt });
  requestEstimatedTrainMarkerAnimationFrame();

  return () => {
    estimatedTrainMarkerAnimations.delete(animationId);
    if (estimatedTrainMarkerAnimations.size > 0) return;
    clearEstimatedTrainMarkerAnimationTimer();
    if (estimatedTrainMarkerAnimationFrame !== null) {
      window.cancelAnimationFrame(estimatedTrainMarkerAnimationFrame);
      estimatedTrainMarkerAnimationFrame = null;
    }
  };
}

/** Runs every waiting marker in the next frame: the camera zoomed in, so a step too small to see may show. */
export function wakeEstimatedTrainMarkerAnimations() {
  if (estimatedTrainMarkerAnimations.size === 0) return;
  for (const animation of estimatedTrainMarkerAnimations.values()) animation.dueAt = 0;
  requestEstimatedTrainMarkerAnimationFrame();
}

function clearEstimatedTrainMarkerAnimationTimer() {
  if (estimatedTrainMarkerAnimationTimer !== null) window.clearTimeout(estimatedTrainMarkerAnimationTimer.id);
  estimatedTrainMarkerAnimationTimer = null;
}

/** The next frame, or a timer to it when no marker has a visible change until later. */
function requestEstimatedTrainMarkerAnimationFrame() {
  if (estimatedTrainMarkerAnimationFrame !== null || estimatedTrainMarkerAnimations.size === 0) return;
  let dueAt = Infinity;
  for (const animation of estimatedTrainMarkerAnimations.values()) dueAt = Math.min(dueAt, animation.dueAt);
  if (estimatedTrainMarkerAnimationTimer && estimatedTrainMarkerAnimationTimer.dueAt <= dueAt) return;
  clearEstimatedTrainMarkerAnimationTimer();
  const wait = dueAt - performance.now();
  if (wait < TRAIN_MARKER_TIMER_MIN_MS) {
    estimatedTrainMarkerAnimationFrame = window.requestAnimationFrame(runEstimatedTrainMarkerAnimations);
    return;
  }
  const id = window.setTimeout(() => {
    estimatedTrainMarkerAnimationTimer = null;
    estimatedTrainMarkerAnimationFrame ??= window.requestAnimationFrame(runEstimatedTrainMarkerAnimations);
  }, wait);
  estimatedTrainMarkerAnimationTimer = { id, dueAt };
}

function runEstimatedTrainMarkerAnimations() {
  estimatedTrainMarkerAnimationFrame = null;
  // Motion runtimes record their start with performance.now(). Keep every
  // browser on that same monotonic clock instead of mixing it with a
  // user-agent supplied frame timestamp, which can be quantized differently
  // on mobile and after an installed PWA resumes.
  const now = performance.now();
  for (const [animationId, animation] of estimatedTrainMarkerAnimations) {
    if (animation.dueAt > now) continue;
    let next: EstimatedTrainMarkerAnimationStep = false;
    try {
      next = animation.callback(now);
    } catch {
      // One malformed path or platform-specific SVG geometry failure must not
      // stop the shared frame loop and freeze every other train marker.
    }
    if (next === false) {
      estimatedTrainMarkerAnimations.delete(animationId);
    } else {
      animation.dueAt = next === true ? 0 : next;
    }
  }
  requestEstimatedTrainMarkerAnimationFrame();
}

export function estimatedTrainMarkerRefreshMs(
  network: "ttc" | "regional" = "ttc",
  configured = process.env.NEXT_PUBLIC_LINEWATCH_TRAIN_MARKER_REFRESH_MS,
) {
  const minimum = network === "regional"
    ? REGIONAL_TRAIN_MARKER_REFRESH_MS
    : TTC_TRAIN_MARKER_REFRESH_MS;
  const parsed = Number(configured);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return minimum;
  }
  return Math.max(minimum, parsed);
}

/** How often timed markers are advanced toward their next station. */
export const ESTIMATED_TRAIN_ADVANCE_MS = 1_000;
/** A timed marker stops short of the station until the feed reports it there. */
export const MAX_ADVANCED_TRAIN_PROGRESS = 0.95;

/**
 * Moves each timed, moving marker along its link by the clock: it reaches
 * its next station when the prediction (the same one the station's arrival
 * tile shows) says it arrives. It never moves backward and stops short of
 * the station until a snapshot reports the train there. Others are returned
 * unchanged (same object, so animations are not restarted).
 */
export function advanceEstimatedTrainMarkers(
  markers: EstimatedTrainMarker[],
  now = Date.now(),
): EstimatedTrainMarker[] {
  let changed = false;
  const advanced = markers.map((marker) => {
    const next = advancedTrainProgress(marker, now);
    if (next === null || next <= marker.progress) return marker;
    changed = true;
    return { ...marker, progress: next };
  });
  return changed ? advanced : markers;
}

function advancedTrainProgress(marker: EstimatedTrainMarker, now: number): number | null {
  if (marker.timed !== true || marker.moving === false) return null;
  const arrivesAt = Date.parse(marker.predictedAt);
  const travelMs = marker.segmentTravelSeconds * 1000;
  if (!Number.isFinite(arrivesAt) || !(travelMs > 0)) return null;
  const progress = 1 - (arrivesAt - now) / travelMs;
  // Three decimals: sub-pixel steps would restart motion for nothing.
  return Math.round(Math.min(MAX_ADVANCED_TRAIN_PROGRESS, Math.max(0, progress)) * 1000) / 1000;
}

export function estimatedTrainMarkerRenderKey(marker: EstimatedTrainMarker) {
  const tripId = normalizedMarkerText(marker.tripId);
  const vehicleId = normalizedMarkerText(marker.vehicleId);
  const trainIdentity = vehicleId
    ? `vehicle:${vehicleId}`
    : tripId
      ? `trip:${tripId}`
      : `marker:${normalizedMarkerText(marker.id) || "unknown-train"}`;
  return `${marker.lineId}:${trainIdentity}`;
}

export function estimatedTrainMarkerObservationKey(marker: EstimatedTrainMarker) {
  return [
    marker.id,
    marker.lineId,
    marker.direction,
    marker.travelDirection,
    marker.segmentId,
    marker.fromStationId,
    marker.toStationId,
    marker.nextStationId,
    marker.progress,
    marker.segmentTravelSeconds,
    marker.predictedAt,
    marker.vehicleId ?? "",
    marker.tripId ?? "",
    marker.feedCreatedAt ?? "",
    marker.updatedAt ?? "",
  ].join("|");
}

export function createEstimatedTrainMarkerContinuityState(): EstimatedTrainMarkerContinuityState {
  return { markers: new Map() };
}

export function reconcileEstimatedTrainSnapshot(
  state: EstimatedTrainMarkerContinuityState,
  incoming: EstimatedTrainSnapshot,
  network: "ttc" | "regional",
  now = Date.now(),
): EstimatedTrainSnapshot {
  if (incoming.availability === "disabled") {
    state.markers.clear();
    return incoming;
  }

  const retentionMs = network === "regional"
    ? REGIONAL_TRAIN_MARKER_RETENTION_MS
    : TTC_TRAIN_MARKER_RETENTION_MS;
  const currentKeys = new Set<string>();
  const currentMarkers = new Map<string, EstimatedTrainMarker>();

  for (const incomingMarker of incoming.markers) {
    const key = estimatedTrainMarkerRenderKey(incomingMarker);
    if (currentKeys.has(key)) continue;
    const previous = state.markers.get(key);
    const marker = stabilizeEstimatedTrainMarker(previous?.marker, incomingMarker);
    currentKeys.add(key);
    currentMarkers.set(key, marker);
    state.markers.set(key, {
      marker,
      // A non-fresh backend response can already contain a held marker. Do not
      // restart its browser retention window on every poll.
      lastSeenAt: incoming.fresh && markerObservationChanged(previous?.marker, marker)
        ? now
        : previous?.lastSeenAt ?? now,
    });
  }

  for (const [key, retained] of state.markers) {
    if (now - retained.lastSeenAt > retentionMs) {
      state.markers.delete(key);
    }
  }

  const retainedMarkers = [...state.markers.entries()]
    .filter(([key]) => !currentKeys.has(key))
    .map(([, retained]) => retained.marker);
  const markers = [...currentMarkers.values(), ...retainedMarkers];
  const markersUnchangedByReference = markers.length === incoming.markers.length
    && markers.every((marker, index) => marker === incoming.markers[index]);
  if (markersUnchangedByReference) {
    return incoming;
  }

  if (retainedMarkers.length === 0) {
    // Preserve stable marker object identities through duplicate source polls.
    // The map animation effects can then continue toward their existing target
    // instead of restarting from every equivalent HTTP response.
    return { ...incoming, markers };
  }

  return {
    ...incoming,
    availability: incoming.fresh ? incoming.availability : "stale",
    message: incoming.fresh
      ? `${incoming.message} Briefly holding ${retainedMarkers.length} last-seen marker${retainedMarkers.length === 1 ? "" : "s"} through a feed gap.`
      : `${incoming.message} Last-seen marker positions remain briefly visible while the source recovers.`,
    markers,
  };
}

export function estimatedTrainMarkerMotionWaypoints(
  previous: EstimatedTrainMarker,
  target: EstimatedTrainMarker,
  segments: EstimatedTrainMarkerMotionSegment[],
): EstimatedTrainMarker[] {
  if (previous.lineId !== target.lineId) return [previous];
  if (sameMarkerSegment(previous, target)) {
    return deduplicatedMotionWaypoints([
      previous,
      { ...target, progress: Math.max(previous.progress, target.progress) },
    ]);
  }
  if (previous.segmentId === target.segmentId) return [previous];

  const segmentById = new Map(segments.map((segment) => [segment.id, segment]));
  const previousSegment = segmentById.get(previous.segmentId);
  const targetSegment = segmentById.get(target.segmentId);
  if (!previousSegment || !targetSegment) return [previous];

  const waypoints: EstimatedTrainMarker[] = [previous, { ...previous, progress: 1 }];
  const middle = markerSegmentRoute(
    previous.toStationId,
    target.fromStationId,
    target.lineId,
    segments,
    new Set([previous.segmentId, target.segmentId]),
    new Set([previous.fromStationId]),
  );
  if (middle === null) return [previous];

  let fromStationId = previous.toStationId;
  for (const segment of middle) {
    const toStationId = segment.stationAId === fromStationId
      ? segment.stationBId
      : segment.stationAId;
    if (!toStationId || !segment.stationAId || !segment.stationBId) return [previous];
    const travelDirection = segment.stationAId === fromStationId ? "forward" : "reverse";
    const marker = {
      ...target,
      id: `${target.id}:motion:${segment.id}`,
      segmentId: segment.id,
      fromStationId,
      toStationId,
      nextStationId: toStationId,
      travelDirection,
      progress: 0,
      segmentTravelSeconds: Math.max(previous.segmentTravelSeconds, target.segmentTravelSeconds),
    } satisfies EstimatedTrainMarker;
    waypoints.push(marker, { ...marker, progress: 1 });
    fromStationId = toStationId;
  }
  waypoints.push({ ...target, progress: 0 }, target);
  return deduplicatedMotionWaypoints(waypoints);
}

export function estimatedTrainMarkerMotionDurationMs(waypoints: EstimatedTrainMarker[]) {
  const weightedSeconds = motionLegs(waypoints)
    .reduce((total, leg) => total + leg.weight, 0);
  return Math.max(
    MIN_TRAIN_MARKER_MOTION_MS,
    Math.min(MAX_TRAIN_MARKER_MOTION_MS, weightedSeconds * 1_000),
  );
}

export function createEstimatedTrainMarkerTransition(
  waypoints: EstimatedTrainMarker[],
  startedAt = performance.now(),
) {
  const sampleMotion = createEstimatedTrainMarkerMotionSampler(waypoints);
  const legs = motionLegs(waypoints);
  const travelSeconds = legs.reduce((total, leg) => total + leg.weight, 0);
  const first = waypoints[0];
  const last = waypoints.at(-1);
  // Large corrections are observations, not evidence of rapid movement. Fade
  // between placements instead of racing along several stations to catch up.
  let correction = travelSeconds > 8 || legs.length > 1
    || Boolean(first && last && markerTimestamp(last) - markerTimestamp(first) > 15_000);
  let previousFrameAt = startedAt;
  const correctionEnd = sampleMotion(1);
  let correctionStart = sampleMotion(0);
  let lastSample = correctionStart;
  const motionDuration = estimatedTrainMarkerMotionDurationMs(waypoints);
  return (now: number) => {
    // rAF is suspended in background tabs. Restart as a correction on resume;
    // never replay the missed journey or compress it into the remaining frames.
    if (now - previousFrameAt > 2_000) {
      correction = true;
      correctionStart = lastSample;
      startedAt = now;
    }
    previousFrameAt = now;
    const duration = correction ? TRAIN_MARKER_CORRECTION_FADE_MS : motionDuration;
    const progress = Math.min(1, Math.max(0, (now - startedAt) / duration));
    lastSample = correction
      ? (progress < 0.5 ? correctionStart : correctionEnd)
      : sampleMotion(progress);
    return {
      sample: lastSample,
      opacity: correction ? Math.abs(1 - 2 * progress) : 1,
      /** Fading between two places, not travelling; every frame differs. */
      correction,
      done: progress >= 1,
    };
  };
}

export function sampleEstimatedTrainMarkerMotion(
  waypoints: EstimatedTrainMarker[],
  progress: number,
): EstimatedTrainMarkerMotionSample {
  return createEstimatedTrainMarkerMotionSampler(waypoints)(progress);
}

export function createEstimatedTrainMarkerMotionSampler(
  waypoints: EstimatedTrainMarker[],
): (progress: number) => EstimatedTrainMarkerMotionSample {
  // Compile once per accepted observation, not once per marker per frame.
  const legs = motionLegs(waypoints);
  const totalWeight = legs.reduce((total, leg) => total + leg.weight, 0);
  const fallback = waypoints.at(-1) ?? EMPTY_MARKER_FOR_MOTION;
  return (progress) => {
    if (legs.length === 0) return { from: fallback, to: fallback, progress: 1 };
    let remaining = Math.max(0, Math.min(1, progress)) * totalWeight;
    for (const leg of legs) {
      if (remaining <= leg.weight) {
        return { from: leg.from, to: leg.to, progress: leg.weight === 0 ? 1 : remaining / leg.weight };
      }
      remaining -= leg.weight;
    }
    const last = legs.at(-1)!;
    return { from: last.from, to: last.to, progress: 1 };
  };
}

export function resolveEstimatedTrainMarkerSegmentDirection(
  marker: Pick<EstimatedTrainMarker, "fromStationId" | "toStationId" | "nextStationId">,
  segment: EstimatedTrainMarkerSegment,
): EstimatedTrainMarkerSegmentDirection | null {
  if (!segment.stationAId || !segment.stationBId
    || !segment.stationAAnchorId || !segment.stationBAnchorId) return null;
  if (marker.toStationId !== marker.nextStationId) return null;
  if (marker.fromStationId === segment.stationAId && marker.nextStationId === segment.stationBId) {
    return {
      fromStationId: segment.stationAId,
      toStationId: segment.stationBId,
      fromAnchorId: segment.stationAAnchorId,
      toAnchorId: segment.stationBAnchorId,
    };
  }
  if (marker.fromStationId === segment.stationBId && marker.nextStationId === segment.stationAId) {
    return {
      fromStationId: segment.stationBId,
      toStationId: segment.stationAId,
      fromAnchorId: segment.stationBAnchorId,
      toAnchorId: segment.stationAAnchorId,
    };
  }
  return null;
}

export function orientedEstimatedTrainMarkerAngle(pathAngle: number, pathStartsAtFrom: boolean) {
  return pathStartsAtFrom ? pathAngle : pathAngle + 180;
}

export function estimatedTrainMarkerLanePoint(
  point: { x: number; y: number },
  pathTangent: { x: number; y: number },
  pathTravelDirection: "forward" | "reverse" | "bidirectional",
  offset: number,
) {
  const tangentLength = Math.hypot(pathTangent.x, pathTangent.y);
  if (pathTravelDirection === "bidirectional"
    || !Number.isFinite(tangentLength)
    || tangentLength <= 0
    || !Number.isFinite(offset)) {
    return point;
  }

  const directionSign = pathTravelDirection === "forward" ? 1 : -1;
  return {
    x: point.x - pathTangent.y / tangentLength * offset * directionSign,
    y: point.y + pathTangent.x / tangentLength * offset * directionSign,
  };
}

function normalizedMarkerText(value: string | null | undefined) {
  return value?.trim().toLowerCase() ?? "";
}

function markerTimestamp(marker: EstimatedTrainMarker) {
  const parsed = Date.parse(marker.updatedAt ?? marker.feedCreatedAt ?? "");
  return Number.isFinite(parsed) ? parsed : 0;
}

function markerObservationChanged(
  previous: EstimatedTrainMarker | undefined,
  current: EstimatedTrainMarker,
) {
  return !previous
    || previous.updatedAt !== current.updatedAt
    || previous.feedCreatedAt !== current.feedCreatedAt
    || previous.segmentId !== current.segmentId
    || previous.progress !== current.progress
    || previous.predictedAt !== current.predictedAt;
}

function stabilizeEstimatedTrainMarker(
  previous: EstimatedTrainMarker | undefined,
  current: EstimatedTrainMarker,
) {
  if (!previous) return current;
  const stabilized = sameMarkerSegment(previous, current) && current.progress < previous.progress
    ? { ...current, progress: previous.progress }
    : current;
  if (estimatedTrainMarkerObservationKey(previous) === estimatedTrainMarkerObservationKey(stabilized)) {
    return previous;
  }
  return stabilized;
}

function sameMarkerSegment(left: EstimatedTrainMarker, right: EstimatedTrainMarker) {
  return left.segmentId === right.segmentId
    && left.fromStationId === right.fromStationId
    && left.toStationId === right.toStationId;
}

function markerSegmentRoute(
  startStationId: string,
  endStationId: string,
  lineId: string,
  segments: EstimatedTrainMarkerMotionSegment[],
  excludedSegmentIds: Set<string>,
  forbiddenStationIds: Set<string>,
): EstimatedTrainMarkerMotionSegment[] | null {
  if (startStationId === endStationId) return [];
  const candidates = segments.filter((segment) => segment.lineId === lineId
    && segment.stationAId && segment.stationBId && !excludedSegmentIds.has(segment.id));
  const queue: Array<{ stationId: string; route: EstimatedTrainMarkerMotionSegment[] }> = [
    { stationId: startStationId, route: [] },
  ];
  const visited = new Set([startStationId, ...forbiddenStationIds]);
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const segment of candidates) {
      const nextStationId = segment.stationAId === current.stationId
        ? segment.stationBId
        : segment.stationBId === current.stationId
          ? segment.stationAId
          : undefined;
      if (!nextStationId || visited.has(nextStationId)) continue;
      const route = current.route.concat(segment);
      if (nextStationId === endStationId) {
        return route.length <= MAX_TRAIN_MARKER_SKIPPED_SEGMENTS ? route : null;
      }
      if (route.length >= MAX_TRAIN_MARKER_SKIPPED_SEGMENTS) continue;
      visited.add(nextStationId);
      queue.push({ stationId: nextStationId, route });
    }
  }
  return null;
}

function deduplicatedMotionWaypoints(waypoints: EstimatedTrainMarker[]) {
  return waypoints.filter((marker, index) => {
    const previous = waypoints[index - 1];
    return !previous || previous.segmentId !== marker.segmentId || previous.progress !== marker.progress;
  });
}

function motionLegs(waypoints: EstimatedTrainMarker[]) {
  return waypoints.slice(1).flatMap((to, index) => {
    const from = waypoints[index];
    const sameSegment = sameMarkerSegment(from, to);
    if (!sameSegment) return [];
    const segmentSeconds = Math.max(1, to.segmentTravelSeconds || from.segmentTravelSeconds || 1);
    return [{
      from,
      to,
      weight: Math.max(0.25, Math.abs(to.progress - from.progress) * segmentSeconds),
    }];
  });
}

const EMPTY_MARKER_FOR_MOTION: EstimatedTrainMarker = {
  id: "empty",
  lineId: "unknown",
  direction: "",
  travelDirection: "bidirectional",
  segmentId: "",
  fromStationId: "",
  toStationId: "",
  nextStationId: "",
  progress: 0,
  segmentTravelSeconds: 1,
  predictedAt: "",
};

/** A round trip on a slow mobile link takes 2 s alone; polls never overlap, so a slow read only spaces them out. */
const TRAIN_MARKER_TIMEOUT_MS = 5_000;

export async function getEstimatedTrainMarkers(
  options: EstimatedTrainFetchOptions = {},
): Promise<EstimatedTrainDataResult> {
  const fetcher = options.fetcher ?? fetch;

  try {
    const path = options.network === "regional" ? "/api/regional/trains" : "/api/trains";
    const data = await boundedRead(async (signal) => {
      const response = await fetcher(apiUrl(path, options.apiBaseUrl), { cache: "no-store", signal });
      if (!response.ok) {
        throw new Error(`Estimated train markers request failed with ${response.status}`);
      }
      return (await response.json()) as EstimatedTrainSnapshot;
    }, undefined, TRAIN_MARKER_TIMEOUT_MS);
    return { source: "backend", data };
  } catch {
    return {
      source: "fallback",
      data: options.network === "regional" ? EMPTY_REGIONAL_TRAIN_SNAPSHOT : EMPTY_ESTIMATED_TRAIN_SNAPSHOT,
    };
  }
}
