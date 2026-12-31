import type { Map as MapLibreMap } from "maplibre-gl";
import { boundedRead } from "../app/api-read.ts";
import { busPositionsArea, busPositionsAreaCovers, type BusPositionsArea } from "../app/bus-positions.ts";
import { streetcarPositionsDelayMs, type StreetcarPositionsState } from "../app/streetcar-positions.ts";

/**
 * Live surface vehicles on the Map View (plan 13: streetcars S4, TTC buses S8,
 * GO buses S9; plan 21 H7b): one way to read a positions feed. Each feed is
 * read while it is wanted and the page is visible, at the server's cadence
 * (`streetcarPositionsDelayMs`); a disabled source is not asked again until
 * the reading restarts. An area feed reads only the area around the view, and
 * again when the view leaves it.
 */

/** What every positions read carries: the feed's state and when the read arrived. */
export type VehiclePositionsRead = {
  data: { state: StreetcarPositionsState; refreshSeconds: number; vehicles: readonly unknown[] };
  receivedAt: number;
};

export type VehiclePositionsResult<Read> = { kind: "ok"; read: Read } | { kind: "error" };

export type VehiclePositionsRequest = { area: BusPositionsArea | null; signal: AbortSignal };

export type VehiclePositionsFeed<Read extends VehiclePositionsRead> = (
  request: VehiclePositionsRequest,
) => Promise<VehiclePositionsResult<Read>>;

/** The map an area feed follows: its view, and the event that it moved. */
export type VehiclePositionsView = Pick<MapLibreMap, "getBounds" | "on" | "off">;

/**
 * Reads `feed` now and again at the server's cadence, until the returned stop
 * is called. With `view`, reads the area around it (`busPositionsArea`) and
 * again on a `moveend` that leaves the area last asked for. A read arriving
 * after a newer one started, or after stop, is dropped. A read that throws or
 * outlasts `boundedRead`'s limit is a failed read: the next is due as usual, and
 * the vehicles already drawn go stale by their own report ages. A hidden page reads
 * nothing; becoming visible reads at once.
 */
export function pollVehiclePositions<Read extends VehiclePositionsRead>(options: {
  feed: VehiclePositionsFeed<Read>;
  view?: VehiclePositionsView | null;
  onRead: (read: Read) => void;
}): () => void {
  const { feed, onRead } = options;
  const view = options.view ?? null;
  let cancelled = false;
  let disabled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | null = null;
  let requestedArea: BusPositionsArea | null = null;
  const viewArea = (map: VehiclePositionsView): BusPositionsArea => {
    const bounds = map.getBounds();
    return [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
  };
  const read = async () => {
    clearTimeout(timer);
    controller?.abort();
    if (cancelled || document.visibilityState === "hidden") return;
    const current = new AbortController();
    controller = current;
    const area = view ? busPositionsArea(viewArea(view)) : null;
    requestedArea = area;
    let result: VehiclePositionsResult<Read>;
    try {
      result = await boundedRead((signal) => feed({ area, signal }), current.signal);
    } catch {
      result = { kind: "error" };
    }
    if (cancelled || controller !== current || current.signal.aborted) return;
    if (result.kind === "ok") {
      disabled = result.read.data.state === "disabled";
      onRead(result.read);
    }
    const delay = streetcarPositionsDelayMs(result);
    if (delay !== null) timer = setTimeout(() => { void read(); }, delay);
  };
  const onMoveEnd = () => {
    if (view && !disabled && !busPositionsAreaCovers(requestedArea, viewArea(view))) void read();
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") void read();
  };
  void read();
  view?.on("moveend", onMoveEnd);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    cancelled = true;
    clearTimeout(timer);
    controller?.abort();
    view?.off("moveend", onMoveEnd);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

/**
 * What changed a feed's vehicles: a new read, the 5 s age tick (reports grow
 * older between reads, so vehicles turn stale and then expire), or the feed
 * switched off or zoomed out (`read` is null).
 */
export type VehiclePositionsUpdate<Read> = {
  read: Read | null;
  now: number;
  cause: "read" | "tick" | "off";
};

/** How often vehicle ages are read again between reads. */
export const VEHICLE_AGE_TICK_MS = 5_000;

/**
 * Whether the card of the vehicle `key` stays open after `update`. It closes
 * with its feed, when a read no longer reports the vehicle (or it left the
 * area read), and when the age tick finds its report expired.
 */
export function vehicleCardOutlives<Read, Vehicle>(
  update: VehiclePositionsUpdate<Read>,
  key: string,
  find: (read: Read, key: string) => Vehicle | null,
  state: (vehicle: Vehicle, read: Read, now: number) => string,
): boolean {
  if (!update.read) return false;
  const vehicle = find(update.read, key);
  if (!vehicle) return false;
  return update.cause === "read" || state(vehicle, update.read, update.now) !== "expired";
}
