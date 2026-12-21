"use client";

import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, type RefObject } from "react";
import { Map as MapLibreMap, AttributionControl, getVersion, prewarm, setWorkerUrl, type PaddingOptions, type StyleSpecification, type VectorTileSource } from "maplibre-gl";
import { installTilePrefetch, type PrefetchSource, type TilePrefetchHandle } from "./map-tile-prefetch";
import "maplibre-gl/dist/maplibre-gl.css";
import { AlertCircle, RefreshCw, Layers, Locate, ZoomIn, ZoomOut } from "lucide-react";
import { cachedGeographicCatalog, loadGeographicCatalog } from "../app/geographic-catalog-loader";
import {
  ensureOpenFreeMapPreconnect,
  getCachedGeographicStyle,
  loadGeographicStyle,
} from "../app/geographic-style-loader";
import type { MapFadeController } from "../app/map-surface-transition";
import { createGeographicMapFade, setTransitPaintProperty } from "./geographic-network-transition";
import type { GeographicCatalog } from "../app/geographic-catalog";
import type { NetworkId } from "../app/regional-data";
import type { MapViewPreference } from "../app/visual-preferences";
import type {
  ActiveAlert,
  ImpactSelection,
  MapImpact,
  MapImpactKind,
  NetworkSegment,
  PlannedClosure,
  StationNodeImpact,
} from "../app/linewatch-data";
import type { AccountCommutePathPreview } from "../app/commute-data";
import { useOptionalDashboardData } from "../app/DataContext";
import { NetworkSelector } from "./NetworkSelector";
import { MapViewSelector } from "./MapViewSelector";
import { observeDesktopControlRail } from "../app/desktop-sidebar-state";
import {
  getStationCoordinates,
  projectImpactedLinks,
  projectImpactedStations,
  projectImpactBadges,
  projectImpactArrows,
  projectEstimatedTrainMarkers,
  projectCommutePreview,
  projectCommutePreviewParts,
  getPointAlongPolyline,
} from "../app/geographic-overlays";
import { estimatedTrainMarkerRenderKey, type EstimatedTrainMarker } from "../app/train-markers";
import { EstimatedTrainCard } from "./EstimatedTrainCard";
import { mapStationAlertImpacts } from "./map-overlays/redundant-station-impacts";
import { setMapImpactHover, subscribePanelImpactHover, type PanelImpactHover } from "./map-overlays/panel-impact-hover";
import {
  OPENFREEMAP_STYLES,
  GEOGRAPHIC_LOAD_TIMEOUT_MS,
  STATION_FOCUS_ZOOM,
  getGeographicBounds,
  getGeographicCenter,
  getGeographicDefaultZoom,
  getGeographicAttribution,
  GEOGRAPHIC_MIN_ZOOM,
  GEOGRAPHIC_MAX_ZOOM,
} from "../app/geographic-config";
import {
  clearGeographicMapViewport,
  readGeographicMapViewport,
  saveGeographicMapViewport,
} from "../app/map-viewport-preference";
import {
  getGeographicMapLifecycle,
  recordGeographicMapLifecycle,
  setGeographicProjectedImpactAnchorResolver,
  setGeographicProjectedSelectionBoundsResolver,
  setGeographicProjectedStationResolver,
} from "../app/geographic-lifecycle";
import { MapOverlapChooser } from "./MapOverlapChooser";
import { GeographicStreetcarCard } from "./GeographicStreetcarCard";
import { GeographicStreetcarVehicleCard } from "./GeographicStreetcarVehicleCard";
import {
  distanceToStreetcarRoute,
  findStreetcarVehicle,
  streetcarVehicleState,
  STREETCAR_OFF_ROUTE_METERS,
  type StreetcarPositionsRead,
} from "../app/streetcar-positions";
import {
  BUS_VEHICLE_MIN_ZOOM,
  findBusVehicle,
  isBusOffRoute,
  type BusPositionsRead,
} from "../app/bus-positions";
import {
  GO_BUS_VEHICLE_MIN_ZOOM,
  findGoBusVehicle,
  goBusVehicleState,
  goBusVehicleStop,
  readGoBusPositionsPreference,
  writeGoBusPositionsPreference,
  type GoBusPositionsRead,
} from "../app/go-bus-positions";
import { cachedNightCatalog, cachedNightStops, nightCardRows } from "../app/night-route-catalog";
import {
  mergeSurfaceSelection,
  surfaceSelectionKey,
  surfaceStretchKey,
  type SurfaceMapSelection,
  type SurfaceSelectionRoute,
  type SurfaceSelectionLayer,
} from "../app/surface-map-selection";
import type { SurfaceReturnCard } from "../app/surface-navigation";
import { cachedRouteStops, loadRouteStops } from "../app/surface-route-stops";
import { cachedSurfaceSearchIndex, loadSurfaceSearchIndex } from "../app/surface-search-index";
import { routeStopMarkers } from "../app/route-stop-markers";
import { applyRouteStopLayers } from "./geographic-route-stop-layers";
import {
  cachedStreetcarCatalog,
  nearestStreetcarStop,
  streetcarCardRows,
  streetcarSchedulePeriodLabel,
  type StreetcarStopFeature,
} from "../app/geographic-surface-catalog";
import {
  cachedGoBusCatalog,
  cachedGoBusStops,
  goBusCardRows,
  type GoBusStopFeature,
} from "../app/go-bus-catalog";
import {
  STREETCAR_POSITIONS_STORAGE_KEY,
  STREETCAR_ROUTES_STORAGE_KEY,
  readLayerPreference,
  writeLayerPreference,
} from "../app/map-view-layers";
import {
  mapLayerSwitchRows,
  mapLayersDifferFromDefaults,
  type MapLayerSwitchHandlers,
  type MapLayerSwitchState,
  type MapLayerTrainMarkersControl,
} from "../app/map-layer-switches";
import { MapLayerSwitchList } from "./MapLayerSwitchList";
import { MapLayersSheet } from "./MapLayersSheet";
import {
  busCardRows,
  cachedBusCatalog,
  cachedBusStops,
  type BusStopFeature,
} from "../app/geographic-bus-catalog";
import {
  MapChooserFollower,
  chooserBadgeInView,
  type ChooserFollowAnchor,
} from "./map-chooser-follow";
import {
  chooseGeographicChooserLayout,
  geographicChooserLayoutsMatch,
  GEOGRAPHIC_CHOOSER_KEEPOUT_GAP,
  placeGeographicAlertChooser,
  valueAtZoom,
  type GeographicOverlapChooserLayout,
} from "./geographic-chooser-placement";
import type { PlacementObstacle } from "./overlap-badge-placement";
import { GEOGRAPHIC_ROUTE_OFFSET_STOPS } from "../app/map-line-badges";
import { overlapChooserSize, streetcarCardSize, streetcarVehicleCardSize } from "./map-chooser-layout";
import { vehicleOccupancy } from "../app/vehicle-bubbles";
import { chooserKindFilters, chooserShownImpacts } from "../app/overlap-chooser-rows";
import { useMapGestureInterruption } from "../hooks/useMapGestureInterruption";
import {
  getOverlapBadgeKey,
  getOverlapBadgeDimensions,
  MAP_BADGE_DISPLAY_SCALE,
} from "./map-overlap-svg";
import { countUniqueImpactsByKind } from "../app/map-alert-selector";
import { announceMapSelectionIntro, forgetMapSelectionIntro } from "../app/selection-intro-sync";
import {
  mapChooserKeepoutRect,
  observeMapChooserKeepouts,
  visibleMapChooserKeepouts,
} from "./map-chooser-keepouts";
import {
  installTransitLayers,
  registerTrainMarkerImages,
  updateGeographicDynamicSources,
  updateGeographicLineFilter,
  updateGeographicStationSelection,
  updateGeographicStationHover,
  updateGeographicImpactSelection,
  GEOGRAPHIC_IMPACT_LINE_WIDTHS,
  GEOGRAPHIC_IMPACT_STATION_RADII,
  geographicImpactBadgeScale,
  updateGeographicImpactFeatureState,
} from "./geographic-map-operations.ts";
import { getLinkFeatures, isGeographicStationFeature } from "../app/geographic-catalog";
import { impactTargetPress, type GeographicMapPress, type GeographicOverlapChooserState } from "./geographic-map-press";
import { attachGeographicMapListeners, type GeographicMapListeners } from "./geographic-map-listeners";
import { useGeographicSurfaceLayers, type GeographicSurfaceLayerHost } from "./useGeographicSurfaceLayers";
import { busVehicleNearestStop, useBusVehicles, useGoBusVehicles, useStreetcarVehicles } from "./useGeographicSurfaceVehicles";
import { vehicleCardOutlives, type VehiclePositionsUpdate } from "./geographic-vehicle-polling";
import { DEFAULT_STATION_LABEL_PLACEMENT, stationLabelPlacements } from "../app/geographic-station-label-placement";
import {
  applyGeographicFrame,
  commutePreviewFrame,
  impactSelectionFrame,
  phoneImpactSelectionFrame,
  surfaceSelectionFrame,
} from "./geographic-selection-framing";
import { syncSurfaceSelectionLayers } from "./geographic-surface-selection-sync";
import type { GeographicSelectionAttentionHost } from "./geographic-selection-attention-loops";
import {
  useGeographicSelectionAttention,
  useGeographicSelectionFlight,
  type GeographicSelectionFlightHost,
} from "./useGeographicSelection";

export {
  installTransitLayers,
  applyDynamicDataAndFilters,
  applyGeographicDynamicState,
  updateGeographicDynamicSources,
  updateGeographicLineFilter,
  updateGeographicStationSelection,
  updateGeographicImpactSelection,
} from "./geographic-map-operations.ts";


export type GeographicNetworkMapProps = {
  network: NetworkId;
  networkFadeRef?: RefObject<MapFadeController | null>;
  isDark: boolean;
  highContrast: boolean;
  selectedStationId?: string | null;
  onSelectStationId?: (stationId: string | null) => void;
  /** The TTC surface stop whose departures are open (plan 13, S3). */
  selectedSurfaceStopCode?: string | null;
  onSelectSurfaceStop?: (stopCode: string | null) => void;
  /** Opens a route's panel from a map card; resolves false if it could not, and the card stays. */
  onOpenSurfaceRoute?: (route: string, layer: SurfaceSelectionLayer) => Promise<boolean>;
  /**
   * Stops or routes an open panel shows on the map (plan 14, U4: a route
   * panel's View on Map, a notice's View). Drawn with the open stop in the
   * selection style, and framed once.
   */
  surfaceSelection?: SurfaceMapSelection | null;
  /**
   * The route whose live vehicles alone are drawn while its View on Map is on
   * (2026-12-20), read wherever they are, even with Bus Routes, GO Buses or
   * Live GPS off.
   */
  vehicleFocus?: SurfaceSelectionRoute | null;
  /**
   * A card's Nearest Stop Departures: opens the stop with Back to the card
   * (E21). Without it the stop opens with no way back.
   */
  onOpenStopFromMapCard?: (stopCode: string, card: SurfaceReturnCard, back: { title: string; detail: string }) => void;
  /** The card a stop was opened from: its vehicle keeps its ring while the stop is open. */
  heldMapCard?: SurfaceReturnCard | null;
  /** Back to a card: reopened once for each new object. */
  mapCardReopen?: { card: SurfaceReturnCard } | null;
  /** A train card's next station: opens the station with Back to the card. */
  onOpenStationFromTrainCard?: (stationId: string, trainKey: string, back: { title: string; detail: string }) => void;
  /** The train whose card opened the station that is open: it keeps its ring. */
  heldTrainKey?: string | null;
  /** Back to a train card: reopened once for each new object. */
  trainCardReopen?: { trainKey: string } | null;
  selection?: ImpactSelection;
  onSelectImpact?: (selection: ImpactSelection) => void;
  commutePathPreview?: AccountCommutePathPreview | null;
  filteredLineId?: string | null;
  onFilterLineId?: (lineId: string | null) => void;
  networkSegments?: NetworkSegment[];
  stationNodeImpacts?: StationNodeImpact[];
  activeAlerts?: ActiveAlert[];
  plannedClosures?: PlannedClosure[];
  recenterSignal?: number;
  zoomInSignal?: number;
  zoomOutSignal?: number;
  reducedMotion?: boolean;
  onReady?: () => void;
  /**
   * True while the Map View is kept mounted in the background after leaving it
   * (keep-alive): guarantees 0 CPU/GPU/network activity until reactivated.
   */
  dormant?: boolean;
  /** Reports load status transitions so NetworkMap only parks a ready map. */
  onStatusChange?: (status: "loading" | "ready" | "error") => void;
  /**
   * A System Map ⇄ Map View switch in progress (NetworkMap): "entering" while
   * this map is prepared out of sight, "leaving" while it stays on screen to be
   * replaced. "building" is the same preparation before any switch
   * (map-view-build-ahead.ts), framed on what is selected: it is then parked,
   * and reads no live vehicles.
   * In each its toolbar does not place itself, and a map out of sight keeps its
   * layer deck rolled up until it shows.
   */
  viewHandoff?: "building" | "entering" | "leaving";
  /**
   * The rider already had this selection on the System Map when they switched to
   * this map (NetworkMap): it is framed without motion, before the map loads
   * where possible, and pulses without the fast flash. Until the selection changes.
   */
  inheritsSelection?: boolean;
  /** The surface stop or route was stepped Back to: it breathes without the fast flash. */
  resumesSurfaceSelection?: boolean;
  /** Once per load, when the map has drawn its first complete view (or failed to load). */
  onSettled?: () => void;
  onSwitchToDiagram?: () => void;
  isMapActive?: boolean;
  onNetworkChange?: (network: NetworkId) => void;
  mapView?: MapViewPreference;
  onMapViewChange?: (view: MapViewPreference) => void;
  estimatedTrainsEnabled?: boolean;
  estimatedTrainMarkers?: EstimatedTrainMarker[];
  selectionAttentionGeneration?: number;
  /** Shared intro key; linked planned/current hops keep it so the map keeps breathing. */
  selectionIntroKey?: string | null;
  mobilePerformanceMode?: boolean;
  layoutResetSignal?: number;
  /** TTC buses (plan 13, S5): the rider's toggle, off by default. Drawn on the TTC network only. */
  busesEnabled?: boolean;
  /** The layer deck's Buses switch; without it the deck shows no bus switch. */
  onToggleBuses?: () => void;
  /** GO buses (plan 13, S6): the rider's toggle, off by default. Drawn on the GO/UP network only. */
  goBusesEnabled?: boolean;
  /** The GO/UP layer deck's GO Buses switch. */
  onToggleGoBuses?: () => void;
  /**
   * The shell's estimated train markers switch, also shown in the Map View's
   * layer deck on both networks (one setting, so both always agree).
   */
  trainMarkersControl?: MapLayerTrainMarkersControl;
  /**
   * The phone Layers sheet (plan 15, L2): the shell owns the button and whether
   * it is open; the map renders it, because it holds the position reads behind
   * the captions, and reports whether the button shows its dot.
   */
  layersSheetOpen?: boolean;
  onCloseLayersSheet?: () => void;
  onLayersCustomizedChange?: (customized: boolean) => void;
};

const EMPTY_SEGMENTS: NetworkSegment[] = [];
const EMPTY_STATION_IMPACTS: StationNodeImpact[] = [];
/** The longest a loaded map waits to go idle before it counts as drawn (onSettled). */
const GEOGRAPHIC_SETTLE_MAX_MS = 700;
/** The same for a map opening on an inherited selection, with no wider view drawn under its streets. */
const GEOGRAPHIC_SETTLE_IN_PLACE_MAX_MS = 1500;
const EMPTY_ALERTS: ActiveAlert[] = [];
const EMPTY_PLANNED_CLOSURES: PlannedClosure[] = [];
const EMPTY_TRAIN_MARKERS: EstimatedTrainMarker[] = [];

declare global {
  interface Window {
    __geographicMapDebug?: { map: MapLibreMap };
  }
}

/** One shared empty collection, so an absent layer's data keeps its identity across renders. */
const EMPTY_OVERLAY_COLLECTION = { type: "FeatureCollection" as const, features: [] as never[] };

type AlertChooserOverlay = {
  impactBadges: { features: Array<{ properties: { targetType: string; targetId: string; kindCounts?: unknown[] } }> };
  impactedLinks: { features: Array<{ geometry: { coordinates: [number, number][] }; properties: { allCardIds: string[] } }> };
  impactedStations: { features: Array<{ geometry: { coordinates: [number, number] }; properties: { allCardIds?: string[] } }> };
};

/** The open chooser's badge as drawn, in screen pixels. */
function alertBadgeSize(overlay: AlertChooserOverlay, alert: GeographicOverlapChooserState, badgeScale: number) {
  const badge = overlay.impactBadges.features.find((feature) => (
    feature.properties.targetType === alert.targetType && feature.properties.targetId === alert.targetId
  ));
  const { width, height } = getOverlapBadgeDimensions(badge?.properties.kindCounts?.length ?? 1);
  const scale = MAP_BADGE_DISPLAY_SCALE * badgeScale;
  return { width: width * scale, height: height * scale };
}

/**
 * The drawn overlays of the chooser's alerts, in map-container pixels: each
 * affected segment as its line (half its width, plus the offset GO/UP lines
 * take beside a shared track) and each affected station as its ring.
 */
function alertChooserAffectedArea(
  map: MapLibreMap,
  overlay: AlertChooserOverlay,
  alert: GeographicOverlapChooserState,
): PlacementObstacle[] {
  const cardIds = new Set(alert.impacts.map((impact) => impact.cardId));
  const listed = (ids: readonly string[] | undefined) => Boolean(ids?.some((id) => cardIds.has(id)));
  const zoom = map.getZoom();
  const lineRadius = valueAtZoom(GEOGRAPHIC_IMPACT_LINE_WIDTHS, zoom) / 2 + valueAtZoom(GEOGRAPHIC_ROUTE_OFFSET_STOPS, zoom);
  const stationRadius = valueAtZoom(GEOGRAPHIC_IMPACT_STATION_RADII, zoom) + 1.5;
  const project = (coordinate: [number, number]) => {
    const point = map.project(coordinate);
    return { x: point.x, y: point.y };
  };
  return [
    ...overlay.impactedLinks.features
      .filter((feature) => listed(feature.properties.allCardIds))
      .map((feature) => ({ polyline: feature.geometry.coordinates.map(project), radius: lineRadius })),
    ...overlay.impactedStations.features
      .filter((feature) => listed(feature.properties.allCardIds))
      .map((feature) => ({ polyline: [project(feature.geometry.coordinates)], radius: stationRadius })),
  ];
}

/**
 * A press on a streetcar or bus line (the routes there and where the card
 * points), or on a live car (S4), which the card names by its key in the
 * latest read.
 */
type GeographicStreetcarCardState =
  | {
    kind: "routes";
    mode: "streetcar" | "bus" | "go-bus" | "night";
    routes: string[];
    coordinate: [number, number];
    /** The nearest stop on these routes, offered as a way into its departures (S3). */
    nearestStop: StreetcarStopFeature | BusStopFeature | GoBusStopFeature | null;
  }
  | { kind: "vehicle"; key: string; coordinate: [number, number] }
  /** A live bus (S8). */
  | { kind: "bus-vehicle"; key: string; coordinate: [number, number] }
  /** A live GO bus (S9), on GO/UP. */
  | { kind: "go-bus-vehicle"; key: string; coordinate: [number, number] }
  /** An estimated train, by its train key (estimatedTrainMarkerRenderKey), where it was pressed. */
  | { kind: "train"; key: string; coordinate: [number, number] };

let workerPoolPrewarmed = false;

/** Points MapLibre at the versioned worker pair copied by predev/prebuild. */
export function ensureMapLibreWorkerUrl(): void {
  setWorkerUrl(`/assets/maplibre/${getVersion()}/maplibre-gl-worker.mjs`);
}

/**
 * Pre-warms MapLibre's Web Worker pool ahead of first open.
 * Strictly first-party (no WebGL context on the main thread, zero external
 * requests); the page's first WebGL2 context is warmed in a worker
 * (webgl-context-warmup.ts).
 */
export function prewarmMapLibreWorkerPool(): void {
  if (workerPoolPrewarmed || typeof window === "undefined") return;
  if (!window.WebGL2RenderingContext) return;
  workerPoolPrewarmed = true;
  try {
    ensureMapLibreWorkerUrl();
    prewarm();
  } catch {
    workerPoolPrewarmed = false;
  }
}

function hasWebGL2Api(): boolean {
  return typeof window !== "undefined" && Boolean(window.WebGL2RenderingContext);
}

function isWebGL2InitError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err ?? "");
  return /webgl/i.test(message);
}

/**
 * The OpenFreeMap vector tiles around the view, into the browser's HTTP
 * cache (their URLs are versioned and cached for years), so a pan draws them
 * without waiting on the network. The raster relief source stops at z6 and
 * is left to MapLibre.
 */
function openMapTilesPrefetchSources(map: MapLibreMap): PrefetchSource[] {
  const source = map.getSource("openmaptiles") as VectorTileSource | undefined;
  const template = source?.tiles?.[0];
  if (!source || !template) return [];
  return [{
    key: template,
    tileSize: source.tileSize,
    minzoom: source.minzoom,
    maxzoom: source.maxzoom,
    roundZoom: false,
    // Vector tiles run to ~100 KB, ten times a diagram tile: a phone's view
    // and its ring is about this many, so a settle costs at most ~1 MB.
    maxTiles: 12,
    load: async (z, x, y) => {
      const response = await fetch(template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
      await response.arrayBuffer();
    },
  }];
}


export function GeographicNetworkMap({
  network,
  networkFadeRef,
  isDark,
  highContrast,
  selectedStationId,
  onSelectStationId,
  selectedSurfaceStopCode = null,
  onOpenSurfaceRoute,
  onSelectSurfaceStop,
  surfaceSelection = null,
  vehicleFocus = null,
  onOpenStopFromMapCard,
  heldMapCard = null,
  mapCardReopen = null,
  onOpenStationFromTrainCard,
  heldTrainKey = null,
  trainCardReopen = null,
  selection,
  onSelectImpact,
  commutePathPreview,
  filteredLineId,
  onFilterLineId,
  networkSegments: propNetworkSegments,
  stationNodeImpacts: propStationNodeImpacts,
  activeAlerts: propActiveAlerts,
  plannedClosures: propPlannedClosures,
  recenterSignal,
  zoomInSignal,
  zoomOutSignal,
  reducedMotion = false,
  onReady,
  dormant = false,
  onStatusChange,
  viewHandoff,
  inheritsSelection = false,
  resumesSurfaceSelection = false,
  onSettled,
  onSwitchToDiagram,
  isMapActive = true,
  onNetworkChange,
  mapView,
  onMapViewChange,
  estimatedTrainsEnabled = false,
  estimatedTrainMarkers = EMPTY_TRAIN_MARKERS,
  selectionAttentionGeneration = 0,
  selectionIntroKey = null,
  mobilePerformanceMode = false,
  layoutResetSignal = 0,
  busesEnabled = false,
  onToggleBuses,
  goBusesEnabled = false,
  onToggleGoBuses,
  trainMarkersControl,
  layersSheetOpen = false,
  onCloseLayersSheet,
  onLayersCustomizedChange,
}: GeographicNetworkMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sliderRef = useRef<HTMLInputElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const tilePrefetchRef = useRef<TilePrefetchHandle | null>(null);
  const dormantRef = useRef(dormant);
  const wasDormantRef = useRef(dormant);
  const parkedCameraByNetworkRef = useRef<Partial<Record<NetworkId, { lng: number; lat: number; zoom: number }>>>({});
  const preparing = viewHandoff === "building";
  const preparingRef = useRef(preparing);
  /** Where the rider left the camera, while the map is prepared out of sight on a selection they may drop before opening it. */
  const leftCameraRef = useRef<{ network: NetworkId; lng: number; lat: number; zoom: number } | null>(null);
  const selectionAttentionGenerationRef = useRef(selectionAttentionGeneration);
  useLayoutEffect(() => {
    dormantRef.current = dormant;
    selectionAttentionGenerationRef.current = selectionAttentionGeneration;
  }, [dormant, selectionAttentionGeneration]);
  const interruptCameraMotion = useCallback(() => {
    // stop() also resets native gestures and discards queued movement/inertia.
    // A drag released outside the tab must not continue when the user returns.
    mapRef.current?.stop();
  }, []);
  useMapGestureInterruption(interruptCameraMotion);
  const attributionRef = useRef<AttributionControl | null>(null);
  // Read by the framing effects, which run on a new selection, not on this changing.
  const inheritsSelectionRef = useRef(inheritsSelection);
  useLayoutEffect(() => { inheritsSelectionRef.current = inheritsSelection; }, [inheritsSelection]);
  const resumesSurfaceSelectionRef = useRef(resumesSurfaceSelection);
  useLayoutEffect(() => { resumesSurfaceSelectionRef.current = resumesSurfaceSelection; }, [resumesSurfaceSelection]);
  /** The map has drawn its first complete view (onSettled). */
  const settledRef = useRef(false);
  const reducedMotionRef = useRef(reducedMotion);
  useLayoutEffect(() => {
    reducedMotionRef.current = reducedMotion;
  }, [reducedMotion]);
  /** Bumped as each MapLibre map is created, before it has loaded. */
  const [createdMaps, setCreatedMaps] = useState(0);
  const [loadedCatalog, setCatalog] = useState<GeographicCatalog | null>(null);
  const catalog = cachedGeographicCatalog(network) ?? (loadedCatalog?.network === network ? loadedCatalog : null);
  const networkRef = useRef(network);
  const appliedCatalogRef = useRef<GeographicCatalog | null>(null);
  useLayoutEffect(() => { networkRef.current = network; }, [network]);
  const catalogRef = useRef<GeographicCatalog | null>(null);
  const [loadStatus, setLoadStatus] = useState<"loading" | "ready" | "error">("loading");
  const loadStatusRef = useRef(loadStatus);
  const onStatusChangeRef = useRef(onStatusChange);
  useLayoutEffect(() => { onStatusChangeRef.current = onStatusChange; }, [onStatusChange]);
  useEffect(() => {
    onStatusChangeRef.current?.(loadStatus);
  }, [loadStatus]);

  // Selection attention and framing (plan 21, H7c): each selection's flash
  // and breathe, on its own clock, and the one camera flight waiting to start.
  const selectionAttentionHost = useMemo<GeographicSelectionAttentionHost>(() => ({
    map: () => mapRef.current,
    ready: () => loadStatusRef.current === "ready" && !dormantRef.current,
    selection: () => selectionRef.current,
  }), []);
  const selectionAttention = useGeographicSelectionAttention(selectionAttentionHost);
  const selectionFlightHost = useMemo<GeographicSelectionFlightHost>(() => ({
    map: () => mapRef.current,
    container: () => containerRef.current,
    inheritsSelection: () => inheritsSelectionRef.current,
    reducedMotion: () => reducedMotionRef.current,
    landed: () => selectionAttention.landed(),
  }), [selectionAttention]);
  const selectionFlight = useGeographicSelectionFlight(selectionFlightHost);

  const [isOnline, setIsOnline] = useState<boolean>(() => {
    if (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") {
      return navigator.onLine;
    }
    return true;
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [currentZoom, setCurrentZoom] = useState<number>(() => getGeographicDefaultZoom(network));
  const [overlapChooser, setOverlapChooser] = useState<GeographicOverlapChooserState | null>(null);
  const [streetcarCard, setStreetcarCard] = useState<GeographicStreetcarCardState | null>(null);
  const openCardRoute = (route: string, layer: SurfaceSelectionLayer) => {
    void onOpenSurfaceRoute?.(route, layer).then((opened) => {
      if (opened) setStreetcarCard(null);
    });
  };
  // The latest live vehicle reads (S4, S8, S9), for handlers that run outside
  // a render; the vehicle hooks below keep them current.
  const streetcarPositionsRef = useRef<StreetcarPositionsRead | null>(null);
  const busPositionsRef = useRef<BusPositionsRead | null>(null);
  const goBusPositionsRef = useRef<GoBusPositionsRead | null>(null);
  // A card's stop button: the stop opens with Back to this card when the shell
  // keeps it (E21). The view it was pressed in is kept for that Back.
  const cardCameraRef = useRef<{ center: [number, number]; zoom: number; bearing: number; pitch: number; padding: PaddingOptions } | null>(null);
  const openStopFromCard = (card: GeographicStreetcarCardState, stopCode: string, back: { title: string; detail: string }) => {
    setStreetcarCard(null);
    const map = mapRef.current;
    if (onOpenStopFromMapCard) {
      cardCameraRef.current = map
        ? { center: map.getCenter().toArray() as [number, number], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), padding: map.getPadding() }
        : null;
      onOpenStopFromMapCard(stopCode, card, back);
    } else {
      onSelectSurfaceStop?.(stopCode);
    }
  };
  // While a stop opened from a vehicle's card is open, that vehicle stays marked.
  const markedCard = streetcarCard ?? (heldMapCard as GeographicStreetcarCardState | null);
  // One card is open at a time; the alert chooser and the streetcar card share
  // its placement and follower.
  const chooserAnchor = useMemo(() => {
    if (overlapChooser) {
      return {
        coordinate: overlapChooser.coordinate,
        size: (viewportWidth: number) => overlapChooserSize(overlapChooser.impacts.length, viewportWidth, {
          kindFilter: Boolean(chooserKindFilters(overlapChooser.impacts)),
        }),
        alert: overlapChooser,
      };
    }
    if (streetcarCard?.kind === "train") {
      return {
        coordinate: streetcarCard.coordinate,
        size: (viewportWidth: number) => streetcarVehicleCardSize(viewportWidth, { offRoute: false, withStop: true }),
      };
    }
    if (streetcarCard?.kind === "go-bus-vehicle") {
      return {
        coordinate: streetcarCard.coordinate,
        size: (viewportWidth: number) => {
          const vehicle = findGoBusVehicle(goBusPositionsRef.current, streetcarCard.key);
          const stops = cachedGoBusStops();
          return streetcarVehicleCardSize(viewportWidth, {
            offRoute: false,
            withStop: Boolean(vehicle && stops && callbacksRef.current.onSelectSurfaceStop
              && goBusVehicleStop(stops, vehicle)),
          });
        },
      };
    }
    if (streetcarCard?.kind === "bus-vehicle") {
      return {
        coordinate: streetcarCard.coordinate,
        size: (viewportWidth: number) => {
          const vehicle = findBusVehicle(busPositionsRef.current, streetcarCard.key);
          return streetcarVehicleCardSize(viewportWidth, {
            offRoute: Boolean(vehicle && isBusOffRoute(cachedBusCatalog(), vehicle)),
            replacement: Boolean(vehicle?.replacement),
            occupancy: Boolean(vehicleOccupancy(vehicle?.occupancy)),
            withStop: Boolean(vehicle && callbacksRef.current.onSelectSurfaceStop && busVehicleNearestStop(vehicle)),
          });
        },
      };
    }
    if (streetcarCard?.kind === "vehicle") {
      return {
        coordinate: streetcarCard.coordinate,
        size: (viewportWidth: number) => {
          const vehicle = findStreetcarVehicle(streetcarPositionsRef.current, streetcarCard.key);
          const streetcars = cachedStreetcarCatalog();
          return streetcarVehicleCardSize(viewportWidth, {
            offRoute: Boolean(vehicle && streetcars && distanceToStreetcarRoute(
              streetcars, vehicle.route, [vehicle.longitude, vehicle.latitude],
            ) > STREETCAR_OFF_ROUTE_METERS),
            occupancy: Boolean(vehicleOccupancy(vehicle?.occupancy)),
            withStop: Boolean(vehicle && streetcars && callbacksRef.current.onSelectSurfaceStop
              && nearestStreetcarStop(streetcars, [vehicle.longitude, vehicle.latitude], [vehicle.route])),
          });
        },
      };
    }
    if (streetcarCard) {
      return {
        coordinate: streetcarCard.coordinate,
        size: (viewportWidth: number) => {
          if (streetcarCard.mode === "go-bus") {
            const goBuses = cachedGoBusCatalog();
            return streetcarCardSize(
              goBuses ? goBusCardRows(goBuses, streetcarCard.routes) : [],
              viewportWidth,
              Boolean(streetcarCard.nearestStop),
            );
          }
          if (streetcarCard.mode === "night") {
            const night = cachedNightCatalog();
            return streetcarCardSize(night ? nightCardRows(night, streetcarCard.routes) : [], viewportWidth, false);
          }
          if (streetcarCard.mode === "bus") {
            const buses = cachedBusCatalog();
            return streetcarCardSize(
              buses ? busCardRows(buses, streetcarCard.routes) : [],
              viewportWidth,
              Boolean(streetcarCard.nearestStop),
            );
          }
          const streetcars = cachedStreetcarCatalog();
          return streetcarCardSize(
            streetcars ? streetcarCardRows(streetcars, streetcarCard.routes) : [],
            viewportWidth,
            Boolean(streetcarCard.nearestStop),
          );
        },
      };
    }
    return null;
  }, [overlapChooser, streetcarCard]);
  const [overlapChooserLayout, setOverlapChooserLayout] = useState<
    (GeographicOverlapChooserLayout & { followAnchor: ChooserFollowAnchor }) | null
  >(null);
  const activeChooserLayout = !dormant && (overlapChooser || streetcarCard) && loadStatus === "ready" ? overlapChooserLayout : null;
  const [overlapChooserFollower] = useState(() => new MapChooserFollower());
  const overlapChooserLayoutRef = useRef(activeChooserLayout);
  useLayoutEffect(() => {
    overlapChooserLayoutRef.current = activeChooserLayout;
  }, [activeChooserLayout]);
  const [hoveredOverlapImpact, setHoveredOverlapImpact] = useState<MapImpact | null>(null);
  // The open chooser's kind filter: with no row hovered, only its shown alerts are outlined.
  const [overlapChooserFilter, setOverlapChooserFilter] = useState<MapImpactKind | null>(null);
  /** The badge under a mouse pointer, "segment:<id>" or "station:<id>": drawn outlined as when selected, as System Map badges are on hover. */
  const [hoveredBadge, setHoveredBadge] = useState<string | null>(null);
  const openChooserMarkerId = overlapChooser?.markerId ?? null;
  const [hoveredMapTarget, setHoveredMapTarget] = useState<{
    type: "segment" | "station";
    id: string;
  } | null>(null);
  /** A hovered or focused Current Service card's alert, raised here as a chooser row's is. */
  const [panelHoveredImpact, setPanelHoveredImpact] = useState<PanelImpactHover | null>(null);
  const [prevDormant, setPrevDormant] = useState(dormant);
  if (prevDormant !== dormant) {
    setPrevDormant(dormant);
    if (dormant) {
      setOverlapChooser(null);
      setOverlapChooserLayout(null);
      setStreetcarCard(null);
      setHoveredOverlapImpact(null);
      setHoveredBadge(null);
      setHoveredMapTarget(null);
      setPanelHoveredImpact(null);
    }
  }
  useEffect(() => (dormant ? undefined : subscribePanelImpactHover(setPanelHoveredImpact)), [dormant]);
  // Unmounting lets go of this map's hover on the side panel's cards.
  useEffect(() => () => setMapImpactHover("geographic", null), []);
  const [styleRevision, setStyleRevision] = useState(0);

  // Style and generation lifecycle guards
  const appliedStyleUrlRef = useRef<string | null>(null);
  const isStyleLoadingRef = useRef<boolean>(false);
  const transitInstalledRef = useRef<boolean>(false);
  const initGenerationRef = useRef<number>(0);

  const activeFilteredLine = filteredLineId ?? null;
  const mapListenersRef = useRef<GeographicMapListeners | null>(null);

  // Resolve real-time dashboard data with stable references
  const dashboardData = useOptionalDashboardData();
  const resolvedNetworkSegments = useMemo(
    () => propNetworkSegments ?? (dashboardData?.networkSegments ?? EMPTY_SEGMENTS),
    [propNetworkSegments, dashboardData?.networkSegments],
  );
  const resolvedStationNodeImpacts = useMemo(
    () => propStationNodeImpacts ?? (dashboardData?.stationNodeImpacts ?? EMPTY_STATION_IMPACTS),
    [propStationNodeImpacts, dashboardData?.stationNodeImpacts],
  );
  const resolvedActiveAlerts = useMemo(
    () => propActiveAlerts ?? (dashboardData?.activeAlerts ?? EMPTY_ALERTS),
    [propActiveAlerts, dashboardData?.activeAlerts],
  );
  const resolvedPlannedClosures = useMemo(
    () => propPlannedClosures ?? (dashboardData?.plannedClosures ?? EMPTY_PLANNED_CLOSURES),
    [propPlannedClosures, dashboardData?.plannedClosures],
  );

  const lastRecenterSignalRef = useRef(recenterSignal ?? 0);
  const lastZoomInSignalRef = useRef(zoomInSignal ?? 0);
  const lastZoomOutSignalRef = useRef(zoomOutSignal ?? 0);
  // A station or commute preview open as the app loads keeps the restored
  // camera; one brought from the System Map by a view switch is framed.
  const lastSelectedStationIdRef = useRef<string | null>(inheritsSelection ? null : selectedStationId ?? null);
  // The open stop and what an open panel shows on the map, as one selection
  // (plan 14, U4), drawn by syncSurfaceSelection and framed once.
  const mapSurfaceSelection = mergeSurfaceSelection(selectedSurfaceStopCode, surfaceSelection);
  const surfaceSelectionKeyValue = surfaceSelectionKey(mapSurfaceSelection);
  const surfaceStretchKeyValue = network === "ttc" ? surfaceStretchKey(mapSurfaceSelection) : "";
  const surfaceSelectionRef = useRef(mapSurfaceSelection);
  useLayoutEffect(() => {
    surfaceSelectionRef.current = mapSurfaceSelection;
  });
  // A selection already open when the map mounts keeps the restored camera, as a station does.
  // Empty, not the current key: a map that mounts with a selection (a View or stop
  // link from a System Map) still frames it once ready.
  const lastFramedSurfaceSelectionRef = useRef("");
  /** Redraws the selection; set once the layer effects below have defined it. */
  const syncSurfaceSelectionRef = useRef<() => void>(() => {});
  // The Layers row's streetcar switches (plan 13), on unless the rider turned them off.
  const [streetcarRoutesShown, setStreetcarRoutesShown] = useState(() => (
    readLayerPreference(typeof window === "undefined" ? null : window.localStorage, STREETCAR_ROUTES_STORAGE_KEY, true)
  ));
  // The GO/UP deck's Live GPS switch (S9): live GO buses while GO Buses is on.
  const [goBusPositionsShown, setGoBusPositionsShown] = useState(() => (
    readGoBusPositionsPreference(typeof window === "undefined" ? null : window.localStorage)
  ));
  const [streetcarPositionsShown, setStreetcarPositionsShown] = useState(() => (
    readLayerPreference(typeof window === "undefined" ? null : window.localStorage, STREETCAR_POSITIONS_STORAGE_KEY, true)
  ));
  const streetcarRoutesShownRef = useRef(streetcarRoutesShown);
  const lastSelectionRef = useRef<string | null>(null);
  const lastCommutePreviewIdRef = useRef<string | null>(inheritsSelection ? null : commutePathPreview?.id ?? null);
  // A part focused before this map mounted is not flown to again: the map opens on the whole route.
  const lastCommutePartFocusRef = useRef<string | null>(commutePathPreview?.partFocus
    ? `${commutePathPreview.id}:${commutePathPreview.legId}:${commutePathPreview.partFocus}` : null);
  const cameraAdjustedByUserRef = useRef(false);

  // A map camera is transient working context. Persist only settled mobile
  // cameras that the rider deliberately moved; selection flights, resizes,
  // refreshes, and desktop sessions must not redefine the next map view.
  const persistCamera = useCallback(() => {
    const map = mapRef.current;
    if (!map || !cameraAdjustedByUserRef.current) return;
    if (!window.matchMedia("(max-width: 767px)").matches) return;
    const center = map.getCenter();
    const zoom = map.getZoom();
    saveGeographicMapViewport(window.localStorage, network, {
      lng: center.lng,
      lat: center.lat,
      zoom,
    });
  }, [network]);

  // Compute active overlay GeoJSON projections
  // Overlay projections, in parts: a hover recomputes and re-sends only the
  // badges and arrows it changes, never every alert's geometry (that took
  // about 300ms per chooser row and made the raised alert lag behind).
  const impactProjection = useMemo(() => {
    if (!catalog) return null;
    const impactedLinks = projectImpactedLinks(
      catalog,
      resolvedNetworkSegments,
      network,
      {
        plannedClosures: resolvedPlannedClosures,
        activeAlerts: resolvedActiveAlerts,
        delays: dashboardData?.delays,
        selection,
      },
    );
    const impactedStations = projectImpactedStations(catalog, mapStationAlertImpacts({
      networkSegments: resolvedNetworkSegments,
      activeAlerts: resolvedActiveAlerts,
      delays: dashboardData?.delays,
      reducedSpeedZones: dashboardData?.reducedSpeedZones,
      plannedClosures: resolvedPlannedClosures,
      stationNodeImpacts: resolvedStationNodeImpacts,
      selection,
    }), network);
    const rawBadges = projectImpactBadges(catalog, impactedLinks.features, impactedStations.features, network, selection);
    return { impactedLinks, impactedStations, rawBadges };
  }, [
    catalog,
    resolvedNetworkSegments,
    resolvedStationNodeImpacts,
    resolvedPlannedClosures,
    resolvedActiveAlerts,
    dashboardData?.delays,
    dashboardData?.reducedSpeedZones,
    selection,
    network,
  ]);

  const impactBadges = useMemo(() => {
    if (!impactProjection) return EMPTY_OVERLAY_COLLECTION;
    const { rawBadges } = impactProjection;
    return {
      ...rawBadges,
      features: rawBadges.features.map((feature) => {
        const rawImpacts = feature.properties.rawImpacts ?? [{
          kind: feature.properties.impactKind,
          cardId: feature.properties.cardId ?? feature.properties.targetId,
          travelDirection: "bidirectional" as const,
          sourceAlertIds: feature.properties.allCardIds ?? [feature.properties.cardId ?? feature.properties.targetId],
        }];
        const kindCounts = (feature.properties.kindCounts ?? countUniqueImpactsByKind(rawImpacts)) as { kind: MapImpactKind; count: number }[];
        const isSelected = Boolean(
          selection?.id && (feature.properties.allCardIds?.includes(selection.id) || feature.properties.cardId === selection.id)
        );
        const { targetType, targetId } = feature.properties;
        // As on the System Map, a badge hides while its chooser is open, and
        // a hovered badge looks selected.
        const chooserOpen = openChooserMarkerId === `geographic-${targetType}-${targetId}`;
        const isHovered = hoveredBadge === `${targetType}:${targetId}` && !chooserOpen;
        const badgeImageKey = getOverlapBadgeKey({
          kindCounts,
          isDark,
          highContrast,
          isSelected: isSelected || isHovered,
        });
        return {
          ...feature,
          properties: {
            ...feature.properties,
            badgeImageKey,
            // Loaded beside the plain image, so a hover swaps without a blank frame.
            badgeHighlightImageKey: getOverlapBadgeKey({ kindCounts, isDark, highContrast, isSelected: true }),
            isSelected,
            chooserOpen,
          },
        };
      }),
    };
  }, [impactProjection, selection, isDark, highContrast, hoveredBadge, openChooserMarkerId]);

  // Every alert's arrows on each link; a hover picks which show by feature
  // state (updateGeographicImpactFeatureState), with no new data.
  const impactArrows = useMemo(() => {
    if (!catalog || !impactProjection) return EMPTY_OVERLAY_COLLECTION;
    return projectImpactArrows(catalog, impactProjection.impactedLinks.features, selection, { allImpacts: true });
  }, [catalog, impactProjection, selection]);

  const trainMarkers = useMemo(() => (catalog
    ? projectEstimatedTrainMarkers(
      catalog,
      estimatedTrainMarkers,
      {
        enabled: Boolean(estimatedTrainsEnabled && isOnline),
        isOnline,
        selectedTrainId: streetcarCard?.kind === "train" ? streetcarCard.key : heldTrainKey ?? selection?.id,
      },
    )
    : EMPTY_OVERLAY_COLLECTION), [catalog, estimatedTrainMarkers, estimatedTrainsEnabled, heldTrainKey, isOnline, selection?.id, streetcarCard]);

  // A cross-network commute draws whole: the other network's part comes from its own catalog.
  const otherPartNetworks = useMemo(
    () => [...new Set((commutePathPreview?.parts ?? []).map((part) => part.networkId))]
      .filter((partNetwork) => partNetwork !== network),
    [commutePathPreview, network],
  );
  const [partCatalogs, setPartCatalogs] = useState<Partial<Record<NetworkId, GeographicCatalog | null>>>({});
  const partCatalogsReady = otherPartNetworks.every((partNetwork) => (
    partNetwork in partCatalogs || Boolean(cachedGeographicCatalog(partNetwork))
  ));
  useEffect(() => {
    if (dormant) return;
    let cancelled = false;
    for (const partNetwork of otherPartNetworks) {
      if (partNetwork in partCatalogs || cachedGeographicCatalog(partNetwork)) continue;
      void loadGeographicCatalog(partNetwork).then((loaded) => {
        if (!cancelled) setPartCatalogs((current) => ({ ...current, [partNetwork]: loaded }));
      }, () => {
        // Without it the commute's other part is left off; its own network's part still draws and frames.
        if (!cancelled) setPartCatalogs((current) => ({ ...current, [partNetwork]: null }));
      });
    }
    return () => { cancelled = true; };
  }, [dormant, otherPartNetworks, partCatalogs]);

  const commute = useMemo(() => {
    if (!catalog) return null;
    if (!commutePathPreview?.parts?.length) return { ...projectCommutePreview(catalog, commutePathPreview), walk: EMPTY_OVERLAY_COLLECTION };
    return projectCommutePreviewParts(
      (partNetwork) => (partNetwork === catalog.network ? catalog : partCatalogs[partNetwork] ?? cachedGeographicCatalog(partNetwork)),
      commutePathPreview,
    );
  }, [catalog, commutePathPreview, partCatalogs]);

  const overlayData = useMemo(() => ({
    impactedLinks: impactProjection?.impactedLinks ?? EMPTY_OVERLAY_COLLECTION,
    impactedStations: impactProjection?.impactedStations ?? EMPTY_OVERLAY_COLLECTION,
    impactBadges,
    impactArrows,
    trainMarkers,
    commuteLinks: commute?.links ?? EMPTY_OVERLAY_COLLECTION,
    commuteStations: commute?.stations ?? EMPTY_OVERLAY_COLLECTION,
    commuteWalk: commute?.walk ?? EMPTY_OVERLAY_COLLECTION,
  }), [impactProjection, impactBadges, impactArrows, trainMarkers, commute]);

  // Stable references to dynamic data & props for map listeners & style reload
  const overlayDataRef = useRef(overlayData);
  const selectedStationIdRef = useRef(selectedStationId);
  const selectionRef = useRef(selection);
  const commutePathPreviewRef = useRef(commutePathPreview);
  const resolvedPlannedClosuresRef = useRef(resolvedPlannedClosures);
  const activeFilteredLineRef = useRef(activeFilteredLine);
  const highContrastRef = useRef(highContrast);
  const isDarkRef = useRef(isDark);
  const estimatedTrainsEnabledRef = useRef(estimatedTrainsEnabled);
  const callbacksRef = useRef({
    onReady,
    onSelectStationId,
    onSelectSurfaceStop,
    onSelectImpact,
    onFilterLineId,
    persistCamera,
  });

  useLayoutEffect(() => {
    loadStatusRef.current = loadStatus;
    overlayDataRef.current = overlayData;
    selectedStationIdRef.current = selectedStationId;
    selectionRef.current = selection;
    commutePathPreviewRef.current = commutePathPreview;
    resolvedPlannedClosuresRef.current = resolvedPlannedClosures;
    activeFilteredLineRef.current = activeFilteredLine;
    highContrastRef.current = highContrast;
    isDarkRef.current = isDark;
    estimatedTrainsEnabledRef.current = estimatedTrainsEnabled;
    callbacksRef.current = {
      onReady,
      onSelectStationId,
      onSelectSurfaceStop,
      onSelectImpact,
      onFilterLineId,
      persistCamera,
    };
  }, [loadStatus, overlayData, selectedStationId, selection, commutePathPreview, resolvedPlannedClosures, activeFilteredLine, highContrast, isDark, estimatedTrainsEnabled, onReady, onSelectStationId, onSelectSurfaceStop, onSelectImpact, onFilterLineId, persistCamera]);


  const activateImpactTarget = useCallback(
    (
      targetType: "segment" | "station",
      targetId: string,
      coordinate: [number, number],
      options?: { badge?: boolean },
    ) => {
      const press = impactTargetPress(overlayDataRef.current, targetType, targetId, coordinate, options);
      if (press?.kind === "select") {
        callbacksRef.current.onSelectImpact?.(press.selection);
      } else if (press?.kind === "chooser") {
        setHoveredOverlapImpact(null);
        setOverlapChooser(press.chooser);
      }
    },
    [],
  );

  // What a press resolved to (geographic-map-press.ts): open its alert,
  // station, card or stop, or clear the selection on the empty map.
  const handleMapPress = useCallback((press: GeographicMapPress, coordinate: [number, number]) => {
    setStreetcarCard(null);
    switch (press.kind) {
      case "impact-badge":
        activateImpactTarget(press.targetType, press.targetId, press.coordinate, { badge: true });
        return;
      case "station":
        callbacksRef.current.onSelectStationId?.(press.stationId);
        return;
      case "vehicle": {
        setOverlapChooser(null);
        setHoveredOverlapImpact(null);
        const vehicle = press.card === "vehicle"
          ? findStreetcarVehicle(streetcarPositionsRef.current, press.key)
          : press.card === "bus-vehicle"
            ? findBusVehicle(busPositionsRef.current, press.key)
            : findGoBusVehicle(goBusPositionsRef.current, press.key);
        setStreetcarCard({
          kind: press.card,
          key: press.key,
          coordinate: vehicle ? [vehicle.longitude, vehicle.latitude] : coordinate,
        });
        return;
      }
      case "train":
        setOverlapChooser(null);
        setHoveredOverlapImpact(null);
        setStreetcarCard({ kind: "train", key: press.trainKey, coordinate: press.coordinate });
        return;
      case "surface-stop":
        setOverlapChooser(null);
        setHoveredOverlapImpact(null);
        callbacksRef.current.onSelectSurfaceStop?.(press.stopCode);
        return;
      case "surface-routes": {
        setOverlapChooser(null);
        setHoveredOverlapImpact(null);
        const { mode, routes, nearestStop } = press;
        setStreetcarCard({ kind: "routes", mode, routes, coordinate: press.coordinate, nearestStop });
        return;
      }
      case "background":
        callbacksRef.current.onSelectSurfaceStop?.(null);
        callbacksRef.current.onSelectStationId?.(null);
        callbacksRef.current.onSelectImpact?.(null);
        return;
      case "none":
        return;
    }
  }, [activateImpactTarget]);

  // The listeners read through refs, so they are attached once per map.
  const attachMapListeners = useCallback((map: MapLibreMap) => {
    mapListenersRef.current?.dispose();
    mapListenersRef.current = attachGeographicMapListeners(map, {
      overlays: () => overlayDataRef.current,
      catalog: () => catalogRef.current,
      selectedStationId: () => selectedStationIdRef.current ?? null,
      selection: () => selectionRef.current ?? null,
      reducedMotion: () => reducedMotionRef.current,
      canSelectSurfaceStop: () => Boolean(callbacksRef.current.onSelectSurfaceStop),
      container: () => containerRef.current,
      zoomSlider: () => sliderRef.current,
      hoverAlert: (target) => setHoveredMapTarget((current) => (
        target && current?.type === target.type && current.id === target.id ? current : target
      )),
      hoverStationOverAlert: () => setHoveredMapTarget((current) => (current?.type === "segment" ? null : current)),
      hoverBadge: setHoveredBadge,
      hoverBadgeImpact: setHoveredOverlapImpact,
      pressImpactTarget: (targetType, targetId, coordinate) => activateImpactTarget(targetType, targetId, coordinate),
      selectImpact: (impact) => callbacksRef.current.onSelectImpact?.(impact),
      press: handleMapPress,
      cameraAdjustedByUser: () => { cameraAdjustedByUserRef.current = true; },
      moveEnd: (zoom) => {
        setCurrentZoom(zoom);
        callbacksRef.current.persistCamera();
        selectionFlight.moveEnded();
      },
    });
  }, [activateImpactTarget, handleMapPress, selectionFlight]);

  const mountedForSwitchRef = useRef(viewHandoff === "entering" || viewHandoff === "building");
  // Main Map lifecycle: owns creation, initial catalog acquisition, listeners, and cleanup.
  // Network switches update transit layers without recreating the base map or camera.
  useEffect(() => {
    const initialNetwork = networkRef.current;
    let cancelled = false;
    let timeoutId: number | null = null;
    let stopPrefetch: TilePrefetchHandle | null = null;
    let stopRenderWatch: (() => void) | null = null;
    const currentGeneration = ++initGenerationRef.current;

    const clearLoadTimeout = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    // Bounded loading timeout (12s engineering default)
    timeoutId = window.setTimeout(() => {
      if (!cancelled && currentGeneration === initGenerationRef.current) {
        timeoutId = null;
        setLoadStatus("error");
        recordGeographicMapLifecycle("error", "timeout");
        setErrorMessage("Map loading timed out (12 seconds). Check your internet connection.");
      }
    }, GEOGRAPHIC_LOAD_TIMEOUT_MS);

    function init() {
      try {
        if (!containerRef.current) return;
        transitInstalledRef.current = false;
        setLoadStatus("loading");
        recordGeographicMapLifecycle("loading", "init");

        // MapLibre 6 requires WebGL2; avoid allocating a throwaway probe canvas.
        if (!hasWebGL2Api()) {
          clearLoadTimeout();
          if (!cancelled && currentGeneration === initGenerationRef.current) {
            setLoadStatus("error");
            recordGeographicMapLifecycle("error", "webgl-unsupported");
            setErrorMessage("WebGL2 is not available on this device or browser. Use Diagram to view the network.");
          }
          return;
        }

        ensureOpenFreeMapPreconnect();

        // Start catalog fetch and style+TileJSON resolution in parallel with MapLibre boot.
        const cachedCat = cachedGeographicCatalog(initialNetwork);
        if (cachedCat) {
          catalogRef.current = cachedCat;
        }
        const catalogPromise = cachedCat
          ? Promise.resolve(cachedCat)
          : loadGeographicCatalog(initialNetwork).then((loaded) => {
            if (!cancelled && currentGeneration === initGenerationRef.current && networkRef.current === loaded.network) {
              catalogRef.current = loaded;
              setCatalog(loaded);
            }
            return loaded;
          });
        // Prevent unhandled rejection if map unmounts before style.load awaits catalogPromise.
        catalogPromise.catch(() => undefined);

        // Restore saved camera or fallback to network bounds
        const mobile = window.matchMedia("(max-width: 767px)").matches;
        const savedCamera = mobile
          ? readGeographicMapViewport(window.localStorage, initialNetwork)
          : null;

        const initialCenter = savedCamera
          ? ([savedCamera.lng, savedCamera.lat] as [number, number])
          : getGeographicCenter(initialNetwork);
        const initialZoom = savedCamera ? savedCamera.zoom : getGeographicDefaultZoom(initialNetwork);
        setCurrentZoom(initialZoom);
        leftCameraRef.current = preparingRef.current
          ? { network: initialNetwork, lng: initialCenter[0], lat: initialCenter[1], zoom: initialZoom } : null;

        const initialStyleUrl = isDarkRef.current ? OPENFREEMAP_STYLES.dark : OPENFREEMAP_STYLES.light;
        appliedStyleUrlRef.current = initialStyleUrl;
        const cachedStyle = getCachedGeographicStyle(initialStyleUrl);
        const stylePromise = cachedStyle ? null : loadGeographicStyle(initialStyleUrl);

        // Next.js does not emit MapLibre's worker and its shared module together.
        // predev/prebuild copies the installed pair to this versioned path.
        ensureMapLibreWorkerUrl();
        recordGeographicMapLifecycle("constructor", `network:${initialNetwork}`);
        const map = new MapLibreMap({
          container: containerRef.current,
          ...(cachedStyle ? { style: cachedStyle } : {}),
          center: initialCenter,
          zoom: initialZoom,
          minZoom: GEOGRAPHIC_MIN_ZOOM,
          maxZoom: GEOGRAPHIC_MAX_ZOOM,
          pitch: 0,
          maxPitch: 0,
          dragRotate: false,
          touchPitch: false,
          trackResize: false,
          attributionControl: false,
        });

        // Disable pitch and rotation interactions
        map.touchZoomRotate.disableRotation();
        mapRef.current = map;
        setCreatedMaps((current) => current + 1);
        // Dev-only handle for scripted checks (never return the map itself from page.evaluate).
        if (process.env.NODE_ENV !== "production") window.__geographicMapDebug = { map };
        attributionRef.current = new AttributionControl({ compact: false, customAttribution: getGeographicAttribution(initialNetwork) });
        map.addControl(attributionRef.current, "bottom-right");
        if (networkFadeRef) networkFadeRef.current = createGeographicMapFade(map);
        stopPrefetch = installTilePrefetch(
          map,
          () => openMapTilesPrefetchSources(map),
          { isPaused: () => dormantRef.current },
        );
        tilePrefetchRef.current = stopPrefetch;

        let readyDispatched = false;
        const markReady = () => {
          if (readyDispatched || cancelled || currentGeneration !== initGenerationRef.current || mapRef.current !== map) return;
          readyDispatched = true;
          clearLoadTimeout();
          setLoadStatus("ready");
          recordGeographicMapLifecycle("ready", "map loaded");
          if (networkRef.current === appliedCatalogRef.current?.network) callbacksRef.current.onReady?.();
        };

        const waitForFirstPaintedFrame = () => {
          if (cancelled || currentGeneration !== initGenerationRef.current || mapRef.current !== map) return;
          const onRenderCheck = () => {
            if (cancelled || currentGeneration !== initGenerationRef.current || mapRef.current !== map) {
              map.off("render", onRenderCheck);
              return;
            }
            if (map.loaded()) {
              map.off("render", onRenderCheck);
              stopRenderWatch = null;
              markReady();
            }
          };
          stopRenderWatch?.();
          map.on("render", onRenderCheck);
          stopRenderWatch = () => {
            map.off("render", onRenderCheck);
            stopRenderWatch = null;
          };
          map.triggerRepaint();
        };

        // Install transit layers on style.load (before basemap tiles finish) so
        // MapLibre tiles our GeoJSON transit sources and compiles transit shaders
        // concurrently with OpenFreeMap vector tiles in a single pass.
        const handleStyleLoad = async () => {
          if (transitInstalledRef.current || cancelled || currentGeneration !== initGenerationRef.current || mapRef.current !== map) return;
          let activeCatalog: GeographicCatalog;
          try {
            const targetNetwork = networkRef.current;
            if (catalogRef.current?.network === targetNetwork) {
              activeCatalog = catalogRef.current;
            } else if (targetNetwork === initialNetwork) {
              activeCatalog = await catalogPromise;
            } else {
              activeCatalog = await loadGeographicCatalog(targetNetwork);
            }
          } catch (err: unknown) {
            if (!cancelled && currentGeneration === initGenerationRef.current) {
              clearLoadTimeout();
              setLoadStatus("error");
              recordGeographicMapLifecycle("error", err instanceof Error ? err.message : "catalog error");
              setErrorMessage("Unable to load map routes. Please retry or use Diagram.");
            }
            return;
          }
          if (cancelled || currentGeneration !== initGenerationRef.current || mapRef.current !== map) return;

          catalogRef.current = activeCatalog;
          setCatalog(activeCatalog);
          transitInstalledRef.current = true;

          installTransitLayers(
            map,
            activeCatalog,
            activeCatalog.network,
            isDarkRef.current,
            highContrastRef.current,
            {
              overlayData: overlayDataRef.current,
              activeFilteredLine: activeFilteredLineRef.current,
              selectedStationId: selectedStationIdRef.current ?? null,
              selection: selectionRef.current ?? null,
              plannedClosures: resolvedPlannedClosuresRef.current,
              streetcarRoutes: streetcarRoutesShownRef.current,
              estimatedTrainsEnabled: estimatedTrainsEnabledRef.current,
            },
          );

          appliedCatalogRef.current = activeCatalog;
          if (activeCatalog.network !== initialNetwork) {
            if (attributionRef.current) map.removeControl(attributionRef.current);
            attributionRef.current = new AttributionControl({ compact: false, customAttribution: getGeographicAttribution(activeCatalog.network) });
            map.addControl(attributionRef.current, "bottom-right");
          }
          attachMapListeners(map);
          waitForFirstPaintedFrame();
        };

        if (cachedStyle && map.isStyleLoaded()) {
          void handleStyleLoad();
        } else {
          map.once("style.load", () => {
            void handleStyleLoad();
          });
        }

        if (stylePromise) {
          void stylePromise.then((resolvedStyle) => {
            if (cancelled || currentGeneration !== initGenerationRef.current || mapRef.current !== map) return;
            map.setStyle(resolvedStyle);
          });
        }

        map.on("error", (e) => {
          // Normal tile errors during usable state must not trigger a full error overlay or return to loading
          if (loadStatusRef.current !== "ready") {
            if (e.error?.message?.includes("style") || e.error?.message?.includes("Failed to fetch")) {
              if (!cancelled && currentGeneration === initGenerationRef.current) {
                clearLoadTimeout();
                setLoadStatus("error");
                recordGeographicMapLifecycle("error", "style error");
                setErrorMessage("Failed to load map style from OpenFreeMap.");
              }
            }
          }
        });

        const canvas = map.getCanvas();
        canvas.addEventListener("webglcontextlost", (event) => {
          event.preventDefault();
          if (!cancelled && currentGeneration === initGenerationRef.current) {
            clearLoadTimeout();
            setLoadStatus("error");
            recordGeographicMapLifecycle("error", "webglcontextlost");
            setErrorMessage("WebGL graphics context was lost. Please retry or use Diagram.");
          }
        });
      } catch (err: unknown) {
        if (!cancelled && currentGeneration === initGenerationRef.current) {
          clearLoadTimeout();
          setLoadStatus("error");
          if (isWebGL2InitError(err)) {
            recordGeographicMapLifecycle("error", "webgl-unsupported");
            setErrorMessage("WebGL2 is not available on this device or browser. Use Diagram to view the network.");
          } else {
            recordGeographicMapLifecycle("error", err instanceof Error ? err.message : "init error");
            setErrorMessage(err instanceof Error ? err.message : "Failed to load map.");
          }
        }
      }
    }

    // A switch from the System Map lets the press and the switch's first
    // frame paint before MapLibre's constructor holds the main thread.
    let deferredFrame: number | null = null;
    let deferredTimer: number | null = null;
    if (mountedForSwitchRef.current) {
      mountedForSwitchRef.current = false;
      deferredFrame = window.requestAnimationFrame(() => {
        deferredFrame = null;
        deferredTimer = window.setTimeout(() => {
          deferredTimer = null;
          if (!cancelled) init();
        }, 0);
      });
    } else {
      init();
    }

    return () => {
      cancelled = true;
      if (deferredFrame !== null) window.cancelAnimationFrame(deferredFrame);
      if (deferredTimer !== null) window.clearTimeout(deferredTimer);
      clearLoadTimeout();
      stopRenderWatch?.();
      stopPrefetch?.();
      if (tilePrefetchRef.current === stopPrefetch) tilePrefetchRef.current = null;
      transitInstalledRef.current = false;
      if (mapRef.current) {
        recordGeographicMapLifecycle("removal", "cleanup");
        mapListenersRef.current?.dispose();
        mapListenersRef.current = null;
        mapRef.current.remove();
        mapRef.current = null;
        appliedStyleUrlRef.current = null;
        appliedCatalogRef.current = null;
        attributionRef.current = null;
        if (networkFadeRef) networkFadeRef.current = null;
      }
    };
  }, [retryCount, attachMapListeners, networkFadeRef]);

  // Park/wake lifecycle for keep-alive: guarantee 0 CPU/GPU/network work while
  // dormant, and resize + reconcile camera/selection cleanly on re-entry.
  useLayoutEffect(() => {
    const map = mapRef.current;
    const wasDormant = wasDormantRef.current;
    wasDormantRef.current = dormant;

    if (dormant) {
      if (map && appliedCatalogRef.current) {
        const parkedNetwork = appliedCatalogRef.current.network;
        const left = leftCameraRef.current?.network === parkedNetwork ? leftCameraRef.current : null;
        const center = left ?? map.getCenter();
        parkedCameraByNetworkRef.current[parkedNetwork] = {
          lng: center.lng,
          lat: center.lat,
          zoom: left?.zoom ?? map.getZoom(),
        };
      }
      selectionAttention.rail.deselect();
      selectionAttention.surface.deselect();
      selectionAttention.stop();
      selectionFlight.cancel();
      map?.stop();
      tilePrefetchRef.current?.pause();
      setMapImpactHover("geographic", null);
      mapListenersRef.current?.clearHover();
      lastSelectedStationIdRef.current = null;
      lastSelectionRef.current = null;
      lastCommutePreviewIdRef.current = null;
      lastFramedSurfaceSelectionRef.current = "";
      settledRef.current = false;
      return;
    }

    if (wasDormant && map && loadStatusRef.current === "ready") {
      settledRef.current = false;
      const container = containerRef.current;
      if (container) {
        const canvas = map.getCanvas();
        if (
          container.clientWidth > 0
          && container.clientHeight > 0
          && (canvas.clientWidth !== container.clientWidth || canvas.clientHeight !== container.clientHeight)
        ) {
          map.resize();
        }
      }
      const hasAnySelection = Boolean(
        selectionRef.current
        || selectedStationIdRef.current
        || commutePathPreviewRef.current
        || surfaceSelectionKey(surfaceSelectionRef.current),
      );
      if (!hasAnySelection && appliedCatalogRef.current && appliedCatalogRef.current.network !== network) {
        const savedForNetwork = parkedCameraByNetworkRef.current[network];
        if (savedForNetwork) {
          map.jumpTo({ center: [savedForNetwork.lng, savedForNetwork.lat], zoom: savedForNetwork.zoom });
        } else {
          const mobile = window.matchMedia("(max-width: 767px)").matches;
          const savedMobile = mobile ? readGeographicMapViewport(window.localStorage, network) : null;
          map.jumpTo({
            center: savedMobile ? [savedMobile.lng, savedMobile.lat] : getGeographicCenter(network),
            zoom: savedMobile ? savedMobile.zoom : getGeographicDefaultZoom(network),
          });
        }
      }
    }
  }, [dormant, network, selectionAttention, selectionFlight]);

  // Prepared out of sight on a selection, the map keeps the camera the rider left it
  // with. If nothing is selected when they open it, the camera goes back there.
  useLayoutEffect(() => {
    preparingRef.current = preparing;
    if (dormant) return;
    const map = mapRef.current;
    const applied = appliedCatalogRef.current?.network;
    if (preparing) {
      if (map && applied && !leftCameraRef.current) {
        const center = map.getCenter();
        leftCameraRef.current = { network: applied, lng: center.lng, lat: center.lat, zoom: map.getZoom() };
      }
      return;
    }
    const left = leftCameraRef.current;
    leftCameraRef.current = null;
    const hasAnySelection = Boolean(selectionRef.current || selectedStationIdRef.current
      || commutePathPreviewRef.current || surfaceSelectionKey(surfaceSelectionRef.current));
    if (map && left && !hasAnySelection && left.network === applied && applied === network) {
      map.jumpTo({ center: [left.lng, left.lat], zoom: left.zoom });
    }
  }, [dormant, network, preparing]);

  // Catalog fetching is independent of the WebGL instance's lifetime.
  useEffect(() => {
    if (dormant || catalog) return;
    let cancelled = false;
    void loadGeographicCatalog(network).then(next => {
      if (!cancelled) setCatalog(next);
    }, () => {
      if (!cancelled && loadStatusRef.current !== "ready") {
        setLoadStatus("error");
        setErrorMessage("Unable to load map routes. Please retry or use Diagram.");
      }
    });
    return () => { cancelled = true; };
  }, [catalog, dormant, network]);

  // Install only destination transit layers; base style, canvas, and camera survive.
  useLayoutEffect(() => {
    const map = mapRef.current;
    if (dormant || !map || loadStatus !== "ready" || isStyleLoadingRef.current || !catalog || appliedCatalogRef.current === catalog) return;
    selectionAttention.rail.reset();
    cameraAdjustedByUserRef.current = false;
    setOverlapChooser(null);
    setStreetcarCard(null);
    setHoveredOverlapImpact(null);
    setHoveredMapTarget(null);
    for (const layer of map.getStyle().layers) {
      if (layer.id.startsWith("transit-")) map.removeLayer(layer.id);
    }
    catalogRef.current = catalog;
    installTransitLayers(map, catalog, network, isDarkRef.current, highContrastRef.current, {
      overlayData: overlayDataRef.current, activeFilteredLine: activeFilteredLineRef.current,
      selectedStationId: selectedStationIdRef.current ?? null,
      selection: selectionRef.current ?? null, plannedClosures: resolvedPlannedClosuresRef.current,
      streetcarRoutes: streetcarRoutesShownRef.current,
      estimatedTrainsEnabled: estimatedTrainsEnabledRef.current,
    });
    appliedCatalogRef.current = catalog;
    if (attributionRef.current) map.removeControl(attributionRef.current);
    attributionRef.current = new AttributionControl({ compact: false, customAttribution: getGeographicAttribution(network) });
    map.addControl(attributionRef.current, "bottom-right");

    // Source workers must finish before the new overlays begin their fade.
    let cancelled = false;
    let awaitingRender = false;
    const sourceIds = map.getStyle().layers.filter(layer => layer.id.startsWith("transit-") && "source" in layer)
      .map(layer => (layer as { source: string }).source);
    const rendered = () => {
      if (cancelled || mapRef.current !== map || networkRef.current !== network) return;
      if (sourceIds.every(id => map.isSourceLoaded(id))) callbacksRef.current.onReady?.();
      else {
        awaitingRender = false;
        map.on("sourcedata", ready);
      }
    };
    const ready = () => {
      if (awaitingRender || !sourceIds.every(id => map.isSourceLoaded(id))) return;
      awaitingRender = true;
      map.off("sourcedata", ready);
      map.once("render", rendered);
      map.triggerRepaint();
    };
    map.on("sourcedata", ready);
    ready();
    return () => {
      cancelled = true;
      map.off("sourcedata", ready);
      map.off("render", rendered);
    };
  }, [catalog, dormant, network, loadStatus, styleRevision, selectionAttention]);

  // Register train marker sprites lazily when Estimated Train Markers are enabled
  // (or restyled by high contrast, mobile performance mode, network, or theme).
  // Runs before dynamic source updates so images exist before train features draw.
  useEffect(() => {
    if (dormant || !estimatedTrainsEnabled) return;
    const map = mapRef.current;
    const activeCatalog = catalogRef.current;
    if (!map || !transitInstalledRef.current || !activeCatalog || isStyleLoadingRef.current) return;
    registerTrainMarkerImages(map, [...new Set(getLinkFeatures(activeCatalog).map((link) => link.properties.lineId))]);
  }, [dormant, estimatedTrainsEnabled, highContrast, loadStatus, mobilePerformanceMode, network, styleRevision]);

  // Update dynamic overlay sources in-place whenever live data or commute changes
  useEffect(() => {
    const map = mapRef.current;
    if (dormant || !map || !transitInstalledRef.current || isStyleLoadingRef.current) return;
    updateGeographicDynamicSources(map, overlayData);
  }, [dormant, overlayData, loadStatus]);

  useEffect(() => {
    const map = mapRef.current;
    if (dormant || !map || loadStatus !== "ready" || isStyleLoadingRef.current) return;

    let segmentIds: string[] = [];
    let stationIds: string[] = [];
    // Everywhere these alerts are drawn, not only where the badge sits.
    const outlineAlerts = (impactIds: string[]) => {
      const listed = (ids: readonly string[] | undefined) => Boolean(ids?.some((id) => impactIds.includes(id)));
      segmentIds = overlayData.impactedLinks.features
        .filter((feature) => listed(feature.properties.allCardIds))
        .map((feature) => feature.properties.segmentId);
      stationIds = overlayData.impactedStations.features
        .filter((feature) => listed(feature.properties.allCardIds))
        .map((feature) => feature.properties.stationId);
    };
    const badgeUnderPointer = hoveredBadge
      ? overlayData.impactBadges.features.find((feature) => (
        `${feature.properties.targetType}:${feature.properties.targetId}` === hoveredBadge
      ))
      : undefined;
    // A hovered Current Service card outlines and raises its alert, as on the
    // System Map, when this map draws it. The pointer is on the card, not here.
    if (panelHoveredImpact) outlineAlerts([panelHoveredImpact.id]);
    const panelRaised = panelHoveredImpact && (segmentIds.length > 0 || stationIds.length > 0)
      ? panelHoveredImpact
      : null;
    // The one alert hovered here, which lights its Current Service card: a
    // chooser row, a badge of one alert, or the alert a stretch or station
    // draws. Never a group (an open chooser with no row hovered, a badge of
    // several), a card's own hover, or a touch's emulated mouse.
    let mapHovered: PanelImpactHover | null = null;
    // As on the System Map: an open chooser outlines its hovered row's alert,
    // else all its alerts; a hovered badge outlines all of its alerts.
    if (panelRaised) {
      // Outlined above.
    } else if (overlapChooser) {
      outlineAlerts(hoveredOverlapImpact
        ? [hoveredOverlapImpact.cardId]
        : chooserShownImpacts(overlapChooser.impacts, overlapChooserFilter).map((impact) => impact.cardId));
      if (hoveredOverlapImpact) mapHovered = { kind: hoveredOverlapImpact.kind, id: hoveredOverlapImpact.cardId };
    } else if (badgeUnderPointer) {
      const badgeImpacts = badgeUnderPointer.properties.rawImpacts ?? [];
      outlineAlerts(badgeImpacts.map((impact) => impact.cardId));
      if (badgeImpacts.length === 1) mapHovered = { kind: badgeImpacts[0].kind, id: badgeImpacts[0].cardId };
    } else if (hoveredMapTarget?.type === "segment") {
      segmentIds = [hoveredMapTarget.id];
      const link = overlayData.impactedLinks.features.find((feature) => feature.properties.segmentId === hoveredMapTarget.id);
      if (link) mapHovered = { kind: link.properties.impactKind, id: link.properties.impactCardId };
    } else if (hoveredMapTarget?.type === "station") {
      stationIds = [hoveredMapTarget.id];
      const station = overlayData.impactedStations.features.find((feature) => feature.properties.stationId === hoveredMapTarget.id);
      if (station) mapHovered = { kind: station.properties.impactKind, id: station.properties.cardId };
    }
    const finePointer = typeof window.matchMedia !== "function" || window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    setMapImpactHover("geographic", finePointer ? mapHovered : null);

    // The raised alert: a hovered card's or chooser row's, with its own
    // arrows, else the selected one (whose arrows are already the defaults).
    const rowRaised = panelRaised ?? (overlapChooser && hoveredOverlapImpact
      ? { kind: hoveredOverlapImpact.kind, id: hoveredOverlapImpact.cardId }
      : null);
    const raised = rowRaised ?? selection ?? null;
    updateGeographicImpactFeatureState(map, overlayData, {
      raised,
      raisedArrows: Boolean(rowRaised),
    });
    // The outlines fade in and out, as on the System Map.
    mapListenersRef.current?.fadeHoveredImpacts({ segmentIds, stationIds });

    const container = containerRef.current;
    if (container) {
      // Space-separated, for tests: a hovered badge or chooser outlines every segment of its alerts.
      if (segmentIds.length > 0) container.dataset.hoveredImpactSegments = [...new Set(segmentIds)].join(" ");
      else delete container.dataset.hoveredImpactSegments;
      if (stationIds.length > 0) container.dataset.hoveredImpactStations = [...new Set(stationIds)].join(" ");
      else delete container.dataset.hoveredImpactStations;
      if (raised) container.dataset.raisedImpact = `${raised.kind}:${raised.id}`;
      else delete container.dataset.raisedImpact;
    }
  }, [dormant, hoveredBadge, hoveredMapTarget, hoveredOverlapImpact, loadStatus, overlapChooser, overlapChooserFilter, overlayData, panelHoveredImpact, selection, styleRevision]);

  // React to line/corridor filtering changes via paint properties
  useEffect(() => {
    const map = mapRef.current;
    if (dormant || !map || loadStatus !== "ready") return;
    updateGeographicLineFilter(map, activeFilteredLine);
  }, [activeFilteredLine, dormant, loadStatus]);

  // The surface layers (plan 21, H7b): catalogs, stop files and floor plans,
  // loaded and installed as switches, zoom and the selection need them.
  // syncSurfaceSelection below reads what they leave: busesShownRef,
  // goBusesShownRef, streetcarRoutesShownRef and the cached catalogs and stop
  // files, and redraws whenever one of those changes.
  useLayoutEffect(() => {
    streetcarRoutesShownRef.current = streetcarRoutesShown;
  }, [streetcarRoutesShown]);
  const surfaceLayerHost = useMemo<GeographicSurfaceLayerHost>(() => ({
    map: () => mapRef.current,
    styleLoading: () => isStyleLoadingRef.current,
    ready: () => loadStatusRef.current === "ready",
    appliedNetwork: () => appliedCatalogRef.current?.network ?? null,
    dark: () => isDarkRef.current,
    activeFilteredLine: () => activeFilteredLineRef.current,
    selectedStopCodes: () => surfaceSelectionRef.current?.stopCodes ?? [],
    streetcarRoutesShown: () => streetcarRoutesShownRef.current,
    redrawSurfaceSelection: () => syncSurfaceSelectionRef.current(),
    onStreetcarRoutesHidden: () => {
      // The routes' card closes with them.
      setStreetcarCard((card) => (card?.kind === "routes" && card.mode === "streetcar" ? null : card));
    },
  }), []);
  const {
    streetcarCatalog, busCatalog, nightCatalog, busStops, nightStops, goBusCatalog, goBusStops,
    busesShown, goBusesShown, busesShownRef, goBusesShownRef,
  } = useGeographicSurfaceLayers(surfaceLayerHost, {
    loadStatus,
    network,
    styleRevision,
    currentZoom,
    busesEnabled,
    goBusesEnabled,
    streetcarRoutesShown,
    selection: mapSurfaceSelection,
    busVehicleCardOpen: streetcarCard?.kind === "bus-vehicle",
    inheritsSelection,
    dormant,
  });
  if (!busesShown && streetcarCard?.kind === "routes" && (streetcarCard.mode === "bus" || streetcarCard.mode === "night")) {
    setStreetcarCard(null);
  }
  if (!goBusesShown && streetcarCard?.kind === "routes" && streetcarCard.mode === "go-bus") setStreetcarCard(null);
  // The open stop and what an open panel shows on the map (plan 14, U4),
  // drawn on the surface layers as their switches leave them.
  const syncSurfaceSelection = useCallback(() => {
    const map = mapRef.current;
    if (!map || isStyleLoadingRef.current || loadStatusRef.current !== "ready") return;
    const drawn = syncSurfaceSelectionLayers(map, {
      selection: surfaceSelectionRef.current,
      network: appliedCatalogRef.current?.network,
      dark: isDarkRef.current,
      shown: {
        streetcarRoutes: streetcarRoutesShownRef.current,
        buses: busesShownRef.current,
        goBuses: goBusesShownRef.current,
      },
      files: {
        streetcars: cachedStreetcarCatalog(),
        busCorridors: cachedBusCatalog(),
        busStops: cachedBusStops(),
        nightCorridors: cachedNightCatalog(),
        nightStops: cachedNightStops(),
        goCorridors: cachedGoBusCatalog(),
        goStops: cachedGoBusStops(),
      },
      attentionFrame: selectionAttention.surface.frame,
    });
    const container = containerRef.current;
    if (container) {
      if (drawn.length > 0) container.dataset.surfaceSelectionLayers = drawn.join(" ");
      else delete container.dataset.surfaceSelectionLayers;
    }
  }, [busesShownRef, goBusesShownRef, selectionAttention]);
  useLayoutEffect(() => {
    syncSurfaceSelectionRef.current = syncSurfaceSelection;
  }, [syncSurfaceSelection]);
  // Again after every install the selection reads from (theme, network, switches, files).
  useEffect(() => {
    if (dormant || loadStatus !== "ready") return;
    syncSurfaceSelection();
  }, [
    busCatalog, busStops, busesShown, dormant, goBusCatalog, goBusStops, goBusesShown, loadStatus, network, nightCatalog,
    nightStops, streetcarCatalog, streetcarRoutesShown, styleRevision, surfaceSelectionKeyValue, surfaceStretchKeyValue, syncSurfaceSelection,
  ]);

  // A new selection is framed once its files are in: one stop is flown to
  // like a station, at street level; routes or several stops are fitted with
  // alert View's padding (full-width map, toolbar, legend and sheet kept clear).
  // Resize when map becomes active. Before the framing below: resize() stops a
  // camera in flight, so a View from a System Map would light up off screen.
  useEffect(() => {
    if (!dormant && isMapActive && mapRef.current && loadStatus === "ready") {
      mapRef.current.resize();
    }
  }, [dormant, isMapActive, loadStatus]);

  // An open route's stops (2026-12-21), from its stop file and the network's
  // search index, each loaded once; drawn whenever the route's line is (its
  // View on Map), whatever the switches say. A stop opened from the route
  // shows alone, as the stop does.
  const [routeStopFilesRevision, setRouteStopFilesRevision] = useState(0);
  const routeLineDrawn = Boolean(vehicleFocus && surfaceSelection?.routes.some((route) => (
    route.layer === vehicleFocus.layer && route.route === vehicleFocus.route
  )));
  const focusLayer = routeLineDrawn ? vehicleFocus?.layer ?? null : null;
  const focusRouteName = vehicleFocus?.route ?? null;
  const focusBranchId = vehicleFocus?.branch?.id ?? null;
  const focusNetwork: NetworkId | null = focusLayer ? (focusLayer === "go-bus" ? "regional" : "ttc") : null;
  useEffect(() => {
    if (dormant || !focusLayer || !focusNetwork) return;
    if (cachedRouteStops(focusLayer) && cachedSurfaceSearchIndex(focusNetwork)) return;
    let active = true;
    Promise.all([loadRouteStops(focusLayer), loadSurfaceSearchIndex(focusNetwork)]).then(
      () => { if (active) setRouteStopFilesRevision((value) => value + 1); },
      () => {
        // No stops drawn; the route panel says its list did not load.
      },
    );
    return () => { active = false; };
  }, [dormant, focusLayer, focusNetwork]);
  const routeStops = useMemo(() => {
    if (!focusLayer || !focusRouteName || !focusNetwork || routeStopFilesRevision < 0) return null;
    const file = cachedRouteStops(focusLayer);
    const index = cachedSurfaceSearchIndex(focusNetwork);
    if (!file || !index) return null;
    return routeStopMarkers(file.routes[focusRouteName], focusRouteName, focusBranchId, (code) => {
      const at = index.stopByCode.get(code);
      return at === undefined ? null : index.stops[at];
    });
  }, [focusLayer, focusRouteName, focusBranchId, focusNetwork, routeStopFilesRevision]);
  const selectedStopCodesKey = (mapSurfaceSelection?.stopCodes ?? []).join(" ");
  useEffect(() => {
    const map = mapRef.current;
    if (dormant || !map || loadStatus !== "ready" || isStyleLoadingRef.current) return;
    applyRouteStopLayers(map, focusNetwork === network ? routeStops : null, {
      selectedStopCodes: selectedStopCodesKey ? selectedStopCodesKey.split(" ") : [],
    });
    const container = containerRef.current;
    if (container) {
      if (focusNetwork === network && routeStops?.length) container.dataset.routeStops = String(routeStops.length);
      else delete container.dataset.routeStops;
    }
  }, [dormant, focusNetwork, loadStatus, network, routeStops, selectedStopCodesKey, styleRevision]);

  // Back to a card (E21): the map returns to the view the stop was opened
  // from, and the card opens again where its vehicle is now. A route Back
  // restores is already where the rider left it, so it is not framed again.
  // Before the framing below, which runs in the same commit.
  const reopenedCardRef = useRef(mapCardReopen);
  useEffect(() => {
    if (!mapCardReopen || mapCardReopen === reopenedCardRef.current) return;
    reopenedCardRef.current = mapCardReopen;
    const card = mapCardReopen.card as GeographicStreetcarCardState;
    const vehicle = card.kind === "vehicle"
      ? findStreetcarVehicle(streetcarPositionsRef.current, card.key)
      : card.kind === "bus-vehicle"
        ? findBusVehicle(busPositionsRef.current, card.key)
        : card.kind === "go-bus-vehicle" ? findGoBusVehicle(goBusPositionsRef.current, card.key) : null;
    const coordinate: [number, number] = vehicle ? [vehicle.longitude, vehicle.latitude] : card.coordinate;
    setOverlapChooser(null);
    setStreetcarCard({ ...card, coordinate });
    const map = mapRef.current;
    const saved = cardCameraRef.current;
    cardCameraRef.current = null;
    if (!map) return;
    if (saved) {
      selectionFlight.cancel("surface");
      lastFramedSurfaceSelectionRef.current = surfaceSelectionKeyValue;
      map.easeTo({ ...saved, duration: reducedMotionRef.current ? 0 : 450 });
    } else if (!map.getBounds().contains(coordinate)) {
      map.easeTo({ center: coordinate, duration: reducedMotionRef.current ? 0 : 450 });
    }
  }, [mapCardReopen, selectionFlight, surfaceSelectionKeyValue]);

  // A train card's next station (2026-12-21): the station opens with Back to
  // the card, and that Back returns to this view, as a stop's does.
  const openStationFromTrainCard = (trainKey: string, stationId: string, back: { title: string; detail: string }) => {
    const map = mapRef.current;
    setStreetcarCard(null);
    if (!onOpenStationFromTrainCard) {
      onSelectStationId?.(stationId);
      return;
    }
    cardCameraRef.current = map
      ? { center: map.getCenter().toArray() as [number, number], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), padding: map.getPadding() }
      : null;
    onOpenStationFromTrainCard(stationId, trainKey, back);
  };
  // Back to a train card: it opens again where the train is now, and the map
  // returns to the view the station was opened from.
  const [seenTrainCardReopen, setSeenTrainCardReopen] = useState(trainCardReopen);
  if (trainCardReopen !== seenTrainCardReopen) {
    setSeenTrainCardReopen(trainCardReopen);
    const feature = trainCardReopen
      ? trainMarkers.features.find((candidate) => candidate.properties?.trainKey === trainCardReopen.trainKey)
      : null;
    if (trainCardReopen && feature?.geometry.type === "Point") {
      setOverlapChooser(null);
      setStreetcarCard({ kind: "train", key: trainCardReopen.trainKey, coordinate: feature.geometry.coordinates as [number, number] });
    }
  }
  useEffect(() => {
    const saved = cardCameraRef.current;
    const map = mapRef.current;
    if (!trainCardReopen || !saved || !map) return;
    cardCameraRef.current = null;
    map.easeTo({ ...saved, duration: reducedMotionRef.current ? 0 : 450 });
  }, [trainCardReopen]);
  // The open train card's train, as it is now; a train no longer estimated shows no card.
  const trainCardMarker = streetcarCard?.kind === "train"
    ? estimatedTrainMarkers.find((marker) => estimatedTrainMarkerRenderKey(marker) === streetcarCard.key) ?? null
    : null;
  const stationNameById = useMemo(() => {
    const names = new Map<string, string>();
    for (const feature of catalog?.features ?? []) {
      if (isGeographicStationFeature(feature)) names.set(feature.properties.stationId, feature.properties.name);
    }
    return names;
  }, [catalog]);

  // The camera moves whether or not the selection's layer is switched on.
  useEffect(() => {
    if (dormant) return;
    const map = mapRef.current;
    const selection = surfaceSelectionRef.current;
    if (!surfaceSelectionKeyValue || !selection) {
      lastFramedSurfaceSelectionRef.current = "";
      selectionFlight.cancel("surface");
      return;
    }
    if (!map || loadStatus !== "ready" || surfaceSelectionKeyValue === lastFramedSurfaceSelectionRef.current) return;
    if (appliedCatalogRef.current?.network !== network) return;
    const frame = surfaceSelectionFrame(containerRef.current, network, selection, {
      streetcars: streetcarCatalog, busCorridors: busCatalog, busStops, nightCorridors: nightCatalog, nightStops,
      goCorridors: goBusCatalog, goStops: goBusStops,
    });
    if (frame === "loading") return; // a file it needs is still loading
    lastFramedSurfaceSelectionRef.current = surfaceSelectionKeyValue;
    if (!frame) return;
    recordGeographicMapLifecycle("focus", `surface:${surfaceSelectionKeyValue}`);
    selectionFlight.frame("surface", map, frame);
  }, [
    busCatalog, busStops, dormant, goBusCatalog, goBusStops, loadStatus, network, nightCatalog, nightStops, selectionFlight,
    streetcarCatalog, surfaceSelectionKeyValue,
  ]);

  // After the framing above, so a selection that just took off waits for the camera.
  useEffect(() => {
    if (dormant) return;
    const map = mapRef.current;
    if (!surfaceSelectionKeyValue) {
      selectionAttention.surface.deselect();
      return;
    }
    if (!map || loadStatus !== "ready" || lastFramedSurfaceSelectionRef.current !== surfaceSelectionKeyValue) return;
    selectionAttention.surface.select(surfaceSelectionKeyValue, {
      cameraFlying: !reducedMotion && (selectionFlight.pending() || map.isMoving()),
      // Seen before the switch, or before the rider stepped into its details and Back.
      introduced: inheritsSelectionRef.current || resumesSurfaceSelectionRef.current,
      staticFallback: Boolean(reducedMotion || mobilePerformanceMode || document.visibilityState === "hidden"),
    });
  }, [
    busCatalog, busStops, dormant, goBusCatalog, goBusStops, loadStatus, mobilePerformanceMode, nightCatalog, nightStops,
    reducedMotion, selectionAttention, selectionFlight, streetcarCatalog, surfaceSelectionKeyValue,
  ]);

  // Live vehicles (S4, S8, S9; plan 21, H7b): each feed is read at the
  // server's cadence while wanted and the page is visible, aged between reads,
  // and drawn. A vehicle's card closes once it is no longer reported, when its
  // report expires, or with its feed.
  const closeStreetcarCard = useCallback((update: VehiclePositionsUpdate<StreetcarPositionsRead>) => {
    setStreetcarCard((card) => (card?.kind === "vehicle"
      && !vehicleCardOutlives(update, card.key, findStreetcarVehicle, streetcarVehicleState) ? null : card));
  }, []);
  const vehiclesDormant = dormant || viewHandoff === "building";
  // While a route is shown, only its vehicles, whatever the vehicle and layer
  // switches say: by route number across both TTC feeds (a replacement bus
  // carries its streetcar route's number), or the GO route's buses on GO/UP.
  const ttcFocusRoute = vehicleFocus && vehicleFocus.layer !== "go-bus" ? vehicleFocus.route : null;
  const goFocusRoute = vehicleFocus?.layer === "go-bus" ? vehicleFocus.route : null;
  const { positions: streetcarPositions, card: streetcarVehicleCard } = useStreetcarVehicles({
    host: surfaceLayerHost,
    loadStatus,
    styleRevision,
    network,
    dormant: vehiclesDormant,
    // No streetcar carries a bus route's number; night routes can be either.
    shown: streetcarPositionsShown || (ttcFocusRoute !== null && vehicleFocus?.layer !== "bus"),
    streetcarCatalog,
    focusRoute: ttcFocusRoute,
    selectedKey: markedCard?.kind === "vehicle" ? markedCard.key : null,
    readRef: streetcarPositionsRef,
    onUpdate: closeStreetcarCard,
  });

  // Buses from the bus zoom, for the area around the view; a shown route's
  // buses wherever they are, with or without Bus Routes.
  const busVehiclesShown = (busesShown && streetcarPositionsShown) || ttcFocusRoute !== null;
  const busPositionsWanted = busVehiclesShown && (ttcFocusRoute !== null || currentZoom >= BUS_VEHICLE_MIN_ZOOM);
  const closeBusCard = useCallback((update: VehiclePositionsUpdate<BusPositionsRead>) => {
    setStreetcarCard((card) => (card?.kind === "bus-vehicle"
      && !vehicleCardOutlives(update, card.key, findBusVehicle, streetcarVehicleState) ? null : card));
  }, []);
  const { positions: busPositions, card: busVehicleCard } = useBusVehicles({
    host: surfaceLayerHost,
    mapRef,
    loadStatus,
    styleRevision,
    network,
    dormant: vehiclesDormant,
    shown: busVehiclesShown,
    wanted: busPositionsWanted,
    busCatalog,
    busStops,
    streetcarCatalog,
    focusRoute: ttcFocusRoute,
    selectedKey: markedCard?.kind === "bus-vehicle" ? markedCard.key : null,
    readRef: busPositionsRef,
    onUpdate: closeBusCard,
  });

  // GO buses from the GO bus vehicle zoom; they never feed the train markers or GO/UP rail status.
  const goBusVehiclesShown = (goBusesShown && goBusPositionsShown) || goFocusRoute !== null;
  const goBusPositionsWanted = goBusVehiclesShown && (goFocusRoute !== null || currentZoom >= GO_BUS_VEHICLE_MIN_ZOOM);
  const closeGoBusCard = useCallback((update: VehiclePositionsUpdate<GoBusPositionsRead>) => {
    setStreetcarCard((card) => (card?.kind === "go-bus-vehicle"
      && !vehicleCardOutlives(update, card.key, findGoBusVehicle, goBusVehicleState) ? null : card));
  }, []);
  const { positions: goBusPositions, card: goBusVehicleCard } = useGoBusVehicles({
    host: surfaceLayerHost,
    mapRef,
    loadStatus,
    styleRevision,
    network,
    dormant: vehiclesDormant,
    shown: goBusVehiclesShown,
    wanted: goBusPositionsWanted,
    goBusCatalog,
    goBusStops,
    focusRoute: goFocusRoute,
    selectedKey: markedCard?.kind === "go-bus-vehicle" ? markedCard.key : null,
    readRef: goBusPositionsRef,
    onUpdate: closeGoBusCard,
  });

  // React to theme changes: compare applied style and only replace when genuinely changed
  useEffect(() => {
    const map = mapRef.current;
    if (dormant || !map || loadStatus !== "ready") return;

    const targetStyle = isDark ? OPENFREEMAP_STYLES.dark : OPENFREEMAP_STYLES.light;
    if (appliedStyleUrlRef.current === targetStyle) {
      return;
    }

    let cancelled = false;
    let dispatched = false;
    const previousStyle = appliedStyleUrlRef.current;
    isStyleLoadingRef.current = true;
    appliedStyleUrlRef.current = targetStyle;

    const applyThemeStyle = (resolvedStyle: StyleSpecification | string) => {
      if (cancelled || mapRef.current !== map || appliedStyleUrlRef.current !== targetStyle) return;
      dispatched = true;
      // Register rehydration before replacement
      map.once("style.load", () => {
        if (mapRef.current !== map || appliedStyleUrlRef.current !== targetStyle) return;
        isStyleLoadingRef.current = false;
        if (catalogRef.current) {
          installTransitLayers(
            map,
            catalogRef.current,
            catalogRef.current.network,
            isDark,
            highContrastRef.current,
            {
              overlayData: overlayDataRef.current,
              activeFilteredLine: activeFilteredLineRef.current,
              selectedStationId: selectedStationIdRef.current ?? null,
              selection: selectionRef.current ?? null,
              plannedClosures: resolvedPlannedClosuresRef.current,
              streetcarRoutes: streetcarRoutesShownRef.current,
              estimatedTrainsEnabled: estimatedTrainsEnabledRef.current,
            },
          );
          appliedCatalogRef.current = catalogRef.current;
          setStyleRevision((current) => current + 1);
        }
      });

      recordGeographicMapLifecycle("setStyle", isDark ? "dark" : "light");
      map.setStyle(resolvedStyle);
    };

    const cached = getCachedGeographicStyle(targetStyle);
    if (cached) {
      applyThemeStyle(cached);
    } else {
      void loadGeographicStyle(targetStyle).then(applyThemeStyle);
    }

    return () => {
      cancelled = true;
      if (!dispatched) {
        isStyleLoadingRef.current = false;
        if (appliedStyleUrlRef.current === targetStyle) {
          appliedStyleUrlRef.current = previousStyle;
        }
      }
    };
  }, [dormant, isDark, loadStatus, network]);

  // React to high contrast changes without style reload
  useEffect(() => {
    const map = mapRef.current;
    if (dormant || !map || loadStatus !== "ready") return;

    if (map.getLayer("transit-routes-casing")) {
      setTransitPaintProperty(map, "transit-routes-casing", "line-opacity", highContrast ? 1.0 : 0.85);
    }
    if (map.getLayer("transit-impact-arrows-casing")) {
      setTransitPaintProperty(map,
        "transit-impact-arrows-casing",
        "icon-color",
        highContrast ? "#0f172a" : ["coalesce", ["get", "casingColor"], "#0f172a"],
      );
    }
    if (map.getLayer("transit-impact-arrows")) {
      setTransitPaintProperty(map,
        "transit-impact-arrows",
        "icon-color",
        highContrast ? "#ffffff" : ["coalesce", ["get", "coreColor"], "#ffffff"],
      );
    }
  }, [dormant, highContrast, loadStatus]);

  // React to station selection changes
  useEffect(() => {
    const map = mapRef.current;
    if (dormant || !map || loadStatus !== "ready") return;

    updateGeographicStationSelection(map, selectedStationId ?? null);
    const hovered = mapListenersRef.current?.hoveredStation() ?? { stationId: null, nameDrawn: true };
    updateGeographicStationHover(map, hovered.stationId, selectedStationId ?? null, { nameDrawn: hovered.nameDrawn });
    const container = containerRef.current;
    if (container) {
      if (selectedStationId) container.dataset.selectedStation = selectedStationId;
      else delete container.dataset.selectedStation;
    }

    // If selection changed to a new station, focus camera
    if (selectedStationId && selectedStationId !== lastSelectedStationIdRef.current) {
      if (catalogRef.current) {
        const coords = getStationCoordinates(catalogRef.current, selectedStationId);
        if (coords) {
          selectionFlight.frame("station", map, { point: coords, zoom: STATION_FOCUS_ZOOM });
        }
      }
    }
    lastSelectedStationIdRef.current = selectedStationId ?? null;
  }, [dormant, selectedStationId, loadStatus, selectionFlight]);

  // The selected alert's card glows on this map's flash clock (app/selection-intro-sync.ts),
  // as on the System Maps: the active map says a flash is coming before the card checks,
  // then reports when it starts (now, or when its camera lands).
  const announcesIntro = Boolean(!dormant && selection && !inheritsSelection && isMapActive && loadStatus === "ready" && !reducedMotion && !mobilePerformanceMode);
  const announcedKind = selection?.kind;
  const announcedId = selection?.id;
  useLayoutEffect(() => {
    if (!announcesIntro || !announcedKind || !announcedId) return;
    const identity = { kind: announcedKind, id: announcedId };
    announceMapSelectionIntro(identity);
    return () => forgetMapSelectionIntro(identity);
  }, [announcesIntro, announcedId, announcedKind, selectionAttentionGeneration]);

  // React to impact selection changes (focus camera on affected corridor/station and drive attention controller)
  useEffect(() => {
    const map = mapRef.current;
    if (dormant || !map || loadStatus !== "ready") return;

    updateGeographicImpactSelection(map, selection ?? null, resolvedPlannedClosures);

    if (!selection) {
      lastSelectionRef.current = null;
      selectionFlight.cancel("rail");
      selectionAttention.rail.deselect();
      return;
    }

    const currentSelectionKey = `${selection.kind}:${selection.id}:${selectionAttentionGeneration}`;
    let hasCameraFlight = false;

    if (currentSelectionKey !== lastSelectionRef.current) {
      const frame = impactSelectionFrame(
        containerRef.current,
        selection,
        { impactedLinks: overlayData.impactedLinks, impactedStations: overlayData.impactedStations },
        resolvedPlannedClosures,
        catalogRef.current,
      );
      if (frame) {
        recordGeographicMapLifecycle("focus", currentSelectionKey);
        hasCameraFlight = selectionFlight.frame("rail", map, frame) && !reducedMotion;
        lastSelectionRef.current = currentSelectionKey;
      }
    }

    const isDocHidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    // Once per selection: with no flight to wait for, the flash starts now, or
    // (a linked hop keeping its cadence, or a still fallback) the card glows on its own.
    selectionAttention.rail.select(selection, {
      key: currentSelectionKey,
      generation: selectionAttentionGeneration,
      introKey: selectionIntroKey,
      hasCameraFlight,
      introduced: inheritsSelectionRef.current,
      staticFallback: Boolean(reducedMotion || mobilePerformanceMode || isDocHidden),
    });
  }, [
    dormant,
    selection,
    selectionAttentionGeneration,
    selectionIntroKey,
    loadStatus,
    overlayData.impactedLinks,
    overlayData.impactedStations,
    resolvedPlannedClosures,
    reducedMotion,
    mobilePerformanceMode,
    selectionAttention,
    selectionFlight,
  ]);

  // A phone frames an alert above its inspector, in place of the flight above:
  // two in a row would stop one another and show as a jolt.
  useEffect(() => {
    if (dormant || typeof window === "undefined" || window.innerWidth >= 768 || !selection) return;
    const map = mapRef.current;
    if (!map || loadStatus !== "ready") return;
    if (!phoneImpactSelectionFrame(containerRef.current, selection, overlayDataRef.current)) return;
    // Once drawn, a layout change reframes it with a flight.
    const inPlace = inheritsSelectionRef.current && !settledRef.current;
    const start = () => {
      // Resizing reallocates the canvas, a long frame right as the flight starts.
      const canvas = map.getCanvas();
      const mapContainer = map.getContainer();
      if (canvas.clientWidth !== mapContainer.clientWidth || canvas.clientHeight !== mapContainer.clientHeight) map.resize();
      // Measured as the flight starts, with the inspector in place.
      const frame = phoneImpactSelectionFrame(containerRef.current, selection, overlayDataRef.current);
      if (frame) applyGeographicFrame(map, containerRef.current, frame, inPlace || Boolean(reducedMotion));
    };
    if (inPlace) start();
    else selectionFlight.start("rail", map, start);
  }, [dormant, layoutResetSignal, loadStatus, reducedMotion, selection, selectionFlight]);

  // An inherited selection is also framed as soon as the map exists, so it
  // loads those tiles and not the whole network's first. The effects above
  // frame it again once the map is ready, with everything measured.
  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    const loadingCatalog = catalogRef.current;
    if (dormant || !inheritsSelection || !createdMaps || !map || !container || loadStatus !== "loading") return;
    if (!catalog || loadingCatalog?.network !== network) return;
    const surface = surfaceSelectionRef.current;
    const stationCoords = selectedStationId ? getStationCoordinates(loadingCatalog, selectedStationId) : null;
    const frame = selection
      ? phoneImpactSelectionFrame(container, selection, overlayData)
        ?? impactSelectionFrame(container, selection, overlayData, resolvedPlannedClosures, loadingCatalog)
      : stationCoords ? { point: stationCoords, zoom: STATION_FOCUS_ZOOM }
        : surface ? surfaceSelectionFrame(container, network, surface, {
          streetcars: streetcarCatalog, busCorridors: busCatalog, busStops, nightCorridors: nightCatalog, nightStops,
          goCorridors: goBusCatalog, goStops: goBusStops,
        })
          : commutePathPreview ? commutePreviewFrame(container, commutePathPreview, loadingCatalog) : null;
    if (frame && frame !== "loading") applyGeographicFrame(map, container, frame, true);
  }, [
    busCatalog, busStops, catalog, commutePathPreview, createdMaps, dormant, goBusCatalog, goBusStops, inheritsSelection, loadStatus,
    network, nightCatalog, nightStops, overlayData, partCatalogsReady, resolvedPlannedClosures, selectedStationId, selection,
    streetcarCatalog, surfaceSelectionKeyValue,
  ]);

  // Invisibility fallback handler
  useEffect(() => {
    if (dormant || typeof document === "undefined") return;
    const handleVisibilityChange = () => {
      if (!selectionRef.current) return;
      const isDocHidden = document.visibilityState === "hidden";
      selectionAttention.rail.refresh(
        selectionRef.current,
        selectionAttentionGeneration,
        Boolean(reducedMotion || mobilePerformanceMode || isDocHidden),
      );
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [dormant, reducedMotion, mobilePerformanceMode, selectionAttentionGeneration, selectionAttention]);

  useEffect(() => {
    setGeographicProjectedImpactAnchorResolver((key) => {
      const map = mapRef.current;
      if (dormantRef.current || !map || loadStatusRef.current !== "ready") return null;
      const separator = key.indexOf(":");
      if (separator < 0) return null;
      const targetType = key.slice(0, separator);
      const targetId = key.slice(separator + 1);
      const data = overlayDataRef.current;
      const badge = data.impactBadges.features.find(
        (feature) => feature.properties.targetType === targetType && feature.properties.targetId === targetId,
      );
      if (badge) {
        const point = map.project(badge.geometry.coordinates);
        const container = map.getContainer();
        const inViewport =
          point.x >= 0 && point.x <= container.clientWidth && point.y >= 0 && point.y <= container.clientHeight;
        const hasLayer = Boolean(map.getLayer("transit-impact-badges"));
        const isRendered = hasLayer && (
          map.queryRenderedFeatures(point, { layers: ["transit-impact-badges"] })
            .some((f) => f.properties?.targetType === targetType && f.properties?.targetId === targetId) ||
          map.queryRenderedFeatures([[point.x - 16, point.y - 16], [point.x + 16, point.y + 16]], { layers: ["transit-impact-badges"] })
            .some((f) => f.properties?.targetType === targetType && f.properties?.targetId === targetId)
        );
        return inViewport && (isRendered || hasLayer) ? { x: point.x, y: point.y } : null;
      }
      if (targetType === "segment") {
        const link = data.impactedLinks.features.find((feature) => feature.properties.segmentId === targetId);
        if (link) {
          const point = map.project(getPointAlongPolyline(link.geometry.coordinates, 0.5));
          const isRendered = Boolean(map.getLayer("transit-impacts-line")) && map
            .queryRenderedFeatures(point, { layers: ["transit-impacts-line"] })
            .some((feature) => feature.properties?.segmentId === targetId);
          return isRendered ? { x: point.x, y: point.y } : null;
        }
      }
      if (targetType === "station") {
        const station = data.impactedStations.features.find((feature) => feature.properties.stationId === targetId);
        if (station) {
          const point = map.project(station.geometry.coordinates);
          const isRendered = Boolean(map.getLayer("transit-station-impacts")) && map
            .queryRenderedFeatures(point, { layers: ["transit-station-impacts"] })
            .some((feature) => feature.properties?.stationId === targetId);
          return isRendered ? { x: point.x, y: point.y } : null;
        }
      }
      return null;
    });
    return () => setGeographicProjectedImpactAnchorResolver(null);
  }, []);

  useEffect(() => {
    setGeographicProjectedSelectionBoundsResolver((key) => {
      const map = mapRef.current;
      if (dormantRef.current || !map || loadStatusRef.current !== "ready") return null;
      const separator = key.indexOf(":");
      if (separator < 0) return null;
      const id = key.slice(separator + 1);
      const data = overlayDataRef.current;
      const coordinates = [
        ...data.impactedLinks.features
          .filter((feature) => feature.properties.allCardIds.includes(id))
          .flatMap((feature) => feature.geometry.coordinates),
        ...data.impactedStations.features
          .filter((feature) => (feature.properties.allCardIds ?? [feature.properties.cardId]).includes(id))
          .map((feature) => feature.geometry.coordinates),
      ];
      if (coordinates.length === 0) return null;
      const points = coordinates.map((coordinate) => map.project(coordinate));
      return {
        left: Math.min(...points.map((point) => point.x)),
        top: Math.min(...points.map((point) => point.y)),
        right: Math.max(...points.map((point) => point.x)),
        bottom: Math.max(...points.map((point) => point.y)),
      };
    });
    return () => setGeographicProjectedSelectionBoundsResolver(null);
  }, []);

  useEffect(() => {
    setGeographicProjectedStationResolver((stationId) => {
      const map = mapRef.current;
      const catalog = catalogRef.current;
      if (dormantRef.current || !map || !catalog || loadStatusRef.current !== "ready") return null;
      const coordinates = getStationCoordinates(catalog, stationId);
      if (!coordinates) return null;
      const marker = map.project(coordinates);
      // A point inside the name's first letters for each of its placements
      // (offset in ems of the layer's text-size: 14px at zoom 9, 16 at 12, 18
      // at 14, 21 at 16, then 0.9 em further out); the first point that
      // hits the drawn name is where MapLibre placed it.
      const zoom = map.getZoom();
      const stops: Array<[number, number]> = [[9, 14], [12, 16], [14, 18], [16, 21]];
      const upper = stops.findIndex(([stopZoom]) => zoom <= stopZoom);
      const labelSize = upper <= 0
        ? stops[upper < 0 ? stops.length - 1 : 0][1]
        : stops[upper - 1][1] + (stops[upper][1] - stops[upper - 1][1])
          * ((zoom - stops[upper - 1][0]) / (stops[upper][0] - stops[upper - 1][0]));
      const placements = stationLabelPlacements(catalog).get(stationId) ?? [DEFAULT_STATION_LABEL_PLACEMENT];
      const label = !map.getLayer("transit-station-labels") ? null : placements
        .map(({ offset: [offsetX, offsetY] }) => {
          const length = Math.hypot(offsetX, offsetY) || 1;
          return {
            x: marker.x + labelSize * (offsetX + (offsetX / length) * 0.9),
            y: marker.y + labelSize * (offsetY + (offsetY / length) * 0.9),
          };
        })
        .find((point) => map
          .queryRenderedFeatures([point.x, point.y], { layers: ["transit-station-labels"] })
          .some((feature) => feature.properties?.stationId === stationId)) ?? null;
      return { marker: { x: marker.x, y: marker.y }, label };
    });
    return () => setGeographicProjectedStationResolver(null);
  }, []);

  useEffect(() => {
    const stats = getGeographicMapLifecycle();
    stats.isMoving = () => !dormantRef.current && (selectionFlight.pending() || (mapRef.current?.isMoving() ?? false));
    stats.getCamera = () => {
      const map = mapRef.current;
      if (dormantRef.current || !map) return null;
      const center = map.getCenter();
      return { lng: center.lng, lat: center.lat, zoom: map.getZoom() };
    };
    stats.projectPoint = (lng, lat) => {
      if (dormantRef.current) return null;
      const point = mapRef.current?.project([lng, lat]);
      return point ? { x: point.x, y: point.y } : null;
    };
    return () => {
      stats.isMoving = () => false;
      stats.getCamera = () => null;
      stats.projectPoint = () => null;
    };
  }, [selectionFlight]);

  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (dormant || !map || !container || !chooserAnchor || loadStatus !== "ready") {
      return;
    }

    // Solve the chooser only while the map is at rest. While it moves, the
    // follower keeps the card on its badge from MapLibre's move events, and
    // the solve after `moveend` glides it to its new spot.
    let frameId: number | null = null;
    let opening = true;
    const followBadge = () => {
      const point = map.project(chooserAnchor.coordinate);
      overlapChooserFollower.followPoint({ x: point.x, y: point.y });
    };
    const updateLayout = () => {
      if (frameId !== null) return;
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        if (!opening && map.isMoving()) return;
        const width = container.clientWidth;
        const height = container.clientHeight;
        const point = map.project(chooserAnchor.coordinate);
        const badgeInView = chooserBadgeInView(point, { width, height });
        const compact = width <= 640;
        const requestedChooserSize = chooserAnchor.size(width);
        const containerRect = container.getBoundingClientRect();
        const visibleKeepoutElements = visibleMapChooserKeepouts()
          .filter((element) => !element.contains(container));
        const topChromeBottom = visibleKeepoutElements
          .filter((element) => element.matches(".mobile-app-topbar, .map-utility-cluster"))
          .map((element) => element.getBoundingClientRect().bottom)
          .filter((bottom) => bottom > containerRect.top && bottom < containerRect.bottom)
          .reduce((bottom, nextBottom) => Math.max(bottom, nextBottom), containerRect.top);
        // App controls over the map, in map-container pixels, with `gap` around each.
        const keepoutsWithGap = (gap: number) => {
          const boxes = visibleKeepoutElements
            .map((element) => mapChooserKeepoutRect(element))
            .filter((rect) => (
              rect.right > containerRect.left
              && rect.left < containerRect.right
              && rect.bottom > containerRect.top
              && rect.top < containerRect.bottom
            ))
            .map((rect) => ({
              left: Math.max(0, rect.left - containerRect.left - gap),
              top: Math.max(0, rect.top - containerRect.top - gap),
              right: Math.min(width, rect.right - containerRect.left + gap),
              bottom: Math.min(height, rect.bottom - containerRect.top + gap),
            }));
          if (topChromeBottom > containerRect.top) {
            boxes.push({
              left: 0,
              top: 0,
              right: width,
              bottom: Math.min(height, topChromeBottom - containerRect.top + gap),
            });
          }
          return boxes;
        };
        const current = opening ? null : overlapChooserLayoutRef.current;
        const alert = chooserAnchor.alert;
        const next = alert ? {
          // The alert chooser follows the System Map's rules, so it also keeps
          // the overlays of the alerts it lists in view.
          ...placeGeographicAlertChooser({
            badgeCenter: { x: point.x, y: point.y },
            badgeSize: alertBadgeSize(overlayDataRef.current, alert, geographicImpactBadgeScale(networkRef.current, map.getZoom())),
            affectedArea: alertChooserAffectedArea(map, overlayDataRef.current, alert),
            keepouts: keepoutsWithGap(0),
            viewportSize: { width, height },
            requestedSize: requestedChooserSize,
            preferred: current
              ? {
                  offsetX: current.layout.left - current.followAnchor.badge.x,
                  offsetY: current.layout.top - current.followAnchor.badge.y,
                  width: current.chooserSize.width,
                  height: current.chooserSize.height,
                  coversAffectedArea: current.layout.coversAffectedArea,
                }
              : null,
          }),
          followAnchor: { badge: { x: point.x, y: point.y } },
        } : {
          ...chooseGeographicChooserLayout({
            anchor: point,
            viewportSize: { width, height },
            requestedSize: requestedChooserSize,
            keepouts: keepoutsWithGap(GEOGRAPHIC_CHOOSER_KEEPOUT_GAP),
            margin: compact ? 12 : 16,
            // Keep the open card's spot beside its badge while that spot is valid.
            preferred: current
              ? {
                  offsetX: current.layout.left - current.followAnchor.badge.x,
                  offsetY: current.layout.top - current.followAnchor.badge.y,
                  width: current.chooserSize.width,
                  height: current.chooserSize.height,
                }
              : null,
          }),
          followAnchor: { badge: { x: point.x, y: point.y } },
        };
        const wasOpening = opening;
        opening = false;
        setOverlapChooserLayout((current) => {
          if (!current || wasOpening) return next;
          // A badge panned off screen keeps its card attached to it.
          if (!badgeInView) return current;
          return geographicChooserLayoutsMatch(current, next) ? current : next;
        });
      });
    };

    updateLayout();
    map.on("move", followBadge);
    map.on("moveend", updateLayout);
    map.on("resize", updateLayout);
    const resizeObserver = new ResizeObserver(updateLayout);
    resizeObserver.observe(container);
    const stopObservingKeepouts = observeMapChooserKeepouts(updateLayout);
    return () => {
      map.off("move", followBadge);
      map.off("moveend", updateLayout);
      map.off("resize", updateLayout);
      stopObservingKeepouts();
      resizeObserver.disconnect();
      if (frameId !== null) window.cancelAnimationFrame(frameId);
    };
  }, [dormant, loadStatus, chooserAnchor, overlapChooserFollower]);

  // React to commute preview changes (focus camera on commute route)
  useEffect(() => {
    if (dormant) return;
    const map = mapRef.current;
    if (!commutePathPreview) {
      // Viewing the same route again (after Back) frames it again.
      lastCommutePreviewIdRef.current = null;
      return;
    }
    if (!map || loadStatus !== "ready") return;
    // Frame a cross-network commute once every part can be placed.
    if (!partCatalogsReady) return;

    if (commutePathPreview.id !== lastCommutePreviewIdRef.current && catalogRef.current) {
      // A selection the rider also has open keeps an inherited frame, as on the System Map.
      const inPlace = inheritsSelectionRef.current;
      const outranked = inPlace && Boolean(selectionRef.current || selectedStationIdRef.current || surfaceSelectionRef.current);
      const frame = outranked ? null : commutePreviewFrame(containerRef.current, commutePathPreview, catalogRef.current);
      if (frame) applyGeographicFrame(map, containerRef.current, frame, inPlace || Boolean(reducedMotion));
    }
    lastCommutePreviewIdRef.current = commutePathPreview.id;
    if (inheritsSelectionRef.current && !settledRef.current) map.triggerRepaint();
  }, [commutePathPreview, dormant, loadStatus, partCatalogsReady, reducedMotion]);

  // A part pressed in the route banner (a new `partFocus`) is framed once its network's lines
  // are in place, as the System Map shows that part on its own map.
  useEffect(() => {
    if (dormant) return;
    const preview = commutePathPreview;
    if (!preview?.partFocus) {
      lastCommutePartFocusRef.current = null;
      return;
    }
    const key = `${preview.id}:${preview.legId}:${preview.partFocus}`;
    const map = mapRef.current;
    if (key === lastCommutePartFocusRef.current || !map || loadStatus !== "ready") return;
    if (!catalog || catalog.network !== preview.networkId || appliedCatalogRef.current !== catalog) return;
    const part = preview.parts?.find((candidate) => candidate.networkId === preview.networkId);
    if (!part) return;
    lastCommutePartFocusRef.current = key;
    const frame = commutePreviewFrame(containerRef.current, { ...preview, parts: [part] }, catalog);
    if (frame) applyGeographicFrame(map, containerRef.current, frame, Boolean(reducedMotion));
  }, [catalog, commutePathPreview, dormant, loadStatus, reducedMotion, styleRevision]);

  // Center, as on the System Maps (usePanZoom's recenterWithFeedback): the camera
  // snaps to the fitted network and a wash in the map's colour fades off it, rather
  // than a flight that zooms out and back in on its way.
  // The shell's toolbar (recenterSignal) and the map's own Center button share it.
  const [centerFeedbackKey, setCenterFeedbackKey] = useState(0);
  const centerOnNetwork = useCallback(() => {
    const map = mapRef.current;
    if (!map || loadStatusRef.current !== "ready") return;
    cameraAdjustedByUserRef.current = false;
    clearGeographicMapViewport(window.localStorage, network);
    map.stop();
    map.fitBounds(getGeographicBounds(network), {
      padding: { top: 70, bottom: 90, left: 40, right: 40 },
      animate: false,
    });
    if (!reducedMotion) setCenterFeedbackKey((current) => current + 1);
  }, [network, reducedMotion]);
  useEffect(() => {
    if (recenterSignal === undefined || recenterSignal === lastRecenterSignalRef.current) return;
    lastRecenterSignalRef.current = recenterSignal;
    if (dormant || loadStatus !== "ready") return;
    // A camera command from the toolbar, run as the map's own button runs it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    centerOnNetwork();
  }, [centerOnNetwork, dormant, recenterSignal, loadStatus]);

  // Zoom In signal reaction
  useEffect(() => {
    if (zoomInSignal === undefined || zoomInSignal === lastZoomInSignalRef.current) return;
    lastZoomInSignalRef.current = zoomInSignal;

    const map = mapRef.current;
    if (dormant || !map || loadStatus !== "ready") return;
    cameraAdjustedByUserRef.current = true;
    map.zoomIn({ animate: !reducedMotion });
  }, [dormant, zoomInSignal, loadStatus, reducedMotion]);

  // Zoom Out signal reaction
  useEffect(() => {
    if (zoomOutSignal === undefined || zoomOutSignal === lastZoomOutSignalRef.current) return;
    lastZoomOutSignalRef.current = zoomOutSignal;

    const map = mapRef.current;
    if (dormant || !map || loadStatus !== "ready") return;
    cameraAdjustedByUserRef.current = true;
    map.zoomOut({ animate: !reducedMotion });
  }, [dormant, zoomOutSignal, loadStatus, reducedMotion]);

  // Container ResizeObserver: coalesced to at most one animation frame
  // Calls map.resize only when container dimensions actually change
  useEffect(() => {
    const container = containerRef.current;
    if (dormant || !container || loadStatus !== "ready") return;

    let lastWidth = container.clientWidth;
    let lastHeight = container.clientHeight;
    let resizeRafId: number | null = null;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width === 0 && height === 0) continue;
        if (Math.abs(width - lastWidth) > 0.5 || Math.abs(height - lastHeight) > 0.5) {
          lastWidth = width;
          lastHeight = height;
          if (resizeRafId !== null) {
            cancelAnimationFrame(resizeRafId);
          }
          resizeRafId = requestAnimationFrame(() => {
            resizeRafId = null;
            const map = mapRef.current;
            if (map) {
              recordGeographicMapLifecycle("resize", `${Math.round(width)}x${Math.round(height)}`);
              map.resize();
            }
          });
        }
      }
    });

    observer.observe(container);

    return () => {
      if (resizeRafId !== null) {
        cancelAnimationFrame(resizeRafId);
      }
      observer.disconnect();
    };
  }, [dormant, loadStatus]);

  // The top toolbar keeps clear of the right-hand buttons as the System Map's
  // does (captions drop, then a second row), now that the TTC Map View adds a
  // Bus Routes switch there (S5).
  const controlRailRef = useRef<HTMLDivElement | null>(null);
  const placesControlRail = !dormant && !viewHandoff;
  useLayoutEffect(() => (
    placesControlRail ? observeDesktopControlRail(controlRailRef.current) : undefined
  ), [placesControlRail]);

  // The layer deck unrolls from under the toolbar as the Map View opens on
  // either network (once the map is ready and shown), and again after a
  // network switch with that network's switches; its switches fade in one
  // after another. Web Animations only (no stylesheet keyframes); nothing
  // under reduced motion.
  const layerDeckRef = useRef<HTMLDivElement | null>(null);
  const layerDeckExitRef = useRef<Promise<void> | null>(null);
  const layerDeckExitAnimationsRef = useRef<Animation[]>([]);
  const mapReady = loadStatus === "ready";
  // Until its entrance can play (the map still loading), the deck stays rolled
  // up with its switches hidden, so it never shows open and then snaps shut to
  // animate in. A map that fails to load shows the deck at once; so does
  // reduced motion (the app setting here, the system setting in map-controls.css).
  // A map prepared behind the System Map waits the same way until it shows.
  const layerDeckHeld = dormant || viewHandoff === "entering" || viewHandoff === "building";
  const layerDeckWaiting = !reducedMotion && (loadStatus === "loading" || layerDeckHeld);
  useLayoutEffect(() => {
    const deck = layerDeckRef.current;
    layerDeckExitRef.current = null;
    // A roll-up still holding the old network's deck closed gives way to the new deck.
    layerDeckExitAnimationsRef.current.forEach((animation) => animation.cancel());
    layerDeckExitAnimationsRef.current = [];
    if (!mapReady || layerDeckHeld || !deck || reducedMotion || typeof deck.animate !== "function") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const easing = "cubic-bezier(0.2, 0.8, 0.2, 1)";
    const animations = [
      deck.animate([
        { clipPath: "inset(0 -12px 100% -12px)", transform: "translateY(-4px)" },
        { clipPath: "inset(0 -12px 0 -12px)", transform: "none" },
      ], { duration: 280, easing }),
      ...[...deck.querySelectorAll<HTMLElement>(".map-layer-switch")].map((item, index) => item.animate([
        { opacity: 0, transform: "translateY(-6px)" },
        { opacity: 1, transform: "none" },
      ], { duration: 240, delay: 90 + index * 45, easing, fill: "backwards" })),
    ];
    return () => animations.forEach((animation) => animation.cancel());
  }, [mapReady, network, reducedMotion, layerDeckHeld]);

  // The first complete view after each load or keep-alive wake-up, for a view
  // switch to reveal: a frame drawn with every tile and source loaded,
  // including the transit layers' first data (not waiting out the labels'
  // fade-in, as idle would), or at most GEOGRAPHIC_SETTLE_MAX_MS after loading.
  // A failed load settles at once, so its error card shows. An inherited
  // selection is framed first, once its files are in.
  const onSettledRef = useRef(onSettled);
  useLayoutEffect(() => { onSettledRef.current = onSettled; }, [onSettled]);
  useEffect(() => {
    if (dormant) return;
    if (loadStatus === "error") {
      onSettledRef.current?.();
      return;
    }
    const map = mapRef.current;
    if (loadStatus !== "ready" || !map) return;
    if (settledRef.current && viewHandoff !== "entering") return;
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      settledRef.current = true;
      onSettledRef.current?.();
    };
    const awaitsFraming = () => inheritsSelectionRef.current && (
      surfaceSelectionKey(surfaceSelectionRef.current) !== lastFramedSurfaceSelectionRef.current
      || Boolean(commutePathPreviewRef.current && lastCommutePreviewIdRef.current !== commutePathPreviewRef.current.id)
      || Boolean(selectedStationIdRef.current && lastSelectedStationIdRef.current !== selectedStationIdRef.current)
      || Boolean(selectionRef.current && lastSelectionRef.current !== `${selectionRef.current.kind}:${selectionRef.current.id}:${selectionAttentionGenerationRef.current}`)
    );
    const settleIfDrawn = () => {
      if (
        !isStyleLoadingRef.current
        && appliedCatalogRef.current?.network === networkRef.current
        && map.loaded()
        && !awaitsFraming()
      ) {
        settle();
      }
    };
    const timer = window.setTimeout(
      settle, inheritsSelectionRef.current ? GEOGRAPHIC_SETTLE_IN_PLACE_MAX_MS : GEOGRAPHIC_SETTLE_MAX_MS,
    );
    map.on("render", settleIfDrawn);
    map.triggerRepaint();
    return () => {
      window.clearTimeout(timer);
      map.off("render", settleIfDrawn);
    };
  }, [dormant, loadStatus, viewHandoff, styleRevision]);

  // The inverse, as the rider switches network: the switches fade out right
  // to left, then the deck rolls back up into the toolbar. Resolves when it
  // has finished (at once without motion). Leaving for the System Map plays
  // none of it: the deck fades out as the maps change instead (NetworkMap),
  // since a roll-up's clip under the toolbar's drop shadow is drawn on the
  // main thread, and stalled part-way while the System Map was rebuilt.
  const playLayerDeckExit = useCallback((): Promise<void> => {
    if (layerDeckExitRef.current) return layerDeckExitRef.current;
    const deck = layerDeckRef.current;
    if (!deck || reducedMotion || typeof deck.animate !== "function"
      || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return Promise.resolve();
    }
    const easing = "cubic-bezier(0.4, 0, 1, 1)";
    const items = [...deck.querySelectorAll<HTMLElement>(".map-layer-switch")].reverse();
    const animations = [
      ...items.map((item, index) => item.animate([
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "translateY(-6px)" },
      ], { duration: 100, delay: index * 20, easing, fill: "forwards" })),
      deck.animate([
        { clipPath: "inset(0 -12px 0 -12px)", transform: "none" },
        { clipPath: "inset(0 -12px 100% -12px)", transform: "translateY(-4px)" },
      ], { duration: 120, delay: 40, easing, fill: "forwards" }),
    ];
    layerDeckExitAnimationsRef.current = animations;
    const done = Promise.all(animations.map((animation) => animation.finished)).then(() => undefined, () => undefined);
    layerDeckExitRef.current = done;
    // If the rider stays (a switch that did not happen), the deck comes back.
    void done.then(() => window.setTimeout(() => {
      if (layerDeckExitRef.current === done) layerDeckExitRef.current = null;
      animations.forEach((animation) => animation.cancel());
    }, 1200));
    return done;
  }, [reducedMotion]);
  // Leaving for the System Map starts at the press: this map stays on screen
  // until the System Map (parked from before, or prepared behind it) is
  // ready, then fades out over it (NetworkMap).
  const handleMapViewChange = useCallback((next: MapViewPreference) => {
    onMapViewChange?.(next);
  }, [onMapViewChange]);
  const handleNetworkChange = useCallback((next: NetworkId) => {
    // Each network has its own deck: the old one rolls up alongside the
    // network fade (the switch is not held for it) and the new one unrolls.
    if (next !== network) void playLayerDeckExit();
    onNetworkChange?.(next);
  }, [network, onNetworkChange, playLayerDeckExit]);

  const layerSwitchState: MapLayerSwitchState = {
    trainMarkers: trainMarkersControl,
    streetcarRoutes: streetcarRoutesShown,
    buses: busesEnabled,
    vehiclePositions: streetcarPositionsShown,
    streetcarPositionsState: streetcarPositions?.data.state ?? null,
    busPositionsState: busPositionsWanted ? busPositions?.data.state ?? null : null,
    goBuses: goBusesEnabled,
    goBusPositions: goBusPositionsShown,
    goBusPositionsState: goBusPositionsWanted ? goBusPositions?.data.state ?? null : null,
  };
  const layerSwitchHandlers: MapLayerSwitchHandlers = {
    streetcarRoutes: () => setStreetcarRoutesShown((current) => {
      writeLayerPreference(window.localStorage, STREETCAR_ROUTES_STORAGE_KEY, !current);
      return !current;
    }),
    buses: onToggleBuses,
    vehiclePositions: () => setStreetcarPositionsShown((current) => {
      writeLayerPreference(window.localStorage, STREETCAR_POSITIONS_STORAGE_KEY, !current);
      return !current;
    }),
    goBuses: onToggleGoBuses,
    goBusPositions: () => setGoBusPositionsShown((current) => {
      writeGoBusPositionsPreference(window.localStorage, !current);
      return !current;
    }),
  };
  const layersCustomized = mapLayersDifferFromDefaults(mapLayerSwitchRows(network, "sheet", layerSwitchState, layerSwitchHandlers));
  useEffect(() => {
    if (dormant) return;
    onLayersCustomizedChange?.(layersCustomized);
  }, [dormant, layersCustomized, onLayersCustomizedChange]);

  return (
    <div
      className="geographic-network-map w-full h-full relative overflow-hidden"
      data-status={loadStatus}
      data-network={network}
      data-dormant={dormant ? "true" : undefined}
      data-high-contrast={highContrast ? "true" : undefined}
      data-buses={busesShown ? "on" : undefined}
      data-go-buses={goBusesShown ? "on" : undefined}
    >
      <div
        ref={containerRef}
        className={`w-full h-full ${loadStatus === "ready" ? "visible" : "invisible"}`}
        tabIndex={0}
        role="region"
        aria-label={network === "regional" ? "Regional Rail Geographic Map" : "TTC Geographic Map"}
      />
      {!dormant && centerFeedbackKey > 0 ? (
        <div key={centerFeedbackKey} aria-hidden="true" className="map-center-feedback" data-map-center-feedback="geographic" />
      ) : null}

      {!dormant && overlapChooser && activeChooserLayout ? (
        <MapOverlapChooser
          selectionKey={selection ? `${selection.kind}:${selection.id}:${selectionAttentionGeneration}` : selectedStationId ? `station:${selectedStationId}` : commutePathPreview ? `commute:${commutePathPreview.id}:${commutePathPreview.legId}` : null}
          markerId={overlapChooser.markerId}
          label={overlapChooser.label}
          impacts={overlapChooser.impacts}
          layout={activeChooserLayout.layout}
          follower={overlapChooserFollower}
          followAnchor={activeChooserLayout.followAnchor}
          onSelectImpact={(nextSelection) => onSelectImpact?.(nextSelection)}
          onHoverImpact={setHoveredOverlapImpact}
          onFilterChange={setOverlapChooserFilter}
          onClose={(restoreFocus) => {
            setOverlapChooser(null);
            setHoveredOverlapImpact(null);
            if (restoreFocus) containerRef.current?.focus({ preventScroll: true });
          }}
          reducedMotion={reducedMotion}
          viewportOrientation="standard"
          viewportSize={activeChooserLayout.viewportSize}
        />
      ) : null}

      {streetcarCard?.kind === "routes" && !overlapChooser && activeChooserLayout
        && (streetcarCard.mode === "go-bus" ? goBusCatalog : streetcarCard.mode === "night" ? nightCatalog
          : streetcarCard.mode === "bus" ? busCatalog : streetcarCatalog) ? (
        <GeographicStreetcarCard
          mode={streetcarCard.mode}
          rows={streetcarCard.mode === "go-bus"
            ? goBusCardRows(goBusCatalog!, streetcarCard.routes)
            : streetcarCard.mode === "night"
              ? nightCardRows(nightCatalog!, streetcarCard.routes)
              : streetcarCard.mode === "bus"
              ? busCardRows(busCatalog!, streetcarCard.routes)
              : streetcarCardRows(streetcarCatalog!, streetcarCard.routes)}
          nearestStop={streetcarCard.nearestStop}
          onOpenStop={(stopCode, back) => openStopFromCard(streetcarCard, stopCode, back)}
          onOpenRoute={onOpenSurfaceRoute ? (route) => openCardRoute(route, streetcarCard.mode) : undefined}
          periodLabel={streetcarSchedulePeriodLabel((streetcarCard.mode === "go-bus"
            ? goBusCatalog!
            : streetcarCard.mode === "night" ? nightCatalog!
              : streetcarCard.mode === "bus" ? busCatalog! : streetcarCatalog!).source)}
          selectionKey={selection ? `${selection.kind}:${selection.id}:${selectionAttentionGeneration}` : selectedStationId ? `station:${selectedStationId}` : commutePathPreview ? `commute:${commutePathPreview.id}:${commutePathPreview.legId}` : null}
          layout={activeChooserLayout.layout}
          follower={overlapChooserFollower}
          followAnchor={activeChooserLayout.followAnchor}
          viewportSize={activeChooserLayout.viewportSize}
          reducedMotion={reducedMotion}
          onClose={(restoreFocus) => {
            setStreetcarCard(null);
            if (restoreFocus) containerRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      {streetcarVehicleCard && !overlapChooser && activeChooserLayout ? (
        <GeographicStreetcarVehicleCard
          key={streetcarCard?.kind === "vehicle" ? streetcarCard.key : undefined}
          onOpenRoute={onOpenSurfaceRoute ? (route) => openCardRoute(route, "streetcar") : undefined}
          vehicle={streetcarVehicleCard.vehicle}
          state={streetcarVehicleCard.state}
          ageSeconds={streetcarVehicleCard.ageSeconds}
          offRoute={streetcarVehicleCard.offRoute}
          nearestStop={streetcarVehicleCard.nearestStop}
          onOpenStop={onSelectSurfaceStop || onOpenStopFromMapCard
            ? (stopCode, back) => { if (streetcarCard) openStopFromCard(streetcarCard, stopCode, back); }
            : undefined}
          selectionKey={selection ? `${selection.kind}:${selection.id}:${selectionAttentionGeneration}` : selectedStationId ? `station:${selectedStationId}` : commutePathPreview ? `commute:${commutePathPreview.id}:${commutePathPreview.legId}` : null}
          layout={activeChooserLayout.layout}
          follower={overlapChooserFollower}
          followAnchor={activeChooserLayout.followAnchor}
          viewportSize={activeChooserLayout.viewportSize}
          reducedMotion={reducedMotion}
          onClose={(restoreFocus) => {
            setStreetcarCard(null);
            if (restoreFocus) containerRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      {busVehicleCard && !overlapChooser && activeChooserLayout ? (
        <GeographicStreetcarVehicleCard
          key={streetcarCard?.kind === "bus-vehicle" ? streetcarCard.key : undefined}
          onOpenRoute={onOpenSurfaceRoute ? (route) => openCardRoute(route, "bus") : undefined}
          mode="bus"
          replacement={busVehicleCard.vehicle.replacement}
          vehicle={busVehicleCard.vehicle}
          state={busVehicleCard.state}
          ageSeconds={busVehicleCard.ageSeconds}
          offRoute={busVehicleCard.offRoute}
          nearestStop={busVehicleCard.nearestStop}
          onOpenStop={onSelectSurfaceStop || onOpenStopFromMapCard
            ? (stopCode, back) => { if (streetcarCard) openStopFromCard(streetcarCard, stopCode, back); }
            : undefined}
          selectionKey={selection ? `${selection.kind}:${selection.id}:${selectionAttentionGeneration}` : selectedStationId ? `station:${selectedStationId}` : commutePathPreview ? `commute:${commutePathPreview.id}:${commutePathPreview.legId}` : null}
          layout={activeChooserLayout.layout}
          follower={overlapChooserFollower}
          followAnchor={activeChooserLayout.followAnchor}
          viewportSize={activeChooserLayout.viewportSize}
          reducedMotion={reducedMotion}
          onClose={(restoreFocus) => {
            setStreetcarCard(null);
            if (restoreFocus) containerRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      {goBusVehicleCard && !overlapChooser && activeChooserLayout ? (
        <GeographicStreetcarVehicleCard
          key={streetcarCard?.kind === "go-bus-vehicle" ? streetcarCard.key : undefined}
          onOpenRoute={onOpenSurfaceRoute ? (route) => openCardRoute(route, "go-bus") : undefined}
          mode="go-bus"
          vehicle={goBusVehicleCard.vehicle}
          goRoute={goBusVehicleCard.route}
          nextStop={goBusVehicleCard.stop?.next ?? false}
          state={goBusVehicleCard.state}
          ageSeconds={goBusVehicleCard.ageSeconds}
          offRoute={false}
          nearestStop={goBusVehicleCard.stop?.stop ?? null}
          onOpenStop={onSelectSurfaceStop || onOpenStopFromMapCard
            ? (stopCode, back) => { if (streetcarCard) openStopFromCard(streetcarCard, stopCode, back); }
            : undefined}
          selectionKey={selection ? `${selection.kind}:${selection.id}:${selectionAttentionGeneration}` : selectedStationId ? `station:${selectedStationId}` : commutePathPreview ? `commute:${commutePathPreview.id}:${commutePathPreview.legId}` : null}
          layout={activeChooserLayout.layout}
          follower={overlapChooserFollower}
          followAnchor={activeChooserLayout.followAnchor}
          viewportSize={activeChooserLayout.viewportSize}
          reducedMotion={reducedMotion}
          onClose={(restoreFocus) => {
            setStreetcarCard(null);
            if (restoreFocus) containerRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      {trainCardMarker && !overlapChooser && activeChooserLayout ? (
        <EstimatedTrainCard
          key={streetcarCard?.kind === "train" ? streetcarCard.key : undefined}
          marker={trainCardMarker}
          regional={network === "regional"}
          stationName={(stationId) => stationNameById.get(stationId)}
          onOpenStation={onSelectStationId || onOpenStationFromTrainCard
            ? (stationId, back) => openStationFromTrainCard(estimatedTrainMarkerRenderKey(trainCardMarker), stationId, back)
            : undefined}
          selectionKey={selection ? `${selection.kind}:${selection.id}:${selectionAttentionGeneration}` : selectedStationId ? `station:${selectedStationId}` : commutePathPreview ? `commute:${commutePathPreview.id}:${commutePathPreview.legId}` : null}
          layout={activeChooserLayout.layout}
          follower={overlapChooserFollower}
          followAnchor={activeChooserLayout.followAnchor}
          viewportSize={activeChooserLayout.viewportSize}
          reducedMotion={reducedMotion}
          onClose={(restoreFocus) => {
            setStreetcarCard(null);
            if (restoreFocus) containerRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      {/* Desktop Top center map controls */}
      {!dormant ? (
      <div
        ref={controlRailRef}
        className="map-control-rail desktop-map-control-rail absolute top-14 sm:top-5 left-1/2 -translate-x-1/2 z-30 flex flex-row items-center justify-center gap-1 sm:gap-2 pointer-events-auto"
        data-map-chooser-keepout
      >
        <div className="map-control-recenter-container">
          <button
            type="button"
            onClick={centerOnNetwork}
            className="map-control-button group"
            title="Center view"
            aria-label="Center map view"
          >
            <Locate size={22} className="map-control-recenter-icon" />
            <span className="map-control-recenter-desktop-label text-[10px] font-bold uppercase tracking-widest group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
              Center
            </span>
          </button>
          <span className="map-control-recenter-mobile-label">Center</span>
        </div>

        <div className="map-control-zoom-group">
          <div className="map-control-divider" aria-hidden="true" />
          <button
            type="button"
            onClick={() => {
              cameraAdjustedByUserRef.current = true;
              mapRef.current?.zoomOut({ animate: !reducedMotion });
            }}
            className="map-control-button group"
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut size={20} className="group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors" />
            <span className="text-[10px] font-bold uppercase tracking-widest group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">Out</span>
          </button>

          <div className="map-control-slider flex items-center justify-center mx-0.5 sm:mx-1">
            <input
              ref={sliderRef}
              type="range"
              min={GEOGRAPHIC_MIN_ZOOM}
              max={GEOGRAPHIC_MAX_ZOOM}
              step="0.1"
              value={currentZoom}
              onChange={(e) => {
                const targetZoom = parseFloat(e.target.value);
                cameraAdjustedByUserRef.current = true;
                setCurrentZoom(targetZoom);
                mapRef.current?.setZoom(targetZoom);
              }}
              className="w-16 md:w-20 accent-slate-900 dark:accent-white hover:accent-blue-600 dark:hover:accent-blue-400 cursor-pointer h-1.5 rounded-lg appearance-none bg-slate-900/20 dark:bg-white/30 transition-all outline-none"
              title="Zoom level"
              aria-label="Zoom level slider"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              cameraAdjustedByUserRef.current = true;
              mapRef.current?.zoomIn({ animate: !reducedMotion });
            }}
            className="map-control-button group"
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn size={20} className="group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors" />
            <span className="text-[10px] font-bold uppercase tracking-widest group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">In</span>
          </button>
        </div>

        {onNetworkChange && (
          <div className="desktop-map-control-network-group hidden md:flex items-center">
            <div className="map-control-divider" aria-hidden="true" />
            <NetworkSelector network={network} onChange={handleNetworkChange} ariaLabel="Map network switcher" />
          </div>
        )}

        {onMapViewChange && (
          <div className="desktop-map-control-view-group hidden md:flex items-center">
            <div className="map-control-divider" aria-hidden="true" />
            <MapViewSelector
              view={mapView ?? "geographic"}
              onChange={handleMapViewChange}
              network={network}
              isDark={isDark}
            />
          </div>
        )}

        {(network === "ttc" || network === "regional") && (
          <MapLayerSwitchList
            ref={layerDeckRef}
            id="map-view-layers-row"
            className="map-view-layers-row"
            data-deck-waiting={layerDeckWaiting ? "true" : undefined}
            data-map-chooser-keepout
            network={network}
            layout="deck"
            state={layerSwitchState}
            handlers={layerSwitchHandlers}
          />
        )}
      </div>
      ) : null}


      {!dormant && surfaceStretchKeyValue ? (
        <div className="geographic-stretch-caption" role="note" data-surface-stretch={surfaceStretchKeyValue}>
          <span className="geographic-stretch-caption__key" aria-hidden="true">
            <span className="geographic-stretch-caption__stop" />
            <span className="geographic-stretch-caption__band" />
            <span className="geographic-stretch-caption__stop" />
          </span>
          <span className="geographic-stretch-caption__copy">
            <strong>Affected Stretch</strong>
            <span>Regular route between the stops this notice names. Detour streets aren&apos;t drawn.</span>
          </span>
        </div>
      ) : null}

      {!dormant && layersSheetOpen && onCloseLayersSheet ? (
        <MapLayersSheet
          network={network}
          state={layerSwitchState}
          handlers={layerSwitchHandlers}
          reducedMotion={reducedMotion}
          onClose={onCloseLayersSheet}
        />
      ) : null}

      {/* Error Recovery Overlay */}
      {loadStatus === "error" && (
        <div className="geographic-map-error-overlay absolute inset-0 z-30 flex flex-col items-center justify-center p-4 bg-white/90 dark:bg-slate-950/90 backdrop-blur-xs">
          <div className="geographic-map-error-card max-w-md w-full p-6 rounded-2xl shadow-xl border border-red-500/20 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 flex flex-col items-center text-center">
            <div className="w-12 h-12 rounded-full bg-red-500/10 text-red-500 flex items-center justify-center mb-3">
              <AlertCircle size={28} />
            </div>
            <h3 className="text-lg font-bold mb-1">Unable to Load Map</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-5 leading-relaxed">
              {errorMessage || "The geographic basemap service could not be loaded. You can retry or switch back to Diagram view."}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 w-full">
              <button
                type="button"
                onClick={() => {
                  setLoadStatus("loading");
                  setRetryCount((c) => c + 1);
                }}
                className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl font-bold text-sm bg-blue-600 hover:bg-blue-700 text-white shadow-md active:scale-95 transition-all cursor-pointer"
              >
                <RefreshCw size={16} />
                <span>Retry</span>
              </button>
              {onSwitchToDiagram && (
                <button
                  type="button"
                  onClick={onSwitchToDiagram}
                  className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl font-bold text-sm border border-slate-300 dark:border-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 shadow-sm active:scale-95 transition-all cursor-pointer"
                >
                  <Layers size={16} />
                  <span>Use Diagram</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
