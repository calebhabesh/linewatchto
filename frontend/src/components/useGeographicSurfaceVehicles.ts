import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { NetworkId } from "../app/regional-data";
import {
  distanceToStreetcarRoute,
  findStreetcarVehicle,
  getStreetcarPositions,
  streetcarVehicleAgeSeconds,
  streetcarVehicleFeatures,
  streetcarVehicleState,
  STREETCAR_OFF_ROUTE_METERS,
  type StreetcarPositionsRead,
} from "../app/streetcar-positions";
import {
  busVehicleFeatures,
  busVehicleFeaturesSignature,
  findBusVehicle,
  getBusPositions,
  isBusOffRoute,
  type BusPositionsRead,
  type BusVehicle,
} from "../app/bus-positions";
import {
  findGoBusVehicle,
  getGoBusPositions,
  goBusVehicleFeatures,
  goBusVehicleFeaturesSignature,
  goBusVehicleState,
  goBusVehicleStop,
  type GoBusPositionsRead,
} from "../app/go-bus-positions";
import { cachedBusStops, nearestBusStop, type BusCatalog, type BusStopCatalog, type BusStopFeature } from "../app/geographic-bus-catalog";
import type { GoBusCatalog, GoBusStopCatalog } from "../app/go-bus-catalog";
import {
  cachedStreetcarCatalog,
  nearestStreetcarStop,
  type StreetcarCatalog,
  type StreetcarStopFeature,
} from "../app/geographic-surface-catalog";
import { installTransitOpacity } from "./geographic-network-transition";
import { hasBusVehicleLayers, installBusVehicleLayers, removeBusVehicleLayers, setBusVehicleData } from "./geographic-bus-vehicles";
import {
  hasGoBusVehicleLayers,
  installGoBusVehicleLayers,
  removeGoBusVehicleLayers,
  setGoBusVehicleData,
} from "./geographic-go-bus-vehicles";
import { hasStreetcarVehicleLayers, installStreetcarVehicleLayers, setStreetcarVehicleData } from "./geographic-streetcar-vehicles";
import type { GeographicLayerHost } from "./geographic-surface-layer-sync";
import {
  pollVehiclePositions,
  VEHICLE_AGE_TICK_MS,
  type VehiclePositionsFeed,
  type VehiclePositionsRead,
  type VehiclePositionsUpdate,
} from "./geographic-vehicle-polling";

/**
 * A positions feed's reading: "on" reads it, "off" drops the last read (the
 * switch went off, or the map zoomed out of the feed's range), "idle" keeps
 * the last read and reads nothing (the map is not ready or shows the other
 * network).
 */
export type VehicleFeedStatus = "on" | "off" | "idle";

export function vehicleFeedStatus(active: boolean, wanted: boolean): VehicleFeedStatus {
  if (!active) return "idle";
  return wanted ? "on" : "off";
}

/**
 * One feed's latest read and the clock its ages are read against (plan 21,
 * H7b): read while `status` is "on" (`pollVehiclePositions`; with `mapRef`, the
 * area around its view), aged every 5 s while it has vehicles. `onUpdate` hears
 * each read, tick and switch-off, so a card can close with its vehicle.
 * `readRef` follows the read, for handlers that run outside a render.
 */
export function useVehiclePositions<Read extends VehiclePositionsRead>(options: {
  status: VehicleFeedStatus;
  feed: VehiclePositionsFeed<Read>;
  mapRef?: RefObject<MapLibreMap | null>;
  readRef: { current: Read | null };
  onUpdate: (update: VehiclePositionsUpdate<Read>) => void;
}): { read: Read | null; now: number } {
  const { status, feed, mapRef, readRef } = options;
  const [read, setRead] = useState<Read | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const onUpdateRef = useRef(options.onUpdate);
  useLayoutEffect(() => {
    onUpdateRef.current = options.onUpdate;
    readRef.current = read;
  });

  useEffect(() => {
    if (status === "idle") return;
    if (status === "off") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clears the last read with the switch or zoom
      setRead(null);
      onUpdateRef.current({ read: null, now: Date.now(), cause: "off" });
      return;
    }
    const view = mapRef ? mapRef.current : null;
    if (mapRef && !view) return;
    return pollVehiclePositions({
      feed,
      view,
      onRead: (next) => {
        setRead(next);
        setNow(next.receivedAt);
        onUpdateRef.current({ read: next, now: next.receivedAt, cause: "read" });
      },
    });
  }, [feed, mapRef, status]);

  // Ages grow between reads: vehicles turn stale, then drop off, without a new read.
  // Stopped whenever the feed is idle/off (e.g., parked Map View or other network).
  useEffect(() => {
    if (status !== "on" || !read || read.data.vehicles.length === 0) return;
    const interval = window.setInterval(() => {
      const tick = Date.now();
      setNow(tick);
      onUpdateRef.current({ read, now: tick, cause: "tick" });
    }, VEHICLE_AGE_TICK_MS);
    return () => window.clearInterval(interval);
  }, [read, status]);

  return { read, now };
}

const readStreetcars: VehiclePositionsFeed<StreetcarPositionsRead> = ({ signal }) => getStreetcarPositions({ signal });
const readBuses: VehiclePositionsFeed<BusPositionsRead> = ({ area, signal }) => getBusPositions({ area, signal });
const readGoBuses: VehiclePositionsFeed<GoBusPositionsRead> = ({ area, signal }) => getGoBusPositions({ area, signal });

/**
 * An area feed, or while a route is shown, that route's vehicles wherever
 * they are (not following the view). A new route starts a new reading.
 */
function useFocusedFeed<Read extends VehiclePositionsRead>(
  areaFeed: VehiclePositionsFeed<Read>,
  readRoute: (route: string, signal: AbortSignal) => ReturnType<VehiclePositionsFeed<Read>>,
  focusRoute: string | null,
  mapRef: RefObject<MapLibreMap | null>,
): { feed: VehiclePositionsFeed<Read>; mapRef: RefObject<MapLibreMap | null> | undefined } {
  const feed = useMemo<VehiclePositionsFeed<Read>>(
    () => (focusRoute === null ? areaFeed : ({ signal }) => readRoute(focusRoute, signal)),
    [areaFeed, focusRoute, readRoute],
  );
  return { feed, mapRef: focusRoute === null ? mapRef : undefined };
}

const readBusRoute = (route: string, signal: AbortSignal) => getBusPositions({ area: null, route, signal });
const readGoBusRoute = (route: string, signal: AbortSignal) => getGoBusPositions({ area: null, route, signal });

type VehicleFeedOptions<Read> = {
  host: GeographicLayerHost;
  loadStatus: "loading" | "ready" | "error";
  styleRevision: number;
  network: NetworkId;
  /** True while Map View is parked out of sight (keep-alive): forces idle status. */
  dormant?: boolean;
  /** The open card's vehicle on this feed, drawn selected. */
  selectedKey: string | null;
  /** While a route is shown, only its vehicles are drawn (and, for buses, read). */
  focusRoute?: string | null;
  readRef: { current: Read | null };
  onUpdate: (update: VehiclePositionsUpdate<Read>) => void;
};

/**
 * Live streetcars (S4): read while the TTC Map View is open and the switch is
 * on, citywide. Cars go above the streetcar lines, installed with them and fed
 * each read; the card shows the open car's state, age, whether it is off its
 * route and its nearest stop.
 */
export function useStreetcarVehicles(options: VehicleFeedOptions<StreetcarPositionsRead> & {
  shown: boolean;
  streetcarCatalog: StreetcarCatalog | null;
}) {
  const { host, loadStatus, styleRevision, network, dormant = false, selectedKey, streetcarCatalog } = options;
  const focusRoute = options.focusRoute ?? null;
  const { read: positions, now } = useVehiclePositions({
    status: vehicleFeedStatus(!dormant && loadStatus === "ready" && network === "ttc" && Boolean(streetcarCatalog), options.shown),
    feed: readStreetcars,
    readRef: options.readRef,
    onUpdate: options.onUpdate,
  });

  const data = useMemo(() => (
    network === "ttc" ? streetcarVehicleFeatures(positions, streetcarCatalog, now, selectedKey, { focusRoute }) : null
  ), [network, selectedKey, streetcarCatalog, positions, now, focusRoute]);

  useEffect(() => {
    const map = host.map();
    if (dormant || !map || loadStatus !== "ready" || network !== "ttc" || !streetcarCatalog || !data) return;
    if (host.styleLoading() || host.appliedNetwork() !== "ttc") return;
    // The map installs the car layers empty with the other TTC layers, so every pass sets the data.
    if (hasStreetcarVehicleLayers(map)) {
      setStreetcarVehicleData(map, data);
      return;
    }
    installStreetcarVehicleLayers(map, { activeFilteredLine: host.activeFilteredLine(), data });
    installTransitOpacity(map);
  }, [data, dormant, host, loadStatus, network, streetcarCatalog, styleRevision]);

  const card = useMemo(() => {
    if (selectedKey === null || !positions || !streetcarCatalog) return null;
    const vehicle = findStreetcarVehicle(positions, selectedKey);
    if (!vehicle) return null;
    const state = streetcarVehicleState(vehicle, positions, now);
    if (state === "expired") return null;
    return {
      vehicle,
      state,
      ageSeconds: streetcarVehicleAgeSeconds(vehicle, positions, now),
      offRoute: distanceToStreetcarRoute(streetcarCatalog, vehicle.route, [vehicle.longitude, vehicle.latitude])
        > STREETCAR_OFF_ROUTE_METERS,
      nearestStop: nearestStreetcarStop(streetcarCatalog, [vehicle.longitude, vehicle.latitude], [vehicle.route])?.stop
        ?? null,
    };
  }, [selectedKey, streetcarCatalog, positions, now]);

  return { positions, card };
}

/** A vehicle layer fed from a positions read: installed once, then given data only when what it draws changes. */
type SignedVehicleLayer<Data> = {
  network: NetworkId;
  has: (map: MapLibreMap) => boolean;
  install: (map: MapLibreMap, options: { activeFilteredLine: string | null; data: Data }) => void;
  set: (map: MapLibreMap, data: Data) => void;
  remove: (map: MapLibreMap) => void;
  signature: (data: Data) => string;
};

const BUS_VEHICLE_LAYER: SignedVehicleLayer<ReturnType<typeof busVehicleFeatures>> = {
  network: "ttc",
  has: hasBusVehicleLayers,
  install: installBusVehicleLayers,
  set: setBusVehicleData,
  remove: removeBusVehicleLayers,
  signature: busVehicleFeaturesSignature,
};

const GO_BUS_VEHICLE_LAYER: SignedVehicleLayer<ReturnType<typeof goBusVehicleFeatures>> = {
  network: "regional",
  has: hasGoBusVehicleLayers,
  install: installGoBusVehicleLayers,
  set: setGoBusVehicleData,
  remove: removeGoBusVehicleLayers,
  signature: goBusVehicleFeaturesSignature,
};

/**
 * Keeps a signed vehicle layer in step with `data`: removed while not shown;
 * an age tick that changes nothing drawn (no state, place or selection)
 * leaves the source alone (about 1,400 TTC buses citywide at peak).
 */
function useSignedVehicleLayer<Data>(
  layer: SignedVehicleLayer<Data>,
  options: { host: GeographicLayerHost; loadStatus: string; styleRevision: number; dormant?: boolean; shown: boolean; data: Data },
) {
  const { host, loadStatus, styleRevision, dormant = false, shown, data } = options;
  // What the map last drew.
  const signatureRef = useRef<string | null>(null);
  useEffect(() => {
    const map = host.map();
    if (dormant || !map || loadStatus !== "ready" || host.styleLoading()) return;
    if (!shown) {
      layer.remove(map);
      signatureRef.current = null;
      return;
    }
    if (host.appliedNetwork() !== layer.network) return;
    const signature = layer.signature(data);
    if (layer.has(map)) {
      if (signature !== signatureRef.current) {
        layer.set(map, data);
        signatureRef.current = signature;
      }
      return;
    }
    layer.install(map, { activeFilteredLine: host.activeFilteredLine(), data });
    signatureRef.current = signature;
    installTransitOpacity(map);
  }, [data, dormant, host, layer, loadStatus, shown, styleRevision]);
}

/**
 * The stop a live bus's card offers (S8): the nearest bus stop on its route
 * within 300 m, or for a replacement bus the nearest stop of the streetcar
 * route it stands in for. Null until the stop file has loaded.
 */
export function busVehicleNearestStop(vehicle: BusVehicle): StreetcarStopFeature | BusStopFeature | null {
  const coordinate: [number, number] = [vehicle.longitude, vehicle.latitude];
  if (vehicle.replacement) {
    const streetcars = cachedStreetcarCatalog();
    return streetcars ? nearestStreetcarStop(streetcars, coordinate, [vehicle.route])?.stop ?? null : null;
  }
  const stops = cachedBusStops();
  return stops ? nearestBusStop(stops, coordinate, [vehicle.route])?.stop ?? null : null;
}

/**
 * Live buses (S8): with Bus Routes and Vehicles on (`shown`), on the TTC
 * network, from the bus zoom (`wanted`). Only the area around the view is
 * read, again when the view leaves it. While a route is shown, only its
 * buses, read wherever they are.
 */
export function useBusVehicles(options: VehicleFeedOptions<BusPositionsRead> & {
  mapRef: RefObject<MapLibreMap | null>;
  shown: boolean;
  wanted: boolean;
  busCatalog: BusCatalog | null;
  busStops: BusStopCatalog | null;
  streetcarCatalog: StreetcarCatalog | null;
}) {
  const { host, loadStatus, styleRevision, network, dormant = false, selectedKey, busCatalog, busStops, streetcarCatalog } = options;
  const focusRoute = options.focusRoute ?? null;
  const reading = useFocusedFeed(readBuses, readBusRoute, focusRoute, options.mapRef);
  const { read: positions, now } = useVehiclePositions({
    status: vehicleFeedStatus(!dormant && loadStatus === "ready" && network === "ttc", options.wanted),
    feed: reading.feed,
    mapRef: reading.mapRef,
    readRef: options.readRef,
    onUpdate: options.onUpdate,
  });
  const data = useMemo(
    () => busVehicleFeatures(positions, now, selectedKey, { focusRoute }),
    [positions, now, selectedKey, focusRoute],
  );
  useSignedVehicleLayer(BUS_VEHICLE_LAYER, { host, loadStatus, styleRevision, dormant, shown: options.shown, data });

  const card = useMemo(() => {
    if (selectedKey === null || !positions) return null;
    const vehicle = findBusVehicle(positions, selectedKey);
    if (!vehicle) return null;
    const state = streetcarVehicleState(vehicle, positions, now);
    if (state === "expired") return null;
    return {
      vehicle,
      state,
      ageSeconds: streetcarVehicleAgeSeconds(vehicle, positions, now),
      offRoute: isBusOffRoute(busCatalog, vehicle),
      nearestStop: busStops || streetcarCatalog ? busVehicleNearestStop(vehicle) : null,
    };
  }, [busCatalog, positions, now, busStops, selectedKey, streetcarCatalog]);

  return { positions, card };
}

/**
 * Live GO buses (S9): with GO Buses and the GO/UP Live GPS switch on
 * (`shown`), on GO/UP, from the GO bus vehicle zoom (`wanted`). Read like TTC
 * buses, a shown GO route's alone. GO buses never feed the train markers or
 * GO/UP rail status.
 */
export function useGoBusVehicles(options: VehicleFeedOptions<GoBusPositionsRead> & {
  mapRef: RefObject<MapLibreMap | null>;
  shown: boolean;
  wanted: boolean;
  goBusCatalog: GoBusCatalog | null;
  goBusStops: GoBusStopCatalog | null;
}) {
  const { host, loadStatus, styleRevision, network, dormant = false, selectedKey, goBusCatalog, goBusStops } = options;
  const focusRoute = options.focusRoute ?? null;
  const reading = useFocusedFeed(readGoBuses, readGoBusRoute, focusRoute, options.mapRef);
  const { read: positions, now } = useVehiclePositions({
    status: vehicleFeedStatus(!dormant && loadStatus === "ready" && network === "regional", options.wanted),
    feed: reading.feed,
    mapRef: reading.mapRef,
    readRef: options.readRef,
    onUpdate: options.onUpdate,
  });
  const routes = goBusCatalog?.routes ?? null;
  const data = useMemo(
    () => goBusVehicleFeatures(positions, now, selectedKey, { routes, focusRoute }),
    [positions, now, selectedKey, routes, focusRoute],
  );
  useSignedVehicleLayer(GO_BUS_VEHICLE_LAYER, { host, loadStatus, styleRevision, dormant, shown: options.shown, data });

  const card = useMemo(() => {
    if (selectedKey === null || !positions) return null;
    const vehicle = findGoBusVehicle(positions, selectedKey);
    if (!vehicle) return null;
    const state = goBusVehicleState(vehicle, positions, now);
    if (state === "expired") return null;
    const summary = goBusCatalog?.routes.find((route) => route.route === vehicle.route) ?? null;
    return {
      vehicle,
      state,
      ageSeconds: streetcarVehicleAgeSeconds(vehicle, positions, now),
      route: summary,
      stop: goBusStops ? goBusVehicleStop(goBusStops, vehicle) : null,
    };
  }, [goBusCatalog, positions, now, goBusStops, selectedKey]);

  return { positions, card };
}
