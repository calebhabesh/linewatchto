"use client";

import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, type RefObject } from "react";
import { Map as MapLibreMap, AttributionControl, getVersion, setWorkerUrl, type VectorTileSource } from "maplibre-gl";
import { installTilePrefetch, type PrefetchSource } from "./map-tile-prefetch";
import {
  cameraRestsAt,
  createDeferredSelectionFlight,
  fitSelectionBounds,
  selectionBoundsFramed,
  selectionFlightMotion,
} from "./map-selection-flight";
import "maplibre-gl/dist/maplibre-gl.css";
import { AlertCircle, RefreshCw, Layers, Locate, ZoomIn, ZoomOut } from "lucide-react";
import { cachedGeographicCatalog, loadGeographicCatalog } from "../app/geographic-catalog-loader";
import type { MapFadeController } from "../app/map-surface-transition";
import { createGeographicMapFade, installTransitOpacity, setTransitPaintProperty } from "./geographic-network-transition";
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
  commutePreviewCoordinates,
  getProjectedSelectionBounds,
  getProjectedImpactGroup,
  getPointAlongPolyline,
} from "../app/geographic-overlays";
import type { EstimatedTrainMarker } from "../app/train-markers";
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
  getStreetcarPositions,
  streetcarPositionsDelayMs,
  streetcarVehicleAgeSeconds,
  streetcarVehicleFeatures,
  streetcarVehicleState,
  STREETCAR_OFF_ROUTE_METERS,
  type StreetcarPositionsRead,
} from "../app/streetcar-positions";
import {
  BUS_VEHICLE_MIN_ZOOM,
  busPositionsArea,
  busPositionsAreaCovers,
  busVehicleFeatures,
  busVehicleFeaturesSignature,
  findBusVehicle,
  getBusPositions,
  isBusOffRoute,
  type BusPositionsArea,
  type BusPositionsRead,
  type BusVehicle,
} from "../app/bus-positions";
import {
  hasBusVehicleLayers,
  installBusVehicleLayers,
  removeBusVehicleLayers,
  setBusVehicleData,
  busVehicleKeyAtPoint,
} from "./geographic-bus-vehicles";
import {
  GO_BUS_VEHICLE_MIN_ZOOM,
  findGoBusVehicle,
  getGoBusPositions,
  goBusVehicleFeatures,
  goBusVehicleFeaturesSignature,
  goBusVehicleState,
  goBusVehicleStop,
  readGoBusPositionsPreference,
  writeGoBusPositionsPreference,
  type GoBusPositionsRead,
} from "../app/go-bus-positions";
import {
  cachedNightCatalog,
  cachedNightStops,
  loadNightCatalog,
  loadNightStops,
  nightCardRows,
  type NightCatalog,
  type NightStopCatalog,
} from "../app/night-route-catalog";
import {
  NIGHT_PRESS_LAYERS,
  NIGHT_SELECTION_TARGETS,
  NIGHT_STOP_SELECTION_TARGET,
  addMissingNightBadgeImage,
  hasNightLayers,
  installNightLayers,
  installNightSelectionSources,
  installNightStopSelectionSource,
  removeNightLayers,
  removeNightStopSelection,
} from "./geographic-night-layers";
import {
  applySurfaceSelectionLayers,
  applySurfaceStretchLayers,
  drawnSurfaceSelectionLayers,
  applySurfaceSelectionAttentionFrame,
  surfaceSelectionStopCodeAtPoint,
  surfaceSelectionStopLayers,
  surfaceSelectionLayerIds,
  BRANCH_SELECTION_SOURCE,
  setBranchSelectionSource,
  type SurfaceSelectionTarget,
} from "./geographic-surface-selection-layers";
import {
  assignSelectedTtcStops,
  mergeSurfaceSelection,
  branchCorridors,
  routeCorridors,
  routeCoordinates,
  selectedBranchRoute,
  selectedRoutesInLayer,
  surfaceSelectionBounds,
  surfaceSelectionKey,
  surfaceStretchKey,
  type SurfaceMapSelection,
  type SurfaceSelectionLayer,
} from "../app/surface-map-selection";
import {
  goBusVehicleKeyAtPoint,
  hasGoBusVehicleLayers,
  installGoBusVehicleLayers,
  removeGoBusVehicleLayers,
  setGoBusVehicleData,
} from "./geographic-go-bus-vehicles";
import {
  STREETCAR_VEHICLE_LAYER,
  hasStreetcarVehicleLayers,
  installStreetcarVehicleLayers,
  setStreetcarVehicleData,
  streetcarVehicleKeyAtPoint,
} from "./geographic-streetcar-vehicles";
import {
  cachedStreetcarCatalog,
  isStreetcarCorridorFeature,
  isStreetcarStopFeature,
  loadStreetcarCatalog,
  nearestStreetcarStop,
  streetcarCardRows,
  streetcarSchedulePeriodLabel,
  type StreetcarStopFeature,
} from "../app/geographic-surface-catalog";
import {
  STREETCAR_BADGE_LAYER,
  STREETCAR_HIT_LAYER,
  STREETCAR_SELECTION_TARGET,
  STREETCAR_STOP_LAYER,
  hasStreetcarLayers,
  installStreetcarLayers,
  installStreetcarSelectionSources,
  removeStreetcarLayers,
  streetcarStopCodeAtPoint,
  updateStreetcarStopSelection,
} from "./geographic-streetcar-layers";
import {
  BUS_BADGE_LAYER,
  BUS_HIT_LAYER,
  BUS_SELECTION_TARGET,
  BUS_STOP_LAYER,
  addMissingBusBadgeImage,
  busStopCodeAtPoint,
  hasBusLayers,
  hasBusStopLayers,
  installBusLayers,
  installBusSelectionSources,
  installBusStopLayers,
  removeBusLayers,
  removeBusStopLayers,
  updateBusStopSelection,
} from "./geographic-bus-layers";
import {
  GO_BUS_BADGE_LAYER,
  GO_BUS_HIT_LAYER,
  GO_BUS_SELECTION_TARGET,
  GO_BUS_STOP_LAYER,
  addMissingGoBusBadgeImage,
  goBusStopCodeAtPoint,
  hasGoBusLayers,
  hasGoBusStopLayers,
  installGoBusLayers,
  installGoBusSelectionSources,
  installGoBusStopLayers,
  removeGoBusLayers,
  updateGoBusStopSelection,
} from "./geographic-go-bus-layers";
import {
  cachedGoBusCatalog,
  cachedGoBusStops,
  goBusCardRows,
  loadGoBusCatalog,
  loadGoBusStops,
  nearestGoBusStop,
  type GoBusCatalog,
  type GoBusStopCatalog,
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
  STATION_PLAN_BAY_LAYER,
  addMissingStationBayImage,
  hasStationPlanLayers,
  installStationPlanLayers,
  prepareStationPlanImages,
  requestStationPlans,
  stationBayStopCodeAtPoint,
} from "./geographic-station-plan-layers";
import { STATION_PLANS_LOAD_ZOOM } from "../app/geographic-station-plans";
import {
  BUS_STOPS_LOAD_ZOOM,
  busCardRows,
  cachedBusCatalog,
  cachedBusStops,
  loadBusCatalog,
  loadBusStops,
  nearestBusStop,
  type BusCatalog,
  type BusStopCatalog,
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
import { chooserKindFilters, chooserShownImpacts } from "../app/overlap-chooser-rows";
import { useMapGestureInterruption } from "../hooks/useMapGestureInterruption";
import {
  generateOverlapBadgeSvg,
  getOverlapBadgeKey,
  parseOverlapBadgeKey,
  createSvgImage,
  getOverlapBadgeDimensions,
  mapBadgePixelRatio,
  MAP_BADGE_DISPLAY_SCALE,
} from "./map-overlap-svg";
import { countUniqueImpactsByKind } from "../app/map-alert-selector";
import {
  GeographicSelectionAttention,
  type SelectionAttentionFrame,
} from "../app/geographic-selection-attention";
import {
  announceMapSelectionIntro,
  forgetMapSelectionIntro,
  settleMapSelectionIntro,
} from "../app/selection-intro-sync";
import {
  mapChooserKeepoutRect,
  observeMapChooserKeepouts,
  visibleMapChooserKeepouts,
} from "./map-chooser-keepouts";
import {
  readCommutePreviewInset,
  readMobileImpactInspectorTop,
  readMobilePillBottom,
  readMobileStationSubmenuTop,
} from "../hooks/mobileMapFrame";
import {
  installTransitLayers,
  applyGeographicDynamicState,
  registerTrainMarkerImages,
  updateGeographicDynamicSources,
  updateGeographicLineFilter,
  updateGeographicStationSelection,
  updateGeographicStationHover,
  createGeographicStationHoverAnimator,
  createGeographicImpactHoverFade,
  updateGeographicImpactSelection,
  geographicSelectionWidthExpression,
  GEOGRAPHIC_SELECTION_BAND_WIDTHS,
  GEOGRAPHIC_SELECTION_GLOW_WIDTHS,
  GEOGRAPHIC_SELECTION_GLOW_OPACITY,
  GEOGRAPHIC_IMPACT_LINE_WIDTHS,
  GEOGRAPHIC_IMPACT_STATION_RADII,
  updateGeographicImpactFeatureState,
} from "./geographic-map-operations.ts";
import { getLinkFeatures } from "../app/geographic-catalog";
import { measureDesktopMapInsets } from "../app/desktop-sidebar-state";
import { readMapOccludedInsets } from "./map-camera/useMapFraming";
import { DEFAULT_STATION_LABEL_PLACEMENT, stationLabelPlacements } from "../app/geographic-station-label-placement";

export {
  installTransitLayers,
  applyDynamicDataAndFilters,
  applyGeographicDynamicState,
  updateGeographicDynamicSources,
  updateGeographicLineFilter,
  updateGeographicStationSelection,
  updateGeographicImpactSelection,
} from "./geographic-map-operations.ts";

const GEOGRAPHIC_IMPACT_BADGE_MIN_HIT_DIAMETER_PX = 44;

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
   * A System Map ⇄ Map View switch in progress (NetworkMap): "entering" while
   * this map is prepared out of sight, "leaving" while it stays on screen to be
   * replaced. Either way its toolbar does not place itself, and an entering
   * map's layer deck waits rolled up until it shows.
   */
  viewHandoff?: "entering" | "leaving";
  /**
   * The rider already had this selection on the System Map when they switched to
   * this map (NetworkMap): it is framed without motion, before the map loads
   * where possible, and pulses without the fast flash. Until the selection changes.
   */
  inheritsSelection?: boolean;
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

type GeographicOverlapChooserState = {
  markerId: string;
  targetId: string;
  targetType: "segment" | "station";
  label: string;
  impacts: MapImpact[];
  coordinate: [number, number];
};

/** One shared empty collection, so an absent layer's data keeps its identity across renders. */
const EMPTY_OVERLAY_COLLECTION = { type: "FeatureCollection" as const, features: [] as never[] };

type AlertChooserOverlay = {
  impactBadges: { features: Array<{ properties: { targetType: string; targetId: string; kindCounts?: unknown[] } }> };
  impactedLinks: { features: Array<{ geometry: { coordinates: [number, number][] }; properties: { allCardIds: string[] } }> };
  impactedStations: { features: Array<{ geometry: { coordinates: [number, number] }; properties: { allCardIds?: string[] } }> };
};

/** The open chooser's badge as drawn, in screen pixels. */
function alertBadgeSize(overlay: AlertChooserOverlay, alert: GeographicOverlapChooserState) {
  const badge = overlay.impactBadges.features.find((feature) => (
    feature.properties.targetType === alert.targetType && feature.properties.targetId === alert.targetId
  ));
  const { width, height } = getOverlapBadgeDimensions(badge?.properties.kindCounts?.length ?? 1);
  return { width: width * MAP_BADGE_DISPLAY_SCALE, height: height * MAP_BADGE_DISPLAY_SCALE };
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
  | { kind: "go-bus-vehicle"; key: string; coordinate: [number, number] };

/** Pole numbers the streetcar layer draws; a shared pole shows its streetcar label only. */
const streetcarStopCodeSets = new WeakMap<object, Set<string>>();
function streetcarStopCodeSet(catalog: ReturnType<typeof cachedStreetcarCatalog>): Set<string> {
  if (!catalog) return new Set();
  let codes = streetcarStopCodeSets.get(catalog);
  if (!codes) {
    codes = new Set(catalog.features.flatMap((feature) => (
      feature.properties.featureType === "streetcar-stop" && "stopCode" in feature.properties && feature.properties.stopCode
        ? [feature.properties.stopCode]
        : []
    )));
    streetcarStopCodeSets.set(catalog, codes);
  }
  return codes;
}

/** Pole numbers in a stop file, built once per file. */
const stopCodeSets = new WeakMap<object, Set<string>>();
function stopCodeSetOf(stops: { features: ReadonlyArray<{ properties: { stopCode: string } }> }): Set<string> {
  let codes = stopCodeSets.get(stops);
  if (!codes) {
    codes = new Set(stops.features.map((feature) => feature.properties.stopCode));
    stopCodeSets.set(stops, codes);
  }
  return codes;
}

type SurfaceSelectionFiles = {
  streetcars: ReturnType<typeof cachedStreetcarCatalog>;
  busCorridors: BusCatalog | null;
  busStops: BusStopCatalog | null;
  nightCorridors: NightCatalog | null;
  nightStops: NightStopCatalog | null;
  goCorridors: GoBusCatalog | null;
  goStops: GoBusStopCatalog | null;
};

/**
 * The points a selection covers (its stops and its routes' corridors), or
 * null while a file it needs is still loading.
 */
function surfaceSelectionPoints(
  network: NetworkId,
  selection: SurfaceMapSelection,
  files: SurfaceSelectionFiles,
): Array<[number, number]> | null {
  const points: Array<[number, number]> = [];
  const stopsIn = (features: ReadonlyArray<{ geometry: { coordinates: [number, number] }; properties: { stopCode?: string } }>, codes: readonly string[]) => {
    const wanted = new Set(codes);
    for (const feature of features) if (wanted.has(feature.properties.stopCode ?? "")) points.push(feature.geometry.coordinates);
  };
  if (network === "regional") {
    if (selection.stopCodes.length > 0) {
      if (!files.goStops) return null;
      stopsIn(files.goStops.features, selection.stopCodes);
    }
    const goRoutes = selectedRoutesInLayer(selection, "go-bus");
    if (goRoutes.length > 0) {
      if (!files.goCorridors) return null;
      const branch = selectedBranchRoute(selection);
      points.push(...(branch?.branch
        ? branchCorridors(files.goCorridors.features, branch.route, branch.branch.path).flatMap((feature) => feature.geometry.coordinates)
        : routeCoordinates(files.goCorridors.features, goRoutes)));
    }
    return points;
  }
  const assigned = assignSelectedTtcStops(selection.stopCodes, {
    streetcar: files.streetcars ? streetcarStopCodeSet(files.streetcars) : null,
    bus: files.busStops ? stopCodeSetOf(files.busStops) : null,
    night: files.nightStops ? stopCodeSetOf(files.nightStops) : null,
  });
  if (assigned.needs) return null;
  if (files.streetcars) stopsIn(files.streetcars.features.filter(isStreetcarStopFeature), assigned.streetcar);
  if (files.busStops) stopsIn(files.busStops.features, assigned.bus);
  if (files.nightStops) stopsIn(files.nightStops.features, assigned.night);
  for (const stretch of selection.stretches ?? []) points.push(...stretch.path.map(([lon, lat]): [number, number] => [lon, lat]));
  const layers: Array<[SurfaceSelectionLayer, ReadonlyArray<{ geometry: { coordinates: [number, number][] }; properties: { routes: readonly string[] } }> | undefined]> = [
    ["streetcar", files.streetcars?.features.filter(isStreetcarCorridorFeature)],
    ["bus", files.busCorridors?.features],
    ["night", files.nightCorridors?.features],
  ];
  for (const [layer, corridors] of layers) {
    const routes = selectedRoutesInLayer(selection, layer);
    if (routes.length === 0) continue;
    if (!corridors) return null;
    const branch = selectedBranchRoute(selection);
    points.push(...(branch?.branch && branch.layer === layer
      ? branchCorridors(corridors, branch.route, branch.branch.path).flatMap((feature) => feature.geometry.coordinates)
      : routeCoordinates(corridors, routes)));
  }
  return points;
}

/**
 * Phone padding for a framed route or stops: alert View's rule, with the
 * stop or route sheet in the inspector's place.
 */
function geographicMobileSurfaceSelectionPadding(container: HTMLElement) {
  const height = container.clientHeight;
  const top = Math.max(104, Math.ceil(readMobilePillBottom(container) + 16));
  // A notice's View has no sheet, only the strip in the nav's place, which 96 px clears.
  const sheetOpen = Boolean(container.closest(".linewatch-shell")?.querySelector(".station-detail-panel"));
  const bottom = sheetOpen ? Math.max(96, Math.ceil(height - readMobileStationSubmenuTop(container, height) + 24)) : 96;
  // Never below the minimum visible height: a tall sheet gives way first.
  const available = Math.max(0, height - GEOGRAPHIC_FOCUS_MIN_VISIBLE_PX);
  const scale = top + bottom > available && top + bottom > 0 ? available / (top + bottom) : 1;
  return { top: Math.floor(top * scale), bottom: Math.floor(bottom * scale), left: 72, right: 72 };
}

/** Routes on the streetcar lines under a press, in route order (MapLibre returns array properties as JSON). */
function streetcarRoutesFromFeatures(features: Array<{ properties?: Record<string, unknown> | null }>): string[] {
  const routes = new Set<string>();
  for (const feature of features) {
    const value = feature.properties?.routes;
    const list = typeof value === "string" ? (() => {
      try { return JSON.parse(value) as unknown; } catch { return []; }
    })() : value;
    if (Array.isArray(list)) for (const route of list) if (typeof route === "string") routes.add(route);
  }
  return [...routes].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

const GEOGRAPHIC_MOBILE_SELECTION_MAX_ZOOM = 14.75;

/** Every layer that can draw a surface selection (plan 14, U4). */
const SURFACE_SELECTION_PREFIXES = [
  STREETCAR_SELECTION_TARGET, BUS_SELECTION_TARGET, ...NIGHT_SELECTION_TARGETS, NIGHT_STOP_SELECTION_TARGET, GO_BUS_SELECTION_TARGET,
].map((target) => target.prefix);

/** Layers a press acts on; the cursor shows a pointer over them. */
const GEOGRAPHIC_POINTER_LAYERS = [
  "transit-planned-station-selection",
  "transit-impact-badges",
  "transit-station-impacts",
  "transit-impacts-line",
  "transit-impact-arrows",
  STREETCAR_HIT_LAYER,
  STREETCAR_STOP_LAYER,
  STREETCAR_VEHICLE_LAYER,
  BUS_HIT_LAYER,
  BUS_STOP_LAYER,
  GO_BUS_HIT_LAYER,
  GO_BUS_STOP_LAYER,
  STATION_PLAN_BAY_LAYER,
  ...[STREETCAR_SELECTION_TARGET, BUS_SELECTION_TARGET, NIGHT_STOP_SELECTION_TARGET, GO_BUS_SELECTION_TARGET]
    .flatMap((target) => surfaceSelectionStopLayers(target.prefix)),
];

function geographicMobileSelectionPadding(container: HTMLElement) {
  const topPillBottom = readMobilePillBottom(container);
  const inspectorTop = readMobileImpactInspectorTop(container, container.clientHeight);

  return {
    top: Math.max(104, Math.ceil(topPillBottom + 16)),
    bottom: Math.max(96, Math.ceil(container.clientHeight - inspectorTop + 24)),
    left: 72,
    right: 72,
  };
}

/** Room kept beyond a framed alert for its badges and direction glyphs. */
const GEOGRAPHIC_FOCUS_OVERLAY_MARGIN_PX = 16;
/** A focus frame never shrinks the visible map below this, per axis. */
const GEOGRAPHIC_FOCUS_MIN_VISIBLE_PX = 160;

/**
 * Desktop focus padding: the edges the sidebar, toolbar and legend cover (the
 * System Map's `readMapOccludedInsets`), so a framed alert or station sits in
 * the part of the map left showing. The default camera stays full width.
 */
function geographicDesktopFocusPadding(container: HTMLElement) {
  const { insets } = readMapOccludedInsets(
    container,
    container.clientHeight,
    false,
    measureDesktopMapInsets(container),
    { selection: null, selectedStationId: null },
  );
  const fit = (start: number, end: number, size: number) => {
    const total = start + end;
    const available = Math.max(0, size - GEOGRAPHIC_FOCUS_MIN_VISIBLE_PX);
    const scale = total > available && total > 0 ? available / total : 1;
    return [Math.floor(start * scale), Math.floor(end * scale)] as const;
  };
  // Selecting an alert or station widens the sidebar to its detail width
  // over ~300 ms; frame against the width it is heading to, which the shell
  // sets at once, not the width it has now.
  const sidebar = container.closest(".linewatch-shell")?.querySelector<HTMLElement>(
    ".desktop-sidebar-container:not(.desktop-sidebar-container--collapsed)",
  );
  const sidebarTargetWidth = sidebar && sidebar.getAttribute("aria-hidden") !== "true"
    ? Number.parseFloat(sidebar.style.getPropertyValue("--desktop-sidebar-width"))
    : Number.NaN;
  const sidebarLeft = Number.isFinite(sidebarTargetWidth)
    ? Math.max(0, sidebar!.getBoundingClientRect().left + sidebarTargetWidth
      - container.getBoundingClientRect().left + 24)
    : 0;
  const margin = GEOGRAPHIC_FOCUS_OVERLAY_MARGIN_PX;
  const [left, right] = fit(Math.max(insets.left, sidebarLeft) + margin, insets.right + margin, container.clientWidth);
  const [top, bottom] = fit(insets.top + margin, insets.bottom + margin, container.clientHeight);
  return { top, bottom, left, right };
}

function uniqueMapImpacts(impacts: MapImpact[]): MapImpact[] {
  const seen = new Set<string>();
  return impacts.filter((impact) => {
    const key = `${impact.kind}:${impact.cardId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isWebGL2Supported(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return Boolean(
      window.WebGL2RenderingContext && canvas.getContext("webgl2"),
    );
  } catch {
    return false;
  }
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

/** Height of a selected stop's pill above its position, kept clear when stops are framed. */
const SELECTED_STOP_PILL_ROOM_PX = 24;
/** Street level: stop dots draw from zoom 15; the opened stop shows its number at any zoom. */
const SURFACE_STOP_FOCUS_ZOOM = 16;
/** GO bus stops are framed a little wider: terminals and highway stops, not street poles. */
const GO_BUS_STOP_FOCUS_ZOOM = 15;

/**
 * The camera for a selected station or stop: at least `minZoom`, centred above
 * the phone's submenu sheet, or in the area the desktop sidebar, toolbar and
 * legend leave showing.
 */
function geographicPointCamera(map: MapLibreMap, container: HTMLDivElement | null, minZoom: number) {
  const targetZoom = Math.max(map.getZoom(), minZoom);
  const isMobile = typeof window !== "undefined" && window.innerWidth < 768;
  const padding = isMobile && container ? {
    top: readMobilePillBottom(container),
    bottom: Math.max(0, container.clientHeight - readMobileStationSubmenuTop(container, container.clientHeight)),
    left: 0,
    right: 0,
  } : undefined;
  // Desktop centres the station in the area the sidebar, toolbar and
  // legend leave showing. An offset, unlike padding, does not persist.
  const desktopPadding = !isMobile && container ? geographicDesktopFocusPadding(container) : null;
  const offset: [number, number] | undefined = desktopPadding
    ? [(desktopPadding.left - desktopPadding.right) / 2, (desktopPadding.top - desktopPadding.bottom) / 2]
    : undefined;
  return { targetZoom, padding, offset };
}

/** Whether the camera already has a selected station or stop there. */
function geographicPointFramed(map: MapLibreMap, container: HTMLDivElement | null, coords: [number, number], minZoom: number) {
  const { targetZoom, padding, offset = [0, 0] } = geographicPointCamera(map, container, minZoom);
  const held = map.getPadding();
  const { top = 0, bottom = 0, left = 0, right = 0 } = padding ?? held;
  const { clientWidth, clientHeight } = map.getCanvas();
  return cameraRestsAt(map, {
    coordinate: coords,
    at: { x: (clientWidth + left - right) / 2 + offset[0], y: (clientHeight + top - bottom) / 2 + offset[1] },
    zoom: targetZoom,
  });
}

/** Flies to a selected station or stop, or goes there at once. */
function focusGeographicCamera(
  map: MapLibreMap,
  container: HTMLDivElement | null,
  coords: [number, number],
  minZoom: number,
  reducedMotion: boolean,
) {
  const { targetZoom, padding, offset } = geographicPointCamera(map, container, minZoom);
  if (reducedMotion) {
    map.jumpTo({ center: coords, zoom: targetZoom, padding });
    if (offset) map.panBy([-offset[0], -offset[1]], { animate: false });
  } else {
    map.flyTo({
      center: coords,
      zoom: targetZoom,
      padding,
      ...(offset ? { offset } : {}),
      ...selectionFlightMotion(map, coords, targetZoom),
    });
  }
}

/** Where the camera goes for a selection: a point at least this close, or an area in the space left showing. */
type GeographicFrame =
  | { point: [number, number]; zoom: number }
  | { bounds: [[number, number], [number, number]]; padding: ReturnType<typeof geographicDesktopFocusPadding>; maxZoom: number };

/** Whether the camera already rests on a frame, so nothing needs to move. */
function geographicFrameReached(map: MapLibreMap, container: HTMLDivElement | null, frame: GeographicFrame) {
  return "point" in frame
    ? geographicPointFramed(map, container, frame.point, frame.zoom)
    : selectionBoundsFramed(map, frame.bounds, frame);
}

/** Flies to a frame unless the camera is there, or goes there at once. */
function applyGeographicFrame(map: MapLibreMap, container: HTMLDivElement | null, frame: GeographicFrame, still: boolean) {
  if (!still && geographicFrameReached(map, container, frame)) return;
  if ("point" in frame) focusGeographicCamera(map, container, frame.point, frame.zoom, still);
  else fitSelectionBounds(map, frame.bounds, { padding: frame.padding, maxZoom: frame.maxZoom, reducedMotion: still });
}

function coordinateBounds(coordinates: readonly (readonly number[])[]): [[number, number], [number, number]] | null {
  if (coordinates.length === 0) return null;
  const lngs = coordinates.map(([lng]) => lng);
  const lats = coordinates.map(([, lat]) => lat);
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
}

type ProjectedImpacts = {
  impactedLinks: { features: Parameters<typeof getProjectedSelectionBounds>[1] };
  impactedStations: { features: Parameters<typeof getProjectedSelectionBounds>[2] };
};

/** A selected alert: its lines and stations, and a planned closure's previewed stations. */
function impactSelectionFrame(
  container: HTMLDivElement | null,
  selection: NonNullable<ImpactSelection>,
  { impactedLinks, impactedStations }: ProjectedImpacts,
  plannedClosures: readonly PlannedClosure[],
  catalog: GeographicCatalog | null,
): GeographicFrame | null {
  const plannedStationIds = (selection.kind === "planned-closure"
    ? plannedClosures.find((closure) => closure.id === selection.id)?.previewStationIds
    : undefined) ?? [];
  const bounds = coordinateBounds([
    ...plannedStationIds.flatMap((stationId) => {
      const coordinate = catalog && getStationCoordinates(catalog, stationId);
      return coordinate ? [coordinate] : [];
    }),
    ...(getProjectedSelectionBounds(selection, impactedLinks.features, impactedStations.features) ?? []),
  ]);
  if (!bounds) return null;
  const padding = container && window.innerWidth >= 768
    ? geographicDesktopFocusPadding(container)
    : { top: 90, bottom: 90, left: 60, right: 60 };
  return { bounds, padding, maxZoom: 15 };
}

/** A selected alert on a phone, above its inspector; null on desktop, or with nothing drawn. */
function phoneImpactSelectionFrame(
  container: HTMLDivElement | null,
  selection: NonNullable<ImpactSelection>,
  { impactedLinks, impactedStations }: ProjectedImpacts,
): GeographicFrame | null {
  if (!container || window.innerWidth >= 768) return null;
  const bounds = getProjectedSelectionBounds(selection, impactedLinks.features, impactedStations.features);
  return bounds && {
    bounds, padding: geographicMobileSelectionPadding(container), maxZoom: GEOGRAPHIC_MOBILE_SELECTION_MAX_ZOOM,
  };
}

/**
 * Selected surface stops and routes: one stop at street level, like a station;
 * routes or several stops in the space left showing. "loading" while a file it
 * needs is, null with nothing to frame.
 */
function surfaceSelectionFrame(
  container: HTMLDivElement | null,
  network: NetworkId,
  selection: SurfaceMapSelection,
  files: Parameters<typeof surfaceSelectionPoints>[2],
): GeographicFrame | "loading" | null {
  const target = surfaceSelectionPoints(network, selection, files);
  if (!target) return "loading";
  if (target.length === 0) return null;
  if (selection.routes.length === 0 && target.length === 1) {
    return { point: target[0], zoom: network === "regional" ? GO_BUS_STOP_FOCUS_ZOOM : SURFACE_STOP_FOCUS_ZOOM };
  }
  const bounds = surfaceSelectionBounds(target);
  if (!bounds || !container) return null;
  const isMobile = window.innerWidth < 768;
  const padding = isMobile ? geographicMobileSurfaceSelectionPadding(container) : geographicDesktopFocusPadding(container);
  // A stop's pill stands above its position: keep the top one clear of the chrome.
  if (selection.stopCodes.length > 0) padding.top += SELECTED_STOP_PILL_ROOM_PX;
  const maxZoom = selection.routes.length > 0 ? (isMobile ? GEOGRAPHIC_MOBILE_SELECTION_MAX_ZOOM : 15) : SURFACE_STOP_FOCUS_ZOOM;
  return { bounds, padding, maxZoom };
}

/**
 * A commute preview's route, framed like a selection: clear of the sidebar,
 * toolbar and legend on desktop, the top pill on phones, and the preview chip
 * below. fitSelectionBounds allows for padding the camera still holds from an
 * earlier flight, which would otherwise leave no room and skip the move.
 */
function commutePreviewFrame(
  container: HTMLDivElement | null,
  preview: AccountCommutePathPreview,
  catalog: GeographicCatalog | null,
): GeographicFrame | null {
  // A cross-network commute frames every part, each on its own network's catalog.
  const catalogFor = (networkId: NetworkId) => (catalog?.network === networkId ? catalog : cachedGeographicCatalog(networkId));
  const bounds = coordinateBounds(commutePreviewCoordinates(catalogFor, preview, catalog));
  if (!bounds) return null;
  const base = !container
    ? { top: 110, bottom: 110, left: 80, right: 80 }
    : window.innerWidth < 768
      ? geographicMobileSurfaceSelectionPadding(container)
      : geographicDesktopFocusPadding(container);
  return { bounds, padding: { ...base, bottom: Math.max(base.bottom, readCommutePreviewInset(container)) }, maxZoom: 13 };
}

/**
 * The stop a live bus's card offers (S8): the nearest bus stop on its route
 * within 300 m, or for a replacement bus the nearest stop of the streetcar
 * route it stands in for. Null until the stop file has loaded.
 */
function busVehicleNearestStop(vehicle: BusVehicle): StreetcarStopFeature | BusStopFeature | null {
  const coordinate: [number, number] = [vehicle.longitude, vehicle.latitude];
  if (vehicle.replacement) {
    const streetcars = cachedStreetcarCatalog();
    return streetcars ? nearestStreetcarStop(streetcars, coordinate, [vehicle.route])?.stop ?? null : null;
  }
  const stops = cachedBusStops();
  return stops ? nearestBusStop(stops, coordinate, [vehicle.route])?.stop ?? null : null;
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
  viewHandoff,
  inheritsSelection = false,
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

  // Selection attention animation state & refs
  const selectionAttentionRef = useRef<GeographicSelectionAttention>(new GeographicSelectionAttention());
  const rafIdRef = useRef<number | null>(null);
  const pendingCameraFlightGenRef = useRef<number | null>(null);
  const selectionFlightRef = useRef(createDeferredSelectionFlight());
  // Ends the flash's wait for a flight that turned out not to move the camera.
  const selectionFlightEndRef = useRef<() => void>(() => undefined);
  const startSelectionFlight = useCallback((owner: "surface" | "rail" | "station", map: MapLibreMap, start: () => void) => {
    selectionFlightRef.current.schedule(owner, () => {
      if (mapRef.current !== map) return;
      start();
      if (!map.isMoving()) selectionFlightEndRef.current();
    });
  }, []);
  useEffect(() => {
    const flight = selectionFlightRef.current;
    return () => flight.cancel();
  }, []);
  /**
   * Frames a new selection; true when the camera flies there. An inherited one
   * is framed at once, and one already framed needs no flight, so its flash
   * starts at once, as on the System Map.
   */
  const frameSelection = useCallback((owner: "surface" | "rail" | "station", map: MapLibreMap, frame: GeographicFrame) => {
    const container = containerRef.current;
    if (inheritsSelectionRef.current) {
      applyGeographicFrame(map, container, frame, true);
      return false;
    }
    if (geographicFrameReached(map, container, frame)) {
      selectionFlightRef.current.cancel();
      return false;
    }
    startSelectionFlight(owner, map, () => applyGeographicFrame(map, containerRef.current, frame, reducedMotionRef.current));
    return true;
  }, [startSelectionFlight]);
  const lastSelectionIntroKeyRef = useRef<string | null>(null);
  /** The selection whose flash start the card has been told, so a poll update does not restart its glow. */
  const settledIntroKeyRef = useRef<string | null>(null);

  const stopAttentionLoop = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  const applyAttentionFrame = useCallback((frame: SelectionAttentionFrame) => {
    const map = mapRef.current;
    if (!map || loadStatusRef.current !== "ready") return;

    if (map.getLayer("transit-impacts-selection")) {
      setTransitPaintProperty(map, "transit-impacts-selection", "line-opacity", frame.opacity);
      setTransitPaintProperty(map, "transit-impacts-selection", "line-width",
        geographicSelectionWidthExpression(GEOGRAPHIC_SELECTION_BAND_WIDTHS, frame.widthMultiplier));
    }
    if (map.getLayer("transit-impacts-selection-glow")) {
      setTransitPaintProperty(map, "transit-impacts-selection-glow", "line-opacity",
        GEOGRAPHIC_SELECTION_GLOW_OPACITY * frame.opacity);
      setTransitPaintProperty(map, "transit-impacts-selection-glow", "line-width",
        geographicSelectionWidthExpression(GEOGRAPHIC_SELECTION_GLOW_WIDTHS, frame.widthMultiplier));
    }

    if (map.getLayer("transit-station-impacts-selection")) {
      setTransitPaintProperty(map, "transit-station-impacts-selection", "circle-stroke-opacity", frame.opacity);
      setTransitPaintProperty(map, "transit-station-impacts-selection", "circle-stroke-width", 4 * frame.widthMultiplier);
      setTransitPaintProperty(map, "transit-station-impacts-selection", "circle-radius", [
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
  }, []);

  const startAttentionLoop = useCallback(() => {
    stopAttentionLoop();
    const step = (now: number) => {
      const frame = selectionAttentionRef.current.computeFrame(now);
      applyAttentionFrame(frame);
      if (frame.active) {
        rafIdRef.current = requestAnimationFrame(step);
      } else {
        rafIdRef.current = null;
      }
    };
    rafIdRef.current = requestAnimationFrame(step);
  }, [applyAttentionFrame, stopAttentionLoop]);

  // A selected surface route or stop flashes on its own clock, as a selected
  // alert does: held still during its camera flight, then fast, then breathing.
  const surfaceAttentionRef = useRef<GeographicSelectionAttention>(new GeographicSelectionAttention());
  const surfaceAttentionRafRef = useRef<number | null>(null);
  const surfaceAttentionKeyRef = useRef("");
  const surfaceAttentionGenerationRef = useRef(0);
  const surfaceAttentionFlightRef = useRef<number | null>(null);
  const surfaceAttentionFlightEndRef = useRef<() => void>(() => undefined);
  const stopSurfaceAttentionLoop = useCallback(() => {
    if (surfaceAttentionRafRef.current !== null) {
      cancelAnimationFrame(surfaceAttentionRafRef.current);
      surfaceAttentionRafRef.current = null;
    }
  }, []);
  const runSurfaceAttention = useCallback((frame: SelectionAttentionFrame) => {
    stopSurfaceAttentionLoop();
    const map = mapRef.current;
    if (map && loadStatusRef.current === "ready") applySurfaceSelectionAttentionFrame(map, SURFACE_SELECTION_PREFIXES, frame);
    if (!frame.active) return;
    const step = (now: number) => {
      const next = surfaceAttentionRef.current.computeFrame(now);
      const current = mapRef.current;
      if (current && loadStatusRef.current === "ready") applySurfaceSelectionAttentionFrame(current, SURFACE_SELECTION_PREFIXES, next);
      surfaceAttentionRafRef.current = next.active ? requestAnimationFrame(step) : null;
    };
    surfaceAttentionRafRef.current = requestAnimationFrame(step);
  }, [stopSurfaceAttentionLoop]);
  useLayoutEffect(() => {
    surfaceAttentionFlightEndRef.current = () => {
      const flight = surfaceAttentionFlightRef.current;
      if (flight === null) return;
      surfaceAttentionFlightRef.current = null;
      runSurfaceAttention(surfaceAttentionRef.current.onCameraFlightEnd(flight));
    };
  }, [runSurfaceAttention]);
  useEffect(() => stopSurfaceAttentionLoop, [stopSurfaceAttentionLoop]);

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
  // Live streetcar positions (S4): the latest read, and the clock their ages are read against.
  const [streetcarPositions, setStreetcarPositions] = useState<StreetcarPositionsRead | null>(null);
  const [streetcarPositionsNow, setStreetcarPositionsNow] = useState(() => Date.now());
  const streetcarPositionsRef = useRef(streetcarPositions);
  useLayoutEffect(() => {
    streetcarPositionsRef.current = streetcarPositions;
  }, [streetcarPositions]);
  // Live bus positions (S8): the latest read of the area around the view, and its clock.
  const [busPositions, setBusPositions] = useState<BusPositionsRead | null>(null);
  const [busPositionsNow, setBusPositionsNow] = useState(() => Date.now());
  const busPositionsRef = useRef(busPositions);
  useLayoutEffect(() => {
    busPositionsRef.current = busPositions;
  }, [busPositions]);
  // Live GO bus positions (S9): the latest read of the area around the view, and its clock.
  const [goBusPositions, setGoBusPositions] = useState<GoBusPositionsRead | null>(null);
  const [goBusPositionsNow, setGoBusPositionsNow] = useState(() => Date.now());
  const goBusPositionsRef = useRef(goBusPositions);
  useLayoutEffect(() => {
    goBusPositionsRef.current = goBusPositions;
  }, [goBusPositions]);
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
  const [overlapChooserFollower] = useState(() => new MapChooserFollower());
  const overlapChooserLayoutRef = useRef(overlapChooserLayout);
  useLayoutEffect(() => {
    overlapChooserLayoutRef.current = overlapChooserLayout;
  }, [overlapChooserLayout]);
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
  useEffect(() => subscribePanelImpactHover(setPanelHoveredImpact), []);
  // Unmounting lets go of this map's hover on the side panel's cards.
  useEffect(() => () => setMapImpactHover("geographic", null), []);
  const [styleRevision, setStyleRevision] = useState(0);

  // Style and generation lifecycle guards
  const appliedStyleUrlRef = useRef<string | null>(null);
  const isStyleLoadingRef = useRef<boolean>(false);
  const initGenerationRef = useRef<number>(0);

  const activeFilteredLine = filteredLineId ?? null;
  const isDraggingRef = useRef(false);
  const hoveredStationIdRef = useRef<string | null>(null);
  const hoveredStationNameDrawnRef = useRef(true);
  const stationHoverAnimatorRef = useRef<ReturnType<typeof createGeographicStationHoverAnimator> | null>(null);
  const impactHoverFadeRef = useRef<ReturnType<typeof createGeographicImpactHoverFade> | null>(null);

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
        selectedTrainId: selection?.id,
      },
    )
    : EMPTY_OVERLAY_COLLECTION), [catalog, estimatedTrainMarkers, estimatedTrainsEnabled, isOnline, selection?.id]);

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
  }, [otherPartNetworks, partCatalogs]);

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
  const callbacksRef = useRef({
    onReady,
    onSelectStationId,
    onSelectSurfaceStop,
    onSelectImpact,
    onFilterLineId,
    persistCamera,
  });
  const attentionHandlersRef = useRef({
    applyAttentionFrame,
    startAttentionLoop,
    stopAttentionLoop,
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
    callbacksRef.current = {
      onReady,
      onSelectStationId,
      onSelectSurfaceStop,
      onSelectImpact,
      onFilterLineId,
      persistCamera,
    };
    attentionHandlersRef.current = {
      applyAttentionFrame,
      startAttentionLoop,
      stopAttentionLoop,
    };
  }, [loadStatus, overlayData, selectedStationId, selection, commutePathPreview, resolvedPlannedClosures, activeFilteredLine, highContrast, isDark, onReady, onSelectStationId, onSelectSurfaceStop, onSelectImpact, onFilterLineId, persistCamera, applyAttentionFrame, startAttentionLoop, stopAttentionLoop]);

  useLayoutEffect(() => {
    selectionFlightEndRef.current = () => {
      if (pendingCameraFlightGenRef.current !== null) {
        const flightGen = pendingCameraFlightGenRef.current;
        pendingCameraFlightGenRef.current = null;
        const landedAt = performance.now();
        const frame = selectionAttentionRef.current.onCameraFlightEnd(flightGen, landedAt);
        attentionHandlersRef.current.applyAttentionFrame(frame);
        // The card's glow starts with the flash, the moment the camera lands.
        const landed = selectionRef.current;
        if (landed) settleMapSelectionIntro(landed, frame.state === "intro" ? landedAt : null);
        if (frame.active) {
          attentionHandlersRef.current.startAttentionLoop();
        }
      }
      surfaceAttentionFlightEndRef.current();
    };
  }, []);

  const activateImpactTarget = useCallback(
    (
      targetType: "segment" | "station",
      targetId: string,
      coordinate: [number, number],
      { badge: fromBadge = false }: { badge?: boolean } = {},
    ) => {
      const data = overlayDataRef.current;
      // A badge lists every alert it counts, which a badge joining touching
      // overlaps gathers from several stretches; a stretch or station lists its own.
      const group = fromBadge ? null : getProjectedImpactGroup(
        targetType,
        targetId,
        data.impactedLinks.features,
        data.impactedStations.features,
      );
      if (!group) {
        const badge = data.impactBadges.features.find(
          (f) => f.properties.targetType === targetType && f.properties.targetId === targetId,
        );
        if (badge) {
          const raw = badge.properties.rawImpacts ?? [];
          if (raw.length <= 1 && raw[0]) {
            callbacksRef.current.onSelectImpact?.({ kind: raw[0].kind, id: raw[0].cardId });
          } else if (raw.length > 1) {
            setHoveredOverlapImpact(null);
            setOverlapChooser({
              markerId: `geographic-${targetType}-${targetId}`,
              targetId,
              targetType,
              label: badge.properties.label ?? "Alerts",
              impacts: raw.map((r) => ({
                kind: r.kind,
                cardId: r.cardId,
                travelDirection: r.travelDirection ?? "bidirectional",
                sourceAlertIds: r.sourceAlertIds ?? [r.cardId],
              })),
              coordinate,
            });
          }
        }
        return;
      }
      const impacts = uniqueMapImpacts(group.impacts);
      if (impacts.length <= 1) {
        const impact = impacts[0];
        if (impact) {
          callbacksRef.current.onSelectImpact?.({ kind: impact.kind, id: impact.cardId });
        }
        return;
      }
      setHoveredOverlapImpact(null);
      setOverlapChooser({
        markerId: `geographic-${targetType}-${targetId}`,
        targetId,
        targetType,
        label: group.label,
        impacts,
        coordinate,
      });
    },
    [],
  );

  const attachMapListeners = useCallback((map: MapLibreMap) => {
    // A badge hidden behind its open chooser takes no press, so the alert under it does.
    const impactBadgeAtPoint = (point: ReturnType<MapLibreMap["project"]>) => {
      const exactBadge = map.getLayer("transit-impact-badges")
        ? map.queryRenderedFeatures(point, { layers: ["transit-impact-badges"] })
          .find((feature) => !feature.properties?.chooserOpen)
        : undefined;
      if (exactBadge?.properties?.targetType && exactBadge.properties.targetId) return exactBadge;

      const hitRadius = GEOGRAPHIC_IMPACT_BADGE_MIN_HIT_DIAMETER_PX / 2;
      return overlayDataRef.current.impactBadges.features
        .filter((feature) => (feature.properties.kindCounts?.length ?? 0) === 1 && !feature.properties.chooserOpen)
        .map((feature) => ({
          feature,
          distance: map.project(feature.geometry.coordinates).dist(point),
        }))
        .filter(({ distance }) => distance <= hitRadius)
        .sort((a, b) => a.distance - b.distance)[0]?.feature;
    };

    // The station a press at `point` selects: its marker (a little enlarged)
    // or its name. As on the System Map, an overlap badge or a station alert
    // ring under the point takes the press instead, and a station drawn over
    // a line alert takes it from the line.
    const stationAtPoint = (point: ReturnType<MapLibreMap["project"]>): string | null => {
      if (impactBadgeAtPoint(point)) return null;
      if (map.getLayer("transit-station-impacts")
        && map.queryRenderedFeatures(point, { layers: ["transit-station-impacts"] }).length > 0) return null;
      if (map.getLayer("transit-planned-station-selection")
        && map.queryRenderedFeatures(point, { layers: ["transit-planned-station-selection"] }).length > 0) return null;
      const layers = ["transit-stations-hit", "transit-station-labels", "transit-station-labels-hover"]
        .filter((layerId) => map.getLayer(layerId));
      if (layers.length === 0) return null;
      const stationId = map.queryRenderedFeatures(point, { layers })[0]?.properties?.stationId;
      return typeof stationId === "string" && stationId ? stationId : null;
    };

    // Whether the station's own name is drawn (not lost to a collision).
    const stationNameDrawn = (stationId: string) => {
      const coordinates = catalogRef.current && getStationCoordinates(catalogRef.current, stationId);
      const labelLayers = ["transit-station-labels", "transit-commute-endpoint-labels"].filter((id) => map.getLayer(id));
      if (!coordinates || labelLayers.length === 0) return false;
      const point = map.project(coordinates);
      return map.queryRenderedFeatures(
        [[point.x - 160, point.y - 80], [point.x + 160, point.y + 80]],
        { layers: labelLayers },
      ).some((feature) => feature.properties?.stationId === stationId);
    };

    // Hover eases in and out like the System Map's; reduced motion jumps.
    const hoverReducedMotion = () => reducedMotionRef.current
      || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    stationHoverAnimatorRef.current?.dispose();
    const stationHoverAnimator = createGeographicStationHoverAnimator(map, { reducedMotion: hoverReducedMotion });
    stationHoverAnimatorRef.current = stationHoverAnimator;
    impactHoverFadeRef.current?.dispose();
    const impactHoverFade = createGeographicImpactHoverFade(map, { reducedMotion: hoverReducedMotion });
    impactHoverFadeRef.current = impactHoverFade;

    const setHoveredStation = (stationId: string | null) => {
      if (hoveredStationIdRef.current === stationId) return;
      hoveredStationIdRef.current = stationId;
      stationHoverAnimator.setHovered(stationId);
      hoveredStationNameDrawnRef.current = stationId ? stationNameDrawn(stationId) : true;
      updateGeographicStationHover(map, stationId, selectedStationIdRef.current ?? null, {
        nameDrawn: hoveredStationNameDrawnRef.current,
      });
      const container = containerRef.current;
      if (container) {
        if (stationId) container.dataset.hoveredStation = stationId;
        else delete container.dataset.hoveredStation;
      }
    };

    // Station hover: the same ring and lifted name as the System Map, so a
    // pointer shows which station a press selects. Touch has no hover.
    // Taps send compatibility mouse events; only a hovering pointer shows
    // hover (the System Map's `(hover: hover) and (pointer: fine)`).
    const pointerHovers = typeof window.matchMedia === "function"
      ? window.matchMedia("(hover: hover) and (pointer: fine)")
      : null;
    map.on("mousemove", (e) => {
      if (isDraggingRef.current || (pointerHovers && !pointerHovers.matches)) return;
      const stationId = stationAtPoint(e.point);
      setHoveredStation(stationId);
      if (stationId) {
        setHoveredMapTarget((current) => (current?.type === "segment" ? null : current));
      }
      map.getCanvas().style.cursor = stationId || map.queryRenderedFeatures(e.point, {
        layers: GEOGRAPHIC_POINTER_LAYERS.filter((layerId) => map.getLayer(layerId)),
      }).length > 0 || impactBadgeAtPoint(e.point) ? "pointer" : "";
    });
    map.getCanvasContainer().addEventListener("mouseleave", () => setHoveredStation(null));
    map.on("style.load", () => {
      hoveredStationIdRef.current = null;
      stationHoverAnimator.reset();
      impactHoverFade.reset();
      const container = containerRef.current;
      if (container) delete container.dataset.hoveredStation;
    });

    // Hover on Disruption Badges
    map.on("mousemove", "transit-impact-badges", (e) => {
      // The badge behind an open chooser is hidden and takes no hover.
      const props = e.features?.find((feature) => !feature.properties?.chooserOpen)?.properties;
      if (!props) {
        setHoveredBadge(null);
        return;
      }
      if ((props?.targetType === "segment" || props?.targetType === "station") && props.targetId) {
        setHoveredMapTarget((current) => current?.type === props.targetType && current?.id === props.targetId
          ? current
          : { type: props.targetType, id: props.targetId });
        // Mouse only: a tap's emulated mousemove would leave the outline stuck on.
        if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
          setHoveredBadge(`${props.targetType}:${props.targetId}`);
        }
      }
      if (props?.rawImpacts) {
        try {
          const raw = typeof props.rawImpacts === "string" ? JSON.parse(props.rawImpacts) : props.rawImpacts;
          if (Array.isArray(raw) && raw.length > 0) {
            setHoveredOverlapImpact({
              kind: raw[0].kind,
              cardId: raw[0].cardId,
              travelDirection: raw[0].travelDirection ?? "bidirectional",
              sourceAlertIds: raw[0].sourceAlertIds ?? [raw[0].cardId],
            });
            return;
          }
        } catch {}
      }
      if (props?.impactKind && props?.cardId) {
        setHoveredOverlapImpact({
          kind: props.impactKind,
          cardId: props.cardId,
          travelDirection: props.travelDirection ?? "bidirectional",
          sourceAlertIds: props.allCardIds ?? [props.cardId],
        });
      }
    });
    map.on("mouseleave", "transit-impact-badges", () => {
      setHoveredOverlapImpact(null);
      setHoveredMapTarget(null);
      setHoveredBadge(null);
    });

    for (const [layerId, type, property] of [
      ["transit-impacts-line", "segment", "segmentId"],
      ["transit-station-impacts", "station", "stationId"],
    ] as const) {
      map.on("mousemove", layerId, (event) => {
        const id = event.features?.[0]?.properties?.[property];
        if (!id) return;
        if (type === "segment" && stationAtPoint(event.point)) return;
        setHoveredMapTarget((current) => current?.type === type && current.id === id
          ? current
          : { type, id });
      });
      map.on("mouseleave", layerId, () => setHoveredMapTarget(null));
    }

    // Bus route badges (S5, S6) and station plan bay badges (S7) are drawn
    // when the map first needs them, only for those in view. MapLibre 6 asks
    // the resolver before drawing; a styleimagemissing listener cannot supply
    // the image for the request that fired it.
    map.setMissingStyleImageResolver((id) => {
      if (addMissingBusBadgeImage(map, id) || addMissingGoBusBadgeImage(map, id) || addMissingNightBadgeImage(map, id)) return;
      addMissingStationBayImage(map, id);
    });
    // Dynamic style image fallback for overlap badges.
    map.on("styleimagemissing", (e) => {
      const id = e.id;
      if (!id || !id.startsWith("overlap-badge:")) return;
      const badgeInfo = parseOverlapBadgeKey(id);
      if (!badgeInfo) return;
      const pixelRatio = mapBadgePixelRatio();
      const svg = generateOverlapBadgeSvg(badgeInfo, pixelRatio);
      createSvgImage(svg)
        .then((img) => {
          if (map && map.hasImage && !map.hasImage(id)) {
            map.addImage(id, img, { pixelRatio });
          }
        })
        .catch(() => {});
    });

    // Click on Station Impacts
    map.on("click", "transit-station-impacts", (e) => {
      if (impactBadgeAtPoint(e.point)) return;
      if (!e.features || e.features.length === 0) return;
      const props = e.features[0].properties;
      if (props?.stationId) {
        activateImpactTarget("station", props.stationId, e.lngLat.toArray());
      }
    });

    // Click on Impacted Segments
    map.on("click", "transit-impacts-line", (e) => {
      if (impactBadgeAtPoint(e.point) || stationAtPoint(e.point)) return;
      if (!e.features || e.features.length === 0) return;
      const props = e.features[0].properties;
      if (props?.segmentId) {
        activateImpactTarget("segment", props.segmentId, e.lngLat.toArray());
      }
    });

    // Click on Impact Direction Arrows
    map.on("click", "transit-impact-arrows", (e) => {
      if (impactBadgeAtPoint(e.point) || stationAtPoint(e.point)) return;
      if (!e.features || e.features.length === 0) return;
      const props = e.features[0].properties;
      if (props && callbacksRef.current.onSelectImpact) {
        callbacksRef.current.onSelectImpact({
          kind: props.impactKind,
          id: props.impactCardId,
        });
      }
    });

    // Station presses (marker or name) are resolved in the map click
    // handler below, through stationAtPoint, so one press selects one thing.

    map.on("click", "transit-planned-station-selection", () => {
      if (selectionRef.current?.kind === "planned-closure") {
        callbacksRef.current.onSelectImpact?.(selectionRef.current);
      }
    });

    // Badge clicks use exact rendered-symbol hits first. Single-circle badges
    // also receive a 44px minimum target so their interaction area does not
    // shrink below the visible marker at low zoom or high pixel density.
    map.on("click", (e) => {
      setStreetcarCard(null);
      const badge = impactBadgeAtPoint(e.point);
      if (badge) {
        activateImpactTarget(
          badge.properties.targetType,
          badge.properties.targetId,
          (badge.geometry as GeoJSON.Point).coordinates as [number, number],
          { badge: true },
        );
        return;
      }

      const stationId = stationAtPoint(e.point);
      if (stationId) {
        callbacksRef.current.onSelectStationId?.(stationId);
        return;
      }

      // A live streetcar (S4), drawn over stop pills, opens its card: route, report age, next stop.
      const vehicleKey = streetcarVehicleKeyAtPoint(map, e.point);
      if (vehicleKey) {
        setOverlapChooser(null);
        setHoveredOverlapImpact(null);
        const vehicle = findStreetcarVehicle(streetcarPositionsRef.current, vehicleKey);
        setStreetcarCard({
          kind: "vehicle",
          key: vehicleKey,
          coordinate: vehicle ? [vehicle.longitude, vehicle.latitude] : e.lngLat.toArray() as [number, number],
        });
        return;
      }

      // A live bus (S8), drawn under live cars and over stop labels, opens its card.
      const busKey = busVehicleKeyAtPoint(map, e.point);
      if (busKey) {
        setOverlapChooser(null);
        setHoveredOverlapImpact(null);
        const bus = findBusVehicle(busPositionsRef.current, busKey);
        setStreetcarCard({
          kind: "bus-vehicle",
          key: busKey,
          coordinate: bus ? [bus.longitude, bus.latitude] : e.lngLat.toArray() as [number, number],
        });
        return;
      }

      // A live GO bus (S9), on GO/UP, drawn under the train markers, opens its card.
      const goBusKey = goBusVehicleKeyAtPoint(map, e.point);
      if (goBusKey) {
        setOverlapChooser(null);
        setHoveredOverlapImpact(null);
        const bus = findGoBusVehicle(goBusPositionsRef.current, goBusKey);
        setStreetcarCard({
          kind: "go-bus-vehicle",
          key: goBusKey,
          coordinate: bus ? [bus.longitude, bus.latitude] : e.lngLat.toArray() as [number, number],
        });
        return;
      }

      // A stop-number pill opens that stop's departures (streetcar stops are drawn
      // over bus stops); a station plan's bus bay badge (S7) is drawn over both.
      const stopCode = stationBayStopCodeAtPoint(map, e.point)
        ?? streetcarStopCodeAtPoint(map, e.point) ?? busStopCodeAtPoint(map, e.point)
        ?? surfaceSelectionStopCodeAtPoint(map, e.point, NIGHT_STOP_SELECTION_TARGET.prefix)
        ?? goBusStopCodeAtPoint(map, e.point);
      if (stopCode && callbacksRef.current.onSelectSurfaceStop) {
        setOverlapChooser(null);
        setHoveredOverlapImpact(null);
        callbacksRef.current.onSelectSurfaceStop(stopCode);
        return;
      }

      // A streetcar line under the press shows its routes, unless an alert
      // drawn there takes the press (its own click handler acts on it).
      const alertLayers = [
        "transit-station-impacts",
        "transit-impacts-line",
        "transit-impact-arrows",
        "transit-planned-station-selection",
      ].filter((layerId) => map.getLayer(layerId));
      const onAlert = alertLayers.length > 0
        && map.queryRenderedFeatures(e.point, { layers: alertLayers }).length > 0;
      const streetcarLayers = [STREETCAR_HIT_LAYER, STREETCAR_BADGE_LAYER].filter((layerId) => map.getLayer(layerId));
      if (!onAlert && streetcarLayers.length > 0) {
        const routes = streetcarRoutesFromFeatures(map.queryRenderedFeatures(
          [[e.point.x - 3, e.point.y - 3], [e.point.x + 3, e.point.y + 3]],
          { layers: streetcarLayers },
        ));
        if (routes.length > 0) {
          setOverlapChooser(null);
          setHoveredOverlapImpact(null);
          const coordinate = e.lngLat.toArray() as [number, number];
          const streetcars = cachedStreetcarCatalog();
          const nearestStop = streetcars && callbacksRef.current.onSelectSurfaceStop
            ? nearestStreetcarStop(streetcars, coordinate, routes)?.stop ?? null
            : null;
          setStreetcarCard({ kind: "routes", mode: "streetcar", routes, coordinate, nearestStop });
          return;
        }
      }

      // A bus line (S5), drawn under the streetcars, shows its routes the same way.
      const busLayers = [BUS_HIT_LAYER, BUS_BADGE_LAYER].filter((layerId) => map.getLayer(layerId));
      if (!onAlert && busLayers.length > 0) {
        const routes = streetcarRoutesFromFeatures(map.queryRenderedFeatures(
          [[e.point.x - 3, e.point.y - 3], [e.point.x + 3, e.point.y + 3]],
          { layers: busLayers },
        ));
        if (routes.length > 0) {
          setOverlapChooser(null);
          setHoveredOverlapImpact(null);
          const coordinate = e.lngLat.toArray() as [number, number];
          const busStops = cachedBusStops();
          const nearestStop = busStops && callbacksRef.current.onSelectSurfaceStop
            ? nearestBusStop(busStops, coordinate, routes)?.stop ?? null
            : null;
          setStreetcarCard({ kind: "routes", mode: "bus", routes, coordinate, nearestStop });
          return;
        }
      }

      // A night line (S10), drawn under the daytime lines, shows its night routes.
      const nightLayers = NIGHT_PRESS_LAYERS.filter((layerId) => map.getLayer(layerId));
      if (!onAlert && nightLayers.length > 0) {
        const routes = streetcarRoutesFromFeatures(map.queryRenderedFeatures(
          [[e.point.x - 3, e.point.y - 3], [e.point.x + 3, e.point.y + 3]],
          { layers: nightLayers },
        ));
        if (routes.length > 0) {
          setOverlapChooser(null);
          setHoveredOverlapImpact(null);
          setStreetcarCard({ kind: "routes", mode: "night", routes, coordinate: e.lngLat.toArray() as [number, number], nearestStop: null });
          return;
        }
      }

      // A GO bus line (S6), drawn under the GO/UP rail lines, shows its routes the same way.
      const goBusLayers = [GO_BUS_HIT_LAYER, GO_BUS_BADGE_LAYER].filter((layerId) => map.getLayer(layerId));
      if (!onAlert && goBusLayers.length > 0) {
        const routes = streetcarRoutesFromFeatures(map.queryRenderedFeatures(
          [[e.point.x - 3, e.point.y - 3], [e.point.x + 3, e.point.y + 3]],
          { layers: goBusLayers },
        ));
        if (routes.length > 0) {
          setOverlapChooser(null);
          setHoveredOverlapImpact(null);
          const coordinate = e.lngLat.toArray() as [number, number];
          const goStops = cachedGoBusStops();
          const nearestStop = goStops && callbacksRef.current.onSelectSurfaceStop
            ? nearestGoBusStop(goStops, coordinate, routes)?.stop ?? null
            : null;
          setStreetcarCard({ kind: "routes", mode: "go-bus", routes, coordinate, nearestStop });
          return;
        }
      }

      // Empty map background clicks clear selection and filters.
      const interactiveLayers = [
        "transit-station-impacts",
        "transit-impacts-line",
        "transit-impact-arrows",
        "transit-stations-outer",
        "transit-stations-hit",
        "transit-station-labels",
        "transit-planned-station-selection",
      ].filter((l) => map.getLayer(l));

      const features = map.queryRenderedFeatures(e.point, { layers: interactiveLayers });
      if (features.length === 0) {
        callbacksRef.current.onSelectSurfaceStop?.(null);
        callbacksRef.current.onSelectStationId?.(null);
        callbacksRef.current.onSelectImpact?.(null as unknown as ImpactSelection);
      }
    });

    // The pointer cursor is set by the map mousemove handler above.

    map.on("dragstart", () => {
      cameraAdjustedByUserRef.current = true;
      isDraggingRef.current = true;
      setHoveredMapTarget(null);
      setHoveredStation(null);
    });

    map.on("dragend", () => {
      window.setTimeout(() => {
        isDraggingRef.current = false;
      }, 80);
    });

    // The selection flash keeps its cadence through user pans and zooms.
    map.on("zoomstart", (e) => {
      if (e.originalEvent) cameraAdjustedByUserRef.current = true;
    });

    map.on("zoom", () => {
      if (sliderRef.current) {
        sliderRef.current.value = String(map.getZoom());
      }
    });

    map.on("moveend", () => {
      recordGeographicMapLifecycle("moveend");
      if (sliderRef.current) {
        sliderRef.current.value = String(map.getZoom());
      }
      setCurrentZoom(map.getZoom());
      callbacksRef.current.persistCamera();

      // The previous flight stopping, not the one still waiting to start.
      if (!selectionFlightRef.current.pending) selectionFlightEndRef.current();
    });
  }, [activateImpactTarget]);

  // Main Map lifecycle: owns creation, initial catalog acquisition, listeners, and cleanup.
  // Network switches update transit layers without recreating the base map or camera.
  useEffect(() => {
    const network = networkRef.current;
    let cancelled = false;
    let timeoutId: number | null = null;
    let stopPrefetch: (() => void) | null = null;
    const currentGeneration = ++initGenerationRef.current;

    // Bounded loading timeout (12s engineering default)
    timeoutId = window.setTimeout(() => {
      if (!cancelled && currentGeneration === initGenerationRef.current) {
        setLoadStatus("error");
        recordGeographicMapLifecycle("error", "timeout");
        setErrorMessage("Map loading timed out (12 seconds). Check your internet connection.");
      }
    }, GEOGRAPHIC_LOAD_TIMEOUT_MS);

    async function init() {
      try {
        if (!containerRef.current) return;
        setLoadStatus("loading");
        recordGeographicMapLifecycle("loading", "init");

        // MapLibre 6 requires WebGL2; keep the diagram fallback available.
        if (!isWebGL2Supported()) {
          if (!cancelled && currentGeneration === initGenerationRef.current) {
            setLoadStatus("error");
            recordGeographicMapLifecycle("error", "webgl-unsupported");
            setErrorMessage("WebGL2 is not available on this device or browser. Use Diagram to view the network.");
          }
          return;
        }

        const loadedCatalog = await loadGeographicCatalog(network);
        if (cancelled || currentGeneration !== initGenerationRef.current) return;
        catalogRef.current = loadedCatalog;
        setCatalog(loadedCatalog);

        // Restore saved camera or fallback to network bounds
        const mobile = window.matchMedia("(max-width: 767px)").matches;
        const savedCamera = mobile
          ? readGeographicMapViewport(window.localStorage, network)
          : null;

        const initialCenter = savedCamera
          ? ([savedCamera.lng, savedCamera.lat] as [number, number])
          : getGeographicCenter(network);
        const initialZoom = savedCamera ? savedCamera.zoom : getGeographicDefaultZoom(network);
        setCurrentZoom(initialZoom);

        const initialStyleUrl = isDarkRef.current ? OPENFREEMAP_STYLES.dark : OPENFREEMAP_STYLES.light;
        appliedStyleUrlRef.current = initialStyleUrl;

        // Next.js does not emit MapLibre's worker and its shared module together.
        // predev/prebuild copies the installed pair to this versioned path.
        setWorkerUrl(`/assets/maplibre/${getVersion()}/maplibre-gl-worker.mjs`);
        recordGeographicMapLifecycle("constructor", `network:${network}`);
        const map = new MapLibreMap({
          container: containerRef.current,
          style: initialStyleUrl,
          center: initialCenter,
          zoom: initialZoom,
          minZoom: GEOGRAPHIC_MIN_ZOOM,
          maxZoom: GEOGRAPHIC_MAX_ZOOM,
          pitch: 0,
          maxPitch: 0,
          dragRotate: false,
          touchPitch: false,
          attributionControl: false,
        });

        // Disable pitch and rotation interactions
        map.touchZoomRotate.disableRotation();
        mapRef.current = map;
        setCreatedMaps((current) => current + 1);
        // Dev-only handle for scripted checks (never return the map itself from page.evaluate).
        if (process.env.NODE_ENV !== "production") window.__geographicMapDebug = { map };
        attributionRef.current = new AttributionControl({ compact: false, customAttribution: getGeographicAttribution(network) });
        map.addControl(attributionRef.current, "bottom-right");
        if (networkFadeRef) networkFadeRef.current = createGeographicMapFade(map);
        stopPrefetch = installTilePrefetch(map, () => openMapTilesPrefetchSources(map));

        map.on("load", () => {
          if (cancelled || currentGeneration !== initGenerationRef.current) return;
          if (timeoutId !== null) window.clearTimeout(timeoutId);

          installTransitLayers(
            map,
            loadedCatalog!,
            network,
            isDarkRef.current,
            highContrastRef.current,
            { streetcarRoutes: streetcarRoutesShownRef.current },
          );
          applyGeographicDynamicState(map, {
            overlayData: overlayDataRef.current,
            activeFilteredLine: activeFilteredLineRef.current,
            selectedStationId: selectedStationIdRef.current ?? null,
            selection: selectionRef.current ?? null,
            plannedClosures: resolvedPlannedClosuresRef.current,
          });

          appliedCatalogRef.current = loadedCatalog;
          attachMapListeners(map);

          setLoadStatus("ready");
          recordGeographicMapLifecycle("ready", "map loaded");
          if (networkRef.current === network) callbacksRef.current.onReady?.();
        });

        map.on("error", (e) => {
          // Normal tile errors during usable state must not trigger a full error overlay or return to loading
          if (loadStatusRef.current !== "ready") {
            if (e.error?.message?.includes("style") || e.error?.message?.includes("Failed to fetch")) {
              if (!cancelled && currentGeneration === initGenerationRef.current) {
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
            setLoadStatus("error");
            recordGeographicMapLifecycle("error", "webglcontextlost");
            setErrorMessage("WebGL graphics context was lost. Please retry or use Diagram.");
          }
        });
      } catch (err: unknown) {
        if (!cancelled && currentGeneration === initGenerationRef.current) {
          setLoadStatus("error");
          recordGeographicMapLifecycle("error", err instanceof Error ? err.message : "init error");
          setErrorMessage(err instanceof Error ? err.message : "Failed to load map.");
        }
      }
    }

    void init();

    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      stopPrefetch?.();
      if (mapRef.current) {
        recordGeographicMapLifecycle("removal", "cleanup");
        stationHoverAnimatorRef.current?.dispose();
        stationHoverAnimatorRef.current = null;
        impactHoverFadeRef.current?.dispose();
        impactHoverFadeRef.current = null;
        mapRef.current.remove();
        mapRef.current = null;
        appliedStyleUrlRef.current = null;
        appliedCatalogRef.current = null;
        attributionRef.current = null;
        if (networkFadeRef) networkFadeRef.current = null;
      }
    };
  }, [retryCount, attachMapListeners, networkFadeRef]);

  // Catalog fetching is independent of the WebGL instance's lifetime.
  useEffect(() => {
    if (catalog) return;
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
  }, [catalog, network]);

  // Install only destination transit layers; base style, canvas, and camera survive.
  useLayoutEffect(() => {
    const map = mapRef.current;
    if (!map || loadStatus !== "ready" || isStyleLoadingRef.current || !catalog || appliedCatalogRef.current === catalog) return;
    stopAttentionLoop();
    selectionAttentionRef.current = new GeographicSelectionAttention();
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
  }, [catalog, network, loadStatus, styleRevision, stopAttentionLoop]);

  // Update dynamic overlay sources in-place whenever live data or commute changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadStatus !== "ready" || isStyleLoadingRef.current) return;
    updateGeographicDynamicSources(map, overlayData);
  }, [overlayData, loadStatus]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadStatus !== "ready" || isStyleLoadingRef.current) return;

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
    impactHoverFadeRef.current?.setHovered({ segmentIds, stationIds });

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
  }, [hoveredBadge, hoveredMapTarget, hoveredOverlapImpact, loadStatus, overlapChooser, overlapChooserFilter, overlayData, panelHoveredImpact, selection, styleRevision]);

  // React to line/corridor filtering changes via paint properties
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadStatus !== "ready") return;
    updateGeographicLineFilter(map, activeFilteredLine);
  }, [activeFilteredLine, loadStatus]);

  // Streetcars load only for the TTC network, after the map is usable. Later
  // installs (theme or network changes) read the cached catalog themselves.
  const [streetcarCatalog, setStreetcarCatalog] = useState(cachedStreetcarCatalog);
  useEffect(() => {
    if (loadStatus !== "ready" || network !== "ttc") return;
    let cancelled = false;
    loadStreetcarCatalog().then((loaded) => {
      if (cancelled) return;
      setStreetcarCatalog(loaded);
      const map = mapRef.current;
      if (!map || isStyleLoadingRef.current || appliedCatalogRef.current?.network !== "ttc" || hasStreetcarLayers(map)) return;
      if (!streetcarRoutesShownRef.current) return;
      installStreetcarLayers(map, loaded, { dark: isDarkRef.current, activeFilteredLine: activeFilteredLineRef.current });
      installTransitOpacity(map);
    }, () => {
      // Streetcars are an optional layer; the subway map stays usable without them.
    });
    return () => { cancelled = true; };
  }, [loadStatus, network, styleRevision]);

  // TTC buses (S5): while the toggle is on, on the TTC network, the corridors
  // load once and install (again after a style change); the stop file loads
  // near stop zoom, or when a stop opens. Off removes the layers and sources.
  const busesShown = busesEnabled && network === "ttc";
  const busesShownRef = useRef(busesShown);
  if (!busesShown && streetcarCard?.kind === "routes" && (streetcarCard.mode === "bus" || streetcarCard.mode === "night")) {
    setStreetcarCard(null);
  }
  useLayoutEffect(() => {
    busesShownRef.current = busesShown;
  }, [busesShown]);
  const [busCatalog, setBusCatalog] = useState(cachedBusCatalog);
  const [nightCatalog, setNightCatalog] = useState(cachedNightCatalog);
  const [busStops, setBusStops] = useState(cachedBusStops);
  const syncBusLayers = useCallback(() => {
    const map = mapRef.current;
    if (!map || isStyleLoadingRef.current || loadStatusRef.current !== "ready") return;
    if (!busesShownRef.current || appliedCatalogRef.current?.network !== "ttc") {
      removeNightLayers(map);
      removeBusLayers(map);
      // A selected bus or night route or stop still draws on its own.
      syncSurfaceSelectionRef.current();
      return;
    }
    let installed = false;
    // The night network (S10) shows with Bus Routes, under the daytime lines.
    const nightRoutes = cachedNightCatalog();
    if (nightRoutes && !hasNightLayers(map)) {
      installNightLayers(map, nightRoutes, { dark: isDarkRef.current, activeFilteredLine: activeFilteredLineRef.current });
      installed = true;
    }
    const corridors = cachedBusCatalog();
    if (!corridors) {
      if (installed) installTransitOpacity(map);
      return;
    }
    if (!hasBusLayers(map)) {
      installBusLayers(map, corridors, { dark: isDarkRef.current, activeFilteredLine: activeFilteredLineRef.current });
      installed = true;
    }
    const stops = cachedBusStops();
    if (stops && !hasBusStopLayers(map)) {
      installBusStopLayers(map, stops, {
        activeFilteredLine: activeFilteredLineRef.current,
        selectedStopCodes: surfaceSelectionRef.current?.stopCodes ?? [],
        streetcarStopCodes: streetcarRoutesShownRef.current ? streetcarStopCodeSet(cachedStreetcarCatalog()) : new Set(),
      });
      installed = true;
    }
    if (installed) installTransitOpacity(map);
  }, []);
  useEffect(() => {
    if (loadStatus !== "ready") return;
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
  }, [busesShown, loadStatus, styleRevision, syncBusLayers]);
  const wantBusStops = busesShown && (currentZoom >= BUS_STOPS_LOAD_ZOOM || Boolean(mapSurfaceSelection?.stopCodes.length)
    || streetcarCard?.kind === "bus-vehicle");
  useEffect(() => {
    if (loadStatus !== "ready" || !wantBusStops) return;
    let cancelled = false;
    loadBusStops().then((loaded) => {
      if (cancelled) return;
      setBusStops(loaded);
      syncBusLayers();
    }, () => {
      // Without the stop file the bus lines still draw.
    });
    return () => { cancelled = true; };
  }, [loadStatus, syncBusLayers, wantBusStops]);
  // Station floor plans (S7): no switch. Once the TTC Map View nears plan
  // zoom the map is given the file's URL (MapLibre's worker fetches and
  // parses it, 91 KB gzipped), then installTransitLayers draws plans after
  // every style change or network switch.
  const stationPlansWanted = network === "ttc" && currentZoom >= STATION_PLANS_LOAD_ZOOM;
  useEffect(() => {
    if (loadStatus !== "ready" || !stationPlansWanted) return;
    requestStationPlans();
    void prepareStationPlanImages();
    const map = mapRef.current;
    if (!map || isStyleLoadingRef.current || appliedCatalogRef.current?.network !== "ttc" || hasStationPlanLayers(map)) return;
    if (installStationPlanLayers(map, { dark: isDarkRef.current })) installTransitOpacity(map);
  }, [loadStatus, stationPlansWanted, styleRevision]);

  // The Streetcar Routes switch adds or removes the routes and their stops;
  // live cars and the catalog's lookups stay. A shared pole moves to the bus
  // layer's label while streetcar routes are off.
  useLayoutEffect(() => {
    streetcarRoutesShownRef.current = streetcarRoutesShown;
  }, [streetcarRoutesShown]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadStatus !== "ready" || network !== "ttc" || !streetcarCatalog || isStyleLoadingRef.current) return;
    if (appliedCatalogRef.current?.network !== "ttc") return;
    if (streetcarRoutesShown === hasStreetcarLayers(map)) return;
    if (streetcarRoutesShown) {
      installStreetcarLayers(map, streetcarCatalog, {
        dark: isDarkRef.current,
        activeFilteredLine: activeFilteredLineRef.current,
        selectedStopCodes: surfaceSelectionRef.current?.stopCodes ?? [],
      });
      installTransitOpacity(map);
    } else {
      removeStreetcarLayers(map);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the routes' card closes with them
      setStreetcarCard((card) => (card?.kind === "routes" && card.mode === "streetcar" ? null : card));
    }
    if (hasBusStopLayers(map)) {
      removeBusStopLayers(map);
      syncBusLayers();
    }
  }, [loadStatus, network, streetcarCatalog, streetcarRoutesShown, styleRevision, syncBusLayers]);

  // GO buses (S6): while the toggle is on, on the GO/UP network, the corridors
  // and the stop file (18 KB gzipped) load once and install (again after a
  // style change). Off removes the layers and sources. GO buses are wayfinding
  // only: nothing here reads or affects GO/UP rail status.
  const goBusesShown = goBusesEnabled && network === "regional";
  const goBusesShownRef = useRef(goBusesShown);
  if (!goBusesShown && streetcarCard?.kind === "routes" && streetcarCard.mode === "go-bus") setStreetcarCard(null);
  useLayoutEffect(() => {
    goBusesShownRef.current = goBusesShown;
  }, [goBusesShown]);
  const [goBusCatalog, setGoBusCatalog] = useState(cachedGoBusCatalog);
  const [goBusStops, setGoBusStops] = useState(cachedGoBusStops);
  const syncGoBusLayers = useCallback(() => {
    const map = mapRef.current;
    if (!map || isStyleLoadingRef.current || loadStatusRef.current !== "ready") return;
    if (!goBusesShownRef.current || appliedCatalogRef.current?.network !== "regional") {
      removeGoBusLayers(map);
      // A selected GO bus route or stop still draws on its own.
      syncSurfaceSelectionRef.current();
      return;
    }
    const corridors = cachedGoBusCatalog();
    if (!corridors) return;
    let installed = false;
    if (!hasGoBusLayers(map)) {
      installGoBusLayers(map, corridors, { dark: isDarkRef.current, activeFilteredLine: activeFilteredLineRef.current });
      installed = true;
    }
    const stops = cachedGoBusStops();
    if (stops && !hasGoBusStopLayers(map)) {
      installGoBusStopLayers(map, stops, {
        activeFilteredLine: activeFilteredLineRef.current,
        selectedStopCodes: surfaceSelectionRef.current?.stopCodes ?? [],
      });
      installed = true;
    }
    if (installed) installTransitOpacity(map);
  }, []);
  useEffect(() => {
    if (loadStatus !== "ready") return;
    syncGoBusLayers();
    if (!goBusesShown) return;
    let cancelled = false;
    Promise.all([loadGoBusCatalog(), loadGoBusStops().catch(() => null)]).then(([corridors, stops]) => {
      if (cancelled) return;
      setGoBusCatalog(corridors);
      if (stops) setGoBusStops(stops);
      syncGoBusLayers();
    }, () => {
      // GO buses are an optional layer; the map stays usable without them.
    });
    return () => { cancelled = true; };
  }, [goBusesShown, loadStatus, styleRevision, syncGoBusLayers]);
  // Neutral selection (plan 14, U4): the open stop and what an open panel
  // shows on the map. A selected route gets an outline under its line and
  // selected stops the selected pill, at every zoom. A layer whose switch is
  // off draws only the selection, from its sources holding only the selected
  // features; the switch is unchanged, and clearing the selection removes them.
  const [nightStops, setNightStops] = useState(cachedNightStops);
  const syncSurfaceSelection = useCallback(() => {
    const map = mapRef.current;
    if (!map || isStyleLoadingRef.current || loadStatusRef.current !== "ready") return;
    const selection = surfaceSelectionRef.current;
    const stopCodes = selection?.stopCodes ?? [];
    const dark = isDarkRef.current;
    const network = appliedCatalogRef.current?.network;
    // One selected branch draws from its own source: a layer's source holds the
    // whole route, and with the layer on it must keep doing so.
    const branch = selectedBranchRoute(selection);
    const branchLayer = branch?.layer ?? null;
    const wholeRoutesIn = (layer: SurfaceSelectionLayer) => (branchLayer === layer ? [] : selectedRoutesInLayer(selection, layer));
    const drawnRoutesIn = (layer: SurfaceSelectionLayer) => (branchLayer === layer ? [branch!.route] : selectedRoutesInLayer(selection, layer));
    const targetIn = (layer: SurfaceSelectionLayer, target: SurfaceSelectionTarget): SurfaceSelectionTarget => (
      branchLayer === layer ? { ...target, corridorSource: BRANCH_SELECTION_SOURCE } : target
    );
    if (branch?.branch) {
      const features: ReadonlyArray<{ geometry: { coordinates: [number, number][] }; properties: { routes: readonly string[] } }> | undefined =
        branch.layer === "streetcar" ? cachedStreetcarCatalog()?.features.filter(isStreetcarCorridorFeature)
          : branch.layer === "bus" ? cachedBusCatalog()?.features
            : branch.layer === "night" ? cachedNightCatalog()?.features
              : cachedGoBusCatalog()?.features;
      setBranchSelectionSource(map, features ? branchCorridors(features, branch.route, branch.branch.path) : []);
    }
    if (network === "ttc") {
      const streetcars = cachedStreetcarCatalog();
      const busStopFile = cachedBusStops();
      const nightStopFile = cachedNightStops();
      const assigned = assignSelectedTtcStops(stopCodes, {
        streetcar: streetcars ? streetcarStopCodeSet(streetcars) : null,
        bus: busStopFile ? stopCodeSetOf(busStopFile) : null,
        night: nightStopFile ? stopCodeSetOf(nightStopFile) : null,
      });

      const streetcarRoutes = wholeRoutesIn("streetcar");
      const streetcarsOn = streetcarRoutesShownRef.current;
      if (!streetcarsOn) {
        if (streetcars && (streetcarRoutes.length > 0 || assigned.streetcar.length > 0)) {
          installStreetcarSelectionSources(map, streetcars, { routes: streetcarRoutes, stopCodes: assigned.streetcar });
        } else {
          removeStreetcarLayers(map);
        }
      } else {
        updateStreetcarStopSelection(map, stopCodes);
      }
      applySurfaceSelectionLayers(map, targetIn("streetcar", STREETCAR_SELECTION_TARGET), {
        routes: drawnRoutesIn("streetcar"), stopCodes: assigned.streetcar, routeLine: !streetcarsOn, dark,
      });

      const busRoutes = wholeRoutesIn("bus");
      const busesOn = busesShownRef.current;
      if (!busesOn) {
        const corridors = cachedBusCatalog();
        if ((busRoutes.length > 0 && corridors) || assigned.bus.length > 0) {
          const codes = new Set(assigned.bus);
          installBusSelectionSources(map, {
            corridors: corridors ? routeCorridors(corridors.features, busRoutes) : [],
            stops: busStopFile ? busStopFile.features.filter((feature) => codes.has(feature.properties.stopCode)) : [],
          });
        } else {
          removeBusLayers(map);
        }
      } else {
        updateBusStopSelection(map, stopCodes);
      }
      applySurfaceSelectionLayers(map, targetIn("bus", BUS_SELECTION_TARGET), {
        routes: drawnRoutesIn("bus"), stopCodes: assigned.bus, routeLine: !busesOn, dark,
      });

      const selectedNightRoutes = wholeRoutesIn("night");
      const nightRoutes = cachedNightCatalog();
      if (!busesOn) {
        if (selectedNightRoutes.length > 0 && nightRoutes) installNightSelectionSources(map, nightRoutes, selectedNightRoutes);
        else removeNightLayers(map);
      }
      // A night branch draws once, in its own kind's line.
      const nightBranchKind = branchLayer === "night"
        ? nightRoutes?.routes.find((route) => route.route === branch!.route)?.kind ?? "bus"
        : null;
      for (const target of NIGHT_SELECTION_TARGETS) {
        const isBranchKind = nightBranchKind !== null && target.prefix === `transit-night-${nightBranchKind}`;
        applySurfaceSelectionLayers(map, isBranchKind ? targetIn("night", target) : target, {
          routes: isBranchKind ? [branch!.route] : selectedNightRoutes, stopCodes: [], routeLine: !busesOn, dark,
        });
      }
      // Night-only poles have no layer of their own: only a selected one draws.
      if (assigned.night.length > 0 && nightStopFile) {
        const codes = new Set(assigned.night);
        installNightStopSelectionSource(map, nightStopFile.features.filter((feature) => codes.has(feature.properties.stopCode)));
        applySurfaceSelectionLayers(map, NIGHT_STOP_SELECTION_TARGET, {
          routes: [], stopCodes: assigned.night, routeLine: false, dark,
        });
      } else {
        removeNightStopSelection(map);
      }
    } else if (network === "regional") {
      const goRoutes = wholeRoutesIn("go-bus");
      const goStopFile = cachedGoBusStops();
      const goStopCodes = goStopFile ? stopCodes.filter((code) => stopCodeSetOf(goStopFile).has(code)) : [];
      const goBusesOn = goBusesShownRef.current;
      if (!goBusesOn) {
        const corridors = cachedGoBusCatalog();
        if ((goRoutes.length > 0 && corridors) || goStopCodes.length > 0) {
          const codes = new Set(goStopCodes);
          installGoBusSelectionSources(map, {
            corridors: corridors ? routeCorridors(corridors.features, goRoutes) : [],
            stops: goStopFile ? goStopFile.features.filter((feature) => codes.has(feature.properties.stopCode)) : [],
          });
        } else {
          removeGoBusLayers(map);
        }
      } else {
        updateGoBusStopSelection(map, stopCodes);
      }
      applySurfaceSelectionLayers(map, targetIn("go-bus", GO_BUS_SELECTION_TARGET), {
        routes: drawnRoutesIn("go-bus"), stopCodes: goStopCodes, routeLine: !goBusesOn, dark,
      });
    }
    // A notice's named stretch, under every selected stop.
    const stretchBefore = SURFACE_SELECTION_PREFIXES.map((prefix) => surfaceSelectionLayerIds(prefix).stopRing).find((id) => map.getLayer(id));
    applySurfaceStretchLayers(map, network === "ttc" ? selection?.stretches ?? [] : [], stretchBefore);
    if (!branch) setBranchSelectionSource(map, null);
    if (selection) {
      installTransitOpacity(map);
      // Layers just added start at rest; a static selection gets no later frame.
      applySurfaceSelectionAttentionFrame(map, SURFACE_SELECTION_PREFIXES, surfaceAttentionRef.current.computeFrame());
    }
    const container = containerRef.current;
    if (container) {
      const drawn = drawnSurfaceSelectionLayers(map, SURFACE_SELECTION_PREFIXES);
      if (drawn.length > 0) container.dataset.surfaceSelectionLayers = drawn.join(" ");
      else delete container.dataset.surfaceSelectionLayers;
    }
  }, []);
  useLayoutEffect(() => {
    syncSurfaceSelectionRef.current = syncSurfaceSelection;
  }, [syncSurfaceSelection]);
  // Again after every install the selection reads from (theme, network, switches, files).
  useEffect(() => {
    if (loadStatus !== "ready") return;
    syncSurfaceSelection();
  }, [
    busCatalog, busStops, busesShown, goBusCatalog, goBusStops, goBusesShown, loadStatus, network, nightCatalog,
    nightStops, streetcarCatalog, streetcarRoutesShown, styleRevision, surfaceSelectionKeyValue, surfaceStretchKeyValue, syncSurfaceSelection,
  ]);

  // The files a selection needs, loaded even with its layer's switch off: a
  // stop the streetcar file lacks needs the bus stops, then the night-only poles.
  const busRoutesSelected = selectedRoutesInLayer(mapSurfaceSelection, "bus").length > 0;
  const nightRoutesSelected = selectedRoutesInLayer(mapSurfaceSelection, "night").length > 0;
  const goRoutesSelected = selectedRoutesInLayer(mapSurfaceSelection, "go-bus").length > 0;
  const ttcStopFileNeeded = network === "ttc" && mapSurfaceSelection
    ? assignSelectedTtcStops(mapSurfaceSelection.stopCodes, {
      streetcar: streetcarCatalog ? streetcarStopCodeSet(streetcarCatalog) : null,
      bus: busStops ? stopCodeSetOf(busStops) : null,
      night: nightStops ? stopCodeSetOf(nightStops) : null,
    }).needs
    : null;
  const goStopFileNeeded = network === "regional" && Boolean(mapSurfaceSelection?.stopCodes.length);
  // An inherited selection's files load with the map, so it opens framed on them.
  const loadsSelectionFiles = loadStatus === "ready" || inheritsSelection;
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

  // A new selection is framed once its files are in: one stop is flown to
  // like a station, at street level; routes or several stops are fitted with
  // alert View's padding (full-width map, toolbar, legend and sheet kept clear).
  // Resize when map becomes active. Before the framing below: resize() stops a
  // camera in flight, so a View from a System Map would light up off screen.
  useEffect(() => {
    if (isMapActive && mapRef.current && loadStatus === "ready") {
      mapRef.current.resize();
    }
  }, [isMapActive, loadStatus]);

  // The camera moves whether or not the selection's layer is switched on.
  useEffect(() => {
    const map = mapRef.current;
    const selection = surfaceSelectionRef.current;
    if (!surfaceSelectionKeyValue || !selection) {
      lastFramedSurfaceSelectionRef.current = "";
      selectionFlightRef.current.cancel("surface");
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
    frameSelection("surface", map, frame);
  }, [
    busCatalog, busStops, goBusCatalog, goBusStops, loadStatus, network, nightCatalog, nightStops, frameSelection,
    streetcarCatalog, surfaceSelectionKeyValue,
  ]);

  // After the framing above, so a selection that just took off waits for the camera.
  useEffect(() => {
    const map = mapRef.current;
    if (!surfaceSelectionKeyValue) {
      surfaceAttentionKeyRef.current = "";
      surfaceAttentionFlightRef.current = null;
      surfaceAttentionRef.current.reset();
      stopSurfaceAttentionLoop();
      return;
    }
    if (!map || loadStatus !== "ready" || lastFramedSurfaceSelectionRef.current !== surfaceSelectionKeyValue) return;
    let hasCameraFlight = false;
    if (surfaceAttentionKeyRef.current !== surfaceSelectionKeyValue) {
      surfaceAttentionKeyRef.current = surfaceSelectionKeyValue;
      surfaceAttentionGenerationRef.current += 1;
      hasCameraFlight = !reducedMotion && (selectionFlightRef.current.pending || map.isMoving());
      surfaceAttentionFlightRef.current = hasCameraFlight ? surfaceAttentionGenerationRef.current : null;
    }
    const staticFallback = Boolean(reducedMotion || mobilePerformanceMode || document.visibilityState === "hidden");
    runSurfaceAttention(surfaceAttentionRef.current.requestAttention(
      {
        id: surfaceSelectionKeyValue,
        generation: surfaceAttentionGenerationRef.current,
        hasCameraFlight,
        introduced: inheritsSelectionRef.current,
      },
      staticFallback,
    ));
  }, [
    busCatalog, busStops, goBusCatalog, goBusStops, loadStatus, mobilePerformanceMode, nightCatalog, nightStops,
    reducedMotion, runSurfaceAttention, stopSurfaceAttentionLoop, streetcarCatalog, surfaceSelectionKeyValue,
  ]);

  // Live streetcar positions (S4), read while the TTC Map View is open and the
  // page is visible, at the server's cadence; a disabled source is not asked again.
  useEffect(() => {
    if (loadStatus !== "ready" || network !== "ttc" || !streetcarCatalog) return;
    if (!streetcarPositionsShown) {
      // Turned off: the cars go, and nothing is read until they are turned back on.
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clears the last read with the switch
      setStreetcarPositions(null);
      setStreetcarCard((card) => (card?.kind === "vehicle" ? null : card));
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    let controller: AbortController | null = null;
    const read = async () => {
      window.clearTimeout(timer);
      controller?.abort();
      if (cancelled || document.visibilityState === "hidden") return;
      const current = new AbortController();
      controller = current;
      let result: Awaited<ReturnType<typeof getStreetcarPositions>>;
      try {
        result = await getStreetcarPositions({ signal: current.signal });
      } catch {
        return;
      }
      if (cancelled || controller !== current) return;
      if (result.kind === "ok") {
        const next = result.read;
        setStreetcarPositions(next);
        setStreetcarPositionsNow(next.receivedAt);
        // A car that is no longer reported closes its card.
        setStreetcarCard((card) => (
          card?.kind === "vehicle" && !findStreetcarVehicle(next, card.key) ? null : card
        ));
      }
      const delay = streetcarPositionsDelayMs(result);
      if (delay !== null) timer = window.setTimeout(() => { void read(); }, delay);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void read();
    };
    void read();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loadStatus, network, streetcarCatalog, streetcarPositionsShown]);

  // Ages grow between reads: cars turn stale, then drop off, without a new read.
  useEffect(() => {
    if (!streetcarPositions || streetcarPositions.data.vehicles.length === 0) return;
    const interval = window.setInterval(() => {
      const now = Date.now();
      setStreetcarPositionsNow(now);
      setStreetcarCard((card) => {
        if (card?.kind !== "vehicle") return card;
        const vehicle = findStreetcarVehicle(streetcarPositions, card.key);
        return vehicle && streetcarVehicleState(vehicle, streetcarPositions, now) !== "expired" ? card : null;
      });
    }, 5_000);
    return () => window.clearInterval(interval);
  }, [streetcarPositions]);

  const selectedStreetcarVehicleKey = streetcarCard?.kind === "vehicle" ? streetcarCard.key : null;
  const streetcarVehicleData = useMemo(() => (
    network === "ttc"
      ? streetcarVehicleFeatures(streetcarPositions, streetcarCatalog, streetcarPositionsNow, selectedStreetcarVehicleKey)
      : null
  ), [network, selectedStreetcarVehicleKey, streetcarCatalog, streetcarPositions, streetcarPositionsNow]);

  // Cars go above the streetcar lines; installed with them, then fed each read.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadStatus !== "ready" || network !== "ttc" || !streetcarCatalog || !streetcarVehicleData) return;
    if (isStyleLoadingRef.current || appliedCatalogRef.current?.network !== "ttc") return;
    if (hasStreetcarVehicleLayers(map)) {
      setStreetcarVehicleData(map, streetcarVehicleData);
      return;
    }
    installStreetcarVehicleLayers(map, {
      dark: isDarkRef.current,
      activeFilteredLine: activeFilteredLineRef.current,
      color: streetcarCatalog.routes.find((route) => route.drawn)?.color,
      data: streetcarVehicleData,
    });
    installTransitOpacity(map);
  }, [loadStatus, network, streetcarCatalog, streetcarVehicleData, styleRevision]);

  const streetcarVehicleCard = useMemo(() => {
    if (streetcarCard?.kind !== "vehicle" || !streetcarPositions || !streetcarCatalog) return null;
    const vehicle = findStreetcarVehicle(streetcarPositions, streetcarCard.key);
    if (!vehicle) return null;
    const state = streetcarVehicleState(vehicle, streetcarPositions, streetcarPositionsNow);
    if (state === "expired") return null;
    return {
      vehicle,
      state,
      ageSeconds: streetcarVehicleAgeSeconds(vehicle, streetcarPositions, streetcarPositionsNow),
      offRoute: distanceToStreetcarRoute(streetcarCatalog, vehicle.route, [vehicle.longitude, vehicle.latitude])
        > STREETCAR_OFF_ROUTE_METERS,
      nearestStop: nearestStreetcarStop(streetcarCatalog, [vehicle.longitude, vehicle.latitude], [vehicle.route])?.stop
        ?? null,
    };
  }, [streetcarCard, streetcarCatalog, streetcarPositions, streetcarPositionsNow]);

  // Live buses (S8): with Bus Routes and Vehicles on, on the TTC network, from
  // the bus zoom. Only the area around the view is read, again when the view
  // leaves it, at the server's cadence while the page is visible; a disabled
  // source is not asked again until the view or switches change.
  const busPositionsWanted = busesShown && streetcarPositionsShown && currentZoom >= BUS_VEHICLE_MIN_ZOOM;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadStatus !== "ready" || network !== "ttc") return;
    if (!busPositionsWanted) {
      // Off or zoomed out: the buses go, and nothing is read.
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clears the last read with the switch or zoom
      setBusPositions(null);
      setStreetcarCard((card) => (card?.kind === "bus-vehicle" ? null : card));
      return;
    }
    let cancelled = false;
    let disabled = false;
    let timer: number | undefined;
    let controller: AbortController | null = null;
    let requestedArea: BusPositionsArea | null = null;
    const view = (): BusPositionsArea => {
      const bounds = map.getBounds();
      return [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
    };
    const read = async () => {
      window.clearTimeout(timer);
      controller?.abort();
      if (cancelled || document.visibilityState === "hidden") return;
      const current = new AbortController();
      controller = current;
      const area = busPositionsArea(view());
      requestedArea = area;
      let result: Awaited<ReturnType<typeof getBusPositions>>;
      try {
        result = await getBusPositions({ area, signal: current.signal });
      } catch {
        return;
      }
      if (cancelled || controller !== current) return;
      if (result.kind === "ok") {
        const next = result.read;
        disabled = next.data.state === "disabled";
        setBusPositions(next);
        setBusPositionsNow(next.receivedAt);
        // A bus that is no longer reported (or has left the area) closes its card.
        setStreetcarCard((card) => (
          card?.kind === "bus-vehicle" && !findBusVehicle(next, card.key) ? null : card
        ));
      }
      const delay = streetcarPositionsDelayMs(result);
      if (delay !== null) timer = window.setTimeout(() => { void read(); }, delay);
    };
    const onMoveEnd = () => {
      if (!disabled && !busPositionsAreaCovers(requestedArea, view())) void read();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void read();
    };
    void read();
    map.on("moveend", onMoveEnd);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller?.abort();
      map.off("moveend", onMoveEnd);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [busPositionsWanted, loadStatus, network]);

  // Bus ages grow between reads, as cars' do.
  useEffect(() => {
    if (!busPositions || busPositions.data.vehicles.length === 0) return;
    const interval = window.setInterval(() => {
      const now = Date.now();
      setBusPositionsNow(now);
      setStreetcarCard((card) => {
        if (card?.kind !== "bus-vehicle") return card;
        const vehicle = findBusVehicle(busPositions, card.key);
        return vehicle && streetcarVehicleState(vehicle, busPositions, now) !== "expired" ? card : null;
      });
    }, 5_000);
    return () => window.clearInterval(interval);
  }, [busPositions]);

  const selectedBusVehicleKey = streetcarCard?.kind === "bus-vehicle" ? streetcarCard.key : null;
  const busVehicleData = useMemo(
    () => busVehicleFeatures(busPositions, busPositionsNow, selectedBusVehicleKey),
    [busPositions, busPositionsNow, selectedBusVehicleKey],
  );
  // What the map last drew: an age tick that changes no bus's state or the
  // selection leaves the source alone (about 1,400 buses citywide at peak).
  const busVehicleSignatureRef = useRef<string | null>(null);
  const busVehiclesShown = busesShown && streetcarPositionsShown;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadStatus !== "ready" || isStyleLoadingRef.current) return;
    if (!busVehiclesShown) {
      removeBusVehicleLayers(map);
      busVehicleSignatureRef.current = null;
      return;
    }
    if (appliedCatalogRef.current?.network !== "ttc") return;
    const signature = busVehicleFeaturesSignature(busVehicleData);
    if (hasBusVehicleLayers(map)) {
      if (signature !== busVehicleSignatureRef.current) {
        setBusVehicleData(map, busVehicleData);
        busVehicleSignatureRef.current = signature;
      }
      return;
    }
    installBusVehicleLayers(map, {
      dark: isDarkRef.current,
      activeFilteredLine: activeFilteredLineRef.current,
      data: busVehicleData,
    });
    busVehicleSignatureRef.current = signature;
    installTransitOpacity(map);
  }, [busVehicleData, busVehiclesShown, loadStatus, styleRevision]);

  const busVehicleCard = useMemo(() => {
    if (streetcarCard?.kind !== "bus-vehicle" || !busPositions) return null;
    const vehicle = findBusVehicle(busPositions, streetcarCard.key);
    if (!vehicle) return null;
    const state = streetcarVehicleState(vehicle, busPositions, busPositionsNow);
    if (state === "expired") return null;
    return {
      vehicle,
      state,
      ageSeconds: streetcarVehicleAgeSeconds(vehicle, busPositions, busPositionsNow),
      offRoute: isBusOffRoute(busCatalog, vehicle),
      nearestStop: busStops || streetcarCatalog ? busVehicleNearestStop(vehicle) : null,
    };
  }, [busCatalog, busPositions, busPositionsNow, busStops, streetcarCard, streetcarCatalog]);

  // Live GO buses (S9): with GO Buses and the GO/UP Live GPS switch on, on
  // GO/UP, from the GO bus vehicle zoom. Read like TTC buses: the area around
  // the view, again when the view leaves it, at the server's cadence while
  // visible; a disabled source is not asked again until the view or switches
  // change. GO buses never feed the train markers or GO/UP rail status.
  const goBusVehiclesShown = goBusesShown && goBusPositionsShown;
  const goBusPositionsWanted = goBusVehiclesShown && currentZoom >= GO_BUS_VEHICLE_MIN_ZOOM;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadStatus !== "ready" || network !== "regional") return;
    if (!goBusPositionsWanted) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clears the last read with the switch or zoom
      setGoBusPositions(null);
      setStreetcarCard((card) => (card?.kind === "go-bus-vehicle" ? null : card));
      return;
    }
    let cancelled = false;
    let disabled = false;
    let timer: number | undefined;
    let controller: AbortController | null = null;
    let requestedArea: BusPositionsArea | null = null;
    const view = (): BusPositionsArea => {
      const bounds = map.getBounds();
      return [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
    };
    const read = async () => {
      window.clearTimeout(timer);
      controller?.abort();
      if (cancelled || document.visibilityState === "hidden") return;
      const current = new AbortController();
      controller = current;
      const area = busPositionsArea(view());
      requestedArea = area;
      let result: Awaited<ReturnType<typeof getGoBusPositions>>;
      try {
        result = await getGoBusPositions({ area, signal: current.signal });
      } catch {
        return;
      }
      if (cancelled || controller !== current) return;
      if (result.kind === "ok") {
        const next = result.read;
        disabled = next.data.state === "disabled";
        setGoBusPositions(next);
        setGoBusPositionsNow(next.receivedAt);
        setStreetcarCard((card) => (
          card?.kind === "go-bus-vehicle" && !findGoBusVehicle(next, card.key) ? null : card
        ));
      }
      const delay = streetcarPositionsDelayMs(result);
      if (delay !== null) timer = window.setTimeout(() => { void read(); }, delay);
    };
    const onMoveEnd = () => {
      if (!disabled && !busPositionsAreaCovers(requestedArea, view())) void read();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void read();
    };
    void read();
    map.on("moveend", onMoveEnd);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller?.abort();
      map.off("moveend", onMoveEnd);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [goBusPositionsWanted, loadStatus, network]);

  // GO bus ages grow between reads.
  useEffect(() => {
    if (!goBusPositions || goBusPositions.data.vehicles.length === 0) return;
    const interval = window.setInterval(() => {
      const now = Date.now();
      setGoBusPositionsNow(now);
      setStreetcarCard((card) => {
        if (card?.kind !== "go-bus-vehicle") return card;
        const vehicle = findGoBusVehicle(goBusPositions, card.key);
        return vehicle && goBusVehicleState(vehicle, goBusPositions, now) !== "expired" ? card : null;
      });
    }, 5_000);
    return () => window.clearInterval(interval);
  }, [goBusPositions]);

  const selectedGoBusVehicleKey = streetcarCard?.kind === "go-bus-vehicle" ? streetcarCard.key : null;
  const goBusVehicleData = useMemo(
    () => goBusVehicleFeatures(goBusPositions, goBusPositionsNow, selectedGoBusVehicleKey),
    [goBusPositions, goBusPositionsNow, selectedGoBusVehicleKey],
  );
  const goBusVehicleSignatureRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadStatus !== "ready" || isStyleLoadingRef.current) return;
    if (!goBusVehiclesShown) {
      removeGoBusVehicleLayers(map);
      goBusVehicleSignatureRef.current = null;
      return;
    }
    if (appliedCatalogRef.current?.network !== "regional") return;
    const signature = goBusVehicleFeaturesSignature(goBusVehicleData);
    if (hasGoBusVehicleLayers(map)) {
      if (signature !== goBusVehicleSignatureRef.current) {
        setGoBusVehicleData(map, goBusVehicleData);
        goBusVehicleSignatureRef.current = signature;
      }
      return;
    }
    installGoBusVehicleLayers(map, {
      dark: isDarkRef.current,
      activeFilteredLine: activeFilteredLineRef.current,
      data: goBusVehicleData,
    });
    goBusVehicleSignatureRef.current = signature;
    installTransitOpacity(map);
  }, [goBusVehicleData, goBusVehiclesShown, loadStatus, styleRevision]);

  const goBusVehicleCard = useMemo(() => {
    if (streetcarCard?.kind !== "go-bus-vehicle" || !goBusPositions) return null;
    const vehicle = findGoBusVehicle(goBusPositions, streetcarCard.key);
    if (!vehicle) return null;
    const state = goBusVehicleState(vehicle, goBusPositions, goBusPositionsNow);
    if (state === "expired") return null;
    const summary = goBusCatalog?.routes.find((route) => route.route === vehicle.route) ?? null;
    return {
      vehicle,
      state,
      ageSeconds: streetcarVehicleAgeSeconds(vehicle, goBusPositions, goBusPositionsNow),
      route: summary,
      stop: goBusStops ? goBusVehicleStop(goBusStops, vehicle) : null,
    };
  }, [goBusCatalog, goBusPositions, goBusPositionsNow, goBusStops, streetcarCard]);

  // React to theme changes: compare applied style and only replace when genuinely changed
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadStatus !== "ready") return;

    const targetStyle = isDark ? OPENFREEMAP_STYLES.dark : OPENFREEMAP_STYLES.light;
    if (appliedStyleUrlRef.current === targetStyle) {
      return;
    }

    isStyleLoadingRef.current = true;
    appliedStyleUrlRef.current = targetStyle;

    // Register rehydration before replacement
    map.once("style.load", () => {
      isStyleLoadingRef.current = false;
      if (catalogRef.current && mapRef.current === map) {
        installTransitLayers(
          map,
          catalogRef.current,
          catalogRef.current.network,
          isDark,
          highContrastRef.current,
          { streetcarRoutes: streetcarRoutesShownRef.current },
        );
        applyGeographicDynamicState(map, {
          overlayData: overlayDataRef.current,
          activeFilteredLine: activeFilteredLineRef.current,
          selectedStationId: selectedStationIdRef.current ?? null,
          selection: selectionRef.current ?? null,
          plannedClosures: resolvedPlannedClosuresRef.current,
        });
        appliedCatalogRef.current = catalogRef.current;
        setStyleRevision((current) => current + 1);
      }
    });

    recordGeographicMapLifecycle("setStyle", isDark ? "dark" : "light");
    map.setStyle(targetStyle);
  }, [isDark, loadStatus, network]);

  // React to high contrast changes without style reload
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadStatus !== "ready") return;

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
  }, [highContrast, loadStatus]);

  // High contrast and mobile performance mode restyle the train glyph
  // (train-markers.css) without a style reload; redraw its images.
  useEffect(() => {
    const map = mapRef.current;
    const activeCatalog = catalogRef.current;
    if (!map || loadStatus !== "ready" || !activeCatalog || isStyleLoadingRef.current) return;
    registerTrainMarkerImages(map, [...new Set(getLinkFeatures(activeCatalog).map((link) => link.properties.lineId))]);
  }, [highContrast, loadStatus, mobilePerformanceMode]);

  // React to station selection changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadStatus !== "ready") return;

    updateGeographicStationSelection(map, selectedStationId ?? null);
    updateGeographicStationHover(map, hoveredStationIdRef.current, selectedStationId ?? null, {
      nameDrawn: hoveredStationNameDrawnRef.current,
    });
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
          frameSelection("station", map, { point: coords, zoom: STATION_FOCUS_ZOOM });
        }
      }
    }
    lastSelectedStationIdRef.current = selectedStationId ?? null;
  }, [selectedStationId, loadStatus, frameSelection]);

  // The selected alert's card glows on this map's flash clock (app/selection-intro-sync.ts),
  // as on the System Maps: the active map says a flash is coming before the card checks,
  // then reports when it starts (now, or when its camera lands).
  const announcesIntro = Boolean(selection && !inheritsSelection && isMapActive && loadStatus === "ready" && !reducedMotion && !mobilePerformanceMode);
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
    if (!map || loadStatus !== "ready") return;

    updateGeographicImpactSelection(map, selection ?? null, resolvedPlannedClosures);

    if (!selection) {
      lastSelectionRef.current = null;
      lastSelectionIntroKeyRef.current = null;
      settledIntroKeyRef.current = null;
      pendingCameraFlightGenRef.current = null;
      selectionFlightRef.current.cancel("rail");
      stopAttentionLoop();
      selectionAttentionRef.current.reset();
      // Out of sight at once: the old band stays drawn until its filter has been reapplied.
      applyAttentionFrame({ ...selectionAttentionRef.current.computeFrame(), opacity: 0 });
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
        hasCameraFlight = frameSelection("rail", map, frame) && !reducedMotion;
        pendingCameraFlightGenRef.current = hasCameraFlight ? selectionAttentionGeneration : null;
        lastSelectionRef.current = currentSelectionKey;
      }
    }

    const isDocHidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    const staticFallback = Boolean(reducedMotion || mobilePerformanceMode || isDocHidden);

    const continueAttention = Boolean(selectionIntroKey && selectionIntroKey === lastSelectionIntroKeyRef.current);
    lastSelectionIntroKeyRef.current = selectionIntroKey;
    const requestedAt = performance.now();
    const frame = selectionAttentionRef.current.requestAttention(
      {
        id: selection.id,
        kind: selection.kind,
        generation: selectionAttentionGeneration,
        hasCameraFlight,
        continueAttention,
        introduced: inheritsSelectionRef.current,
      },
      staticFallback,
      requestedAt,
    );
    applyAttentionFrame(frame);
    // A linked hop keeps its cadence through its flight, so nothing waits for the landing.
    if (frame.state !== "camera-flight") pendingCameraFlightGenRef.current = null;
    // Once per selection: with no flight to wait for, the flash starts now, or
    // (a linked hop keeping its cadence, or a still fallback) the card glows on its own.
    if (currentSelectionKey !== settledIntroKeyRef.current) {
      settledIntroKeyRef.current = currentSelectionKey;
      if (frame.state !== "camera-flight") {
        settleMapSelectionIntro(selection, frame.state === "intro" && !continueAttention ? requestedAt : null);
      }
    }
    if (frame.active) {
      startAttentionLoop();
    } else {
      stopAttentionLoop();
    }
  }, [
    selection,
    selectionAttentionGeneration,
    selectionIntroKey,
    loadStatus,
    overlayData.impactedLinks,
    overlayData.impactedStations,
    resolvedPlannedClosures,
    reducedMotion,
    mobilePerformanceMode,
    applyAttentionFrame,
    frameSelection,
    startAttentionLoop,
    stopAttentionLoop,
  ]);

  // A phone frames an alert above its inspector, in place of the flight above:
  // two in a row would stop one another and show as a jolt.
  useEffect(() => {
    if (typeof window === "undefined" || window.innerWidth >= 768 || !selection) return;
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
    else startSelectionFlight("rail", map, start);
  }, [layoutResetSignal, loadStatus, reducedMotion, selection, startSelectionFlight]);

  // An inherited selection is also framed as soon as the map exists, so it
  // loads those tiles and not the whole network's first. The effects above
  // frame it again once the map is ready, with everything measured.
  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    const loadingCatalog = catalogRef.current;
    if (!inheritsSelection || !createdMaps || !map || !container || loadStatus !== "loading") return;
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
    busCatalog, busStops, catalog, commutePathPreview, createdMaps, goBusCatalog, goBusStops, inheritsSelection, loadStatus,
    network, nightCatalog, nightStops, overlayData, partCatalogsReady, resolvedPlannedClosures, selectedStationId, selection,
    streetcarCatalog, surfaceSelectionKeyValue,
  ]);

  // Invisibility fallback handler
  useEffect(() => {
    if (typeof document === "undefined") return;
    const handleVisibilityChange = () => {
      if (!selectionRef.current) return;
      const isDocHidden = document.visibilityState === "hidden";
      const staticFallback = Boolean(reducedMotion || mobilePerformanceMode || isDocHidden);
      const frame = selectionAttentionRef.current.requestAttention(
        {
          id: selectionRef.current.id,
          kind: selectionRef.current.kind,
          generation: selectionAttentionGeneration,
          hasCameraFlight: false,
        },
        staticFallback,
      );
      applyAttentionFrame(frame);
      if (frame.active) {
        startAttentionLoop();
      } else {
        stopAttentionLoop();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [reducedMotion, mobilePerformanceMode, selectionAttentionGeneration, applyAttentionFrame, startAttentionLoop, stopAttentionLoop]);

  useEffect(() => {
    setGeographicProjectedImpactAnchorResolver((key) => {
      const map = mapRef.current;
      if (!map || loadStatusRef.current !== "ready") return null;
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
      if (!map || loadStatusRef.current !== "ready") return null;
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
      if (!map || !catalog || loadStatusRef.current !== "ready") return null;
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
    stats.isMoving = () => selectionFlightRef.current.pending || (mapRef.current?.isMoving() ?? false);
    stats.getCamera = () => {
      const map = mapRef.current;
      if (!map) return null;
      const center = map.getCenter();
      return { lng: center.lng, lat: center.lat, zoom: map.getZoom() };
    };
    stats.projectPoint = (lng, lat) => {
      const point = mapRef.current?.project([lng, lat]);
      return point ? { x: point.x, y: point.y } : null;
    };
    return () => {
      stats.isMoving = () => false;
      stats.getCamera = () => null;
      stats.projectPoint = () => null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!map || !container || !chooserAnchor || loadStatus !== "ready") {
      setOverlapChooserLayout(null);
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
            badgeSize: alertBadgeSize(overlayDataRef.current, alert),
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
  }, [loadStatus, chooserAnchor, overlapChooserFollower]);

  // React to commute preview changes (focus camera on commute route)
  useEffect(() => {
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
  }, [commutePathPreview, loadStatus, partCatalogsReady, reducedMotion]);

  // A part pressed in the route banner (a new `partFocus`) is framed once its network's lines
  // are in place, as the System Map shows that part on its own map.
  useEffect(() => {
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
  }, [catalog, commutePathPreview, loadStatus, reducedMotion, styleRevision]);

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
    if (loadStatus !== "ready") return;
    // A camera command from the toolbar, run as the map's own button runs it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    centerOnNetwork();
  }, [centerOnNetwork, recenterSignal, loadStatus]);

  // Zoom In signal reaction
  useEffect(() => {
    if (zoomInSignal === undefined || zoomInSignal === lastZoomInSignalRef.current) return;
    lastZoomInSignalRef.current = zoomInSignal;

    const map = mapRef.current;
    if (!map || loadStatus !== "ready") return;
    cameraAdjustedByUserRef.current = true;
    map.zoomIn({ animate: !reducedMotion });
  }, [zoomInSignal, loadStatus, reducedMotion]);

  // Zoom Out signal reaction
  useEffect(() => {
    if (zoomOutSignal === undefined || zoomOutSignal === lastZoomOutSignalRef.current) return;
    lastZoomOutSignalRef.current = zoomOutSignal;

    const map = mapRef.current;
    if (!map || loadStatus !== "ready") return;
    cameraAdjustedByUserRef.current = true;
    map.zoomOut({ animate: !reducedMotion });
  }, [zoomOutSignal, loadStatus, reducedMotion]);

  // Container ResizeObserver: coalesced to at most one animation frame
  // Calls map.resize only when container dimensions actually change
  useEffect(() => {
    const container = containerRef.current;
    if (!container || loadStatus !== "ready") return;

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
  }, [loadStatus]);

  // The top toolbar keeps clear of the right-hand buttons as the System Map's
  // does (captions drop, then a second row), now that the TTC Map View adds a
  // Bus Routes switch there (S5).
  const controlRailRef = useRef<HTMLDivElement | null>(null);
  const placesControlRail = !viewHandoff;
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
  const layerDeckHeld = viewHandoff === "entering";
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

  // The first complete view after each load, for a view switch to reveal: a
  // frame drawn with every tile and source loaded, including the transit
  // layers' first data (not waiting out the labels' fade-in, as idle would),
  // or at most GEOGRAPHIC_SETTLE_MAX_MS after loading. A failed load settles
  // at once, so its error card shows. An inherited surface selection is framed
  // first, once its files are in.
  const onSettledRef = useRef(onSettled);
  useLayoutEffect(() => { onSettledRef.current = onSettled; }, [onSettled]);
  useEffect(() => {
    if (loadStatus === "error") {
      onSettledRef.current?.();
      return;
    }
    const map = mapRef.current;
    if (loadStatus !== "ready" || !map) return;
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
    );
    const settleIfDrawn = () => {
      if (map.loaded() && !awaitsFraming()) settle();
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
  }, [loadStatus]);

  // The inverse, as the rider leaves the Map View for the System Map, or
  // switches network: the switches fade out right to left, then the deck
  // rolls back up into the toolbar. Resolves when it has finished (at once
  // without motion). It fits in the view toggle's 160 ms glide, so leaving
  // for the System Map waits for it by a frame at most (handleMapViewChange).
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
  const handleMapViewTransitionStart = useCallback((next: MapViewPreference) => {
    if (next !== "geographic") void playLayerDeckExit();
  }, [playLayerDeckExit]);
  // Leaving for the System Map waits for the roll-up (begun with the toggle's
  // glide) to finish: preparing the System Map holds the main thread, and the
  // deck's clip under the toolbar's drop shadow is drawn there, so a roll-up
  // still going stalled part-way and then snapped shut. This map stays on
  // screen while the System Map is prepared behind it, and fades out over it
  // (NetworkMap).
  const handleMapViewChange = useCallback((next: MapViewPreference) => {
    const exit = next !== "geographic" ? layerDeckExitRef.current : null;
    if (exit) void exit.then(() => onMapViewChange?.(next));
    else onMapViewChange?.(next);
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
    onLayersCustomizedChange?.(layersCustomized);
  }, [layersCustomized, onLayersCustomizedChange]);

  return (
    <div
      className="geographic-network-map w-full h-full relative overflow-hidden"
      data-status={loadStatus}
      data-network={network}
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
      {centerFeedbackKey > 0 ? (
        <div key={centerFeedbackKey} aria-hidden="true" className="map-center-feedback" data-map-center-feedback="geographic" />
      ) : null}

      {overlapChooser && overlapChooserLayout ? (
        <MapOverlapChooser
          selectionKey={selection ? `${selection.kind}:${selection.id}:${selectionAttentionGeneration}` : selectedStationId ? `station:${selectedStationId}` : commutePathPreview ? `commute:${commutePathPreview.id}:${commutePathPreview.legId}` : null}
          markerId={overlapChooser.markerId}
          label={overlapChooser.label}
          impacts={overlapChooser.impacts}
          layout={overlapChooserLayout.layout}
          follower={overlapChooserFollower}
          followAnchor={overlapChooserLayout.followAnchor}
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
          viewportSize={overlapChooserLayout.viewportSize}
        />
      ) : null}

      {streetcarCard?.kind === "routes" && !overlapChooser && overlapChooserLayout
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
          onOpenStop={(stopCode) => {
            setStreetcarCard(null);
            onSelectSurfaceStop?.(stopCode);
          }}
          onOpenRoute={onOpenSurfaceRoute ? (route) => openCardRoute(route, streetcarCard.mode) : undefined}
          periodLabel={streetcarSchedulePeriodLabel((streetcarCard.mode === "go-bus"
            ? goBusCatalog!
            : streetcarCard.mode === "night" ? nightCatalog!
              : streetcarCard.mode === "bus" ? busCatalog! : streetcarCatalog!).source)}
          selectionKey={selection ? `${selection.kind}:${selection.id}:${selectionAttentionGeneration}` : selectedStationId ? `station:${selectedStationId}` : commutePathPreview ? `commute:${commutePathPreview.id}:${commutePathPreview.legId}` : null}
          layout={overlapChooserLayout.layout}
          follower={overlapChooserFollower}
          followAnchor={overlapChooserLayout.followAnchor}
          viewportSize={overlapChooserLayout.viewportSize}
          reducedMotion={reducedMotion}
          onClose={(restoreFocus) => {
            setStreetcarCard(null);
            if (restoreFocus) containerRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      {streetcarVehicleCard && !overlapChooser && overlapChooserLayout ? (
        <GeographicStreetcarVehicleCard
          key={streetcarCard?.kind === "vehicle" ? streetcarCard.key : undefined}
          onOpenRoute={onOpenSurfaceRoute ? (route) => openCardRoute(route, "streetcar") : undefined}
          vehicle={streetcarVehicleCard.vehicle}
          state={streetcarVehicleCard.state}
          ageSeconds={streetcarVehicleCard.ageSeconds}
          offRoute={streetcarVehicleCard.offRoute}
          nearestStop={streetcarVehicleCard.nearestStop}
          onOpenStop={onSelectSurfaceStop ? (stopCode) => {
            setStreetcarCard(null);
            onSelectSurfaceStop(stopCode);
          } : undefined}
          selectionKey={selection ? `${selection.kind}:${selection.id}:${selectionAttentionGeneration}` : selectedStationId ? `station:${selectedStationId}` : commutePathPreview ? `commute:${commutePathPreview.id}:${commutePathPreview.legId}` : null}
          layout={overlapChooserLayout.layout}
          follower={overlapChooserFollower}
          followAnchor={overlapChooserLayout.followAnchor}
          viewportSize={overlapChooserLayout.viewportSize}
          reducedMotion={reducedMotion}
          onClose={(restoreFocus) => {
            setStreetcarCard(null);
            if (restoreFocus) containerRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      {busVehicleCard && !overlapChooser && overlapChooserLayout ? (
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
          onOpenStop={onSelectSurfaceStop ? (stopCode) => {
            setStreetcarCard(null);
            onSelectSurfaceStop(stopCode);
          } : undefined}
          selectionKey={selection ? `${selection.kind}:${selection.id}:${selectionAttentionGeneration}` : selectedStationId ? `station:${selectedStationId}` : commutePathPreview ? `commute:${commutePathPreview.id}:${commutePathPreview.legId}` : null}
          layout={overlapChooserLayout.layout}
          follower={overlapChooserFollower}
          followAnchor={overlapChooserLayout.followAnchor}
          viewportSize={overlapChooserLayout.viewportSize}
          reducedMotion={reducedMotion}
          onClose={(restoreFocus) => {
            setStreetcarCard(null);
            if (restoreFocus) containerRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      {goBusVehicleCard && !overlapChooser && overlapChooserLayout ? (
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
          onOpenStop={onSelectSurfaceStop ? (stopCode) => {
            setStreetcarCard(null);
            onSelectSurfaceStop(stopCode);
          } : undefined}
          selectionKey={selection ? `${selection.kind}:${selection.id}:${selectionAttentionGeneration}` : selectedStationId ? `station:${selectedStationId}` : commutePathPreview ? `commute:${commutePathPreview.id}:${commutePathPreview.legId}` : null}
          layout={overlapChooserLayout.layout}
          follower={overlapChooserFollower}
          followAnchor={overlapChooserLayout.followAnchor}
          viewportSize={overlapChooserLayout.viewportSize}
          reducedMotion={reducedMotion}
          onClose={(restoreFocus) => {
            setStreetcarCard(null);
            if (restoreFocus) containerRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      {/* Desktop Top center map controls */}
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
            <span className="map-control-recenter-desktop-label text-[10px] font-black uppercase tracking-widest group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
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
            <span className="text-[10px] font-black uppercase tracking-widest group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">Out</span>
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
            <span className="text-[10px] font-black uppercase tracking-widest group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">In</span>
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
              onTransitionStart={handleMapViewTransitionStart}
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


      {surfaceStretchKeyValue ? (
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

      {layersSheetOpen && onCloseLayersSheet ? (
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
