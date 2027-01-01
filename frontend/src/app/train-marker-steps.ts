/*
 * When a gliding train marker is worth drawing again. Each draw repaints the
 * map's top plane, and most glides cover a fraction of a pixel (GO/UP's median
 * frame moved a train 0.005 px), so a marker steps when the step can be seen:
 * a quarter of a device pixel at the camera's current zoom. A fast marker, or
 * a slow one zoomed in on, passes that every frame and still glides.
 */
import type { MapTrainMarkerFrame } from "../components/map-overlays/TrainMarkerLayer.tsx";

/** The largest step a rider can't see, in device pixels. */
export const TRAIN_MARKER_STEP_PX = 0.25;
/** How far a marker's artwork reaches from its centre (its selected ring), in its own units: what a turn sweeps. */
const TRAIN_MARKER_REACH = 46;
/** Below this, waiting would skip a frame or two of a fast marker's glide, not repaints nobody sees. */
const TRAIN_MARKER_MIN_INTERVAL_MS = 32;

/** The furthest any part of a marker moves between two frames, in map units. */
export function trainMarkerTravel(from: MapTrainMarkerFrame, to: MapTrainMarkerFrame, markerScale: number): number {
  const turn = Math.abs(((((to.angle - from.angle) % 360) + 540) % 360) - 180) * Math.PI / 180;
  return Math.hypot(to.point.x - from.point.x, to.point.y - from.point.y) + turn * TRAIN_MARKER_REACH * markerScale;
}

/**
 * How often to draw a glide of `travelPx` device pixels over `durationMs` so
 * that no step can be seen: 0 (every frame) for a fast marker, Infinity when
 * the whole glide can't be seen. Otherwise a power of two in ms, so markers at
 * different speeds draw in the same frames and share one repaint.
 */
export function trainMarkerDrawIntervalMs(travelPx: number, durationMs: number): number {
  if (!(travelPx >= TRAIN_MARKER_STEP_PX)) return Infinity;
  const interval = 2 ** Math.floor(Math.log2(durationMs * TRAIN_MARKER_STEP_PX / travelPx));
  return interval < TRAIN_MARKER_MIN_INTERVAL_MS ? 0 : interval;
}

/** When a marker last drawn at `drawnAt` is due again: the next multiple of its interval. */
export function trainMarkerNextDrawAt(drawnAt: number, intervalMs: number): number {
  if (intervalMs === 0) return drawnAt;
  return (Math.floor(drawnAt / intervalMs) + 1) * intervalMs;
}
