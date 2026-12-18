import { useEffect, useMemo, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { createDeferredSelectionFlight } from "./map-selection-flight";
import { applyGeographicFrame, geographicFrameReached, type GeographicFrame } from "./geographic-selection-framing";
import {
  createGeographicSelectionAttention,
  type GeographicSelectionAttentionHost,
  type GeographicSelectionAttentionLoops,
} from "./geographic-selection-attention-loops";
import { SURFACE_SELECTION_PREFIXES } from "./geographic-surface-selection-sync";

/**
 * The Map View's selection attention (plan 21, H7c): the selected alert's and
 * the selected surface route or stop's flash and breathe, stopped with the
 * map. The host is read when a frame is drawn, so it is kept from the first
 * render.
 */
export function useGeographicSelectionAttention(host: GeographicSelectionAttentionHost): GeographicSelectionAttentionLoops {
  const [attention] = useState(() => createGeographicSelectionAttention(host, { surfacePrefixes: SURFACE_SELECTION_PREFIXES }));
  useEffect(() => () => attention.stop(), [attention]);
  return attention;
}

export type GeographicSelectionFlightHost = {
  map: () => MapLibreMap | null;
  container: () => HTMLDivElement | null;
  /** The selection came with a view switch: framed at once, without a flight. */
  inheritsSelection: () => boolean;
  reducedMotion: () => boolean;
  /** The camera came to rest after a selection's flight, or had nowhere to go. */
  landed: () => void;
};

type FlightOwner = "surface" | "rail" | "station";

/**
 * The one selection flight waiting to start (createDeferredSelectionFlight),
 * and how a new selection is framed. Waiting counts as moving, so the flash
 * and anything polling the camera wait for it.
 */
export function useGeographicSelectionFlight(host: GeographicSelectionFlightHost) {
  const [flight] = useState(() => createDeferredSelectionFlight());
  useEffect(() => () => flight.cancel(), [flight]);
  return useMemo(() => {
    const start = (owner: FlightOwner, map: MapLibreMap, go: () => void) => {
      flight.schedule(owner, () => {
        if (host.map() !== map) return;
        go();
        // A flight that turned out not to move the camera has landed already.
        if (!map.isMoving()) host.landed();
      });
    };
    return {
      pending: () => flight.pending,
      cancel: (owner?: FlightOwner) => flight.cancel(owner),
      start,
      /**
       * Frames a new selection; true when the camera flies there. An inherited
       * one is framed at once, and one already framed needs no flight, so its
       * flash starts at once, as on the System Map.
       */
      frame(owner: FlightOwner, map: MapLibreMap, frame: GeographicFrame): boolean {
        const container = host.container();
        if (host.inheritsSelection()) {
          applyGeographicFrame(map, container, frame, true);
          return false;
        }
        if (geographicFrameReached(map, container, frame)) {
          flight.cancel();
          return false;
        }
        start(owner, map, () => applyGeographicFrame(map, host.container(), frame, host.reducedMotion()));
        return true;
      },
      /** The camera stopped: the previous flight landing, not the one still waiting to start. */
      moveEnded() {
        if (!flight.pending) host.landed();
      },
    };
  }, [flight, host]);
}

export type GeographicSelectionFlight = ReturnType<typeof useGeographicSelectionFlight>;
