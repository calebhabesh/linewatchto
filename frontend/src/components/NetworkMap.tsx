import type { SurfaceMapSelection, SurfaceSelectionRoute } from "../app/surface-map-selection";
import type { SurfaceReturnCard } from "../app/surface-navigation";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { DataProvider, type DashboardData } from "../app/DataContext";
import { mapViewFocusKey } from "../app/map-view-focus";
import { rememberMapViewOpened, subscribeMapViewBuildRequests } from "../app/map-view-build-ahead";
import { holdMapViewSwitch, inertAllBut, MAP_VIEW_CROSSFADE } from "../app/map-view-handoff";
import { isRepeatMapSelection } from "../app/map-repeat-selection";
import type { GeographicNetworkMapProps } from "./GeographicNetworkMap";
import type { MapFadeController } from "../app/map-surface-transition";
import { loadGeographicCatalog } from "../app/geographic-catalog-loader";
import { MAP_MANIFESTS, NETWORK_MAPS } from "../app/map-manifests";
import { preloadRasterMapSource, rasterMapSource, type RasterMapTheme, type RasterMapDensity } from "./RasterMapPlane";
import type { NetworkId } from "../app/regional-data";
import { prepareSystemMap, RegisteredSystemMap, type RegisteredSystemMapProps } from "./system-map/system-map-registry";
import { NetworkMapLegend, type NetworkMapLegendProps } from "./NetworkMapLegends";
import { CommutePathPreviewChip, PastNoticeChip } from "./CommuteRouteLabel";
import { SharedMapControlRailProvider } from "./SharedMapControlRail";
import { useAdvancedTrainMarkers } from "../hooks/useAdvancedTrainMarkers";
import { geographicMapReadyToBuild, PreloadableGeographicMap, prewarmGeographicMapEngine } from "./geographic-map-loader";
import { canSweepMapView, createMapViewSweep } from "./map-view-sweep";
import type { MapViewPreference } from "../app/visual-preferences";

const EMPTY_MARKERS: NonNullable<RegisteredSystemMapProps["estimatedTrainMarkers"]> = [];

export async function prepareNetworkMap(network: NetworkId, view: "diagram" | "geographic", theme: RasterMapTheme, density: RasterMapDensity) {
  if (view === "geographic") {
    await Promise.all([prewarmGeographicMapEngine(), loadGeographicCatalog(network)]);
    return;
  }
  const mapId = NETWORK_MAPS[network];
  await Promise.all([
    prepareSystemMap(mapId),
    ...MAP_MANIFESTS[mapId].rasterPlanes.map(plane => preloadRasterMapSource(rasterMapSource(mapId, plane, theme, density))),
  ]);
}

type SystemMapShellProps = RegisteredSystemMapProps;

/**
 * A hidden (preparing or warming) map, or one a view switch is replacing,
 * keeps its last render: the shell's selection, sheets and panels change on
 * every interaction, and re-rendering the map the rider cannot see cost a
 * third of a phone station tap. Its
 * dashboard data still arrives through context; the rest catches up when it
 * is shown.
 */
const FrozenWhileHidden = memo(
  function FrozenWhileHidden({ children }: { hidden: boolean; state?: string; children: ReactNode }) {
    return children;
  },
  (previous, next) => previous.hidden && next.hidden && previous.state === next.state,
);
/**
 * A switch between the System Map and the Map View (the toggle, or a stop or
 * notice opened on the Map View): the new view mounts out of sight while the
 * old one stays on screen; once the new one has drawn, it sweeps in over it
 * (`revealed`) and the old one is parked: kept mounted out of sight
 * (`display: none`, inert, not re-rendered), so going back needs no rebuild.
 * Only a view that has drawn is parked. A switch back during it drops the new view.
 *
 * A selection open before the switch is inherited until it changes: the new
 * view frames it without motion while out of sight, so the maps change in
 * place, and it goes on pulsing without another fast flash. One made with the
 * switch, or during it, is flown to and flashes as usual.
 */
type MapViewHandoff = {
  from: MapViewPreference;
  to: MapViewPreference;
  revealed: boolean;
  /** The new view was parked from an earlier visit, so it shows within a few frames. */
  parked: boolean;
};

/** The longest the old view waits for the new one to draw before the switch shows it anyway. */
const MAP_VIEW_HANDOFF_MAX_HOLD_MS = 2500;

const diagramReadySelector = (network: NetworkId) =>
  `.network-diagram-layer[data-network-map-layer="${network}"][data-map-ready="true"] .map-stage[data-raster-map-ready="true"]`;

type NetworkMapProps = SystemMapShellProps & {
  network: NetworkId;
  mobileAnnouncementVisible: boolean;
  onMapReady?: () => void;
  legendProps: Omit<NetworkMapLegendProps, "mode" | "closingSoon" | "mobileShown">;
  mobileLegendShown?: boolean;
  selectionAttentionGeneration?: number;
  selectionIntroKey?: string | null;
  preparingNetwork?: NetworkId | null;
  diagramData: Record<NetworkId, DashboardData>;
  diagramStations: Record<NetworkId, SystemMapShellProps["stations"]>;
  warmingNetwork?: NetworkId | null;
  onPreparedMapReady?: () => void;
  geographicFadeRef?: RefObject<MapFadeController | null>;
  /** Map View only: the TTC surface stop whose departures are open (plan 13, S3). */
  selectedSurfaceStopCode?: string | null;
  onSelectSurfaceStop?: (stopCode: string | null) => void;
  onOpenSurfaceRoute?: GeographicNetworkMapProps["onOpenSurfaceRoute"];
  /** Map View only: stops or a route an open panel shows (plan 14, U4). */
  surfaceSelection?: SurfaceMapSelection | null;
  /** Map View only: the route whose live vehicles alone it draws, while its View on Map is on. */
  vehicleFocus?: SurfaceSelectionRoute | null;
  /** Map View only: a map card's stop button, opening the stop with Back to the card. */
  onOpenStopFromMapCard?: (stopCode: string, card: SurfaceReturnCard, back: { title: string; detail: string }) => void;
  /** Map View only: the card a stop was opened from, kept marked while the stop is open. */
  heldMapCard?: SurfaceReturnCard | null;
  /** Map View only: Back to a card; the map reopens it once per object. */
  mapCardReopen?: { card: SurfaceReturnCard } | null;
  /** Map View only: that stop or route was stepped Back to, so it breathes without the fast flash. */
  resumesSurfaceSelection?: boolean;
  /** Map View only: TTC buses (plan 13, S5), the rider's toggle. */
  busesEnabled?: boolean;
  onToggleBuses?: () => void;
  goBusesEnabled?: boolean;
  onToggleGoBuses?: () => void;
  trainMarkersControl?: GeographicNetworkMapProps["trainMarkersControl"];
  layersSheetOpen?: boolean;
  onCloseLayersSheet?: () => void;
  onLayersCustomizedChange?: (customized: boolean) => void;
  /** A past notice Alert History shows on the Map View (plan 18): its chip, with Back to the history. */
  pastNotice?: { title: string; onBack: () => void } | null;
};

export function NetworkMap({
  network,
  mobileAnnouncementVisible,
  onMapReady,
  legendProps,
  mobileLegendShown,
  preparingNetwork,
  diagramData,
  diagramStations,
  warmingNetwork,
  onPreparedMapReady,
  geographicFadeRef,
  selectedSurfaceStopCode = null,
  onSelectSurfaceStop,
  onOpenSurfaceRoute,
  surfaceSelection = null,
  vehicleFocus = null,
  onOpenStopFromMapCard,
  heldMapCard = null,
  mapCardReopen = null,
  resumesSurfaceSelection = false,
  busesEnabled = false,
  onToggleBuses,
  goBusesEnabled = false,
  onToggleGoBuses,
  trainMarkersControl,
  layersSheetOpen = false,
  onCloseLayersSheet,
  onLayersCustomizedChange,
  pastNotice = null,
  ...shellProps
}: NetworkMapProps) {
  // Timed GO/UP markers keep moving toward their next station between polls.
  const estimatedTrainMarkers = useAdvancedTrainMarkers(
    shellProps.estimatedTrainMarkers ?? EMPTY_MARKERS,
    Boolean(shellProps.estimatedTrainsEnabled),
  );
  const props = estimatedTrainMarkers === shellProps.estimatedTrainMarkers
    ? shellProps
    : { ...shellProps, estimatedTrainMarkers };
  const isMapActive = props.isMapActive ?? (props.mapChromeVisible);

  const view: MapViewPreference = props.mapView === "geographic" ? "geographic" : "diagram";
  const focusKey = mapViewFocusKey({
    network,
    selection: props.selection,
    selectedStationId: props.selectedStationId,
    commutePathPreview: props.commutePathPreview,
    selectionAttentionGeneration: props.selectionAttentionGeneration ?? 0,
    selectedSurfaceStopCode,
    surfaceSelection,
  });
  // The view and focus last rendered, and whether the view inherited that focus.
  const [shown, setShown] = useState({ view, focusKey, inherited: false });
  const [handoff, setHandoff] = useState<MapViewHandoff | null>(null);
  // A map has drawn: before that (a stored view applied just after load) there is nothing to hold on screen.
  const [drawn, setDrawn] = useState(false);
  // Keep-alive status of the mounted Map View: only a map that reached "ready"
  // stays parked after leaving it; failed or cancelled loads unmount cleanly.
  const [geographicStatus, setGeographicStatus] = useState<"unmounted" | "loading" | "ready" | "error">("unmounted");
  // The System Map networks that have drawn since it mounted: with any, it stays parked while the Map View shows.
  const [diagramReady, setDiagramReady] = useState<Partial<Record<NetworkId, true>>>({});
  // The Map View built out of sight before its first open (map-view-build-ahead.ts),
  // until it has drawn and is parked. One that fails is dropped, and left to the rider's own open.
  const [buildAhead, setBuildAhead] = useState<"idle" | "building" | "failed">("idle");
  const cameraCommands = useViewCameraCommands(view, props);
  if (shown.view !== view || shown.focusKey !== focusKey) {
    const switched = shown.view !== view;
    setShown({ view, focusKey, inherited: switched && drawn && focusKey !== null && shown.focusKey === focusKey });
    // Asked back to the view still on screen: the one being prepared is dropped.
    if (switched) {
      const parked = view === "geographic" ? geographicStatus === "ready" : Boolean(diagramReady[network]);
      setHandoff(!drawn || handoff?.from === view ? null : { from: shown.view, to: view, revealed: false, parked });
    }
  }
  const inheritsSelection = shown.inherited && shown.view === view && shown.focusKey === focusKey;
  const handleMapReady = useCallback(() => {
    setDrawn(true);
    onMapReady?.();
  }, [onMapReady]);
  const handleDiagramReady = useCallback((ready: NetworkId) => {
    setDiagramReady(current => current[ready] ? current : { ...current, [ready]: true });
    handleMapReady();
  }, [handleMapReady]);
  const handleGeographicStatusChange = useCallback((status: "loading" | "ready" | "error") => {
    setGeographicStatus(status);
    if (status === "error") setBuildAhead(current => current === "building" ? "failed" : current);
  }, []);
  const reducedMotion = Boolean(props.reducedMotion);
  const revealIncomingView = useCallback(() => {
    setHandoff(current => !current || current.revealed ? current : { ...current, revealed: true });
  }, []);
  const handleGeographicSettled = useCallback(() => {
    setBuildAhead(current => current === "building" ? "idle" : current);
    revealIncomingView();
  }, [revealIncomingView]);

  // Hold the old view until the new one has drawn: the Map View reports it
  // (onSettled); a System Map is ready once its network's layer is, with its
  // artwork decoded. A slow source is shown anyway after the cap.
  const diagramLayerRef = useRef<HTMLDivElement | null>(null);
  const geographicLayerRef = useRef<HTMLDivElement | null>(null);
  const holdingFor = handoff && !handoff.revealed ? handoff.to : null;
  // Chrome that changes with the view waits too, and changes as the maps do.
  const holding = holdingFor !== null;
  const holdingParked = Boolean(handoff?.parked);
  useLayoutEffect(() => (holding ? holdMapViewSwitch({ parked: holdingParked }) : undefined), [holding, holdingParked]);
  // A Map View held on screen is out of use, all but its view toggle, which
  // keeps the rider's focus and shows the switch (an inert ancestor would blur it).
  const geographicHeld = handoff?.from === "geographic" && !handoff.revealed;
  useLayoutEffect(() => {
    const layer = geographicHeld ? geographicLayerRef.current : null;
    return layer ? inertAllBut(layer, layer.querySelector(".desktop-map-control-rail .map-view-toggle-btn")) : undefined;
  }, [geographicHeld]);
  useEffect(() => {
    if (!holdingFor) return;
    const cap = window.setTimeout(revealIncomingView, MAP_VIEW_HANDOFF_MAX_HOLD_MS);
    const layer = holdingFor === "diagram" ? diagramLayerRef.current : null;
    // A parked System Map is ready at once, but it first lays out again and
    // frames what it inherits (its own effects, then its resize observers
    // within the next frame), so it is checked from the second frame.
    let armed = false;
    const check = () => {
      if (armed && layer?.querySelector(diagramReadySelector(network))) revealIncomingView();
    };
    const observer = layer ? new MutationObserver(check) : null;
    if (layer) observer?.observe(layer, {
      subtree: true, attributes: true, attributeFilter: ["data-map-ready", "data-raster-map-ready"],
    });
    let frame = layer ? window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => {
        armed = true;
        check();
      });
    }) : null;
    return () => {
      window.clearTimeout(cap);
      observer?.disconnect();
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [holdingFor, network, revealIncomingView]);

  // Then one soft edge sweeps over the maps and the old one is parked. The Map
  // View is the opaque one, so it always does the moving part, in or out, above
  // a still System Map. Its toolbar is left out: the two toolbars share a place
  // and swap at once.
  const fading = handoff?.revealed ? handoff : null;
  useLayoutEffect(() => {
    if (!fading) return;
    const finish = () => setHandoff(current => current === fading ? null : current);
    // With reduced motion the views swap without a sweep, but not in the frame the
    // held chrome is released: the System Map reframes for the toolbar's place on
    // the next frame, which the Map View must still cover (as the sweep's first
    // frames do), or the map visibly jumps.
    if (reducedMotion || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      let frame = window.requestAnimationFrame(() => { frame = window.requestAnimationFrame(finish); });
      return () => window.cancelAnimationFrame(frame);
    }
    const geographicLayer = geographicLayerRef.current;
    const parts = (selector: string) => [...geographicLayer?.querySelectorAll<HTMLElement>(selector) ?? []];
    const maps = parts(".geographic-network-map > :not(.map-control-rail)");
    // Leaving the Map View, the layer deck under its toolbar fades
    // (motion.css keeps it shown as that toolbar swaps for the System Map's).
    const deck = fading.to === "diagram" ? parts(".geographic-network-map > .map-control-rail > .map-view-layers-row") : [];
    const fade = (elements: HTMLElement[]) => elements.map(element => {
      const animation = element.animate(
        fading.to === "geographic" ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }],
        { ...MAP_VIEW_CROSSFADE, fill: "both" },
      );
      animation.pause();
      return animation;
    });
    const sweep = geographicLayer && canSweepMapView()
      ? createMapViewSweep({ elements: maps, bounds: geographicLayer.getBoundingClientRect(), to: fading.to }) : null;
    const animations = [...sweep?.animations ?? fade(maps), ...fade(deck)];
    // The swap's own render takes a frame or two; the edge leaves once it is
    // over, so it never jumps ahead.
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => animations.forEach(animation => animation.play()));
    });
    void Promise.all(animations.map(animation => animation.finished)).then(finish, () => undefined);
    return () => {
      window.cancelAnimationFrame(frame);
      animations.forEach(animation => animation.cancel());
      sweep?.clear();
    };
  }, [fading, reducedMotion]);

  const roleOf = (layerView: MapViewPreference) =>
    !handoff ? undefined : layerView === handoff.from ? "leaving" as const : handoff.revealed ? undefined : "entering" as const;
  const diagramRole = roleOf("diagram");
  const geographicRole = roleOf("geographic");
  const diagramActive = view === "diagram" || handoff?.from === "diagram";
  const isDiagramParked = !diagramActive && Object.keys(diagramReady).length > 0;
  const geographicActive = view === "geographic" || handoff?.from === "geographic";
  // Opened while it is being built ahead, the same map goes on as the one the switch waits for.
  if (geographicActive && buildAhead === "building") setBuildAhead("idle");
  const isGeographicBuilding = !geographicActive && buildAhead === "building";
  const isGeographicParked = !geographicActive && !isGeographicBuilding && geographicStatus === "ready";
  const geographicMounted = geographicActive || isGeographicBuilding || isGeographicParked;
  if (!geographicMounted && geographicStatus !== "unmounted") {
    setGeographicStatus("unmounted");
  }

  const geographicOpened = view === "geographic" && geographicStatus === "ready";
  useEffect(() => {
    if (geographicOpened) rememberMapViewOpened();
  }, [geographicOpened]);
  // A way into the Map View builds it, on whatever is selected. One already parked is
  // prepared again, the same way, when the selection is not the one it last drew.
  const preparedFocusKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (view === "geographic" || isGeographicBuilding) preparedFocusKeyRef.current = focusKey;
  }, [focusKey, isGeographicBuilding, view]);
  const canBuildAhead = view === "diagram" && drawn && buildAhead === "idle" && !props.mobilePerformanceMode
    && (!geographicMounted || (isGeographicParked && focusKey !== null));
  useEffect(() => {
    if (!canBuildAhead) return;
    let cancelled = false;
    const unsubscribe = subscribeMapViewBuildRequests(() => {
      if (isGeographicParked && focusKey === preparedFocusKeyRef.current) return;
      void geographicMapReadyToBuild(network).then(ready => {
        if (ready && !cancelled) setBuildAhead("building");
      });
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [canBuildAhead, focusKey, isGeographicParked, network]);

  // Mobile memory safety: release a parked WebGL2 Map View, or a parked
  // System Map and its decoded rasters, when the tab is backgrounded so iOS
  // Safari memory stays bounded.
  useEffect(() => {
    if (!props.mobilePerformanceMode || !(isGeographicParked || isDiagramParked)) return;
    const releaseIfHidden = () => {
      if (document.visibilityState === "hidden") {
        if (isGeographicParked) setGeographicStatus("unmounted");
        if (isDiagramParked) setDiagramReady({});
      }
    };
    if (document.visibilityState === "hidden") {
      releaseIfHidden();
      return;
    }
    document.addEventListener("visibilitychange", releaseIfHidden);
    return () => document.removeEventListener("visibilitychange", releaseIfHidden);
  }, [props.mobilePerformanceMode, isGeographicParked, isDiagramParked]);

  const layerAttributes = (layerView: MapViewPreference, parkedAs: "parked" | "building" | null) => {
    const parked = parkedAs !== null;
    const role = parked ? undefined : roleOf(layerView);
    return {
      className: "map-view-layer",
      "data-map-view-layer": layerView,
      "data-map-view-handoff": role,
      "data-map-view-parked": parkedAs === "parked" ? "true" : parkedAs ?? undefined,
      "data-map-view-fading": !parked && handoff?.revealed ? "true" : undefined,
      // A Map View held on screen leaves its toggle in use (inertAllBut, above).
      "aria-hidden": parked || (role && !(layerView === "geographic" && role === "leaving" && !handoff?.revealed)) ? true : undefined,
      inert: parked || (Boolean(role) && !(layerView === "geographic" && role === "leaving" && !handoff?.revealed)),
    };
  };
  // The System Map's toolbar sits outside its layer (SharedMapControlRailProvider):
  // it stays while that map is on screen, and hands over when the other view shows.
  // Whose toolbar is on screen: the old view's while it is held, the new one's from the sweep.
  const toolbarOwner = handoff ? (handoff.revealed ? handoff.to : handoff.from) : view;
  const diagramRail = isDiagramParked ? "parked" as const
    : diagramRole === "entering" || (diagramRole === "leaving" && handoff?.revealed)
      ? "hidden" as const : diagramRole === "leaving" ? "held" as const : "shown" as const;

  return (
    <SharedMapControlRailProvider network={network} railState={diagramRail}>
      <ToggleFocusHandoff owner={toolbarOwner} geographicLayerRef={geographicLayerRef} />
      {diagramActive || isDiagramParked ? (
        <div ref={diagramLayerRef} {...layerAttributes("diagram", isDiagramParked ? "parked" : null)}>
          {/* Leaving and then parked, it keeps the render it left with until it is shown again. */}
          <FrozenWhileHidden hidden={diagramRole === "leaving" || isDiagramParked}>
            <DiagramNetworkMaps network={network} preparingNetwork={preparingNetwork} warmingNetwork={warmingNetwork}
              diagramData={diagramData} diagramStations={diagramStations}
              onMapReady={handleDiagramReady} onPreparedMapReady={onPreparedMapReady}
              props={diagramRole === "leaving" || isDiagramParked ? { ...props, ...cameraCommands.diagram, mapView: "diagram" }
                : { ...props, ...cameraCommands.diagram, inheritsSelection, viewSwitching: Boolean(handoff) }} />
          </FrozenWhileHidden>
        </div>
      ) : null}
      {geographicMounted ? (
        <div ref={geographicLayerRef} {...layerAttributes("geographic", isGeographicBuilding ? "building" : isGeographicParked ? "parked" : null)}>
          <FrozenWhileHidden
            hidden={geographicRole === "leaving" || isGeographicParked}
            state={isGeographicBuilding ? "building" : isGeographicParked ? "parked" : geographicRole ?? "active"}
          >
            <PreloadableGeographicMap
              network={network}
              networkFadeRef={geographicFadeRef}
              isDark={props.isDark}
              highContrast={Boolean(props.highContrast)}
              selectedStationId={props.selectedStationId}
              onSelectStationId={props.onSelectStationId}
              selectedSurfaceStopCode={selectedSurfaceStopCode}
              onSelectSurfaceStop={onSelectSurfaceStop}
              onOpenSurfaceRoute={onOpenSurfaceRoute}
              surfaceSelection={surfaceSelection}
              vehicleFocus={vehicleFocus}
              onOpenStopFromMapCard={onOpenStopFromMapCard}
              heldMapCard={heldMapCard}
              mapCardReopen={mapCardReopen}
              onOpenStationFromTrainCard={props.onOpenStationFromTrainCard}
              heldTrainKey={props.heldTrainKey}
              trainCardReopen={props.trainCardReopen}
              resumesSurfaceSelection={resumesSurfaceSelection}
              selection={props.selection}
              onSelectImpact={(next) => {
                if (!isRepeatMapSelection(props, next)) props.onSelectImpact(next);
              }}
              commutePathPreview={props.commutePathPreview}
              {...cameraCommands.geographic}
              reducedMotion={props.reducedMotion}
              onReady={isGeographicBuilding ? undefined : handleMapReady}
              dormant={isGeographicParked}
              onStatusChange={handleGeographicStatusChange}
              viewHandoff={isGeographicBuilding ? "building" : isGeographicParked ? undefined : geographicRole}
              inheritsSelection={isGeographicBuilding ? focusKey !== null : inheritsSelection && view === "geographic"}
              onSettled={handleGeographicSettled}
              onSwitchToDiagram={() => props.onMapViewChange?.("diagram")}
              isMapActive={!isGeographicParked && isMapActive}
              onNetworkChange={props.onNetworkChange}
              mapView={geographicRole === "leaving" ? "geographic" : props.mapView}
              onMapViewChange={props.onMapViewChange}
              estimatedTrainsEnabled={props.estimatedTrainsEnabled}
              estimatedTrainMarkers={props.estimatedTrainMarkers}
              selectionAttentionGeneration={props.selectionAttentionGeneration}
              selectionIntroKey={props.selectionIntroKey}
              mobilePerformanceMode={props.mobilePerformanceMode}
              layoutResetSignal={props.layoutResetSignal}
              busesEnabled={busesEnabled}
              onToggleBuses={onToggleBuses}
              goBusesEnabled={goBusesEnabled}
              onToggleGoBuses={onToggleGoBuses}
              trainMarkersControl={trainMarkersControl}
              layersSheetOpen={layersSheetOpen}
              onCloseLayersSheet={onCloseLayersSheet}
              onLayersCustomizedChange={isGeographicBuilding ? undefined : onLayersCustomizedChange}
            />
          </FrozenWhileHidden>
        </div>
      ) : null}
      {/* One route banner over both views and networks, as the toolbar is: a switch keeps it
          in place instead of mounting another that replays its entrance or sweeps in with it. */}
      {props.commutePathPreview && !props.selection ? (
        <CommutePathPreviewChip
          preview={props.commutePathPreview}
          wholeRoute={view === "geographic"}
          onShowPart={props.onShowCommutePart}
          onClear={props.onClearCommutePathPreview}
        />
      ) : pastNotice && !props.selection ? (
        <PastNoticeChip title={pastNotice.title} onBack={pastNotice.onBack} />
      ) : null}
      <NetworkMapLegend mode={network} closingSoon={mobileAnnouncementVisible} {...legendProps} mobileShown={mobileLegendShown} />
    </SharedMapControlRailProvider>
  );
}

type CameraCommands = Pick<SystemMapShellProps, "recenterSignal" | "zoomInSignal" | "zoomOutSignal">;

/**
 * The toolbar's Center and zoom commands are counters shared by both views.
 * Each view is given them as they stood at the last command made while it was
 * showing: a view kept out of sight would otherwise run the ones it missed as
 * it comes back, and move its own camera.
 */
function useViewCameraCommands(view: MapViewPreference, { recenterSignal, zoomInSignal, zoomOutSignal }: CameraCommands) {
  const [commands, setCommands] = useState<Record<MapViewPreference | "latest", CameraCommands>>(() => {
    const initial = { recenterSignal, zoomInSignal, zoomOutSignal };
    return { latest: initial, diagram: initial, geographic: initial };
  });
  const { latest } = commands;
  if (latest.recenterSignal !== recenterSignal || latest.zoomInSignal !== zoomInSignal || latest.zoomOutSignal !== zoomOutSignal) {
    const next = { recenterSignal, zoomInSignal, zoomOutSignal };
    setCommands({ ...commands, latest: next, [view]: next });
  }
  return commands;
}

const DESKTOP_VIEW_TOGGLE = ".desktop-map-control-rail .map-view-toggle-btn";

/**
 * When the toolbars swap (as the maps start to change, or at once when a switch is
 * turned back mid-sweep), a rider who switched from the keyboard keeps focus on
 * the view toggle, now the incoming toolbar's, ring and all. The outgoing
 * toggle may already be gone (a parked Map View drops its toolbar), so
 * whether a toggle had focus is kept from focus events. Rendered first, so its layout effect runs before any other
 * in the commit: Chromium blurs a toggle turned inert or hidden at the next
 * style update, which any later effect that reads layout forces.
 */
function ToggleFocusHandoff({ owner, geographicLayerRef }: {
  owner: MapViewPreference;
  geographicLayerRef: RefObject<HTMLDivElement | null>;
}) {
  const toggleFocusRef = useRef<{ visible: boolean } | null>(null);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      toggleFocusRef.current = target instanceof HTMLElement && target.matches(DESKTOP_VIEW_TOGGLE)
        ? { visible: target.matches(":focus-visible") } : null;
    };
    // Focus leaving for nothing is a real blur, unless the toggle went with its
    // toolbar: Chromium fires that focusout mid-commit, before this component's
    // layout effect has read the note, so it is cleared only once the commit is
    // over and only for a toggle still in the page. Focus moving on is followed by focusin.
    const onFocusOut = (event: FocusEvent) => {
      const target = event.target;
      if (event.relatedTarget || !(target instanceof Node)) return;
      queueMicrotask(() => { if (target.isConnected) toggleFocusRef.current = null; });
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);
  const ownerRef = useRef(owner);
  useLayoutEffect(() => {
    if (ownerRef.current === owner) return;
    ownerRef.current = owner;
    const hadFocus = toggleFocusRef.current;
    const active = document.activeElement;
    // Only focus still on the outgoing toggle, or lost with it, moves.
    if (!hadFocus || (active instanceof HTMLElement && active !== document.body && !active.matches(DESKTOP_VIEW_TOGGLE))) return;
    const geographicLayer = geographicLayerRef.current;
    const incoming = [...document.querySelectorAll<HTMLElement>(DESKTOP_VIEW_TOGGLE)]
      .find(toggle => toggle !== active && (owner === "geographic") === Boolean(geographicLayer?.contains(toggle)));
    // A programmatic focus alone may not match :focus-visible.
    incoming?.focus({ preventScroll: true, focusVisible: hadFocus.visible } as FocusOptions);
  }, [owner, geographicLayerRef]);
  return null;
}

function DiagramNetworkMaps({ network, preparingNetwork, warmingNetwork, diagramData, diagramStations, onMapReady, onPreparedMapReady, props }: {
  network: NetworkId;
  preparingNetwork?: NetworkId | null;
  warmingNetwork?: NetworkId | null;
  diagramData: Record<NetworkId, DashboardData>;
  diagramStations: Record<NetworkId, SystemMapShellProps["stations"]>;
  onMapReady?: (network: NetworkId) => void;
  onPreparedMapReady?: () => void;
  props: SystemMapShellProps;
}) {
  const [mountedNetworks, setMountedNetworks] = useState<NetworkId[]>([network]);
  const networks = Array.from(new Set([...mountedNetworks, network,
    ...(preparingNetwork ? [preparingNetwork] : []), ...(warmingNetwork ? [warmingNetwork] : [])]));
  if (networks.length !== mountedNetworks.length) setMountedNetworks(networks);
  const [readyNetworks, setReadyNetworks] = useState({ ttc: false, regional: false });
  // Keep the prepared hit targets intact across swaps. Visibility pauses hidden
  // motion in CSS; changing reducedMotion here would rebuild the SVG overlays.
  const callbacks = useRef(props);
  useLayoutEffect(() => { callbacks.current = props; });
  const selectImpact = useCallback<SystemMapShellProps["onSelectImpact"]>((selection) => {
    if (!isRepeatMapSelection(callbacks.current, selection)) callbacks.current.onSelectImpact(selection);
  }, []);
  const selectStation = useCallback<SystemMapShellProps["onSelectStationId"]>(station => callbacks.current.onSelectStationId(station), []);
  const changeNetwork = useCallback((next: NetworkId) => callbacks.current.onNetworkChange?.(next), []);
  const changeView = useCallback<NonNullable<SystemMapShellProps["onMapViewChange"]>>(view => callbacks.current.onMapViewChange?.(view), []);
  const markReady = useCallback((ready: NetworkId) =>
    setReadyNetworks(current => current[ready] ? current : { ...current, [ready]: true }), []);
  const readyCallbacks = useMemo(() => ({ ttc: () => markReady("ttc"), regional: () => markReady("regional") }), [markReady]);
  const isMapActive = props.isMapActive ?? props.mapChromeVisible;
  useEffect(() => {
    if (readyNetworks[network]) onMapReady?.(network);
    if (preparingNetwork && readyNetworks[preparingNetwork]) onPreparedMapReady?.();
  }, [readyNetworks, network, preparingNetwork, onMapReady, onPreparedMapReady]);
  // Each network's map from the registry; a hidden (preparing) one keeps no selection.
  const renderDiagram = (diagramNetwork: NetworkId, preparing: boolean) => (
    <RegisteredSystemMap
      mapId={NETWORK_MAPS[diagramNetwork]}
      {...props}
      stations={diagramStations[diagramNetwork]}
      onSelectImpact={selectImpact}
      onSelectStationId={selectStation}
      // The route banner is NetworkMap's; unused here, and unstable from the shell.
      onClearCommutePathPreview={undefined}
      onShowCommutePart={undefined}
      onNetworkChange={props.onNetworkChange ? changeNetwork : undefined}
      onMapViewChange={props.onMapViewChange ? changeView : undefined}
      estimatedTrainMarkers={props.estimatedTrainsEnabled ? props.estimatedTrainMarkers : EMPTY_MARKERS}
      selection={preparing ? null : props.selection}
      selectedStationId={preparing ? null : props.selectedStationId}
      commutePathPreview={preparing ? null : props.commutePathPreview}
      inheritsSelection={!preparing && Boolean(props.inheritsSelection)}
      deferInitialEntrance={preparing ? false : props.deferInitialEntrance}
      isMapActive={!preparing && isMapActive}
      cameraCommandsEnabled={!preparing}
      onReady={readyCallbacks[diagramNetwork]}
    />
  );

  return networks.map(diagramNetwork => {
    const preparing = diagramNetwork !== network;
    return (
      <div key={diagramNetwork} className="network-diagram-layer" data-network-map-layer={diagramNetwork}
        data-map-ready={readyNetworks[diagramNetwork] ? "true" : undefined}
        data-map-variant={`${props.highContrast ? "high-contrast" : props.isDark ? "dark" : "light"}:${props.mobilePerformanceMode ? "mobile" : "balanced"}`}
        data-preparing={preparing ? "true" : undefined} aria-hidden={preparing || undefined} inert={preparing}>
        <DataProvider data={diagramData[diagramNetwork]}>
          <FrozenWhileHidden hidden={preparing}>
            {renderDiagram(diagramNetwork, preparing)}
          </FrozenWhileHidden>
        </DataProvider>
      </div>
    );
  });
}
