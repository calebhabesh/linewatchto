/**
 * The Map View's selection attention (plan 21, H7c; docs/map-renderer-parity.md
 * rules 6 and 15): the selected alert's band and rings, and the selected
 * surface route or stop, each on its own GeographicSelectionAttention clock.
 * A selection is drawn at nothing while its camera flight runs, flashes once
 * the camera lands, then breathes; one introduced on the System Map goes
 * straight to the breathe. Only an intro or a breathe runs a frame loop, and
 * it writes paint properties alone, never GeoJSON. Reduced motion, phones and
 * a hidden page get the still frame instead.
 *
 * The map owns when to ask: these own the clocks, the loops and what each
 * frame writes.
 */
import type { Map as MapLibreMap } from "maplibre-gl";
import {
  GeographicSelectionAttention,
  type SelectionAttentionFrame,
} from "../app/geographic-selection-attention.ts";
import { settleMapSelectionIntro } from "../app/selection-intro-sync.ts";
import type { ImpactSelection } from "../app/linewatch-data.ts";
import { setTransitPaintProperty } from "./geographic-network-transition.ts";
import {
  GEOGRAPHIC_SELECTION_BAND_WIDTHS,
  GEOGRAPHIC_SELECTION_GLOW_OPACITY,
  GEOGRAPHIC_SELECTION_GLOW_WIDTHS,
  geographicSelectionWidthExpression,
} from "./geographic-map-operations.ts";
import { applySurfaceSelectionAttentionFrame } from "./geographic-surface-selection-layers.ts";

export type GeographicSelectionAttentionHost = {
  /** The map to draw on, once it has loaded (null before). */
  map: () => MapLibreMap | null;
  ready: () => boolean;
  /** The selected alert as its camera lands: its card glows from the flash. */
  selection: () => ImpactSelection | null | undefined;
};

type FrameScheduler = {
  request: (callback: (now: number) => void) => number;
  cancel: (id: number) => void;
};

export type GeographicSelectionAttentionOptions = {
  /** The surface layers a selection can be drawn on (SURFACE_SELECTION_PREFIXES). */
  surfacePrefixes: readonly string[];
  frames?: FrameScheduler;
  now?: () => number;
};

type SelectedAlert = NonNullable<ImpactSelection>;

export type RailAttentionSelect = {
  /** Changes with each new selection, a repeat selection of the same alert included. */
  key: string;
  generation: number;
  /** The shared intro key: a linked planned/current hop keeps it, and keeps the running cadence. */
  introKey: string | null;
  /** The camera is flying to it: the flash waits for the landing. */
  hasCameraFlight: boolean;
  /** The rider already saw its intro, on the System Map they switched from. */
  introduced: boolean;
  /** Reduced motion, a phone or a hidden page: drawn still. */
  staticFallback: boolean;
};

export type SurfaceAttentionRequest = {
  /** Whether the camera is moving to it, read when the selection is new. */
  cameraFlying: boolean;
  introduced: boolean;
  staticFallback: boolean;
};

const browserFrames: FrameScheduler = {
  request: (callback) => requestAnimationFrame(callback),
  cancel: (id) => cancelAnimationFrame(id),
};

const RAIL_BAND = "transit-impacts-selection";
const RAIL_GLOW = "transit-impacts-selection-glow";
const RAIL_STATIONS = "transit-station-impacts-selection";

/** Writes one frame of the selected alert's band, its glow and its station rings. */
export function applyRailAttentionFrame(map: MapLibreMap, frame: SelectionAttentionFrame) {
  if (map.getLayer(RAIL_BAND)) {
    setTransitPaintProperty(map, RAIL_BAND, "line-opacity", frame.opacity);
    setTransitPaintProperty(map, RAIL_BAND, "line-width",
      geographicSelectionWidthExpression(GEOGRAPHIC_SELECTION_BAND_WIDTHS, frame.widthMultiplier));
  }
  if (map.getLayer(RAIL_GLOW)) {
    setTransitPaintProperty(map, RAIL_GLOW, "line-opacity", GEOGRAPHIC_SELECTION_GLOW_OPACITY * frame.opacity);
    setTransitPaintProperty(map, RAIL_GLOW, "line-width",
      geographicSelectionWidthExpression(GEOGRAPHIC_SELECTION_GLOW_WIDTHS, frame.widthMultiplier));
  }
  if (map.getLayer(RAIL_STATIONS)) {
    setTransitPaintProperty(map, RAIL_STATIONS, "circle-stroke-opacity", frame.opacity);
    setTransitPaintProperty(map, RAIL_STATIONS, "circle-stroke-width", 4 * frame.widthMultiplier);
    setTransitPaintProperty(map, RAIL_STATIONS, "circle-radius", [
      "interpolate",
      ["linear"],
      ["zoom"],
      9,
      9.0 * frame.widthMultiplier,
      14,
      15.0 * frame.widthMultiplier,
      17,
      22.0 * frame.widthMultiplier,
    ]);
  }
}

/** One clock and the frame loop that draws it while it animates. */
function attentionLoop(frames: FrameScheduler, draw: (frame: SelectionAttentionFrame) => void) {
  const clock = new GeographicSelectionAttention();
  let frameId: number | null = null;
  const stop = () => {
    if (frameId === null) return;
    frames.cancel(frameId);
    frameId = null;
  };
  const step = (now: number) => {
    const frame = clock.computeFrame(now);
    draw(frame);
    frameId = frame.active ? frames.request(step) : null;
  };
  return {
    clock,
    stop,
    /** Draws from the next display frame on, for as long as the clock animates. */
    run() {
      stop();
      frameId = frames.request(step);
    },
  };
}

export function createGeographicSelectionAttention(
  host: GeographicSelectionAttentionHost,
  { surfacePrefixes, frames = browserFrames, now = () => performance.now() }: GeographicSelectionAttentionOptions,
) {
  const drawRail = (frame: SelectionAttentionFrame) => {
    const map = host.map();
    if (map && host.ready()) applyRailAttentionFrame(map, frame);
  };
  const drawSurface = (frame: SelectionAttentionFrame) => {
    const map = host.map();
    if (map && host.ready()) applySurfaceSelectionAttentionFrame(map, surfacePrefixes, frame);
  };
  const rail = attentionLoop(frames, drawRail);
  const surface = attentionLoop(frames, drawSurface);

  /** The selected alert's generation whose flight the flash waits on. */
  let railLanding: number | null = null;
  let lastIntroKey: string | null = null;
  /** The selection whose flash start the card has been told, so a poll update does not restart its glow. */
  let settledKey: string | null = null;

  let surfaceKey = "";
  let surfaceGeneration = 0;
  let surfaceLanding: number | null = null;

  const showRail = (frame: SelectionAttentionFrame) => {
    drawRail(frame);
    if (frame.active) rail.run();
    else rail.stop();
  };
  const showSurface = (frame: SelectionAttentionFrame) => {
    surface.stop();
    drawSurface(frame);
    if (frame.active) surface.run();
  };

  return {
    rail: {
      /**
       * Asks for the selected alert's attention, and draws it. A new one with
       * a flight waits for the landing; once per selection, the card learns
       * when its glow starts (now, at the landing, or on its own).
       */
      select(selection: SelectedAlert, request: RailAttentionSelect): SelectionAttentionFrame {
        if (request.hasCameraFlight) railLanding = request.generation;
        const continueAttention = Boolean(request.introKey && request.introKey === lastIntroKey);
        lastIntroKey = request.introKey;
        const requestedAt = now();
        const frame = rail.clock.requestAttention(
          {
            id: selection.id,
            kind: selection.kind,
            generation: request.generation,
            hasCameraFlight: request.hasCameraFlight,
            continueAttention,
            introduced: request.introduced,
          },
          request.staticFallback,
          requestedAt,
        );
        drawRail(frame);
        // A linked hop keeps its cadence through its flight, so nothing waits for the landing.
        if (frame.state !== "camera-flight") railLanding = null;
        if (request.key !== settledKey) {
          settledKey = request.key;
          if (frame.state !== "camera-flight") {
            settleMapSelectionIntro(selection, frame.state === "intro" && !continueAttention ? requestedAt : null);
          }
        }
        if (frame.active) rail.run();
        else rail.stop();
        return frame;
      },
      /** The page was hidden or shown: the same selection, still or animated. */
      refresh(selection: SelectedAlert, generation: number, staticFallback: boolean) {
        showRail(rail.clock.requestAttention(
          { id: selection.id, kind: selection.kind, generation, hasCameraFlight: false },
          staticFallback,
          now(),
        ));
      },
      /** Nothing is selected: out of sight at once, as the old band stays drawn until its filter is reapplied. */
      deselect() {
        lastIntroKey = null;
        settledKey = null;
        railLanding = null;
        rail.stop();
        rail.clock.reset();
        drawRail({ ...rail.clock.computeFrame(), opacity: 0 });
      },
      /** Another network's layers: the clock starts over. */
      reset() {
        rail.stop();
        rail.clock.reset();
      },
    },
    surface: {
      /** Asks for the selected route or stop's attention, and draws it; a new one starts a new generation. */
      select(key: string, request: SurfaceAttentionRequest): SelectionAttentionFrame {
        let hasCameraFlight = false;
        if (surfaceKey !== key) {
          surfaceKey = key;
          surfaceGeneration += 1;
          hasCameraFlight = request.cameraFlying;
          surfaceLanding = hasCameraFlight ? surfaceGeneration : null;
        }
        const frame = surface.clock.requestAttention(
          { id: key, generation: surfaceGeneration, hasCameraFlight, introduced: request.introduced },
          request.staticFallback,
          now(),
        );
        showSurface(frame);
        return frame;
      },
      deselect() {
        surfaceKey = "";
        surfaceLanding = null;
        surface.clock.reset();
        surface.stop();
      },
      /** The frame a freshly drawn selection starts at. */
      frame: () => surface.clock.computeFrame(now()),
    },
    /** The camera came to rest: a selection that waited for it flashes now. */
    landed() {
      if (railLanding !== null) {
        const generation = railLanding;
        railLanding = null;
        const landedAt = now();
        const frame = rail.clock.onCameraFlightEnd(generation, landedAt);
        drawRail(frame);
        // The card's glow starts with the flash, the moment the camera lands.
        const landed = host.selection();
        if (landed) settleMapSelectionIntro(landed, frame.state === "intro" ? landedAt : null);
        if (frame.active) rail.run();
      }
      if (surfaceLanding !== null) {
        const generation = surfaceLanding;
        surfaceLanding = null;
        showSurface(surface.clock.onCameraFlightEnd(generation, now()));
      }
    },
    /** Unmounting: no loop outlives the map. */
    stop() {
      rail.stop();
      surface.stop();
    },
  };
}

export type GeographicSelectionAttentionLoops = ReturnType<typeof createGeographicSelectionAttention>;
