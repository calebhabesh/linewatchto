"use client";

import { memo, useLayoutEffect, useMemo, useRef } from "react";
import type { NetworkSegment } from "../../app/linewatch-data";
import type { MapPoint } from "../../app/map-geometry";
import {
  createEstimatedTrainMarkerTransition,
  estimatedTrainMarkerMotionDurationMs,
  estimatedTrainMarkerMotionWaypoints,
  estimatedTrainMarkerObservationKey,
  estimatedTrainMarkerRenderKey,
  sampleEstimatedTrainMarkerMotion,
  scheduleEstimatedTrainMarkerAnimation,
  TRAIN_MARKER_ARROW_PATH,
  TRAIN_MARKER_BODY_PATH,
  TRAIN_MARKER_WINDOWS,
  type EstimatedTrainMarker,
} from "../../app/train-markers";
import { trainMarkerDrawIntervalMs, trainMarkerNextDrawAt, trainMarkerTravel } from "../../app/train-marker-steps";

/*
 * Every System Map's estimated train markers: schematic placements along the
 * map's segments, never live positions. Each marker glides from where it was
 * drawn to its next estimate (app/train-markers.ts), in steps no rider can
 * see (app/train-marker-steps.ts); the map says where a marker sits on its
 * artwork (`MapTrainMarkerPlacement`).
 */

/** Where a marker sits on the map, and which way it points (degrees). */
export type MapTrainMarkerFrame = { point: MapPoint; angle: number };

/** How a map places its train markers on its artwork. */
export type MapTrainMarkerPlacement = {
  /** The marker on its segment's drawn path; null when the path can't be resolved (not drawn). */
  frame: (marker: EstimatedTrainMarker, segmentById: ReadonlyMap<string, NetworkSegment>) => MapTrainMarkerFrame | null;
  /** The way the marker travels along its drawn path, for `data-train-marker-travel-direction`. */
  travelDirection: (marker: EstimatedTrainMarker, segmentById: ReadonlyMap<string, NetworkSegment>) => string;
  /** The marker's accessible title, with the network's station names. */
  label: (marker: EstimatedTrainMarker, stationName: (stationId: string) => string | undefined) => string;
  /** How much larger than TTC's this map draws its markers. */
  scale: number;
};

/** Where a marker is drawn now. */
type MotionRuntime = {
  marker: EstimatedTrainMarker;
  frame: MapTrainMarkerFrame;
  targetObservationKey: string;
  cancelAnimation: (() => void) | null;
};

/** The Map View's selection sky (its selected-train and vehicle halos), around the train whose card is open. */
const TRAIN_SELECTED_RING_COLOR = "#38bdf8";

export const MapTrainMarkerLayer = memo(function MapTrainMarkerLayer({
  enabled,
  markers,
  segments,
  placement,
  stations,
  animate,
  devicePixelsPerUnit,
  pressable = false,
  selectedKey = null,
}: {
  enabled: boolean;
  markers: EstimatedTrainMarker[];
  /** The map's segments with their drawn paths; markers move along them. */
  segments: NetworkSegment[];
  placement: MapTrainMarkerPlacement;
  /** The network's stations, which markers name. */
  stations: ReadonlyArray<{ id: string; name: string }>;
  animate: boolean;
  /** Device pixels per map unit at the camera's current zoom. */
  devicePixelsPerUnit: () => number;
  /** Markers take presses (the map's tap path reads `data-marker-key`) and show a pointer. */
  pressable?: boolean;
  /** The train whose card is open (its render key): ringed like a selected vehicle. */
  selectedKey?: string | null;
}) {
  const segmentById = useMemo(() => new Map(segments.map((segment) => [segment.id, segment])), [segments]);
  const stationName = useMemo(() => {
    const names = new Map(stations.map((station) => [station.id, station.name]));
    return (stationId: string) => names.get(stationId);
  }, [stations]);
  if (!enabled) return null;
  const drawn = markers.filter((marker) => placement.frame(marker, segmentById));
  if (drawn.length === 0) return null;
  return (
    <>
      {drawn.map((marker) => (
        <AnimatedTrainMarker
          key={estimatedTrainMarkerRenderKey(marker)}
          marker={marker}
          segments={segments}
          segmentById={segmentById}
          placement={placement}
          stationName={stationName}
          animate={animate}
          devicePixelsPerUnit={devicePixelsPerUnit}
          pressable={pressable}
          selected={selectedKey === estimatedTrainMarkerRenderKey(marker)}
        />
      ))}
    </>
  );
});

function AnimatedTrainMarker({
  marker,
  segments,
  segmentById,
  placement,
  stationName,
  animate,
  devicePixelsPerUnit,
  pressable,
  selected,
}: {
  marker: EstimatedTrainMarker;
  segments: NetworkSegment[];
  segmentById: ReadonlyMap<string, NetworkSegment>;
  placement: MapTrainMarkerPlacement;
  stationName: (stationId: string) => string | undefined;
  animate: boolean;
  devicePixelsPerUnit: () => number;
  pressable: boolean;
  selected: boolean;
}) {
  const groupRef = useRef<SVGGElement>(null);
  const motionRef = useRef<MotionRuntime | null>(null);

  useLayoutEffect(() => {
    const group = groupRef.current;
    const targetFrame = placement.frame(marker, segmentById);
    if (!group || !targetFrame) return;
    const draw = (frame: MapTrainMarkerFrame, shown: EstimatedTrainMarker, opacity: number) => {
      group.style.opacity = String(opacity);
      const transform = `translate(${frame.point.x} ${frame.point.y}) rotate(${frame.angle})${placement.scale === 1 ? "" : ` scale(${placement.scale})`}`;
      // Most of a second's estimates leave a train where it is; writing the same place would repaint it.
      if (group.getAttribute("transform") !== transform) group.setAttribute("transform", transform);
      group.dataset.trainMarkerId = shown.id;
      group.dataset.trainMarkerDirection = shown.direction;
      group.dataset.trainMarkerSegmentId = shown.segmentId;
      group.dataset.trainMarkerTravelDirection = placement.travelDirection(shown, segmentById);
    };
    const current = motionRef.current;
    const targetObservationKey = estimatedTrainMarkerObservationKey(marker);
    if (current?.targetObservationKey === targetObservationKey && animate) return;
    current?.cancelAnimation?.();
    if (!current || !animate) {
      draw(targetFrame, marker, 1);
      motionRef.current = { marker, frame: targetFrame, targetObservationKey, cancelAnimation: null };
      return;
    }

    const waypoints = estimatedTrainMarkerMotionWaypoints(current.marker, marker, segments);
    const settledMarker = waypoints.at(-1) ?? current.marker;
    const settledFrame = placement.frame(settledMarker, segmentById) ?? current.frame;
    const transition = createEstimatedTrainMarkerTransition(waypoints);
    const runtime: MotionRuntime = { ...current, targetObservationKey, cancelAnimation: null };
    motionRef.current = runtime;

    const duration = estimatedTrainMarkerMotionDurationMs(waypoints);
    const travel = trainMarkerTravel(current.frame, settledFrame, placement.scale);
    let drawnAt = performance.now();
    let previousSample: ReturnType<typeof sampleEstimatedTrainMarkerMotion> | null = null;
    let previousMotion: ReturnType<typeof motionFrame> = null;
    const settle = () => {
      draw(settledFrame, settledMarker, 1);
      runtime.marker = settledMarker;
      runtime.frame = settledFrame;
      runtime.cancelAnimation = null;
    };
    const update = (now: number): boolean | number => {
      const { sample, opacity, correction, done } = transition(now);
      // Read the zoom each time: zooming in makes a smaller step visible.
      const interval = trainMarkerDrawIntervalMs(travel * devicePixelsPerUnit(), duration);
      if (done || (!correction && interval === Infinity)) {
        settle();
        return false;
      }
      if (!correction) {
        const dueAt = trainMarkerNextDrawAt(drawnAt, interval);
        if (dueAt > now) return dueAt;
      }
      const motion = sample === previousSample ? previousMotion : motionFrame(sample, segmentById, placement);
      previousSample = sample;
      previousMotion = motion;
      if (!motion) {
        settle();
        return false;
      }
      draw(motion.frame, motion.marker, opacity);
      drawnAt = now;
      runtime.marker = motion.marker;
      runtime.frame = motion.frame;
      return correction || trainMarkerNextDrawAt(now, interval);
    };
    const next = update(performance.now());
    if (next !== false) {
      runtime.cancelAnimation = scheduleEstimatedTrainMarkerAnimation(update, next === true ? 0 : next);
    }
    return () => {
      runtime.cancelAnimation?.();
      runtime.cancelAnimation = null;
    };
  }, [animate, devicePixelsPerUnit, marker, placement, segmentById, segments]);

  return (
    <g
      ref={groupRef}
      className={`estimated-train-marker estimated-train-marker-${marker.lineId}`}
      data-marker-key={estimatedTrainMarkerRenderKey(marker)}
      data-train-marker-id={marker.id}
      data-train-marker-line-id={marker.lineId}
      data-train-marker-direction={marker.direction}
      data-train-marker-segment-id={marker.segmentId}
      data-train-marker-travel-direction={placement.travelDirection(marker, segmentById)}
      data-train-pressable={pressable ? "" : undefined}
      data-train-selected={selected ? "" : undefined}
      pointerEvents="none"
    >
      <title>{placement.label(marker, stationName)}</title>
      {selected ? <circle className="estimated-train-marker-selected-ring" r="46" stroke={TRAIN_SELECTED_RING_COLOR} /> : null}
      <path className="estimated-train-marker-shadow" d={TRAIN_MARKER_BODY_PATH} />
      <path className="estimated-train-marker-shadow estimated-train-marker-shadow-mid" d={TRAIN_MARKER_BODY_PATH} />
      <path className="estimated-train-marker-shadow estimated-train-marker-shadow-near" d={TRAIN_MARKER_BODY_PATH} />
      <path className="estimated-train-marker-outline" d={TRAIN_MARKER_BODY_PATH} />
      <path className="estimated-train-marker-core" d={TRAIN_MARKER_BODY_PATH} />
      {TRAIN_MARKER_WINDOWS.map((window) => (
        <rect key={window.x} className="estimated-train-marker-window" {...window} />
      ))}
      <path className="estimated-train-marker-arrow" d={TRAIN_MARKER_ARROW_PATH} />
      {pressable ? <path className="estimated-train-marker-hit" d={TRAIN_MARKER_BODY_PATH} /> : null}
    </g>
  );
}

/**
 * A motion sample on the map. Motion plans hold only same-path legs; never
 * interpolate between paths (that draws a chord through empty map space), so
 * an invalid cross-path sample holds an endpoint on its path instead.
 */
function motionFrame(
  sample: ReturnType<typeof sampleEstimatedTrainMarkerMotion>,
  segmentById: ReadonlyMap<string, NetworkSegment>,
  placement: MapTrainMarkerPlacement,
): { marker: EstimatedTrainMarker; frame: MapTrainMarkerFrame } | null {
  const samePath = sample.from.segmentId === sample.to.segmentId
    && sample.from.fromStationId === sample.to.fromStationId
    && sample.from.toStationId === sample.to.toStationId;
  const marker = samePath
    ? { ...sample.to, progress: sample.from.progress + (sample.to.progress - sample.from.progress) * sample.progress }
    : sample.progress < 1 ? sample.from : sample.to;
  const frame = placement.frame(marker, segmentById);
  return frame ? { marker, frame } : null;
}
