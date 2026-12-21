/**
 * Live vehicle bubbles glide to each new report in the train markers' rhythm
 * (app/train-markers.ts), instead of jumping when a read lands:
 *
 * - a vehicle that moved glides there in a straight line, 650 to 1,200 ms by
 *   the distance, its point turning the short way to the new heading;
 * - a jump of more than a kilometre is a correction, not travel (a GPS
 *   glitch, a vehicle back from a gap): it fades out where it was and in
 *   where it is, in 500 ms, without racing across the map;
 * - a new report mid-glide starts from where the bubble is drawn;
 * - after a hidden tab or a stalled frame, glides finish as corrections and
 *   never replay the missed travel;
 * - Reduce Motion (the app's or the system's) jumps, as before.
 *
 * Frames run only while a vehicle is moving, about a second after each read,
 * so nothing animates at rest. Each frame hands the source the whole
 * collection (MapLibre keeps only the newest while its worker is busy);
 * positions come from the clock, so a late frame never slows a glide.
 * Measured from the drawn pixels on 2026-12-20: a new position every frame
 * at 60 Hz. `queryRenderedFeatures` lags behind (it follows symbol
 * placement, about every 300 ms), so do not judge the motion by it.
 */

import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import {
  MAX_TRAIN_MARKER_MOTION_MS,
  MIN_TRAIN_MARKER_MOTION_MS,
  TRAIN_MARKER_CORRECTION_FADE_MS,
} from "../app/train-markers.ts";

/** A move longer than this is drawn as a correction (a fade), not travel. */
export const VEHICLE_GLIDE_CORRECTION_METERS = 1_000;
/** Glide time per metre, inside the train markers' 650 to 1,200 ms. */
const GLIDE_MS_PER_METER = 3;
/** A frame this late (a hidden tab, a stalled main thread) ends the glides as corrections. */
const STALLED_FRAME_MS = 2_000;

type Placed = { lng: number; lat: number; bearing: number | null };

type Move = {
  from: Placed;
  to: Placed;
  start: number;
  duration: number;
  correction: boolean;
  /** Where it was last drawn, for a glide interrupted by the next report. */
  drawn: Placed;
};

export type VehicleGlideClock = {
  now: () => number;
  requestFrame: (callback: () => void) => number;
  cancelFrame: (handle: number) => void;
  reducedMotion: () => boolean;
};

type GlideFeature = GeoJSON.Feature<GeoJSON.Point, Record<string, unknown>>;

function placedOf(feature: GlideFeature): Placed {
  const [lng, lat] = feature.geometry.coordinates;
  const bearing = feature.properties?.bearing;
  return { lng, lat, bearing: typeof bearing === "number" ? bearing : null };
}

function keyOf(feature: GeoJSON.Feature): string | null {
  const key = feature.properties?.key;
  return typeof key === "string" && feature.geometry?.type === "Point" ? key : null;
}

/** Ground distance between two places, in metres (equirectangular; vehicles move short hops). */
export function vehicleGlideMeters(a: Pick<Placed, "lng" | "lat">, b: Pick<Placed, "lng" | "lat">): number {
  const toRadians = Math.PI / 180;
  const x = (b.lng - a.lng) * toRadians * Math.cos(((a.lat + b.lat) / 2) * toRadians);
  const y = (b.lat - a.lat) * toRadians;
  return Math.hypot(x, y) * 6_371_000;
}

/** How long a vehicle glides over `meters`, in the train markers' range. */
export function vehicleGlideDurationMs(meters: number): number {
  return Math.min(MAX_TRAIN_MARKER_MOTION_MS, Math.max(MIN_TRAIN_MARKER_MOTION_MS, meters * GLIDE_MS_PER_METER));
}

/** The heading `progress` of the way from `from` to `to`, turning the short way; null without both. */
export function vehicleGlideBearing(from: number | null, to: number | null, progress: number): number | null {
  if (from === null || to === null) return to;
  const turn = ((((to - from) % 360) + 540) % 360) - 180;
  return (((from + turn * progress) % 360) + 360) % 360;
}

/** Where a moving vehicle is drawn, and how opaque (`glideFade`), `progress` of the way through. */
export function sampleVehicleGlide(
  move: Pick<Move, "from" | "to" | "correction">,
  progress: number,
): { placed: Placed; fade: number } {
  const p = Math.min(1, Math.max(0, progress));
  if (move.correction) {
    return { placed: p < 0.5 ? move.from : move.to, fade: Math.abs(1 - 2 * p) };
  }
  return {
    placed: {
      lng: move.from.lng + (move.to.lng - move.from.lng) * p,
      lat: move.from.lat + (move.to.lat - move.from.lat) * p,
      bearing: vehicleGlideBearing(move.from.bearing, move.to.bearing, p),
    },
    fade: 1,
  };
}

function samePlace(a: Placed, b: Placed) {
  return a.lng === b.lng && a.lat === b.lat;
}

/**
 * One source's glides. `set` takes each new collection (the features carry
 * `key` and `bearing` properties, as vehicle bubbles do) and draws it,
 * gliding the vehicles that moved; `reset` draws a collection as it is.
 */
export function createVehicleGlide(
  write: (data: GeoJSON.FeatureCollection) => void,
  clock: VehicleGlideClock,
) {
  /** Where each vehicle was last drawn at rest or is headed. */
  let targets = new Map<string, Placed>();
  let moves = new Map<string, Move>();
  let latest: GeoJSON.FeatureCollection | null = null;
  let frame: number | null = null;
  let lastFrameAt = 0;

  const stop = () => {
    if (frame !== null) clock.cancelFrame(frame);
    frame = null;
  };

  const draw = (now: number) => {
    if (!latest) return;
    const features = latest.features.map((feature) => {
      const key = keyOf(feature);
      const move = key === null ? undefined : moves.get(key);
      if (!move) return feature;
      const progress = (now - move.start) / move.duration;
      if (progress >= 1) {
        moves.delete(key!);
        return feature;
      }
      const { placed, fade } = sampleVehicleGlide(move, progress);
      move.drawn = placed;
      return {
        ...feature,
        geometry: { type: "Point", coordinates: [placed.lng, placed.lat] },
        properties: { ...feature.properties, bearing: placed.bearing, glideFade: fade },
      } satisfies GeoJSON.Feature;
    });
    write({ ...latest, features });
  };

  const step = () => {
    frame = null;
    const now = clock.now();
    if (now - lastFrameAt > STALLED_FRAME_MS) {
      // Never replay travel the page did not draw: finish as corrections from here.
      for (const move of moves.values()) {
        move.from = move.drawn;
        move.start = now;
        move.duration = TRAIN_MARKER_CORRECTION_FADE_MS;
        move.correction = true;
      }
    }
    lastFrameAt = now;
    draw(now);
    if (moves.size > 0) frame = clock.requestFrame(step);
  };

  return {
    /** Draws `data`, gliding each vehicle that moved from where it is drawn now. */
    set(data: GeoJSON.FeatureCollection) {
      const now = clock.now();
      let reduced: boolean | undefined;
      const nextTargets = new Map<string, Placed>();
      const nextMoves = new Map<string, Move>();
      for (const feature of data.features) {
        const key = keyOf(feature);
        if (key === null) continue;
        const to = placedOf(feature as GlideFeature);
        nextTargets.set(key, to);
        const running = moves.get(key);
        // Same report (an age tick, a new selection): the glide carries on.
        if (running && samePlace(running.to, to)) {
          nextMoves.set(key, { ...running, to });
          continue;
        }
        const from = running?.drawn ?? targets.get(key);
        if (!from || samePlace(from, to) || (reduced ??= clock.reducedMotion())) continue;
        const meters = vehicleGlideMeters(from, to);
        const correction = meters > VEHICLE_GLIDE_CORRECTION_METERS;
        nextMoves.set(key, {
          from,
          to,
          start: now,
          duration: correction ? TRAIN_MARKER_CORRECTION_FADE_MS : vehicleGlideDurationMs(meters),
          correction,
          drawn: from,
        });
      }
      targets = nextTargets;
      moves = nextMoves;
      latest = data;
      if (moves.size === 0) {
        stop();
        write(data);
        return;
      }
      draw(now);
      if (frame === null) {
        lastFrameAt = now;
        frame = clock.requestFrame(step);
      }
    },
    /** Draws `data` where it is, ending every glide (a new source, a style reload). */
    reset(data: GeoJSON.FeatureCollection) {
      stop();
      moves = new Map();
      targets = new Map();
      for (const feature of data.features) {
        const key = keyOf(feature);
        if (key !== null) targets.set(key, placedOf(feature as GlideFeature));
      }
      latest = data;
    },
    /** Stops drawing and forgets every vehicle. */
    dispose() {
      stop();
      moves = new Map();
      targets = new Map();
      latest = null;
    },
    /** True while a vehicle is gliding. */
    moving: () => moves.size > 0,
  };
}

export type VehicleGlide = ReturnType<typeof createVehicleGlide>;

/** The app's own Reduce Motion setting (`.motion-paused`) or the system's. */
function mapPrefersReducedMotion(map: MapLibreMap): boolean {
  return map.getContainer().closest(".motion-paused") !== null
    || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

const glides = new WeakMap<MapLibreMap, Map<string, VehicleGlide>>();

/** The glide for `map`'s `sourceId`, made on first use. */
export function vehicleGlideFor(map: MapLibreMap, sourceId: string): VehicleGlide {
  let bySource = glides.get(map);
  if (!bySource) {
    bySource = new Map();
    glides.set(map, bySource);
  }
  let glide = bySource.get(sourceId);
  if (!glide) {
    glide = createVehicleGlide(
      (data) => (map.getSource(sourceId) as GeoJSONSource | undefined)?.setData(data),
      {
        now: () => performance.now(),
        requestFrame: (callback) => window.requestAnimationFrame(callback),
        cancelFrame: (handle) => window.cancelAnimationFrame(handle),
        reducedMotion: () => mapPrefersReducedMotion(map),
      },
    );
    bySource.set(sourceId, glide);
  }
  return glide;
}

/** Forgets `map`'s glide for `sourceId` (its layers were removed). */
export function disposeVehicleGlide(map: MapLibreMap, sourceId: string): void {
  const glide = glides.get(map)?.get(sourceId);
  glide?.dispose();
  glides.get(map)?.delete(sourceId);
}
