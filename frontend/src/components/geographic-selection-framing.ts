/**
 * Where the Map View's camera goes for a selection (plan 21, H7c): an alert,
 * station, surface stop or route, or a commute preview. Each frame is worked
 * out from the selection and the chrome around the map (sidebar, toolbar,
 * legend, the phone's pill and sheets), and is either a point to fly to or an
 * area to fit in the part of the map left showing.
 */
import type { Map as MapLibreMap } from "maplibre-gl";
import { cameraRestsAt, fitSelectionBounds, selectionBoundsFramed, selectionFlightMotion } from "./map-selection-flight";
import { cachedGeographicCatalog } from "../app/geographic-catalog-loader";
import type { GeographicCatalog } from "../app/geographic-catalog";
import type { NetworkId } from "../app/regional-data";
import type { ImpactSelection, PlannedClosure } from "../app/linewatch-data";
import type { AccountCommutePathPreview } from "../app/commute-data";
import { commutePreviewCoordinates, getProjectedSelectionBounds, getStationCoordinates } from "../app/geographic-overlays";
import {
  assignSelectedTtcStops,
  branchCorridors,
  routeCoordinates,
  selectedBranchRoute,
  selectedRoutesInLayer,
  surfaceSelectionBounds,
  type SurfaceMapSelection,
  type SurfaceSelectionLayer,
} from "../app/surface-map-selection";
import { isStreetcarCorridorFeature, isStreetcarStopFeature } from "../app/geographic-surface-catalog";
import { measureDesktopMapInsets } from "../app/desktop-sidebar-state";
import { readMapOccludedInsets } from "./map-camera/useMapFraming";
import {
  readCommutePreviewInset,
  readMobileImpactInspectorTop,
  readMobilePillBottom,
  readMobileStationSubmenuTop,
} from "../hooks/mobileMapFrame";
import { stopCodeSetOf, streetcarStopCodeSet } from "./geographic-surface-layer-sync";
import type { SurfaceSelectionFiles } from "./geographic-surface-selection-sync";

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

const GEOGRAPHIC_MOBILE_SELECTION_MAX_ZOOM = 14.75;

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
export type GeographicFrame =
  | { point: [number, number]; zoom: number }
  | { bounds: [[number, number], [number, number]]; padding: ReturnType<typeof geographicDesktopFocusPadding>; maxZoom: number };

/** Whether the camera already rests on a frame, so nothing needs to move. */
export function geographicFrameReached(map: MapLibreMap, container: HTMLDivElement | null, frame: GeographicFrame) {
  return "point" in frame
    ? geographicPointFramed(map, container, frame.point, frame.zoom)
    : selectionBoundsFramed(map, frame.bounds, frame);
}

/** Flies to a frame unless the camera is there, or goes there at once. */
export function applyGeographicFrame(map: MapLibreMap, container: HTMLDivElement | null, frame: GeographicFrame, still: boolean) {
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
export function impactSelectionFrame(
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
export function phoneImpactSelectionFrame(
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
export function surfaceSelectionFrame(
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
export function commutePreviewFrame(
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
