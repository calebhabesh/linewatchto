import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { NetworkId } from "../app/regional-data";
import { BUS_STOPS_LOAD_ZOOM, cachedBusCatalog, cachedBusStops, loadBusCatalog, loadBusStops } from "../app/geographic-bus-catalog";
import { cachedGoBusCatalog, cachedGoBusStops, loadGoBusCatalog, loadGoBusStops } from "../app/go-bus-catalog";
import { cachedNightCatalog, cachedNightStops, loadNightCatalog, loadNightStops } from "../app/night-route-catalog";
import { cachedStreetcarCatalog, loadStreetcarCatalog } from "../app/geographic-surface-catalog";
import { STATION_PLANS_LOAD_ZOOM } from "../app/geographic-station-plans";
import { assignSelectedTtcStops, selectedRoutesInLayer, type SurfaceMapSelection } from "../app/surface-map-selection";
import { installTransitOpacity } from "./geographic-network-transition";
import { hasBusStopLayers, removeBusStopLayers } from "./geographic-bus-layers";
import { hasStreetcarLayers, installStreetcarLayers, removeStreetcarLayers } from "./geographic-streetcar-layers";
import {
  hasStationPlanLayers,
  installStationPlanLayers,
  prepareStationPlanImages,
  requestStationPlans,
} from "./geographic-station-plan-layers";
import {
  stopCodeSetOf,
  streetcarStopCodeSet,
  syncGoBusLayers,
  syncTtcBusLayers,
  type GeographicLayerHost,
} from "./geographic-surface-layer-sync";

/** What the surface layers read from the map's selection and Layers switches, at the time. */
export type GeographicSurfaceLayerHost = GeographicLayerHost & {
  /** The open surface selection's stops: a stop layer installs with them selected. */
  selectedStopCodes: () => readonly string[];
  streetcarRoutesShown: () => boolean;
  /** A layer was taken off: a selected route or stop on it redraws on its own. */
  redrawSurfaceSelection: () => void;
  /** The Streetcar Routes switch removed the routes: their card closes with them. */
  onStreetcarRoutesHidden: () => void;
};

export type GeographicSurfaceLayerInputs = {
  loadStatus: "loading" | "ready" | "error";
  network: NetworkId;
  /** Bumped after each style.load: every installed layer installs again. */
  styleRevision: number;
  currentZoom: number;
  busesEnabled: boolean;
  goBusesEnabled: boolean;
  streetcarRoutesShown: boolean;
  /** The open surface selection: its files load even with its layer's switch off. */
  selection: SurfaceMapSelection | null;
  /** A live bus card is open: its nearest stop needs the stop file. */
  busVehicleCardOpen: boolean;
  /** An inherited selection's files load with the map, so it opens framed on them. */
  inheritsSelection: boolean;
  /** True while Map View is parked out of sight (keep-alive): skip fetches & layer mutations. */
  dormant?: boolean;
};

/**
 * The Map View's surface layers (plan 21, H7b): the streetcar, TTC bus, night
 * and GO bus catalogs and stop files, loaded when their switch, the zoom or a
 * selection needs them, and the layers installed from them (again after every
 * style change or network switch: `styleRevision`), plus the station floor
 * plans. Returns the loaded files, which the selection draws and frames from,
 * and whether the bus layers are on, read by the selection when it redraws
 * (`busesShownRef`, `goBusesShownRef`).
 *
 * Called where these effects ran in GeographicNetworkMap, so they keep their
 * order among the map's effects. `host` must be stable: it reads refs.
 */
export function useGeographicSurfaceLayers(host: GeographicSurfaceLayerHost, inputs: GeographicSurfaceLayerInputs) {
  const { loadStatus, network, styleRevision, currentZoom, streetcarRoutesShown, selection, dormant = false } = inputs;

  // Streetcars load only for the TTC network, after the map is usable. Later
  // installs (theme or network changes) read the cached catalog themselves.
  const [streetcarCatalog, setStreetcarCatalog] = useState(cachedStreetcarCatalog);
  useEffect(() => {
    if (dormant || loadStatus !== "ready" || network !== "ttc") return;
    let cancelled = false;
    loadStreetcarCatalog().then((loaded) => {
      if (cancelled) return;
      setStreetcarCatalog(loaded);
      const map = host.map();
      if (!map || host.styleLoading() || host.appliedNetwork() !== "ttc" || hasStreetcarLayers(map)) return;
      if (!host.streetcarRoutesShown()) return;
      installStreetcarLayers(map, loaded, { dark: host.dark(), activeFilteredLine: host.activeFilteredLine() });
      installTransitOpacity(map);
    }, () => {
      // Streetcars are an optional layer; the subway map stays usable without them.
    });
    return () => { cancelled = true; };
  }, [dormant, host, loadStatus, network, styleRevision]);

  // TTC buses (S5): while the toggle is on, on the TTC network, the corridors
  // load once and install (again after a style change); the stop file loads
  // near stop zoom, or when a stop opens. Off removes the layers and sources.
  const busesShown = inputs.busesEnabled && network === "ttc";
  const busesShownRef = useRef(busesShown);
  useLayoutEffect(() => {
    busesShownRef.current = busesShown;
  }, [busesShown]);
  const [busCatalog, setBusCatalog] = useState(cachedBusCatalog);
  const [nightCatalog, setNightCatalog] = useState(cachedNightCatalog);
  const [busStops, setBusStops] = useState(cachedBusStops);
  const syncBusLayers = useCallback(() => {
    const map = host.map();
    if (!map || host.styleLoading() || !host.ready()) return;
    const drawn = syncTtcBusLayers(map, {
      shown: busesShownRef.current && host.appliedNetwork() === "ttc",
      dark: host.dark(),
      activeFilteredLine: host.activeFilteredLine(),
      selectedStopCodes: host.selectedStopCodes(),
      night: cachedNightCatalog(),
      corridors: cachedBusCatalog(),
      stops: cachedBusStops(),
      streetcars: host.streetcarRoutesShown() ? cachedStreetcarCatalog() : null,
    });
    if (drawn === "hidden") host.redrawSurfaceSelection();
  }, [host]);
  useEffect(() => {
    if (dormant || loadStatus !== "ready") return;
    syncBusLayers();
    if (!busesShown) return;
    let cancelled = false;
    loadBusCatalog().then((loaded) => {
      if (cancelled) return;
      setBusCatalog(loaded);
      syncBusLayers();
    }, () => {
      // Buses are an optional layer; the map stays usable without them.
    });
    loadNightCatalog().then((loaded) => {
      if (cancelled) return;
      setNightCatalog(loaded);
      syncBusLayers();
    }, () => {
      // Night routes are optional; the daytime layers draw without them.
    });
    return () => { cancelled = true; };
  }, [busesShown, dormant, loadStatus, styleRevision, syncBusLayers]);
  const wantBusStops = busesShown && (currentZoom >= BUS_STOPS_LOAD_ZOOM || Boolean(selection?.stopCodes.length)
    || inputs.busVehicleCardOpen);
  useEffect(() => {
    if (dormant || loadStatus !== "ready" || !wantBusStops) return;
    let cancelled = false;
    loadBusStops().then((loaded) => {
      if (cancelled) return;
      setBusStops(loaded);
      syncBusLayers();
    }, () => {
      // Without the stop file the bus lines still draw.
    });
    return () => { cancelled = true; };
  }, [dormant, loadStatus, syncBusLayers, wantBusStops]);
  // Station floor plans (S7): no switch. Once the TTC Map View nears plan
  // zoom the map is given the file's URL (MapLibre's worker fetches and
  // parses it, 91 KB gzipped), then installTransitLayers draws plans after
  // every style change or network switch.
  const stationPlansWanted = network === "ttc" && currentZoom >= STATION_PLANS_LOAD_ZOOM;
  useEffect(() => {
    if (dormant || loadStatus !== "ready" || !stationPlansWanted) return;
    requestStationPlans();
    void prepareStationPlanImages();
    const map = host.map();
    if (!map || host.styleLoading() || host.appliedNetwork() !== "ttc" || hasStationPlanLayers(map)) return;
    if (installStationPlanLayers(map, { dark: host.dark() })) installTransitOpacity(map);
  }, [dormant, host, loadStatus, stationPlansWanted, styleRevision]);

  // The Streetcar Routes switch adds or removes the routes and their stops;
  // live cars and the catalog's lookups stay. A shared pole moves to the bus
  // layer's label while streetcar routes are off.
  useEffect(() => {
    const map = host.map();
    if (dormant || !map || loadStatus !== "ready" || network !== "ttc" || !streetcarCatalog || host.styleLoading()) return;
    if (host.appliedNetwork() !== "ttc") return;
    if (streetcarRoutesShown === hasStreetcarLayers(map)) return;
    if (streetcarRoutesShown) {
      installStreetcarLayers(map, streetcarCatalog, {
        dark: host.dark(),
        activeFilteredLine: host.activeFilteredLine(),
        selectedStopCodes: host.selectedStopCodes(),
      });
      installTransitOpacity(map);
    } else {
      removeStreetcarLayers(map);
      host.onStreetcarRoutesHidden();
    }
    if (hasBusStopLayers(map)) {
      removeBusStopLayers(map);
      syncBusLayers();
    }
  }, [dormant, host, loadStatus, network, streetcarCatalog, streetcarRoutesShown, styleRevision, syncBusLayers]);

  // GO buses (S6): while the toggle is on, on the GO/UP network, the corridors
  // and the stop file (18 KB gzipped) load once and install (again after a
  // style change). Off removes the layers and sources. GO buses are wayfinding
  // only: nothing here reads or affects GO/UP rail status.
  const goBusesShown = inputs.goBusesEnabled && network === "regional";
  const goBusesShownRef = useRef(goBusesShown);
  useLayoutEffect(() => {
    goBusesShownRef.current = goBusesShown;
  }, [goBusesShown]);
  const [goBusCatalog, setGoBusCatalog] = useState(cachedGoBusCatalog);
  const [goBusStops, setGoBusStops] = useState(cachedGoBusStops);
  const syncGoBuses = useCallback(() => {
    const map = host.map();
    if (!map || host.styleLoading() || !host.ready()) return;
    const drawn = syncGoBusLayers(map, {
      shown: goBusesShownRef.current && host.appliedNetwork() === "regional",
      dark: host.dark(),
      activeFilteredLine: host.activeFilteredLine(),
      selectedStopCodes: host.selectedStopCodes(),
      corridors: cachedGoBusCatalog(),
      stops: cachedGoBusStops(),
    });
    if (drawn === "hidden") host.redrawSurfaceSelection();
  }, [host]);
  useEffect(() => {
    if (dormant || loadStatus !== "ready") return;
    syncGoBuses();
    if (!goBusesShown) return;
    let cancelled = false;
    Promise.all([loadGoBusCatalog(), loadGoBusStops().catch(() => null)]).then(([corridors, stops]) => {
      if (cancelled) return;
      setGoBusCatalog(corridors);
      if (stops) setGoBusStops(stops);
      syncGoBuses();
    }, () => {
      // GO buses are an optional layer; the map stays usable without them.
    });
    return () => { cancelled = true; };
  }, [dormant, goBusesShown, loadStatus, styleRevision, syncGoBuses]);

  // The files a selection needs, loaded even with its layer's switch off: a
  // stop the streetcar file lacks needs the bus stops, then the night-only poles.
  const [nightStops, setNightStops] = useState(cachedNightStops);
  const busRoutesSelected = selectedRoutesInLayer(selection, "bus").length > 0;
  const nightRoutesSelected = selectedRoutesInLayer(selection, "night").length > 0;
  const goRoutesSelected = selectedRoutesInLayer(selection, "go-bus").length > 0;
  const ttcStopFileNeeded = network === "ttc" && selection
    ? assignSelectedTtcStops(selection.stopCodes, {
      streetcar: streetcarCatalog ? streetcarStopCodeSet(streetcarCatalog) : null,
      bus: busStops ? stopCodeSetOf(busStops) : null,
      night: nightStops ? stopCodeSetOf(nightStops) : null,
    }).needs
    : null;
  const goStopFileNeeded = network === "regional" && Boolean(selection?.stopCodes.length);
  const loadsSelectionFiles = !dormant && (loadStatus === "ready" || inputs.inheritsSelection);
  useEffect(() => {
    if (!loadsSelectionFiles) return;
    let cancelled = false;
    const keep = <T,>(set: (value: T) => void) => (value: T) => { if (!cancelled) set(value); };
    const optional = () => {
      // The panel works without the map's selection; the map stays usable.
    };
    if (ttcStopFileNeeded === "bus") loadBusStops().then(keep(setBusStops), optional);
    if (ttcStopFileNeeded === "night") loadNightStops().then(keep(setNightStops), optional);
    if (network === "ttc" && busRoutesSelected) loadBusCatalog().then(keep(setBusCatalog), optional);
    if (network === "ttc" && nightRoutesSelected) loadNightCatalog().then(keep(setNightCatalog), optional);
    if (network === "regional" && goRoutesSelected) loadGoBusCatalog().then(keep(setGoBusCatalog), optional);
    if (goStopFileNeeded) loadGoBusStops().then(keep(setGoBusStops), optional);
    return () => { cancelled = true; };
  }, [busRoutesSelected, goRoutesSelected, goStopFileNeeded, loadsSelectionFiles, network, nightRoutesSelected, ttcStopFileNeeded]);

  return {
    streetcarCatalog,
    busCatalog,
    nightCatalog,
    busStops,
    nightStops,
    goBusCatalog,
    goBusStops,
    busesShown,
    goBusesShown,
    /** Whether TTC bus layers are on, as the map last committed: the selection reads it when it redraws. */
    busesShownRef: busesShownRef as Readonly<RefObject<boolean>>,
    goBusesShownRef: goBusesShownRef as Readonly<RefObject<boolean>>,
  };
}
