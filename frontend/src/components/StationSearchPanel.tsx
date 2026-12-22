"use client";

import Image from "next/image";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MutableRefObject, ReactNode } from "react";
import { ArrowLeft, Bookmark, Bus, ChevronRight, LoaderCircle, Megaphone, Navigation, Search, X } from "lucide-react";
import { useDashboardData } from "../app/DataContext";
import { cachedStreetcarCatalog, streetcarStopByCode } from "../app/geographic-surface-catalog";
import { surfaceStopCodeFromQuery } from "../app/surface-stop-arrivals";
import {
  searchSurfaceRoutes,
  searchSurfaceStops,
  type SurfaceSearchRoute,
  type SurfaceSearchStop,
} from "../app/surface-search";
import { useSurfaceSearchIndexes } from "../hooks/useSurfaceSearchIndexes";
import { SurfaceRouteResult, SurfaceStopGroupResult, surfaceRouteBadgeStyle, type ResultKeyboard } from "./SurfaceSearchResults";
import { goNoticeRouteBadgeStyle } from "../app/go-bus-route-colors";
import { StopsNearMe } from "./StopsNearMe";
import { searchPlaceStore } from "../app/search-return";
import {
  IMPACT_SEARCH_CATEGORIES,
  matchImpactCategories,
  searchDashboardImpacts,
  type ImpactSearchResult,
} from "../app/alert-search";
import type { ImpactKind, ImpactSelection } from "../app/linewatch-data";
import {
  buildNetworkStationLineGroups,
  searchStationsAcrossNetworks,
  stationSearchLineById,
  countStationAmenities,
  hasActiveAmenityFilters,
  type NetworkStationLineGroup,
  type StationSearchLine,
  type StationSearchCatalogs,
  type StationAmenityFilter,
  type StationAmenityFilterKey,
} from "../app/station-search";
import {
  type StationSummary,
  isStationWheelchairAccessible,
  isStationElevatorAccessible,
  isStationWashroomAvailable,
  isStationParkingAvailable,
  isStationBicycleLockupAvailable,
  isStationBicycleRepairAvailable,
  isStationBikeShareAvailable,
  isStationPpudoAvailable,
} from "../app/station-data";
import { stationImpactKindsByStation } from "../app/station-impact-types";
import { getSurfaceNotices, isGoBusNotice, type SurfaceNoticeDetail, type SurfaceNoticeResponse } from "../app/surface-notice-data";
import { noticeHasSurfaceTarget, surfaceNoticeMapTarget, type SurfaceNoticeMapTarget } from "../app/surface-notice-target";
import { ImpactCardMapButton } from "./ImpactCardFields";
import { commuteStatusText, type AccountSavedCommute } from "../app/commute-data";
import type { NetworkId } from "../app/regional-data";
import {
  matchGlobalDestinations,
  searchSavedCommutes,
  searchSurfaceNotices,
  searchTransitLines,
  SEARCH_GROUP_LIMIT,
  capSearchGroup,
  orderSearchGroups,
  SEARCH_PLACEHOLDER,
  SEARCH_PLACEHOLDER_COMPACT,
  type GlobalDestinationView,
  type SearchGroupTier,
} from "../app/unified-search";
import { ImpactTypeIcon } from "./ImpactTypeIcon";
import { SearchReturnIcon } from "./SearchReturnIcon";
import { CompactImpactLocation, LineBadge } from "./ImpactCardFields";
import { InlineCount } from "./InlineCount";
import { TransitLineBadge } from "./TransitLineBadge";
import { StationImpactTypeBadges } from "./StationImpactTypeBadges";
import { StationOutageBadge } from "./StationOutageBadge";

const BROWSE_IMPACT_CATEGORIES = (
  ["suspension", "delay", "planned-closure", "reduced-speed-zone"] satisfies ImpactKind[]
).map((kind) => IMPACT_SEARCH_CATEGORIES.find((category) => category.kind === kind)!);

type Props = {
  open: boolean;
  isClosing?: boolean;
  stationCatalogs: StationSearchCatalogs;
  currentNetwork: NetworkId;
  selectedStationId: string | null;
  onSelectStation: (stationId: string, networkId: NetworkId) => void;
  onSelectImpact: (selection: NonNullable<ImpactSelection>) => void;
  onOpenImpactCategory: (kind: ImpactKind) => void;
  onClose: () => void;
  desktopReturnLabel?: string;
  desktopReturnDestination?: string;
  onDismiss?: () => void;
  onClosedFocusTarget?: () => void;
  /** Controlled search query — owned by the header input bar */
  query: string;
  onQueryChange: (value: string) => void;
  /** Ref forwarded from the header input so keyboard nav can focus it */
  inputRef: React.RefObject<HTMLInputElement | null>;
  /** The panel fills this ref with its keydown handler so the shell can wire it to the header input */
  keyDownHandlerRef?: React.MutableRefObject<((event: React.KeyboardEvent<HTMLInputElement>) => void) | null>;
  isMobile: boolean;
  externalMobileInput?: boolean;
  authenticated: boolean;
  savedStationKeys: Set<string>;
  pendingSavedStationIds: Set<string>;
  onToggleSavedStation: (stationId: string, networkId: NetworkId) => void;
  onRequestSignIn: () => void;
  savedCommutes: AccountSavedCommute[];
  surfaceSearchEnabled: boolean;
  /** Preloaded notices for `currentNetwork` from the shell so network switches render immediately. */
  prefetchedSurfaceNotices?: SurfaceNoticeResponse | null;
  onOpenDestination: (view: GlobalDestinationView) => void;
  onOpenSavedCommute: (commuteId: string) => void;
  onOpenSurfaceNotice: (notice: SurfaceNoticeDetail) => void;
  /** A notice row's View (plan 15, L4): shows its stops or route on the Map View. */
  onViewSurfaceNotice?: (notice: SurfaceNoticeDetail, target: SurfaceNoticeMapTarget) => void;
  /**
   * Opens a surface stop's departures by stop number (plan 13, S3): a TTC
   * stop, or a GO bus stop; the network defaults to the current one.
   */
  onOpenSurfaceStop?: (stopCode: string, network?: NetworkId, position?: { lon: number; lat: number }) => void;
  /** Opens a surface route's panel (plan 14, U3 and U5). */
  onOpenSurfaceRoute?: (route: SurfaceSearchRoute) => void;
  expandedLineId?: string | null;
  onExpandedLineIdChange?: (lineId: string | null) => void;
};

function ImpactSearchButton({
  result,
  onSelect,
  buttonRef,
  onKeyDown,
}: {
  result: ImpactSearchResult;
  onSelect: (selection: NonNullable<ImpactSelection>) => void;
  buttonRef?: (element: HTMLButtonElement | null) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={`global-search-impact-result ${result.categoryKind}`}
      onClick={() => onSelect(result.selection)}
      onKeyDown={onKeyDown}
      aria-label={`${result.categoryLabel}: Line ${result.lineNumber}, ${result.title}, ${result.location}`}
    >
      <span className="global-search-impact-icon" aria-hidden="true">
        <ImpactTypeIcon kind={result.categoryKind} size={17} />
      </span>
      <span className="global-search-impact-copy">
        <span className="global-search-impact-heading">
          <LineBadge lineId={result.lineId} lineNumber={result.lineNumber} />
          <strong>{result.title}</strong>
        </span>
        <span className="global-search-impact-location">
          <CompactImpactLocation location={result.location} direction={result.displayDirection} />
          {result.displayDirection ? <span className="global-search-impact-direction">{result.displayDirection}</span> : null}
        </span>
        {result.activeNow || result.shuttle || result.nightly ? (
          <span className="global-search-impact-badges">
            {result.activeNow ? <span>Active Now</span> : null}
            {result.shuttle ? <span>Shuttle</span> : null}
            {result.nightly ? <span>Nightly</span> : null}
          </span>
        ) : null}
      </span>
      <ChevronRight size={17} aria-hidden="true" />
    </button>
  );
}

const MAX_NOTICE_ROUTE_BADGES = 3;

/** A notice row's routes as badges, like the line badge on an alert row; the text line still names every route. */
function NoticeRouteBadges({ routeIds, regional }: { routeIds: readonly string[]; regional: boolean }) {
  if (routeIds.length === 0) return null;
  const shown = routeIds.slice(0, MAX_NOTICE_ROUTE_BADGES);
  return (
    <span className="surface-search-route-badges global-search-notice-routes">
      <span className="sr-only">{routeIds.length === 1 ? "Route" : "Routes"} {routeIds.join(", ")}: </span>
      {shown.map((route) => (
        <span
          key={route}
          aria-hidden="true"
          className="surface-search-route-badge"
          style={regional ? goNoticeRouteBadgeStyle(route) : surfaceRouteBadgeStyle({ network: "ttc", route, color: "", textColor: "" }, 1.5)}
        >
          {route}
        </span>
      ))}
      {routeIds.length > shown.length ? <span className="surface-search-route-more" aria-hidden="true">+{routeIds.length - shown.length}</span> : null}
    </span>
  );
}

function lineById(lineId: string) {
  return stationSearchLineById(lineId);
}

function StationLineBadge({ line, size = 18 }: { line: StationSearchLine; size?: number }) {
  return <TransitLineBadge lineId={line.id} lineNumber={line.number} lineName={line.name} size={size} />;
}

function GlobalDestinationBadge({ view, network }: { view: GlobalDestinationView; network?: NetworkId }) {
  if (view === "accessibility-outages") {
    return (
      <span className="global-search-resource-icon global-search-resource-icon--standard">
        <Image
          src="/assets/linewatch/accessibility-alert.svg"
          alt=""
          width={24}
          height={24}
          aria-hidden="true"
        />
      </span>
    );
  }

  const Icon = view === "commutes"
    ? Navigation
    : view === "my-stations"
      ? Bookmark
      : (view === "surface-notices" && network === "regional" ? Megaphone : Bus);

  return (
    <span className="global-search-resource-icon">
      <Icon size={18} aria-hidden="true" />
    </span>
  );
}

function StationMetaFlags({ station, impactKinds }: { station: StationSummary; impactKinds: ImpactKind[] }) {
  const outageCounts = station.accessOutageCounts ?? { elevator: 0, escalator: 0 };
  const hasAccessOutages = outageCounts.elevator > 0 || outageCounts.escalator > 0;

  if (impactKinds.length === 0 && !hasAccessOutages) {
    return null;
  }

  return (
    <span className="station-search-flags">
      <StationImpactTypeBadges kinds={impactKinds} />
      {outageCounts.elevator > 0 ? (
        <StationOutageBadge assetType="elevator" count={outageCounts.elevator} />
      ) : null}
      {outageCounts.escalator > 0 ? (
        <StationOutageBadge assetType="escalator" count={outageCounts.escalator} />
      ) : null}
    </span>
  );
}

function StationButton({
  station,
  networkId,
  impactKinds,
  selected,
  onSelect,
  buttonRef,
  onKeyDown,
  saved,
  pending,
  authenticated,
  onToggleSaved,
  onRequestSignIn,
  activeLineId,
  activeFilters,
}: {
  station: StationSummary;
  networkId: NetworkId;
  impactKinds: ImpactKind[];
  selected: boolean;
  onSelect: (stationId: string, networkId: NetworkId) => void;
  buttonRef?: (element: HTMLButtonElement | null) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  saved: boolean;
  pending: boolean;
  authenticated: boolean;
  onToggleSaved: (stationId: string, networkId: NetworkId) => void;
  onRequestSignIn: () => void;
  activeLineId?: string | null;
  activeFilters?: StationAmenityFilter;
}) {
  const allLines = station.lineIds
    .map((lineId) => lineById(lineId))
    .filter((line): line is StationSearchLine => Boolean(line));

  const displayLines = activeLineId
    ? allLines.filter((line) => line.id !== activeLineId)
    : allLines;

  const isWheelchair = station.wheelchairAccessible ?? isStationWheelchairAccessible(station.id, station.lineIds, networkId);
  const hasElevator = station.hasElevator ?? isStationElevatorAccessible(station.id, station.lineIds, networkId);
  const hasWashroom = station.hasWashroom ?? isStationWashroomAvailable(station.id, networkId);
  const hasParking = station.hasParking ?? isStationParkingAvailable(station.id, networkId);
  const hasBicycleLockup = station.hasBicycleLockup ?? isStationBicycleLockupAvailable(station.id, networkId);
  const hasBicycleRepair = station.hasBicycleRepair ?? isStationBicycleRepairAvailable(station.id, networkId);
  const hasBikeShare = station.hasBikeShare ?? isStationBikeShareAvailable(station.id, networkId);
  const hasPpudo = station.hasPpudo ?? isStationPpudoAvailable(station.id, networkId);

  const hasFilterActive = hasActiveAmenityFilters(activeFilters ?? {});

  const showWheelchair = hasFilterActive ? Boolean(activeFilters?.wheelchair && isWheelchair) : isWheelchair;
  const showElevator = hasFilterActive ? Boolean(activeFilters?.elevator && hasElevator) : false;
  const showWashroom = hasFilterActive ? Boolean(activeFilters?.washroom && hasWashroom) : false;
  const showParking = hasFilterActive ? Boolean(activeFilters?.parking && hasParking) : false;
  const showBicycleLockup = hasFilterActive ? Boolean(activeFilters?.bicycleLockup && hasBicycleLockup) : false;
  const showBicycleRepair = hasFilterActive ? Boolean(activeFilters?.bicycleRepair && hasBicycleRepair) : false;
  const showBikeShare = hasFilterActive ? Boolean(activeFilters?.bikeShare && hasBikeShare) : false;
  const showPpudo = hasFilterActive ? Boolean(activeFilters?.ppudo && hasPpudo) : false;

  const hasVisibleAmenities = showWheelchair || showElevator || showWashroom || showParking || showBicycleLockup || showBicycleRepair || showBikeShare || showPpudo;

  let accessibilityLabel = "";
  if (isWheelchair) accessibilityLabel += " (Wheelchair Accessible)";
  if (hasElevator) accessibilityLabel += " (Elevator Access)";
  if (hasWashroom) accessibilityLabel += " (Washrooms Available)";
  if (hasParking) accessibilityLabel += " (Parking Available)";
  if (hasBicycleLockup) accessibilityLabel += " (Bicycle Lock-up Available)";
  if (hasBicycleRepair) accessibilityLabel += " (Bicycle Repair Stand Available)";
  if (hasBikeShare) accessibilityLabel += " (Bike Share Available)";
  if (hasPpudo) accessibilityLabel += " (Passenger Pick-up/Drop-off Available)";

  return (
    <div className="station-search-station-row">
      <button
        ref={buttonRef}
        onKeyDown={onKeyDown}
        type="button"
        className={`station-search-station ${selected ? "selected" : ""}`}
        onClick={() => onSelect(station.id, networkId)}
        aria-current={selected ? "true" : undefined}
        aria-label={`${station.name} ${networkId === "ttc" ? "TTC" : "GO and UP"} station search result${accessibilityLabel}`}
      >
        <span className="min-w-0 flex flex-col justify-center">
          <span className="station-search-station-header flex items-center gap-1.5 flex-wrap">
            <span className="station-search-station-name">{station.name}</span>
            {displayLines.length > 0 && (
              <span className="station-search-line-badges inline-flex items-center gap-1 shrink-0">
                {displayLines.map((line) => (
                  <StationLineBadge key={line.id} line={line} size={18} />
                ))}
              </span>
            )}
          </span>
          {hasVisibleAmenities && (
            <span className="station-search-amenities flex items-center gap-1.5 flex-wrap mt-0.5">
              {!hasFilterActive && showWheelchair && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400" title="Wheelchair accessible">
                  <Image
                    src="/assets/linewatch/accessible.svg"
                    alt=""
                    width={13}
                    height={13}
                    className="h-[13px] w-[13px] rounded-[2px] opacity-80 drop-shadow-[0_0_1px_rgba(0,130,201,0.22)] dark:drop-shadow-[0_0_1.5px_rgba(0,130,201,0.3)]"
                    aria-hidden="true"
                  />
                  <span>Accessible</span>
                </span>
              )}
              {hasFilterActive && showWheelchair && (
                <span className="inline-flex items-center gap-1 rounded bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-bold text-blue-600 dark:text-blue-400" title="Wheelchair accessible">
                  <Image src="/assets/linewatch/accessible.svg" alt="" width={12} height={12} className="h-3 w-3 rounded-[2px] shrink-0" aria-hidden="true" />
                  <span>Accessible</span>
                </span>
              )}
              {hasFilterActive && showElevator && (
                <span className="inline-flex items-center gap-1 rounded bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-bold text-sky-600 dark:text-sky-400" title="Elevator available">
                  <Image src="/assets/linewatch/outages/elevator.svg" alt="" width={12} height={12} className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Elevator</span>
                </span>
              )}
              {hasFilterActive && showWashroom && (
                <span className="inline-flex items-center gap-1 rounded bg-slate-500/10 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300" title="Washrooms available">
                  <Image src="/assets/linewatch/washroom.svg" alt="" width={12} height={12} className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Washrooms</span>
                </span>
              )}
              {hasFilterActive && showParking && (
                <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400" title="Parking available">
                  <Image src="/assets/linewatch/parking.svg" alt="" width={12} height={12} className="h-3 w-3 rounded-full shrink-0" aria-hidden="true" />
                  <span>Parking</span>
                </span>
              )}
              {hasFilterActive && showBicycleLockup && (
                <span className="inline-flex items-center gap-1 rounded bg-slate-500/10 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300" title="Bicycle lock-up available">
                  <Image src="/assets/linewatch/bicycle-lockup.svg" alt="" width={12} height={12} className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Bike Lock-up</span>
                </span>
              )}
              {hasFilterActive && showBicycleRepair && (
                <span className="inline-flex items-center gap-1 rounded bg-slate-500/10 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300" title="Bicycle repair stand available">
                  <Image src="/assets/linewatch/bicycle-repair.svg" alt="" width={12} height={12} className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Bike Repair</span>
                </span>
              )}
              {hasFilterActive && showBikeShare && (
                <span className="inline-flex items-center gap-1 rounded bg-teal-500/10 px-1.5 py-0.5 text-[10px] font-bold text-teal-600 dark:text-teal-400" title="Bike Share Toronto available">
                  <Image src="/assets/linewatch/bike-share-toronto.svg" alt="" width={12} height={12} className="h-3 w-3 rounded-full shrink-0" aria-hidden="true" />
                  <span>Bike Share</span>
                </span>
              )}
              {hasFilterActive && showPpudo && (
                <span className="inline-flex items-center gap-1 rounded bg-slate-500/10 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300" title="Passenger pick-up / drop-off available">
                  <Image src="/assets/linewatch/passenger-pick-up.svg" alt="" width={12} height={12} className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Pick-up / Drop-off</span>
                </span>
              )}
            </span>
          )}
        </span>
        <span className="station-search-end flex items-center gap-2 shrink-0 justify-end" aria-hidden="true">
          <StationMetaFlags station={station} impactKinds={impactKinds} />
        </span>
      </button>
      <button
        type="button"
        className={`station-search-bookmark${saved ? " saved" : ""}`}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          if (!authenticated) {
            onRequestSignIn();
            return;
          }
          onToggleSaved(station.id, networkId);
        }}
        disabled={pending}
        aria-pressed={saved}
        aria-label={`${saved ? "Remove" : "Save"} ${station.name} (${networkId === "ttc" ? "TTC" : "GO/UP"}) ${saved ? "from" : "to"} My Stations`}
      >
        {pending ? <LoaderCircle size={18} className="station-search-bookmark-spinner" /> : <Bookmark size={19} fill={saved ? "currentColor" : "none"} />}
      </button>
    </div>
  );
}

/** The open panel's scroller: the results, or the empty box's list. One panel renders at a time. */
function searchPanelScroller(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return document.getElementById("station-search-panel")
    ?.querySelector<HTMLElement>(".station-search-results, .station-search-lines-column") ?? null;
}

export function StationSearchPanel({
  open,
  isClosing = false,
  stationCatalogs,
  currentNetwork,
  onViewSurfaceNotice,
  selectedStationId,
  onSelectStation,
  onSelectImpact,
  onOpenImpactCategory,
  onClose,
  desktopReturnLabel = "Back to previous page",
  desktopReturnDestination = "status",
  onDismiss,
  onClosedFocusTarget,
  query,
  onQueryChange,
  inputRef,
  keyDownHandlerRef,
  isMobile,
  externalMobileInput = false,
  authenticated,
  savedStationKeys,
  pendingSavedStationIds,
  onToggleSavedStation,
  onRequestSignIn,
  savedCommutes,
  surfaceSearchEnabled,
  prefetchedSurfaceNotices = null,
  onOpenDestination,
  onOpenSavedCommute,
  onOpenSurfaceNotice,
  onOpenSurfaceStop,
  onOpenSurfaceRoute,
  expandedLineId: propExpandedLineId,
  onExpandedLineIdChange,
}: Props) {
  const dashboardData = useDashboardData();
  const searchPlaceholder = isMobile ? SEARCH_PLACEHOLDER_COMPACT : SEARCH_PLACEHOLDER;
  const stationImpactKinds = useMemo(
    () => stationImpactKindsByStation(dashboardData),
    [dashboardData],
  );
  const [internalExpandedLineId, setInternalExpandedLineId] = useState<string | null>(null);
  const expandedLineId = propExpandedLineId !== undefined ? propExpandedLineId : internalExpandedLineId;
  const setExpandedLineId = (valOrFn: string | null | ((prev: string | null) => string | null)) => {
    const next = typeof valOrFn === "function" ? valOrFn(expandedLineId) : valOrFn;
    if (onExpandedLineIdChange) {
      onExpandedLineIdChange(next);
    } else {
      setInternalExpandedLineId(next);
    }
  };
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [amenityFilters, setAmenityFilters] = useState<StationAmenityFilter>({});

  const toggleAmenityFilter = (key: StationAmenityFilterKey) => {
    setAmenityFilters((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const clearAmenityFilters = () => {
    setAmenityFilters({});
  };

  const currentStations = stationCatalogs[currentNetwork];
  const currentAmenityCounts = useMemo(
    () => countStationAmenities(currentStations, currentNetwork),
    [currentNetwork, currentStations],
  );
  const hasActiveFilters = hasActiveAmenityFilters(amenityFilters);

  const stationResults = useMemo(
    () => searchStationsAcrossNetworks(stationCatalogs, currentNetwork, query, 16, amenityFilters),
    [amenityFilters, currentNetwork, query, stationCatalogs],
  );
  const savedStationResults = useMemo(
    () => stationResults.filter((result) => savedStationKeys.has(`${result.networkId}:${result.station.id}`)),
    [savedStationKeys, stationResults],
  );
  const otherStationResults = useMemo(
    () => stationResults.filter((result) => !savedStationKeys.has(`${result.networkId}:${result.station.id}`)),
    [savedStationKeys, stationResults],
  );
  const lineResults = useMemo(
    () => searchTransitLines(
      [...new Set(Object.values(stationCatalogs).flatMap((stations) => stations.flatMap((station) => station.lineIds)))],
      query,
    ).sort((a, b) => {
      const aNetwork: NetworkId = a.line.id.startsWith("regional-") ? "regional" : "ttc";
      const bNetwork: NetworkId = b.line.id.startsWith("regional-") ? "regional" : "ttc";
      if (a.score !== b.score) return a.score - b.score;
      if (aNetwork !== bNetwork) return aNetwork === currentNetwork ? -1 : 1;
      return a.line.name.localeCompare(b.line.name);
    }),
    [currentNetwork, query, stationCatalogs],
  );
  const destinationResults = useMemo(() => matchGlobalDestinations(query, currentNetwork), [currentNetwork, query]);
  const savedCommuteResults = useMemo(
    () => searchSavedCommutes(savedCommutes, query, undefined, commuteStatusText),
    [query, savedCommutes],
  );
  const [fetchedSurfaceNotices, setFetchedSurfaceNotices] = useState<{
    network: NetworkId;
    notices: SurfaceNoticeDetail[];
  } | null>(null);
  const surfaceNoticesRequestedNetworkRef = useRef<NetworkId | null>(null);
  const surfaceNotices = useMemo(() => {
    if (prefetchedSurfaceNotices) {
      return prefetchedSurfaceNotices.fresh ? prefetchedSurfaceNotices.notices : [];
    }
    return fetchedSurfaceNotices?.network === currentNetwork ? fetchedSurfaceNotices.notices : [];
  }, [currentNetwork, fetchedSurfaceNotices, prefetchedSurfaceNotices]);
  // Stops and routes from the search index (plan 14, U3), loaded the first
  // time search opens. "Show All" builds more rows only for its own group.
  const surfaceIndexes = useSurfaceSearchIndexes(open && Boolean(onOpenSurfaceStop));
  const [expandedSurfaceGroups, setExpandedSurfaceGroups] = useState<{ query: string; stops: boolean; routes: boolean; places: string[] }>(
    { query: "", stops: false, routes: false, places: [] },
  );
  const surfaceExpansion = expandedSurfaceGroups.query === query ? expandedSurfaceGroups : { query, stops: false, routes: false, places: [] };
  const updateSurfaceExpansion = (change: Partial<typeof surfaceExpansion>) => setExpandedSurfaceGroups({ ...surfaceExpansion, ...change });
  const surfaceStopSearch = useMemo(
    () => (onOpenSurfaceStop && surfaceIndexes.length > 0
      ? searchSurfaceStops(surfaceIndexes, query, currentNetwork, surfaceExpansion.stops ? 50 : SEARCH_GROUP_LIMIT)
      : { groups: [], total: 0, exactNumber: false }),
    [currentNetwork, onOpenSurfaceStop, query, surfaceExpansion.stops, surfaceIndexes],
  );
  const surfaceRouteResults = useMemo(
    () => (onOpenSurfaceRoute && surfaceIndexes.length > 0 ? searchSurfaceRoutes(surfaceIndexes, query, currentNetwork) : []),
    [currentNetwork, onOpenSurfaceRoute, query, surfaceIndexes],
  );
  const surfaceRouteLookup = useMemo(() => {
    const byKey = new Map(surfaceIndexes.flatMap((index) => index.routes.map((route) => [`${route.network}:${route.route}`, route] as const)));
    return (network: NetworkId, route: string) => byKey.get(`${network}:${route}`) ?? null;
  }, [surfaceIndexes]);
  // A typed TTC stop number the index has no exact match for (not loaded yet,
  // offline, or not a stop) still opens that number: the stop panel names it
  // from the streetcar catalog, or says it is not in the TTC stop list.
  const surfaceStopResult = useMemo(() => {
    const stopCode = onOpenSurfaceStop && currentNetwork === "ttc" && !surfaceStopSearch.exactNumber
      ? surfaceStopCodeFromQuery(query)
      : null;
    if (!stopCode) return null;
    const streetcars = cachedStreetcarCatalog();
    const known = streetcars ? streetcarStopByCode(streetcars, stopCode) : null;
    return { stopCode, name: known?.properties.name ?? null, routes: known?.properties.routes ?? [] };
  }, [currentNetwork, onOpenSurfaceStop, query, surfaceStopSearch.exactNumber]);
  const surfaceNoticeResults = useMemo(
    () => searchSurfaceNotices(surfaceNotices, query),
    [query, surfaceNotices],
  );
  const impactGroups = useMemo(
    () => searchDashboardImpacts(dashboardData, currentStations, query),
    [currentStations, dashboardData, query],
  );
  const matchedCategories = useMemo(() => matchImpactCategories(query), [query]);
  const lineGroups = useMemo(
    () => buildNetworkStationLineGroups(stationCatalogs, currentNetwork, amenityFilters),
    [amenityFilters, currentNetwork, stationCatalogs],
  );
  const networkResultOrder: NetworkId[] = currentNetwork === "ttc"
    ? ["ttc", "regional"]
    : ["regional", "ttc"];
  const isExpanded = Boolean(expandedLineId) && !query.trim();
  const stationsColumnRef = useRef<HTMLDivElement>(null);

  const resultButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const quickButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lineTriggerRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const stationButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const mobileInputRef = useRef<HTMLInputElement>(null);
  const lastExpandedLineIdRef = useRef<string | null>(null);

  const [viewportHeight, setViewportHeight] = useState<number | null>(null);

  // Back to search (plan 14, U7): once shown with the saved query, put back
  // its expanded groups, then its scroll and focused row after they render.
  const searchShown = open && !isClosing;
  useEffect(() => {
    if (!searchShown) return;
    const place = searchPlaceStore.pendingRestore(query);
    if (!place) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (place.expansion) setExpandedSurfaceGroups(place.expansion);
    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        searchPlaceStore.finishRestore();
        const scroller = searchPanelScroller();
        if (!scroller) return;
        scroller.scrollTop = place.scrollTop;
        if (place.focusIndex !== null) {
          scroller.querySelectorAll("button")[place.focusIndex]?.focus({ preventScroll: true });
        }
      });
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, [query, searchShown]);

  useEffect(() => {
    if (!open || !surfaceSearchEnabled || prefetchedSurfaceNotices || surfaceNoticesRequestedNetworkRef.current === currentNetwork) return;

    let active = true;
    surfaceNoticesRequestedNetworkRef.current = currentNetwork;
    void getSurfaceNotices({ limit: 100, networkId: currentNetwork }).then((result) => {
      if (!active) return;
      setFetchedSurfaceNotices({
        network: currentNetwork,
        notices: result.data.fresh ? result.data.notices : [],
      });
    });
    return () => {
      active = false;
    };
  }, [currentNetwork, open, prefetchedSurfaceNotices, surfaceSearchEnabled]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const visualViewport = window.visualViewport;
    if (!visualViewport) return;

    const handleResize = () => {
      setViewportHeight(visualViewport.height);
    };

    if (open) {
      visualViewport.addEventListener("resize", handleResize);
      visualViewport.addEventListener("scroll", handleResize);
      handleResize();
    } else {
      window.setTimeout(() => {
        setViewportHeight(null);
      }, 0);
    }

    return () => {
      visualViewport.removeEventListener("resize", handleResize);
      visualViewport.removeEventListener("scroll", handleResize);
    };
  }, [open]);

  useEffect(() => {
    if (stationsColumnRef.current) {
      stationsColumnRef.current.scrollTop = 0;
    }
  }, [expandedLineId]);

  useEffect(() => {
    if (expandedLineId) {
      lastExpandedLineIdRef.current = expandedLineId;
    } else if (lastExpandedLineIdRef.current) {
      const prevLineId = lastExpandedLineIdRef.current;
      lastExpandedLineIdRef.current = null;
      const index = lineGroups.findIndex((group) => group.line.id === prevLineId);
      if (index >= 0) {
        lineTriggerRefs.current[index]?.focus();
      }
    }
  }, [expandedLineId, lineGroups]);

  useEffect(() => {
    if (!open) {
      if (propExpandedLineId === undefined) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setExpandedLineId(null);
      }
      setIsInputFocused(false);
      return;
    }

    if (isMobile) {
      return; // Do not auto-focus on mobile to prevent automatic keyboard popup
    }

    // Back to search puts focus back on the row that was opened instead.
    if (searchPlaceStore.pendingRestore(query)?.focusIndex != null) return;
    const targetInput = inputRef.current;
    const focusTimer = window.setTimeout(() => targetInput?.focus(), 60);
    return () => window.clearTimeout(focusTimer);
    // inputRef is a stable ref object – excluding from deps is intentional
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isMobile, propExpandedLineId]);

  function chooseStation(stationId: string, networkId: NetworkId) {
    onSelectStation(stationId, networkId);
    if (isMobile) {
      onClose();
      onClosedFocusTarget?.();
    }
  }

  function chooseImpact(nextSelection: NonNullable<ImpactSelection>) {
    onSelectImpact(nextSelection);
  }

  function chooseCategory(kind: ImpactKind) {
    onOpenImpactCategory(kind);
  }

  function chooseLine(lineId: string) {
    onQueryChange("");
    setExpandedLineId(lineId);
  }

  function focusItem(refs: MutableRefObject<Array<HTMLButtonElement | null>>, index: number) {
    const buttons = refs.current.filter((button): button is HTMLButtonElement => Boolean(button));
    if (buttons.length === 0) return;
    buttons[((index % buttons.length) + buttons.length) % buttons.length]?.focus();
  }

  let nextResultButtonIndex = 0;

  // Back from a stop or route (plan 14, U7) returns to this place: the
  // query, its expanded groups, the scroll and the focused row.
  function searchScroller() {
    return searchPanelScroller();
  }
  function rememberSearchPlace() {
    const scroller = searchScroller();
    const active = typeof document !== "undefined" ? document.activeElement : null;
    const focusIndex = scroller && active instanceof HTMLButtonElement && scroller.contains(active)
      ? Array.from(scroller.querySelectorAll("button")).indexOf(active)
      : -1;
    searchPlaceStore.save({
      query,
      scrollTop: scroller?.scrollTop ?? 0,
      expansion: query.trim() ? surfaceExpansion : null,
      focusIndex: focusIndex >= 0 ? focusIndex : null,
    });
  }
  function openStopFromSearch(code: string, network?: NetworkId, position?: { lon: number; lat: number }) {
    rememberSearchPlace();
    onOpenSurfaceStop?.(code, network, position);
  }
  function openRouteFromSearch(route: SurfaceSearchRoute) {
    rememberSearchPlace();
    onOpenSurfaceRoute?.(route);
  }
  function openSurfaceStop(stop: SurfaceSearchStop) {
    openStopFromSearch(stop.code, stop.network, { lon: stop.lon, lat: stop.lat });
  }

  const resultKeyboard: ResultKeyboard = () => {
    const keyboardIndex = nextResultButtonIndex++;
    return {
      ref: (element) => { resultButtonRefs.current[keyboardIndex] = element; },
      onKeyDown: (event) => handleResultKeyDown(keyboardIndex, event),
    };
  };

  // Stops Near Me and Recent Stops (plan 14, U6): the empty box's first rows.
  let nextQuickButtonIndex = 0;
  const quickKeyboard: ResultKeyboard = () => {
    const keyboardIndex = nextQuickButtonIndex++;
    return {
      ref: (element) => { quickButtonRefs.current[keyboardIndex] = element; },
      onKeyDown: (event) => handleQuickKeyDown(keyboardIndex, event),
    };
  };

  const surfaceNetworkHeading = (networkId: NetworkId) => (networkId === "ttc" ? "TTC Streetcar & Bus" : "GO Bus");

  function renderSurfaceStops() {
    if (!onOpenSurfaceStop) return null;
    const typedNumberRow = () => {
      if (!surfaceStopResult) return null;
      const { ref, onKeyDown } = resultKeyboard();
      return (
        <button
          ref={ref}
          type="button"
          className="global-search-resource-result"
          data-surface-stop-result={surfaceStopResult.stopCode}
          onClick={() => openStopFromSearch(surfaceStopResult.stopCode, "ttc")}
          onKeyDown={onKeyDown}
        >
          <span className="global-search-resource-icon"><Bus size={18} /></span>
          <span>
            <strong>Stop {surfaceStopResult.stopCode}{surfaceStopResult.name ? ` · ${surfaceStopResult.name}` : ""}</strong>
            <small>
              {surfaceStopResult.routes.length > 0
                ? `Streetcar ${surfaceStopResult.routes.join(", ")} · Departures`
                : "TTC bus and streetcar departures"}
            </small>
          </span>
          <ChevronRight size={17} aria-hidden="true" />
        </button>
      );
    };
    if (surfaceStopSearch.groups.length === 0 && !surfaceStopResult) return null;
    const { visible } = capSearchGroup(surfaceStopSearch.groups, surfaceExpansion.stops, surfaceExpansion.stops ? 50 : SEARCH_GROUP_LIMIT);
    const hidden = Math.max(0, surfaceStopSearch.total - visible.length);
    const networks = networkResultOrder.filter((networkId) => visible.some((group) => group.network === networkId));
    return (
      <section className="global-search-group" aria-labelledby="global-search-stops-heading" data-search-group="stops">
        <div className="global-search-group-heading">
          <h3 id="global-search-stops-heading">Stops</h3>
          {surfaceStopSearch.total > 0 ? <span>{surfaceStopSearch.total}</span> : null}
        </div>
        {typedNumberRow()}
        {networks.map((networkId) => (
          <div key={networkId} className="global-search-network-subgroup">
            {networks.length > 1 || networkId !== currentNetwork ? (
              <div className={`global-search-network-heading ${networkId}`}>{surfaceNetworkHeading(networkId)}</div>
            ) : null}
            {visible.filter((group) => group.network === networkId).map((group) => (
              <SurfaceStopGroupResult
                key={group.key}
                group={group}
                expanded={surfaceExpansion.places.includes(group.key)}
                onToggle={() => updateSurfaceExpansion({
                  places: surfaceExpansion.places.includes(group.key)
                    ? surfaceExpansion.places.filter((key) => key !== group.key)
                    : [...surfaceExpansion.places, group.key],
                })}
                onOpenStop={openSurfaceStop}
                keyboard={resultKeyboard}
                routeLookup={surfaceRouteLookup}
              />
            ))}
          </div>
        ))}
        {hidden > 0 ? (
          <button type="button" className="global-search-show-all" onClick={() => updateSurfaceExpansion({ stops: true })}>
            Show All Stops ({surfaceStopSearch.total})
          </button>
        ) : null}
      </section>
    );
  }

  function renderSurfaceRoutes() {
    if (!onOpenSurfaceRoute || surfaceRouteResults.length === 0) return null;
    const { visible, hiddenCount } = capSearchGroup(surfaceRouteResults, surfaceExpansion.routes);
    const networks = networkResultOrder.filter((networkId) => visible.some((result) => result.route.network === networkId));
    return (
      <section className="global-search-group" aria-labelledby="global-search-routes-heading" data-search-group="routes">
        <div className="global-search-group-heading">
          <h3 id="global-search-routes-heading">Routes</h3>
          <span>{surfaceRouteResults.length}</span>
        </div>
        {networks.map((networkId) => (
          <div key={networkId} className="global-search-network-subgroup">
            {networks.length > 1 || networkId !== currentNetwork ? (
              <div className={`global-search-network-heading ${networkId}`}>{surfaceNetworkHeading(networkId)}</div>
            ) : null}
            {visible.filter((result) => result.route.network === networkId).map((result) => (
              <SurfaceRouteResult
                key={`${result.route.network}:${result.route.kind}:${result.route.route}`}
                route={result.route}
                onOpen={openRouteFromSearch}
                keyboard={resultKeyboard}
              />
            ))}
          </div>
        ))}
        {hiddenCount > 0 ? (
          <button type="button" className="global-search-show-all" onClick={() => updateSurfaceExpansion({ routes: true })}>
            Show All Routes ({surfaceRouteResults.length})
          </button>
        ) : null}
      </section>
    );
  }

  // Result groups in the order a rider means them (plan 14, U2): the tier
  // comes from each group's best match, so "504" leads with routes and
  // "dufferin" with stations. Rendered in this order, so keyboard indexes
  // and Enter follow what is on screen.
  const resultGroups: { key: string; tier: SearchGroupTier; first: (() => void) | null; render: () => ReactNode }[] = [
    {
      key: "surface-stops",
      tier: surfaceStopSearch.exactNumber || surfaceStopResult ? "stop-number" : "stop-name",
      first: surfaceStopResult && onOpenSurfaceStop
        ? () => openStopFromSearch(surfaceStopResult.stopCode, "ttc")
        : surfaceStopSearch.groups[0] ? () => openSurfaceStop(surfaceStopSearch.groups[0].stops[0]) : null,
      render: renderSurfaceStops,
    },
    {
      key: "surface-routes",
      tier: surfaceRouteResults[0]?.match === "exact-number" ? "route-number" : "route-name",
      first: surfaceRouteResults[0] && onOpenSurfaceRoute ? () => openRouteFromSearch(surfaceRouteResults[0].route) : null,
      render: renderSurfaceRoutes,
    },
    {
      key: "lines",
      tier: "line",
      first: lineResults[0] ? () => chooseLine(lineResults[0].line.id) : null,
      render: () => (lineResults.length > 0 ? (
                  <section className="global-search-group" aria-labelledby="global-search-lines-heading">
                    <div className="global-search-group-heading">
                      <h3 id="global-search-lines-heading">Lines</h3>
                    </div>
                    {lineResults.map((result) => {
                      const keyboardIndex = nextResultButtonIndex++;
                      return (
                        <button
                          key={result.line.id}
                          ref={(element) => { resultButtonRefs.current[keyboardIndex] = element; }}
                          type="button"
                          className="global-search-resource-result"
                          onClick={() => chooseLine(result.line.id)}
                          onKeyDown={(event) => handleResultKeyDown(keyboardIndex, event)}
                        >
                          <span className="global-search-resource-icon global-search-resource-icon--standard">
                            <TransitLineBadge
                              lineId={result.line.id}
                              lineNumber={result.line.number}
                              lineName={result.line.name}
                              size={28}
                              decorative
                            />
                          </span>
                          <span>
                            <strong>{result.line.id.startsWith("regional-") ? result.line.number : `Line ${result.line.number}`} · {result.line.name}</strong>
                            <small>{result.line.id.startsWith("regional-") ? "GO/UP Rail" : "TTC Subway & LRT"} · Browse stations</small>
                          </span>
                          <ChevronRight size={17} aria-hidden="true" />
                        </button>
                      );
                    })}
                  </section>
                ) : null),
    },
    {
      key: "saved-stations",
      tier: "station",
      first: savedStationResults[0] ? () => chooseStation(savedStationResults[0].station.id, savedStationResults[0].networkId) : null,
      render: () => (savedStationResults.length > 0 ? (
                  <section className="global-search-group" aria-labelledby="global-search-saved-stations-heading">
                    <div className="global-search-group-heading">
                      <h3 id="global-search-saved-stations-heading">Saved Stations</h3>
                      <span>{savedStationResults.length}</span>
                    </div>
                    {networkResultOrder.map((networkId) => {
                      const networkResults = savedStationResults.filter((result) => result.networkId === networkId);
                      if (networkResults.length === 0) return null;
                      return (
                        <div key={networkId} className="global-search-network-subgroup">
                          <div className={`global-search-network-heading ${networkId}`}>
                            {networkId === "ttc" ? "TTC Subway & LRT" : "GO/UP Rail"}
                          </div>
                          {networkResults.map((result) => {
                            const keyboardIndex = nextResultButtonIndex++;
                            return (
                              <StationButton
                                key={`${result.networkId}:${result.station.id}`}
                                station={result.station}
                                networkId={result.networkId}
                                impactKinds={result.networkId === currentNetwork ? stationImpactKinds.get(result.station.id) ?? [] : []}
                                selected={result.networkId === currentNetwork && selectedStationId === result.station.id}
                                onSelect={chooseStation}
                                buttonRef={(element) => { resultButtonRefs.current[keyboardIndex] = element; }}
                                onKeyDown={(event) => handleResultKeyDown(keyboardIndex, event)}
                                saved
                                pending={pendingSavedStationIds.has(result.station.id)}
                                authenticated={authenticated}
                                onToggleSaved={onToggleSavedStation}
                                onRequestSignIn={onRequestSignIn}
                                activeFilters={amenityFilters}
                              />
                            );
                          })}
                        </div>
                      );
                    })}
                  </section>
                ) : null),
    },
    {
      key: "stations",
      tier: "station",
      first: otherStationResults[0] ? () => chooseStation(otherStationResults[0].station.id, otherStationResults[0].networkId) : null,
      render: () => (otherStationResults.length > 0 ? (
                  <section className="global-search-group" aria-labelledby="global-search-stations-heading">
                    <div className="global-search-group-heading">
                      <h3 id="global-search-stations-heading">Stations</h3>
                      <span>{otherStationResults.length}</span>
                    </div>
                    {networkResultOrder.map((networkId) => {
                      const networkResults = otherStationResults.filter((result) => result.networkId === networkId);
                      if (networkResults.length === 0) return null;
                      return (
                        <div key={networkId} className="global-search-network-subgroup">
                          <div className={`global-search-network-heading ${networkId}`}>
                            {networkId === "ttc" ? "TTC Subway & LRT" : "GO/UP Rail"}
                          </div>
                          {networkResults.map((result) => {
                            const keyboardIndex = nextResultButtonIndex++;
                            return (
                              <StationButton
                                key={`${result.networkId}:${result.station.id}`}
                                station={result.station}
                                networkId={result.networkId}
                                impactKinds={result.networkId === currentNetwork ? stationImpactKinds.get(result.station.id) ?? [] : []}
                                selected={result.networkId === currentNetwork && selectedStationId === result.station.id}
                                onSelect={chooseStation}
                                buttonRef={(element) => { resultButtonRefs.current[keyboardIndex] = element; }}
                                onKeyDown={(event) => handleResultKeyDown(keyboardIndex, event)}
                                saved={false}
                                pending={pendingSavedStationIds.has(result.station.id)}
                                authenticated={authenticated}
                                onToggleSaved={onToggleSavedStation}
                                onRequestSignIn={onRequestSignIn}
                                activeFilters={amenityFilters}
                              />
                            );
                          })}
                        </div>
                      );
                    })}
                  </section>
                ) : null),
    },
    {
      key: "commutes",
      tier: "station",
      first: savedCommuteResults[0] ? () => onOpenSavedCommute(savedCommuteResults[0].commute.id) : null,
      render: () => (savedCommuteResults.length > 0 ? (
                  <section className="global-search-group" aria-labelledby="global-search-commutes-heading">
                    <div className="global-search-group-heading">
                      <h3 id="global-search-commutes-heading">My Commutes</h3>
                      <span>{savedCommuteResults.length}</span>
                    </div>
                    {savedCommuteResults.map(({ commute }) => {
                      const keyboardIndex = nextResultButtonIndex++;
                      return (
                        <button
                          key={commute.id}
                          ref={(element) => { resultButtonRefs.current[keyboardIndex] = element; }}
                          type="button"
                          className="global-search-resource-result"
                          onClick={() => onOpenSavedCommute(commute.id)}
                          onKeyDown={(event) => handleResultKeyDown(keyboardIndex, event)}
                        >
                          <span className="global-search-resource-icon"><Navigation size={18} /></span>
                          <span>
                            <strong>{commute.label}</strong>
                            <small>{commute.originStationName} to {commute.destinationStationName} · {commuteStatusText(commute)}</small>
                          </span>
                          <ChevronRight size={17} aria-hidden="true" />
                        </button>
                      );
                    })}
                  </section>
                ) : null),
    },
    {
      key: "impacts",
      tier: "line",
      first: impactGroups[0]?.results[0] ? () => chooseImpact(impactGroups[0].results[0].selection) : null,
      render: () => (impactGroups.map((group) => (
                  <section key={group.kind} className="global-search-group" aria-labelledby={`global-search-${group.kind}-heading`}>
                    <div className="global-search-group-heading">
                      <h3 id={`global-search-${group.kind}-heading`}>
                        <ImpactTypeIcon kind={group.kind} size={14} />
                        {group.label}
                      </h3>
                      <button type="button" onClick={() => chooseCategory(group.kind)}>View All</button>
                    </div>
                    {group.results.map((result) => {
                      const keyboardIndex = nextResultButtonIndex++;
                      return (
                        <ImpactSearchButton
                          key={`${result.selection.kind}-${result.selection.id}`}
                          result={result}
                          onSelect={chooseImpact}
                          buttonRef={(element) => { resultButtonRefs.current[keyboardIndex] = element; }}
                          onKeyDown={(event) => handleResultKeyDown(keyboardIndex, event)}
                        />
                      );
                    })}
                  </section>
                ))),
    },
    {
      key: "notices",
      tier: "notice",
      first: surfaceNoticeResults[0] ? () => onOpenSurfaceNotice(surfaceNoticeResults[0].notice) : null,
      render: () => (surfaceNoticeResults.length > 0 ? (
                  <section className="global-search-group" aria-labelledby="global-search-surface-heading">
                    <div className="global-search-group-heading">
                      <h3 id="global-search-surface-heading">
                        <span className="global-search-notice-heading-icon" aria-hidden="true">
                          {currentNetwork === "regional" ? <Megaphone size={14} /> : <Bus size={14} />}
                        </span>
                        {currentNetwork === "regional" ? "GO / UP Notices" : "Streetcar & Bus Notices"}
                      </h3>
                      <button
                        type="button"
                        onClick={() => onOpenDestination(isGoBusNotice(surfaceNoticeResults[0].notice) ? "go-bus-notices" : "surface-notices")}
                      >View All</button>
                    </div>
                    {surfaceNoticeResults.map(({ notice }) => {
                      const keyboardIndex = nextResultButtonIndex++;
                      // The badges name up to three routes; past that the line names them all.
                      const routes = notice.routeIds.length > MAX_NOTICE_ROUTE_BADGES ? `Routes ${notice.routeIds.join(", ")}` : notice.routeType;
                      const surfaceIndex = surfaceIndexes.find((index) => index.network === currentNetwork);
                      const mapTarget: SurfaceNoticeMapTarget | null = !noticeHasSurfaceTarget(notice, currentNetwork)
                        ? { kind: "none" }
                        : surfaceIndex ? surfaceNoticeMapTarget(notice, currentNetwork, surfaceIndex) : null;
                      return (
                        <div key={notice.id} className="global-search-notice-row" data-notice-map-action={notice.id}>
                        <button
                          ref={(element) => { resultButtonRefs.current[keyboardIndex] = element; }}
                          type="button"
                          className="global-search-resource-result"
                          onClick={() => onOpenSurfaceNotice(notice)}
                          onKeyDown={(event) => handleResultKeyDown(keyboardIndex, event)}
                        >
                          <span className="global-search-impact-icon global-search-notice-icon" aria-hidden="true">
                            {currentNetwork === "regional" && !isGoBusNotice(notice) ? <Megaphone size={17} /> : <Bus size={17} />}
                          </span>
                          <span>
                            <span className="global-search-impact-heading">
                              <NoticeRouteBadges routeIds={notice.routeIds} regional={currentNetwork === "regional"} />
                              <strong>{notice.title}</strong>
                            </span>
                            <small>{routes}{notice.location ? ` · ${notice.location}` : ""}</small>
                          </span>
                          <ChevronRight size={17} aria-hidden="true" />
                        </button>
                        {onViewSurfaceNotice && mapTarget?.kind !== "none" ? (
                          <ImpactCardMapButton
                            title={notice.title}
                            disabled={!mapTarget}
                            onClick={() => {
                              if (!mapTarget) return;
                              rememberSearchPlace();
                              onViewSurfaceNotice(notice, mapTarget);
                            }}
                          />
                        ) : null}
                        </div>
                      );
                    })}
                  </section>
                ) : null),
    },
  ];
  const orderedResultGroups = orderSearchGroups(resultGroups.filter((group) => group.first));

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      if (query.trim()) {
        onQueryChange("");
      } else {
        (onDismiss ?? onClose)();
        onClosedFocusTarget?.();
      }
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (query.trim()) {
        focusItem(resultButtonRefs, 0);
      } else if (quickButtonRefs.current.some(Boolean)) {
        focusItem(quickButtonRefs, 0);
      } else {
        focusItem(lineTriggerRefs, 0);
      }
      return;
    }

    if (event.key === "Enter" && query.trim()) {
      event.preventDefault();
      // A typed stop or route number wins; then app destinations; then the first group on screen.
      const [top] = orderedResultGroups;
      if (top && (top.tier === "stop-number" || top.tier === "route-number")) {
        top.first?.();
      } else if (destinationResults[0]) {
        onOpenDestination(destinationResults[0].view);
      } else if (top) {
        top.first?.();
      } else if (matchedCategories[0]) {
        chooseCategory(matchedCategories[0].kind);
      }
    }
  }

  // Register the keydown handler with the shell so the header input can call it
  useEffect(() => {
    if (keyDownHandlerRef) {
      keyDownHandlerRef.current = handleInputKeyDown;
    }
  });



  const activeLineGroup = useMemo<NetworkStationLineGroup | undefined>(() => {
    return lineGroups.find((group) => group.line.id === expandedLineId) || lineGroups[0];
  }, [lineGroups, expandedLineId]);


  function handleResultKeyDown(index: number, event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      onClosedFocusTarget?.();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusItem(resultButtonRefs, index + 1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (index === 0) {
        inputRef.current?.focus();
      } else {
        focusItem(resultButtonRefs, index - 1);
      }
    }
  }

  function handleQuickKeyDown(index: number, event: KeyboardEvent<HTMLButtonElement>) {
    const quick = quickButtonRefs.current.filter((button): button is HTMLButtonElement => Boolean(button));
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      onClosedFocusTarget?.();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (index + 1 < quick.length) quick[index + 1].focus();
      else focusItem(lineTriggerRefs, 0);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (index === 0) inputRef.current?.focus();
      else quick[index - 1]?.focus();
    }
  }

  function handleLineTriggerKeyDown(index: number, event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      onClosedFocusTarget?.();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusItem(lineTriggerRefs, index + 1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const quick = quickButtonRefs.current.filter((button): button is HTMLButtonElement => Boolean(button));
      if (index > 0) {
        focusItem(lineTriggerRefs, index - 1);
      } else if (quick.length > 0) {
        quick[quick.length - 1].focus();
      } else {
        inputRef.current?.focus();
      }
      return;
    }
    if (event.key === "ArrowRight" && !expandedLineId) {
      event.preventDefault();
      setExpandedLineId(lineGroups[index]?.line.id ?? null);
      window.setTimeout(() => focusItem(stationButtonRefs, 0), 0);
    }
  }

  function handleStationButtonKeyDown(index: number, event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      onClosedFocusTarget?.();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusItem(stationButtonRefs, index + 1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (index === 0) {
        focusItem(lineTriggerRefs, Math.max(0, lineGroups.findIndex((group) => group.line.id === activeLineGroup?.line.id)));
      } else {
        focusItem(stationButtonRefs, index - 1);
      }
    }
  }

  return (
    <section
      id="station-search-panel"
      className={`station-search-panel panel-strong ${open ? "open" : ""} ${isClosing ? "station-search-panel-closing" : ""}`}
      aria-label="Global LineWatchTO search"
      aria-hidden={!open || isClosing}
      inert={!open || isClosing ? true : undefined}
      data-station-search-panel
      data-external-mobile-input={externalMobileInput ? "true" : undefined}
      data-open={open && !isClosing ? "true" : "false"}
      data-closing={isClosing ? "true" : undefined}
      data-expanded={isExpanded ? "true" : "false"}
      data-searching={query.trim() ? "true" : "false"}
      data-input-focused={isInputFocused ? "true" : "false"}
      style={
        viewportHeight
          ? ({ "--visual-viewport-height": `${viewportHeight}px` } as React.CSSProperties)
          : undefined
      }
    >
      {isMobile && !externalMobileInput && (
        <div className="station-search-input-row">
          <Search size={18} className="station-search-input-icon" aria-hidden="true" />
          <input
            ref={mobileInputRef}
            type="search"
            role="searchbox"
            aria-label="Station Search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={handleInputKeyDown}
            onFocus={() => setIsInputFocused(true)}
            onBlur={() => setIsInputFocused(false)}
            placeholder={searchPlaceholder}
            className="station-search-input"
          />
          <button
            type="button"
            className="station-search-clear"
            onClick={() => {
              if (query) {
                onQueryChange("");
              } else {
                (onDismiss ?? onClose)();
                onClosedFocusTarget?.();
              }
            }}
            aria-label={query ? "Clear station search" : "Close station search"}
          >
            <X size={18} />
          </button>
        </div>
      )}

      {!isMobile && (
        <button type="button" className="station-search-return" onClick={onDismiss ?? onClose}>
          <ArrowLeft size={17} aria-hidden="true" className="station-search-back-arrow" />
          <span className="station-search-back-label">
            <SearchReturnIcon destination={desktopReturnDestination} network={currentNetwork} />
            {desktopReturnLabel}
          </span>
        </button>
      )}
      <div className="station-search-content">
        <div className="station-search-amenity-toolbar" role="toolbar" aria-label="Filter stations by amenities">
          <div className="station-search-amenity-header">
            <span>Filter Amenities</span>
            {hasActiveFilters && (
              <button
                type="button"
                className="station-search-amenity-clear"
                onClick={clearAmenityFilters}
                aria-label="Clear amenity filters"
              >
                <X size={12} aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
          </div>
          <div className="station-search-amenity-chips">
            {currentAmenityCounts.wheelchair > 0 && (
              <button
                type="button"
                className={`station-search-amenity-chip ${amenityFilters.wheelchair ? "active" : ""}`}
                onClick={() => toggleAmenityFilter("wheelchair")}
                aria-pressed={Boolean(amenityFilters.wheelchair)}
                title="Filter wheelchair accessible stations"
              >
                <Image
                  src="/assets/linewatch/accessible.svg"
                  alt=""
                  width={13}
                  height={13}
                  className="h-3.5 w-3.5 rounded-[2px] shrink-0"
                />
                <span>Accessible</span>
                <InlineCount count={currentAmenityCounts.wheelchair} />
              </button>
            )}
            {currentAmenityCounts.elevator > 0 && (
              <button
                type="button"
                className={`station-search-amenity-chip ${amenityFilters.elevator ? "active" : ""}`}
                onClick={() => toggleAmenityFilter("elevator")}
                aria-pressed={Boolean(amenityFilters.elevator)}
                title="Filter stations with elevator access"
              >
                <Image
                  src="/assets/linewatch/outages/elevator.svg"
                  alt=""
                  width={13}
                  height={13}
                  className="h-3.5 w-3.5 shrink-0"
                />
                <span>Elevator</span>
                <InlineCount count={currentAmenityCounts.elevator} />
              </button>
            )}
            {currentAmenityCounts.washroom > 0 && (
              <button
                type="button"
                className={`station-search-amenity-chip ${amenityFilters.washroom ? "active" : ""}`}
                onClick={() => toggleAmenityFilter("washroom")}
                aria-pressed={Boolean(amenityFilters.washroom)}
                title="Filter stations with public washrooms"
              >
                <Image
                  src="/assets/linewatch/washroom.svg"
                  alt=""
                  width={13}
                  height={13}
                  className="h-3.5 w-3.5 shrink-0"
                />
                <span>Washrooms</span>
                <InlineCount count={currentAmenityCounts.washroom} />
              </button>
            )}
            {currentAmenityCounts.parking > 0 && (
              <button
                type="button"
                className={`station-search-amenity-chip ${amenityFilters.parking ? "active" : ""}`}
                onClick={() => toggleAmenityFilter("parking")}
                aria-pressed={Boolean(amenityFilters.parking)}
                title="Filter stations with commuter parking"
              >
                <Image
                  src="/assets/linewatch/parking.svg"
                  alt=""
                  width={13}
                  height={13}
                  className="h-3.5 w-3.5 rounded-full shrink-0"
                />
                <span>Parking</span>
                <InlineCount count={currentAmenityCounts.parking} />
              </button>
            )}
            {currentAmenityCounts.bicycleLockup > 0 && (
              <button
                type="button"
                className={`station-search-amenity-chip ${amenityFilters.bicycleLockup ? "active" : ""}`}
                onClick={() => toggleAmenityFilter("bicycleLockup")}
                aria-pressed={Boolean(amenityFilters.bicycleLockup)}
                title="Filter stations with bicycle lock-up"
              >
                <Image
                  src="/assets/linewatch/bicycle-lockup.svg"
                  alt=""
                  width={13}
                  height={13}
                  className="h-3.5 w-3.5 shrink-0"
                />
                <span>Bike Lock-up</span>
                <InlineCount count={currentAmenityCounts.bicycleLockup} />
              </button>
            )}
            {currentAmenityCounts.bicycleRepair > 0 && (
              <button
                type="button"
                className={`station-search-amenity-chip ${amenityFilters.bicycleRepair ? "active" : ""}`}
                onClick={() => toggleAmenityFilter("bicycleRepair")}
                aria-pressed={Boolean(amenityFilters.bicycleRepair)}
                title="Filter stations with bicycle repair stand"
              >
                <Image
                  src="/assets/linewatch/bicycle-repair.svg"
                  alt=""
                  width={13}
                  height={13}
                  className="h-3.5 w-3.5 shrink-0"
                />
                <span>Bike Repair</span>
                <InlineCount count={currentAmenityCounts.bicycleRepair} />
              </button>
            )}
            {currentAmenityCounts.bikeShare > 0 && (
              <button
                type="button"
                className={`station-search-amenity-chip ${amenityFilters.bikeShare ? "active" : ""}`}
                onClick={() => toggleAmenityFilter("bikeShare")}
                aria-pressed={Boolean(amenityFilters.bikeShare)}
                title="Filter stations with Bike Share Toronto"
              >
                <Image
                  src="/assets/linewatch/bike-share-toronto.svg"
                  alt=""
                  width={13}
                  height={13}
                  className="h-3.5 w-3.5 rounded-full shrink-0"
                />
                <span>Bike Share</span>
                <InlineCount count={currentAmenityCounts.bikeShare} />
              </button>
            )}
            {currentAmenityCounts.ppudo > 0 && (
              <button
                type="button"
                className={`station-search-amenity-chip ${amenityFilters.ppudo ? "active" : ""}`}
                onClick={() => toggleAmenityFilter("ppudo")}
                aria-pressed={Boolean(amenityFilters.ppudo)}
                title="Filter stations with passenger pick-up / drop-off"
              >
                <Image
                  src="/assets/linewatch/passenger-pick-up.svg"
                  alt=""
                  width={13}
                  height={13}
                  className="h-3.5 w-3.5 shrink-0"
                />
                <span>Passenger Pick-up</span>
                <InlineCount count={currentAmenityCounts.ppudo} />
              </button>
            )}
          </div>
        </div>

        {query.trim() ? (
          <div className="station-search-results global-search-results" aria-label="Search results">
            {destinationResults.length > 0 || matchedCategories.length > 0 || orderedResultGroups.length > 0 ? (
              <div className="station-search-results-list global-search-results-list">
                {destinationResults.length > 0 ? (
                  <section className="global-search-group" aria-labelledby="global-search-destinations-heading">
                    <div className="global-search-group-heading">
                      <h3 id="global-search-destinations-heading">Go to</h3>
                    </div>
                    {destinationResults.map((destination) => {
                      const keyboardIndex = nextResultButtonIndex++;
                      return (
                        <button
                          key={destination.view}
                          ref={(element) => { resultButtonRefs.current[keyboardIndex] = element; }}
                          type="button"
                          className="global-search-resource-result"
                          onClick={() => onOpenDestination(destination.view)}
                          onKeyDown={(event) => handleResultKeyDown(keyboardIndex, event)}
                        >
                          <GlobalDestinationBadge view={destination.view} network={currentNetwork} />
                          <span>
                            <strong>{destination.label}</strong>
                            <small>{destination.description}</small>
                          </span>
                          <ChevronRight size={17} aria-hidden="true" />
                        </button>
                      );
                    })}
                  </section>
                ) : null}

                {matchedCategories.length > 0 ? (
                  <section className="global-search-group" aria-labelledby="global-search-category-heading">
                    <div className="global-search-group-heading">
                      <h3 id="global-search-category-heading">Categories</h3>
                    </div>
                    <div className="global-search-category-shortcuts">
                      {matchedCategories.map((category) => (
                        <button key={category.kind} type="button" onClick={() => chooseCategory(category.kind)}>
                          <ImpactTypeIcon kind={category.kind} size={15} />
                          {category.label}
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}

                {orderedResultGroups.map((group) => <Fragment key={group.key}>{group.render()}</Fragment>)}
              </div>
            ) : (
              <div className="station-search-empty" role="status">
                No station, stop, route, line, alert, saved item, or service notice matches.
              </div>
            )}
          </div>
        ) : (
          <div className="station-search-browse-container" aria-label="Browse stations by line">
            <div className="station-search-lines-column" aria-hidden={isExpanded ? "true" : undefined}>
              {onOpenSurfaceStop ? (
                <StopsNearMe
                  indexes={surfaceIndexes}
                  keyboard={quickKeyboard}
                  routeLookup={surfaceRouteLookup}
                  onOpenStop={openStopFromSearch}
                />
              ) : null}
              <div className="global-search-browse-alerts" aria-label="Browse alert categories">
                <span>Browse Alerts</span>
                <div>
                  {BROWSE_IMPACT_CATEGORIES.map((category) => (
                    <button key={category.kind} type="button" onClick={() => chooseCategory(category.kind)}>
                      <ImpactTypeIcon kind={category.kind} size={15} />
                      {category.label}
                    </button>
                  ))}
                </div>
              </div>
              {lineGroups.length === 0 ? (
                <div className="station-search-empty" role="status">
                  No stations match the selected amenity filters.
                </div>
              ) : (
                lineGroups.map((group, index) => {
                  const expanded = expandedLineId === group.line.id;
                  const previousGroup = lineGroups[index - 1];
                  const startsNetworkSection = !previousGroup || previousGroup.networkId !== group.networkId;

                  return (
                    <div key={`${group.networkId}:${group.line.id}`}>
                      {startsNetworkSection ? (
                        <div className={`station-search-network-heading ${group.networkId}`}>
                          {group.networkId === "ttc" ? "TTC Subway & LRT" : "GO/UP Rail"}
                          {group.networkId === currentNetwork ? <span>Current Map</span> : null}
                        </div>
                      ) : null}
                      <div
                        className={`station-search-line-group ${expanded ? "expanded" : ""}`}
                      >
                        <button
                          ref={(element) => { lineTriggerRefs.current[index] = element; }}
                          onKeyDown={(event) => handleLineTriggerKeyDown(index, event)}
                          type="button"
                          className={`station-search-line-trigger ${expanded ? "active" : ""}`}
                          onClick={() => setExpandedLineId((current) => current === group.line.id ? null : group.line.id)}
                          aria-expanded={expanded}
                          aria-controls="station-search-stations-column"
                        >
                          <div className="flex items-center gap-2">
                            <TransitLineBadge
                              lineId={group.line.id}
                              lineNumber={group.line.number}
                              lineName={group.line.name}
                              size={30}
                              decorative
                            />
                            <span className="station-search-line-copy">
                              <span className="station-search-line-title">
                                {group.line.id.startsWith("regional-") ? group.line.number : `Line ${group.line.number}`}
                              </span>
                              <span className="station-search-line-name">{group.line.name}</span>
                            </span>
                          </div>
                          <span className="station-search-line-action">
                            <span className="station-search-line-action-text">
                              {hasActiveFilters ? `${group.stations.length} station${group.stations.length === 1 ? "" : "s"}` : "List View"}
                            </span>
                            <ChevronRight size={17} className="station-search-line-chevron" aria-hidden="true" />
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div
              ref={stationsColumnRef}
              id="station-search-stations-column"
              className="station-search-stations-column"
              role="region"
              aria-label={activeLineGroup ? `${activeLineGroup.line.name} stations` : "Transit stations"}
              aria-hidden={!isExpanded}
            >
              {activeLineGroup && (
                <>
                  {expandedLineId ? (
                    <button
                      type="button"
                      className="station-search-mobile-back"
                      onClick={() => setExpandedLineId(null)}
                    >
                      <ArrowLeft size={17} aria-hidden="true" className="station-search-back-arrow" />
                      Back to Lines
                    </button>
                  ) : null}
                  <div className={`station-search-stations-column-header ${activeLineGroup.networkId}`}>
                    <div className="station-search-stations-column-heading-content">
                      <TransitLineBadge lineId={activeLineGroup.line.id} lineNumber={activeLineGroup.line.number} lineName={activeLineGroup.line.name} size={24} />
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {activeLineGroup.line.name} Stations {hasActiveFilters ? `· ${activeLineGroup.stations.length} matching` : `· ${activeLineGroup.networkId === "ttc" ? "TTC" : "GO/UP"}`}
                      </span>
                    </div>
                  </div>
                  <div className="station-search-stations-list">
                    {activeLineGroup.stations.map((station, index) => (
                      <StationButton
                        key={`${activeLineGroup.line.id}-${station.id}`}
                        station={station}
                        networkId={activeLineGroup.networkId}
                        impactKinds={activeLineGroup.networkId === currentNetwork ? stationImpactKinds.get(station.id) ?? [] : []}
                        selected={activeLineGroup.networkId === currentNetwork && selectedStationId === station.id}
                        onSelect={chooseStation}
                        buttonRef={(element) => { stationButtonRefs.current[index] = element; }}
                        onKeyDown={(event) => handleStationButtonKeyDown(index, event)}
                        saved={savedStationKeys.has(`${activeLineGroup.networkId}:${station.id}`)}
                        pending={pendingSavedStationIds.has(station.id)}
                        authenticated={authenticated}
                        onToggleSaved={onToggleSavedStation}
                        onRequestSignIn={onRequestSignIn}
                        activeLineId={activeLineGroup.line.id}
                        activeFilters={amenityFilters}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
