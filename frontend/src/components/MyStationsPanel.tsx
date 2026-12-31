"use client";
import { CountPill } from "./CountPill";
import { IncidentStationSpan } from "./IncidentStationSpan";

import { FilterSearchRow } from "./FilterSearchRow";

import { type CSSProperties, startTransition, useEffect, useId, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { AlertCircle, Bookmark, Building2, CalendarClock, Check, ChevronDown, ChevronRight, CircleCheck, Clock3, Construction, DoorClosed, FileText, Info, MapPin, MapPinned, Plus, Search, WifiOff, X } from "lucide-react";
import { AlertFold, NoticeRow } from "./NoticeFold";
import { PanelHeader } from "./PanelHeader";
import type { ImpactKind, ImpactSelection } from "../app/linewatch-data";
import { stationFewerTrainsNotes } from "../app/fewer-trains";
import { stationScheduleGaps } from "../app/line-schedule";
import type { AccountSavedStation } from "../app/saved-station-data";
import type { AccountState } from "../app/auth-data";
import { impactDirectionLabel } from "../app/entire-line";
import { filterAndSortSavedStations, regionalOutageStationIds, summarizeSavedStationStatuses } from "../app/saved-stations";
import { ARRIVAL_COUNTDOWN_TICK_MS } from "../app/station-arrivals";
import type { StationDataResult, StationDetail, StationNotice, StationSummary } from "../app/station-data";
import { stationImpactKindsByStation, stationImpactSelection, stationImpactSelectionsByStation } from "../app/station-impact-types";
import { DataProvider, useDashboardData, type DashboardData } from "../app/DataContext";
import { REGIONAL_ROUTE_DEFINITIONS, type NetworkId } from "../app/regional-data";
import { lineNetworkId, networkOrder } from "../app/station-search";
import type { RegionalArrivalDataResult } from "../app/regional-arrivals";
import { accessClosureLabel, stationAccessClosures } from "../app/regional-station-notices";
import { lineNoticeWhen } from "../app/commute-line-notices";
import { stationNoticesLabel, stationNoticeTitle, stationNoticeWhen } from "../app/station-page-notices";
import type { SurfaceNoticeDetail } from "../app/surface-notice-data";
import {
  type AccessibilityOutageDetail,
  type AccessibilityOutageResponse,
} from "../app/accessibility-outage-data";
import { ToolbarSelectMenu, type ToolbarSelectOption } from "./ImpactListToolbar";
import { ImpactTypeIcon } from "./ImpactTypeIcon";
import { TransitLineBadge } from "./TransitLineBadge";
import { StationImpactTypeBadges } from "./StationImpactTypeBadges";
import { StationOutageBadge } from "./StationOutageBadge";
import { AccountAvailabilityNotice } from "./AccountAvailabilityNotice";
import {
  createStationRequestSession,
  fetchSavedTtcStationDetails,
  fetchSavedRegionalStationDetails,
  applySavedStationDetailUpdates,
  applySavedRegionalArrivalUpdates,
  recentTtcStationDetails,
  recentRegionalArrivals,
  recentRegionalAccessibility,
  recentRegionalNotices,
  refreshRegionalStationNotices,
  rememberTtcStationDetail,
  rememberRegionalAccessibility,
  rememberRegionalArrivals,
} from "../app/station-request-lifecycle";
import {
  boardHeaderBadges,
  buildRegionalBoardRows,
  buildTtcBoardRows,
  capBoardRows,
  type BoardRow,
} from "../app/saved-station-board";
import { useArrivalLinePins } from "../hooks/useArrivalLinePins";
import { SavedStationBoardMessage, SavedStationBoardRows, SavedStationBoardSkeleton } from "./SavedStationBoardRows";
import { SavedStationSurfaceConnections } from "./SavedStationSurfaceConnections";
import { PLANNED_CLOSURE_IN_EFFECT, plannedClosuresInEffectCountLabel, serviceEffectLabel } from "../app/alert-categories";
import { DisruptionRowFacts } from "./DisruptionRowFacts";
import { AccountPromptActions } from "./AccountPromptActions";
import { dashboardDisruptionFacts } from "../app/disruption-row-facts";
import "./saved-panel-styles";

type Props = {
  accountState?: AccountState;
  savedStations: AccountSavedStation[];
  stationCatalogs: Record<NetworkId, StationSummary[]>;
  dashboards: Record<NetworkId, DashboardData>;
  activeNetwork: NetworkId;
  loading: boolean;
  error: string | null;
  pendingStationIds: Set<string>;
  onSave: (stationId: string, networkId: NetworkId) => Promise<boolean>;
  onRemove: (stationId: string, networkId: NetworkId) => Promise<boolean>;
  onSelectStation: (stationId: string, networkId: NetworkId) => void;
  onSelectImpactDetails: (selection: NonNullable<ImpactSelection>, networkId: NetworkId) => void;
  onSelectAccessibilityOutageDetails: (assetType: "elevator" | "escalator", stationId: string, networkId: NetworkId) => void;
  expandedDisruptionStationIds: Set<string>;
  onDisruptionExpandedChange: (stationId: string, expanded: boolean) => void;
  /** Opens a GO/UP notice in Service Notices. */
  onViewNotice: (notice: SurfaceNoticeDetail) => void;
  /** Opens a TTC station's panel on its Notices section, optionally pulsing one notice card. */
  onViewStationNotices: (stationId: string, noticeId?: string) => void;
  onRetry: () => void;
  onBack: () => void;
  onClose: () => void;
  onRequestSignIn?: () => void;
  onRequestCreateAccount?: () => void;
  /** Name Google beside Email under the sign-in buttons; only when this environment offers it. */
  googleSignInAvailable?: boolean;
  /** Increment to imperatively reset the panel to list mode (e.g. from the toast button). */
  listModeEpoch?: number;
};

type AccountNetworkFilter = "all" | NetworkId;

const ACCOUNT_NETWORK_OPTIONS: Array<{ value: AccountNetworkFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "ttc", label: "TTC" },
  { value: "regional", label: "GO & UP" },
];


/** A clear station has nothing to list: a check beside the bookmark, named for screen readers and on hover. */
function SavedStationDisruptionsClear() {
  return (
    <span className="saved-station-disruption-clear" title="No Active Disruptions">
      <CircleCheck size={18} strokeWidth={2.6} className="good-service-check-badge" aria-hidden="true" />
      <span className="sr-only">No Active Disruptions</span>
    </span>
  );
}

/** Quiet outlined network name: tells same-name stations apart (Union, Eglinton, Kipling...). */
function NetworkLabel({ networkId }: { networkId: NetworkId }) {
  return <span className="my-stations-network-label">{networkId === "regional" ? "GO & UP" : "TTC"}</span>;
}

const LINES = [
  { id: "line-1", number: "1", name: "Yonge-University", color: "#F8C300", text: "#111827" },
  { id: "line-2", number: "2", name: "Bloor-Danforth", color: "#00923F", text: "#ffffff" },
  { id: "line-4", number: "4", name: "Sheppard", color: "#A21A68", text: "#ffffff" },
  { id: "line-5", number: "5", name: "Eglinton Crosstown", color: "#EB8738", text: "#111827" },
  { id: "line-6", number: "6", name: "Finch West", color: "#969594", text: "#111827" },
  ...REGIONAL_ROUTE_DEFINITIONS.map((line) => ({
    id: line.id,
    number: line.number,
    name: line.name,
    color: line.color,
    text: "#ffffff",
  })),
] as const;

const SAVED_STATION_DETAIL_REFRESH_MS = 15_000;

type SavedStationDisruptionKind = ImpactKind | "active-closure" | "elevator" | "escalator";

const SAVED_STATION_OUTAGE_ICON_SRC = {
  elevator: "/assets/linewatch/outages/elevator.svg",
  escalator: "/assets/linewatch/outages/escalator.svg",
} as const;

function disruptionKindLabel(kind: SavedStationDisruptionKind) {
  switch (kind) {
    case "suspension": return "Suspension";
    case "delay": return "Delay";
    case "reduced-speed-zone": return "Reduced Speed Zone";
    case "planned-closure": return "Planned Advisory";
    case "active-closure": return PLANNED_CLOSURE_IN_EFFECT;
    case "elevator": return "Elevator Outage";
    case "escalator": return "Escalator Outage";
  }
}

function disruptionKindCountLabel(kind: SavedStationDisruptionKind, count: number) {
  if (kind === "active-closure") return plannedClosuresInEffectCountLabel(count);
  const label = count !== 1 && kind === "planned-closure"
    ? "Planned Advisories"
    : `${disruptionKindLabel(kind)}${count === 1 ? "" : "s"}`;
  return `${count} ${label}`;
}

function disruptionKindClassName(kind: SavedStationDisruptionKind) {
  return kind === "active-closure" ? "suspension" : kind;
}

function DisruptionIcon({ kind, size = 13 }: { kind: SavedStationDisruptionKind; size?: number }) {
  if (kind === "elevator" || kind === "escalator") {
    return (
      <span className="saved-station-outage-icon" style={{ width: size, height: size }} aria-hidden="true">
        <Image src={SAVED_STATION_OUTAGE_ICON_SRC[kind]} alt="" width={size} height={size} />
        <span className="saved-station-outage-icon-mark">×</span>
      </span>
    );
  }

  if (kind === "active-closure") {
    return <ImpactTypeIcon kind="suspension" size={size} />;
  }

  return <ImpactTypeIcon kind={kind} size={size} />;
}

function StationNoticeIcon({ category, size = 14 }: { category: StationNotice["category"]; size?: number }) {
  switch (category) {
    case "construction":
      return <Construction size={size} aria-hidden="true" />;
    case "service-change":
      return <CalendarClock size={size} aria-hidden="true" />;
    case "facility":
      return <Building2 size={size} aria-hidden="true" />;
    default:
      return <Info size={size} aria-hidden="true" />;
  }
}

function stationImpactContext(
  impactId: string,
  stationName: string,
  dashboard: ReturnType<typeof useDashboardData>,
) {
  const match = dashboard.reducedSpeedZones.find((impact) => impact.id === impactId || impact.sourceAlertIds.includes(impactId))
    ?? dashboard.activeAlerts.find(
      (impact) => impact.id === impactId || impact.relatedPlannedClosureId === impactId,
    )
    ?? dashboard.delays.find((impact) => impact.id === impactId)
    ?? dashboard.plannedClosures.find((impact) => impact.id === impactId);

  if (!match) return `Station: ${stationName}`;
  const direction = impactDirectionLabel(match);
  return `Line ${match.lineNumber}: ${match.location}${direction ? ` (${direction})` : ""}`;
}

function StationLineBadges({ lineIds, size = 16, max }: { lineIds: string[]; size?: number; max?: number }) {
  const lines = lineIds.flatMap((id) => LINES.find((candidate) => candidate.id === id) ?? []);
  const shown = max === undefined ? lines : lines.slice(0, max);
  return (
    <span className="my-stations-line-badges" style={{ "--line-badge-size": `${size}px` } as CSSProperties}>
      {shown.map((line) => <TransitLineBadge key={line.id} lineId={line.id} lineNumber={line.number} size={size} decorative />)}
      {lines.length > shown.length ? <span className="saved-station-board-more-lines" aria-hidden="true">+{lines.length - shown.length}</span> : null}
      <span className="sr-only">{lines.map((line) => line.name).join(", ")}</span>
    </span>
  );
}

function stationState(station: StationSummary) {
  const counts = station.accessOutageCounts ?? { elevator: 0, escalator: 0 };
  const outageCount = counts.elevator + counts.escalator;
  const impactCount = (station.hasActiveImpact ? 1 : 0)
    + (outageCount > 0 ? outageCount : station.accessStatus === "outage" ? 1 : 0);
  return {
    count: impactCount,
    label: impactCount > 0 ? `${impactCount} Impact${impactCount === 1 ? "" : "s"}` : "No Impacts",
    tone: impactCount > 0 ? "impact" : "clear",
  };
}

function PickerStationConditions({ station, impactKinds }: { station: StationSummary; impactKinds: ImpactKind[] }) {
  const outageCounts = station.accessOutageCounts ?? { elevator: 0, escalator: 0 };
  const hasConditions = impactKinds.length > 0 || outageCounts.elevator > 0 || outageCounts.escalator > 0;

  if (!hasConditions) {
    return null;
  }

  return (
    <span className="my-stations-picker-conditions">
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


function SavedStationDisruptionRows({
  saved,
  classifiedActiveImpacts,
  accessOutages,
  onOpen,
  onSelectImpactDetails,
  onSelectAccessibilityOutageDetails,
}: {
  saved: AccountSavedStation;
  classifiedActiveImpacts: ClassifiedStationImpact[];
  accessOutages: Array<{ id: string; assetType: "elevator" | "escalator" }>;
  onOpen: () => void;
  onSelectImpactDetails: (selection: NonNullable<ImpactSelection>) => void;
  onSelectAccessibilityOutageDetails: (assetType: "elevator" | "escalator", stationId: string) => void;
}) {
  const dashboard = useDashboardData();
  return (
    <ul className="saved-commute-impact-list saved-station-disruption-list">
      {classifiedActiveImpacts.map(({ impactId, kind, selection }) => (
        <li key={selection ? `${selection.kind}-${selection.id}` : impactId} className={`kind-${disruptionKindClassName(kind)}`}>
          <span className="saved-commute-impact-icon" aria-hidden="true"><DisruptionIcon kind={kind} size={14} /></span>
          <div className="saved-commute-impact-copy">
            <div className="saved-commute-impact-details">
              <div className="saved-commute-impact-heading"><strong><span className="saved-commute-impact-kind-label">{(() => {
                const delay = dashboard.delays.find((item) => item.id === (selection?.id ?? impactId));
                return delay?.serviceEffect ? serviceEffectLabel(delay) : disruptionKindLabel(kind);
              })()}</span></strong></div>
              <span><IncidentStationSpan location={stationImpactContext(selection?.id ?? impactId, saved.station.name, dashboard)} /></span>
              <DisruptionRowFacts facts={dashboardDisruptionFacts(selection?.id ?? impactId, dashboard)} />
            </div>
            <div className="saved-commute-impact-action">
              <button
                type="button"
                className="saved-commute-map-action saved-commute-impact-map-button"
                onClick={() => {
                  if (selection) onSelectImpactDetails(selection);
                  else onOpen();
                }}
                aria-label={`View ${saved.station.name} alert details`}
              >
                <MapPinned size={12} aria-hidden="true" /> View Alert
              </button>
            </div>
          </div>
        </li>
      ))}
      {accessOutages.map((outage) => (
        <li key={outage.id} className={`kind-${disruptionKindClassName(outage.assetType)}`}>
          <span className="saved-commute-impact-icon" aria-hidden="true"><DisruptionIcon kind={outage.assetType} size={14} /></span>
          <div className="saved-commute-impact-copy">
            <div className="saved-commute-impact-details">
              <div className="saved-commute-impact-heading"><strong><span className="saved-commute-impact-kind-label">{disruptionKindLabel(outage.assetType)}</span></strong></div>
            </div>
            <div className="saved-commute-impact-action">
              <button
                type="button"
                className="saved-commute-map-action saved-commute-impact-map-button"
                onClick={() => onSelectAccessibilityOutageDetails(outage.assetType, saved.station.id)}
                aria-label={`View ${saved.station.name} ${outage.assetType} outage details`}
              >
                <MapPinned size={12} aria-hidden="true" /> View Outage
              </button>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

type ClassifiedStationImpact = {
  impactId: string;
  kind: SavedStationDisruptionKind;
  selection: NonNullable<ImpactSelection> | null;
};

type SavedStationBoard =
  | { state: "loading" }
  | { state: "message"; message: string; tone: "unavailable" | "no-service" | "empty" }
  | { state: "rows"; rows: BoardRow[]; extraCount: number };

function SavedStationRow({
  saved,
  detailResult,
  regionalArrivalResult,
  regionalAccessibilityOutages,
  accessClosures,
  regionalDataLoaded,
  arrivalTick,
  pending,
  activeNetwork,
  showNetworkLabel,
  onOpen,
  onSelectImpactDetails,
  onSelectAccessibilityOutageDetails,
  disruptionExpanded,
  onDisruptionExpandedChange,
  accessClosuresExpanded,
  onAccessClosuresExpandedChange,
  pageNoticesExpanded,
  onPageNoticesExpandedChange,
  onViewNotice,
  onViewStationNotices,
  onRemove,
  routeImpactSelections,
}: {
  saved: AccountSavedStation;
  detailResult?: StationDataResult<StationDetail | null>;
  regionalArrivalResult?: RegionalArrivalDataResult;
  regionalAccessibilityOutages: AccessibilityOutageDetail[];
  /** The GO/UP station's closed tunnels, ramps and entrances: listed, never counted as alerts. */
  accessClosures: SurfaceNoticeDetail[];
  regionalDataLoaded: boolean;
  arrivalTick: number;
  pending: boolean;
  activeNetwork: NetworkId;
  showNetworkLabel: boolean;
  onOpen: () => void;
  onSelectImpactDetails: (selection: NonNullable<ImpactSelection>) => void;
  onSelectAccessibilityOutageDetails: (assetType: "elevator" | "escalator", stationId: string) => void;
  disruptionExpanded: boolean;
  onDisruptionExpandedChange: (expanded: boolean) => void;
  accessClosuresExpanded: boolean;
  onAccessClosuresExpandedChange: (expanded: boolean) => void;
  pageNoticesExpanded: boolean;
  onPageNoticesExpandedChange: (expanded: boolean) => void;
  onViewNotice: (notice: SurfaceNoticeDetail) => void;
  onViewStationNotices: (noticeId: string) => void;
  onRemove: () => void;
  routeImpactSelections: NonNullable<ImpactSelection>[];
}) {
  const dashboard = useDashboardData();
  const regional = saved.networkId === "regional";
  const { pinnedLineIds, togglePin } = useArrivalLinePins(saved.networkId, saved.station.id);
  const domId = useId();
  const [allDepartures, setAllDepartures] = useState(false);
  // The four-row cap, or every direction once More Departures is open.
  const shownRows = (rows: BoardRow[]): { rows: BoardRow[]; extraCount: number } => {
    const capped = capBoardRows(rows);
    return { rows: allDepartures ? rows : capped.rows, extraCount: capped.hiddenCount };
  };

  const detail = detailResult?.data ?? null;
  const directlyLinkedImpacts = detail?.impacts.filter((impact) =>
    impact.type === "active-alert" || impact.type === "planned-closure"
  ) ?? [];
  const impactCandidates = [
    ...directlyLinkedImpacts.map((impact) => ({ impactId: impact.id, impact, selection: stationImpactSelection(impact.id, dashboard) })),
    ...routeImpactSelections.map((selection) => ({ impactId: selection.id, impact: null, selection })),
  ];
  const classifiedActiveImpacts: ClassifiedStationImpact[] = Array.from(new Map(impactCandidates.map(({ impactId, impact, selection }) => {
    const kind = (dashboard.activeAlerts.some(
      (alert) => alert.severity === "planned"
        && (alert.id === impactId || alert.relatedPlannedClosureId === impactId || alert.id === selection?.id),
    )
      ? "active-closure"
      : selection?.kind
        ?? (impact?.severity === "planned" ? "planned-closure" : impact?.severity)) as SavedStationDisruptionKind;
    return [selection ? `${selection.kind}|${selection.id}` : impactId, { impactId, kind, selection: selection ?? null }] as const;
  })).values());
  const accessOutages = regional
    ? regionalAccessibilityOutages.filter((outage): outage is AccessibilityOutageDetail & { assetType: "elevator" | "escalator" } =>
        outage.assetType === "elevator" || outage.assetType === "escalator")
    : detail?.access.outages ?? [];
  const disruptionCount = classifiedActiveImpacts.length + accessOutages.length;
  // The TTC station page's notices: listed, never counted, so the station stays clear.
  const pageNotices = !regional && detailResult?.source === "backend" ? detail?.notices ?? [] : [];
  const displayedDisruptionCount = detail ? disruptionCount : Math.max(disruptionCount, stationState(saved.station).count);
  const disruptionSummary = (() => {
    const counts = new Map<SavedStationDisruptionKind, number>();
    for (const { kind } of classifiedActiveImpacts) counts.set(kind, (counts.get(kind) ?? 0) + 1);
    for (const outage of accessOutages) counts.set(outage.assetType, (counts.get(outage.assetType) ?? 0) + 1);
    const order: SavedStationDisruptionKind[] = ["suspension", "active-closure", "delay", "planned-closure", "reduced-speed-zone", "elevator", "escalator"];
    return order.flatMap((kind) => counts.has(kind) ? [{ kind, count: counts.get(kind) ?? 0 }] : []);
  })();
  // A clear claim needs the station's own disruptions: TTC detail, or GO/UP accessibility.
  const statusKnown = regional ? regionalDataLoaded : Boolean(detailResult);
  const suspended = disruptionSummary.some(({ kind }) => kind === "suspension" || kind === "active-closure");
  // As My Commutes' heading: red when service is blocked, blue when only planned work is listed.
  const disruptionTone = suspended
    ? "danger"
    : disruptionSummary.every(({ kind }) => kind === "planned-closure") ? "planned" : "warning";

  const board: SavedStationBoard = (() => {
    if (dashboard.snapshot) return { state: "message", message: "Arrival Data Unavailable", tone: "unavailable" };
    if (regional) {
      const snapshot = regionalArrivalResult?.data;
      if (!snapshot) return { state: "loading" };
      if (snapshot.availability === "no-service") return { state: "message", message: "No Scheduled Service", tone: "no-service" };
      if (snapshot.availability !== "available") return { state: "message", message: "Arrival Data Unavailable", tone: "unavailable" };
      const rows = buildRegionalBoardRows(snapshot.arrivals, { stationId: saved.station.id, now: arrivalTick, pinnedLineIds });
      if (rows.length === 0) return { state: "message", message: "No Arrivals Available", tone: "empty" };
      return { state: "rows", ...shownRows(rows) };
    }
    if (!detailResult) return { state: "loading" };
    if (!detail || detail.arrivals.some((arrival) => arrival.status === "unavailable")) {
      return { state: "message", message: "Arrival Data Unavailable", tone: "unavailable" };
    }
    const rows = buildTtcBoardRows(detail.arrivals, detail.lines, { stationId: detail.id, now: arrivalTick, pinnedLineIds });
    if (rows.length === 0) return { state: "message", message: "No Arrivals Available", tone: "empty" };
    return { state: "rows", ...shownRows(rows) };
  })();
  const scheduleGaps = regional
    ? stationScheduleGaps(dashboard.lineStatuses, saved.station.id, regionalArrivalResult?.data.arrivals)
    : undefined;
  const fewerTrains = regional
    ? stationFewerTrainsNotes(dashboard.lineStatuses, saved.station.id, regionalArrivalResult?.data.arrivals, arrivalTick)
    : undefined;
  const demoFallback = !regional && detailResult?.source === "fallback";

  const badges = boardHeaderBadges(saved.station.lineIds);
  const otherNetworkHint = saved.networkId !== activeNetwork
    ? (regional ? "Opens the GO/UP map" : "Opens the TTC map")
    : null;
  const disruptionListId = `${domId}-disruptions`;
  const disruptionSummaryText = disruptionSummary.map(({ kind, count }) => disruptionKindCountLabel(kind, count)).join(", ");
  const otherNetworkHintId = `${domId}-network-hint`;

  return (
    <article
      className={`my-stations-row saved-station-rich-row saved-station-board min-w-0 max-w-full w-full rounded-lg !bg-slate-50 dark:!bg-[#12151c] p-0 ${displayedDisruptionCount > 0 ? "is-affected" : "is-clear"}${suspended ? " is-suspended" : ""}`}
      data-network={saved.networkId}
    >
      <div className="saved-station-board-head">
        <div className="saved-station-board-title">
          <button
            type="button"
            className="saved-station-board-open"
            onClick={onOpen}
            title={otherNetworkHint ?? undefined}
            aria-describedby={otherNetworkHint ? otherNetworkHintId : undefined}
          >
            <span className="saved-station-board-badges">
              {badges.shown.map((lineId) => {
                const line = LINES.find((candidate) => candidate.id === lineId);
                return line ? <TransitLineBadge key={lineId} lineId={lineId} lineNumber={line.number} size={24} decorative /> : null;
              })}
              {badges.more > 0 ? <span className="saved-station-board-more-lines" aria-hidden="true">+{badges.more}</span> : null}
            </span>
            <strong className="saved-station-board-name">{saved.station.name}</strong>
            {showNetworkLabel ? <NetworkLabel networkId={saved.networkId} /> : null}
            <ChevronRight className="saved-station-board-chevron" size={18} aria-hidden="true" />
          </button>
          {otherNetworkHint ? <span id={otherNetworkHintId} className="sr-only">{otherNetworkHint}</span> : null}
          {disruptionCount === 0 && statusKnown ? <SavedStationDisruptionsClear /> : null}
        </div>
        <button
          type="button"
          className="my-stations-bookmark saved"
          onClick={onRemove}
          disabled={pending}
          aria-pressed="true"
          aria-label={`Remove ${saved.station.name} from My Stations`}
        >
          <Bookmark size={20} fill="currentColor" aria-hidden="true" />
        </button>
      </div>

      {/* The station's alerts, under the name and clear of the bookmark (side by side, a tap meant
          for one could land on the other), in My Commutes' summary: a heading and count, the kinds
          while closed, and List View / Hide List. */}
      {disruptionCount > 0 ? (
        <div className={`saved-commute-impact-disclosure saved-station-disruption-disclosure${disruptionExpanded ? " is-open" : ""}`}>
          <button
            type="button"
            className="saved-commute-impact-summary saved-station-board-status"
            aria-expanded={disruptionExpanded}
            aria-controls={disruptionListId}
            aria-label={`${saved.station.name} alerts: ${disruptionSummaryText}`}
            title={disruptionSummaryText}
            onClick={() => onDisruptionExpandedChange(!disruptionExpanded)}
          >
            <span className="saved-commute-impact-summary-heading">
              <AlertCircle className={`saved-commute-impact-summary-icon tone-${disruptionTone}`} size={18} aria-hidden="true" />
              <strong>Station Alerts</strong>
              <span className={`saved-commute-impact-total is-affected tone-${disruptionTone}`} aria-hidden="true">{disruptionCount}</span>
            </span>
            <span className="saved-commute-impact-summary-chips-row" aria-hidden="true">
              <span className="saved-commute-impact-summary-chips">
                {disruptionSummary.map(({ kind, count }) => (
                  <span
                    key={kind}
                    className={`saved-commute-impact-summary-chip kind-${disruptionKindClassName(kind)}`}
                    data-disruption-kind={kind}
                  >
                    <DisruptionIcon kind={kind} size={14} />
                    {disruptionKindCountLabel(kind, count)}
                  </span>
                ))}
              </span>
            </span>
            <span className="saved-commute-impact-summary-action" aria-hidden="true">
              <span className="saved-commute-impact-summary-action-collapsed">List View</span>
              <span className="saved-commute-impact-summary-action-expanded">Hide List</span>
              <ChevronDown className="saved-commute-impact-summary-chevron" size={16} aria-hidden="true" />
            </span>
          </button>
          <div id={disruptionListId} className="saved-commute-impact-content-wrapper" inert={!disruptionExpanded}>
            <div className="saved-commute-impact-content">
              <SavedStationDisruptionRows
                saved={saved}
                classifiedActiveImpacts={classifiedActiveImpacts}
                accessOutages={accessOutages}
                onOpen={onOpen}
                onSelectImpactDetails={onSelectImpactDetails}
                onSelectAccessibilityOutageDetails={onSelectAccessibilityOutageDetails}
              />
            </div>
          </div>
        </div>
      ) : null}

      {accessClosures.length > 0 ? (
        <AlertFold
          className="saved-station-access-closures"
          label={accessClosureLabel(accessClosures.length)}
          lead={<DoorClosed size={16} aria-hidden="true" />}
          isOpen={accessClosuresExpanded}
          onToggle={onAccessClosuresExpandedChange}
        >
          <div className="commute-alert-group tone-quiet">
            <ul className="commute-alert-rows">
              {accessClosures.map((notice) => (
                <NoticeRow
                  key={notice.id}
                  kind="access-closure"
                  icon={<DoorClosed className="is-notice" size={16} />}
                  title={notice.title.replace(/\.$/, "")}
                  when={lineNoticeWhen(notice)}
                  detail={notice.description}
                  onView={() => onViewNotice(notice)}
                />
              ))}
            </ul>
          </div>
        </AlertFold>
      ) : null}

      {pageNotices.length > 0 ? (
        <AlertFold
          className="saved-station-page-notices"
          label={stationNoticesLabel(pageNotices.length)}
          lead={<FileText size={16} aria-hidden="true" />}
          isOpen={pageNoticesExpanded}
          onToggle={onPageNoticesExpandedChange}
        >
          <ul className="saved-commute-impact-list saved-station-disruption-list saved-station-notice-list">
            {pageNotices.map((notice) => {
              const title = stationNoticeTitle(notice);
              const when = stationNoticeWhen(notice);
              return (
                <li key={notice.id} className="kind-notice">
                  <span className="saved-commute-impact-icon" aria-hidden="true">
                    <StationNoticeIcon category={notice.category} size={14} />
                  </span>
                  <div className="saved-commute-impact-copy">
                    <div className="saved-commute-impact-details">
                      <div className="saved-commute-impact-heading"><strong>{title}</strong></div>
                      <p className="saved-station-notice-summary">{notice.summary}</p>
                      {when ? (
                        <div className="disruption-row-facts">
                          <span className="disruption-row-fact">
                            <Clock3 size={11} aria-hidden="true" />
                            <span>{when.label}: {when.text}</span>
                          </span>
                        </div>
                      ) : null}
                    </div>
                    <div className="saved-commute-impact-action">
                      <button
                        type="button"
                        className="saved-commute-map-action saved-commute-impact-map-button"
                        onClick={() => onViewStationNotices(notice.id)}
                        aria-label={`View ${title}`}
                      >
                        <span>View</span>
                        <ChevronRight size={12} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </AlertFold>
      ) : null}

      <section className="saved-station-board-arrivals" aria-label={`Arrivals at ${saved.station.name}`}>
        {board.state === "loading" ? (
          <SavedStationBoardSkeleton rows={Math.min(4, Math.max(2, saved.station.lineIds.length * 2))} />
        ) : board.state === "message" ? (
          <SavedStationBoardMessage
            icon={board.tone === "no-service"
              ? <Clock3 size={14} aria-hidden="true" />
              : board.tone === "unavailable" ? <AlertCircle size={14} aria-hidden="true" /> : null}
          >
            {board.message}
          </SavedStationBoardMessage>
        ) : (
          <SavedStationBoardRows
            rows={board.rows}
            extraCount={board.extraCount}
            expanded={allDepartures}
            stationName={saved.station.name}
            showPlatform={regional}
            scheduleGaps={scheduleGaps}
            fewerTrains={fewerTrains}
            onToggleExpanded={() => setAllDepartures((value) => !value)}
            onTogglePin={togglePin}
          />
        )}
        {demoFallback ? <p className="saved-station-board-footer saved-station-source-note">Showing local demo station data.</p> : null}
      </section>

      <SavedStationSurfaceConnections
        networkId={saved.networkId}
        stationId={saved.station.id}
        stationName={saved.station.name}
        now={arrivalTick}
        pinnedLineIds={pinnedLineIds}
        onTogglePin={togglePin}
      />
    </article>
  );
}

export function MyStationsPanel({
  accountState,
  savedStations,
  stationCatalogs,
  dashboards,
  activeNetwork,
  loading,
  error,
  pendingStationIds,
  onSave,
  onRemove,
  onSelectStation,
  onSelectImpactDetails,
  onSelectAccessibilityOutageDetails,
  expandedDisruptionStationIds,
  onDisruptionExpandedChange,
  onViewNotice,
  onViewStationNotices,
  onRetry,
  onBack,
  onClose,
  onRequestSignIn,
  onRequestCreateAccount,
  googleSignInAvailable = false,
  listModeEpoch,
}: Props) {
  const dashboard = useDashboardData();
  const authenticated = accountState ? accountState.authenticated : true;
  const [mode, setMode] = useState<"list" | "add">("list");
  const [navDirection, setNavDirection] = useState<"forward" | "back" | null>(null);
  const [query, setQuery] = useState("");
  const [lineId, setLineId] = useState("all");

  // When the shell signals a return-to-list (e.g. toast "My Stations" button clicked
  // while the panel is already open in add mode), reset without requiring "Done".
  useEffect(() => {
    if (listModeEpoch === undefined || listModeEpoch === 0) return;
    startTransition(() => {
      setMode("list");
      setQuery("");
      setLineId("all");
    });
  }, [listModeEpoch]);
  const [networkFilter, setNetworkFilter] = useState<AccountNetworkFilter>("all");
  const [lastRemoved, setLastRemoved] = useState<{ saved: AccountSavedStation; index: number } | null>(null);
  const [stationDetails, setStationDetails] = useState<Record<string, StationDataResult<StationDetail | null>>>(() => recentTtcStationDetails.entries());
  const [regionalArrivalDetails, setRegionalArrivalDetails] = useState<Record<string, RegionalArrivalDataResult>>(() => recentRegionalArrivals.entries());
  const [regionalAccessibility, setRegionalAccessibility] = useState<AccessibilityOutageResponse | null>(() => recentRegionalAccessibility.get("regional") ?? null);
  const [regionalNotices, setRegionalNotices] = useState<SurfaceNoticeDetail[]>(() => recentRegionalNotices.get("regional") ?? []);
  const [arrivalTick, setArrivalTick] = useState(() => Date.now());
  const modeButtonRef = useRef<HTMLButtonElement>(null);
  const savedIds = useMemo(
    () => new Set(savedStations.map((saved) => `${saved.networkId}:${saved.station.id}`)),
    [savedStations],
  );
  const stationImpactKinds = useMemo(
    () => ({
      ttc: stationImpactKindsByStation(dashboards.ttc),
      regional: stationImpactKindsByStation(dashboards.regional),
    }),
    [dashboards.ttc, dashboards.regional],
  );
  const stationImpactSelections = useMemo(
    () => ({
      ttc: stationImpactSelectionsByStation(dashboards.ttc),
      regional: stationImpactSelectionsByStation(dashboards.regional),
    }),
    [dashboards.ttc, dashboards.regional],
  );
  // Adding lists both networks, the map's first; the network filter narrows only saved stations.
  const pickerNetworks = useMemo<NetworkId[]>(
    () => mode === "add"
      ? networkOrder(activeNetwork)
      : networkFilter === "all" ? ["ttc", "regional"] : [networkFilter],
    [activeNetwork, mode, networkFilter],
  );
  const pickerCatalog = useMemo(
    () => pickerNetworks.flatMap((networkId) => stationCatalogs[networkId].map((station) => ({ networkId, station }))),
    [pickerNetworks, stationCatalogs],
  );
  const availableLines = useMemo(
    () => LINES
      .filter((line) => pickerCatalog.some(({ station }) => station.lineIds.includes(line.id)))
      .sort((left, right) => pickerNetworks.indexOf(lineNetworkId(left.id)) - pickerNetworks.indexOf(lineNetworkId(right.id))),
    [pickerCatalog, pickerNetworks],
  );
  const lineOptions = useMemo<ToolbarSelectOption<string>[]>(() => {
    const networkStations = savedStations.filter((saved) => networkFilter === "all" || saved.networkId === networkFilter);
    const countForLine = (id: string) => mode === "add"
      ? pickerCatalog.filter(({ station }) => (id === "all" || station.lineIds.includes(id))
        && station.name.toLocaleLowerCase("en-CA").includes(query.trim().toLocaleLowerCase("en-CA"))).length
      : filterAndSortSavedStations(networkStations, query, id, "attention").length;
    return [
      { value: "all", label: "All Lines", count: countForLine("all") },
      ...availableLines.filter((line) => mode === "add" || networkStations.some((saved) => saved.station.lineIds.includes(line.id))).map((line) => ({
        value: line.id, label: line.name, lineId: line.id, count: countForLine(line.id),
      })),
    ];
  }, [availableLines, savedStations, networkFilter, query, mode, pickerCatalog]);
  if (lineId !== "all" && !lineOptions.some((option) => option.value === lineId)) {
    setLineId("all");
  }
  const regionalOutages = useMemo(() => regionalOutageStationIds(regionalAccessibility), [regionalAccessibility]);
  const savedStationsWithRouteImpacts = useMemo(
    () => savedStations
      .filter((saved) => networkFilter === "all" || saved.networkId === networkFilter)
      .map((saved) => stationImpactSelections[saved.networkId].has(saved.station.id)
      ? { ...saved, station: { ...saved.station, hasActiveImpact: true } }
      : saved.networkId === "regional" && regionalOutages.has(saved.station.id)
        ? { ...saved, station: { ...saved.station, accessStatus: "outage" as const } }
        : saved),
    [networkFilter, regionalOutages, savedStations, stationImpactSelections],
  );
  const visible = useMemo(
    () => filterAndSortSavedStations(savedStationsWithRouteImpacts, query, lineId, "attention"),
    [savedStationsWithRouteImpacts, query, lineId],
  );
  const { clear: allSavedStationsClearCount, affectedNow: allSavedStationsAffectedCount } = useMemo(
    () => summarizeSavedStationStatuses(savedStations, stationCatalogs, stationImpactSelections, regionalOutages),
    [regionalOutages, savedStations, stationCatalogs, stationImpactSelections],
  );
  const { clear: visibleSavedStationsClearCount, affectedNow: visibleSavedStationsAffectedCount } = useMemo(
    () => summarizeSavedStationStatuses(visible, stationCatalogs, stationImpactSelections, regionalOutages),
    [regionalOutages, visible, stationCatalogs, stationImpactSelections],
  );
  const pickerStations = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("en-CA");
    return pickerCatalog
      .filter(({ station }) => !needle || station.name.toLocaleLowerCase("en-CA").includes(needle))
      .filter(({ station }) => lineId === "all" || station.lineIds.includes(lineId))
      .slice()
      .sort((left, right) => left.station.name.localeCompare(right.station.name, "en-CA"));
  }, [lineId, pickerCatalog, query]);
  const pickerGroups = useMemo(() => {
    if (query.trim()) {
      return pickerNetworks.map((networkId) => ({
        id: `${networkId}-search-results`,
        label: "Search Results",
        line: null,
        networkId,
        stations: pickerStations.filter((entry) => entry.networkId === networkId).map((entry) => entry.station),
      })).filter((group) => group.stations.length > 0);
    }

    return pickerNetworks.flatMap((networkId) => availableLines
      .filter((line) => (lineId === "all" || line.id === lineId)
        && stationCatalogs[networkId].some((station) => station.lineIds.includes(line.id)))
      .map((line) => ({
        id: `${networkId}-${line.id}`,
        label: line.name,
        line,
        networkId,
        stations: pickerStations
          .filter((entry) => entry.networkId === networkId && entry.station.lineIds.includes(line.id))
          .map((entry) => entry.station),
      })))
      .filter((group) => group.stations.length > 0);
  }, [availableLines, lineId, pickerNetworks, pickerStations, query, stationCatalogs]);
  const compactEmpty = authenticated && mode === "list" && !loading && !error && savedStations.length === 0;

  const visibleTtcStationIds = useMemo(
    () => [...new Set(visible.filter((saved) => saved.networkId === "ttc").map((saved) => saved.station.id))].join(","),
    [visible],
  );
  const visibleRegionalStationIds = useMemo(
    () => [...new Set(visible.filter((saved) => saved.networkId === "regional").map((saved) => saved.station.id))].join(","),
    [visible],
  );
  const regionalAccessibilityByStation = useMemo(() => {
    const outagesByStation = new Map<string, Map<string, AccessibilityOutageDetail>>();
    if (!regionalAccessibility?.fresh) return new Map<string, AccessibilityOutageDetail[]>();
    for (const group of regionalAccessibility.groups) {
      for (const station of group.stations) {
        const outages = outagesByStation.get(station.stationId) ?? new Map<string, AccessibilityOutageDetail>();
        for (const outage of station.outages) outages.set(outage.id, outage);
        outagesByStation.set(station.stationId, outages);
      }
    }
    return new Map([...outagesByStation].map(([stationId, outages]) => [stationId, [...outages.values()]]));
  }, [regionalAccessibility]);

  const [ttcSession] = useState(createStationRequestSession);
  const [regionalSession] = useState(createStationRequestSession);

  useEffect(() => {
    if (mode !== "list" || !visibleTtcStationIds) return;
    const stationIds = visibleTtcStationIds.split(",");

    const refresh = async () => {
      const { requestId, signal } = ttcSession.start();
      try {
        // Apply each station as it resolves so one slow response cannot hold every card back.
        await Promise.all(stationIds.map(async (stationId) => {
          const results = await fetchSavedTtcStationDetails([stationId], { signal });
          if (ttcSession.isCurrent(requestId)) {
            for (const [key, result] of results) rememberTtcStationDetail(key, result);
            setStationDetails((current) => applySavedStationDetailUpdates(current, results));
          }
        }));
      } finally {
        ttcSession.finish(requestId);
      }
    };

    void refresh();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, SAVED_STATION_DETAIL_REFRESH_MS);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      ttcSession.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [mode, visibleTtcStationIds, ttcSession]);

  useEffect(() => {
    if (mode !== "list" || !visibleRegionalStationIds) return;
    const stationIds = visibleRegionalStationIds.split(",");

    const refresh = async () => {
      const { requestId, signal } = regionalSession.start();
      void refreshRegionalStationNotices().then((notices) => {
        if (regionalSession.isCurrent(requestId)) setRegionalNotices(notices);
      });
      try {
        const { arrivals, accessibility } = await fetchSavedRegionalStationDetails(stationIds, { signal });
        if (regionalSession.isCurrent(requestId)) {
          for (const [stationId, result] of arrivals) rememberRegionalArrivals(stationId, result);
          setRegionalArrivalDetails((current) => applySavedRegionalArrivalUpdates(current, arrivals));
          if (accessibility) {
            rememberRegionalAccessibility(accessibility);
            setRegionalAccessibility(accessibility);
          }
        }
      } finally {
        regionalSession.finish(requestId);
      }
    };

    void refresh();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, SAVED_STATION_DETAIL_REFRESH_MS);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      regionalSession.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [mode, visibleRegionalStationIds, regionalSession]);

  useEffect(() => {
    const interval = window.setInterval(() => setArrivalTick(Date.now()), ARRIVAL_COUNTDOWN_TICK_MS);
    return () => window.clearInterval(interval);
  }, []);

  async function remove(saved: AccountSavedStation, index: number) {
    setLastRemoved({ saved, index });
    if (!(await onRemove(saved.station.id, saved.networkId))) {
      setLastRemoved((current) => current?.saved.station.id === saved.station.id ? null : current);
    }
  }

  async function undoRemove() {
    if (!lastRemoved) return;
    const restored = await onSave(lastRemoved.saved.station.id, lastRemoved.saved.networkId);
    if (restored) setLastRemoved(null);
  }

  function enterPicker() {
    setNavDirection("forward");
    setMode("add");
    setQuery("");
    setLineId("all");
  }

  /** Clears every list filter, the network included. */
  function clearFilters() {
    setQuery("");
    setLineId("all");
    setNetworkFilter("all");
  }

  function leavePicker() {
    setNavDirection("back");
    setMode("list");
    setQuery("");
    setLineId("all");
    window.setTimeout(() => modeButtonRef.current?.focus(), 0);
  }

  const savedNetworks = new Set(savedStations.map((saved) => saved.networkId));
  if (dashboard.snapshot) return (
    <section className="my-stations-panel panel rounded-lg" aria-label="My Stations">
      <PanelHeader title="My Stations" titleCompact onBack={onBack} onClose={onClose} />
      <div className="my-stations-offline">
        <p className="my-stations-offline-banner" role="status">
          <WifiOff size={16} aria-hidden="true" />
          <span>Current station impacts and arrivals are unavailable. Reconnect to check your stations.</span>
        </p>
        {/* Names only: nothing here claims current status or times. */}
        <ul className="my-stations-offline-list" aria-label="Saved stations">
          {savedStations.map((saved) => (
            <li key={`${saved.networkId}:${saved.station.id}`}>
              <button type="button" className="my-stations-offline-row" onClick={() => onSelectStation(saved.station.id, saved.networkId)}>
                <StationLineBadges lineIds={saved.station.lineIds} size={20} max={3} />
                <strong>{saved.station.name}</strong>
                {savedNetworks.size > 1 ? <NetworkLabel networkId={saved.networkId} /> : null}
                <ChevronRight className="saved-station-board-chevron" size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );

  return (
    <section className={`my-stations-panel${compactEmpty ? " my-stations-panel-empty" : ""} panel min-w-0 border border-transparent rounded-lg shadow-xl`} aria-label="My Stations">
      <PanelHeader
        className="my-stations-heading"
        titleGroupClassName="my-stations-title"
        title="My Stations"
        titleCompact
        icon={<MapPin className="my-stations-title-icon w-5 h-5 text-sky-500 shrink-0" aria-hidden="true" />}
        actions={
          authenticated && savedStations.length > 0 ? (
            <div className="flex items-center gap-1.5 shrink-0" data-testid="header-station-status-badges">
              <CountPill tone="clear" count={allSavedStationsClearCount} label={`${allSavedStationsClearCount} clear stations`} />
              <CountPill tone="affected" count={allSavedStationsAffectedCount} label={`${allSavedStationsAffectedCount} affected stations`} />
            </div>
          ) : null
        }
        onBack={() => mode === "add" ? leavePicker() : onBack()}
        backLabel={mode === "add" ? "Back to My Stations" : "Back"}
        onClose={onClose}
        closeLabel="Close My Stations"
      />

      <div key={mode} className="my-stations-body" data-nav-direction={navDirection || undefined}>
        {accountState?.source === "unavailable" ? (
          <div className="my-stations-list min-w-0 pb-3 flex flex-col gap-3">
            <AccountAvailabilityNotice knownAccountLabel={accountState.user?.displayName || accountState.user?.email || null} />
          </div>
        ) : !authenticated ? (
          <div className="my-stations-list min-w-0 pb-3 flex flex-col gap-3">
            <div className="account-feature-preview saved-commute-account-prompt p-4 rounded-lg flex flex-col gap-4 border border-transparent">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 mb-1.5">
                  <Bookmark className="w-4 h-4 text-sky-500 shrink-0" aria-hidden="true" />
                  Save Favorite Stations
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Save rapid-transit stations for quick access to live arrivals, line disruptions, and elevator or escalator outages.
                </p>
              </div>

              <div className="space-y-3 -my-1 divider-seam-y">
                <div className="flex items-start gap-2.5">
                  <Check size={14} strokeWidth={3} className="mt-px shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <div className="text-xs">
                    <span className="font-bold text-slate-800 dark:text-slate-200 block">Personal Station Watchlist</span>
                    <span className="text-slate-500 dark:text-slate-400">Save stations across Lines 1, 2, 4, 5, and 6 for fast monitoring.</span>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <Check size={14} strokeWidth={3} className="mt-px shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <div className="text-xs">
                    <span className="font-bold text-slate-800 dark:text-slate-200 block">Disruptions & Accessibility Outages</span>
                    <span className="text-slate-500 dark:text-slate-400">View active delays, suspensions, planned advisories, and elevator or escalator outages in one place.</span>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <Check size={14} strokeWidth={3} className="mt-px shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <div className="text-xs">
                    <span className="font-bold text-slate-800 dark:text-slate-200 block">Live & Scheduled Arrivals</span>
                    <span className="text-slate-500 dark:text-slate-400">Check live subway trip updates and scheduled arrivals for all your saved stops.</span>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <Check size={14} strokeWidth={3} className="mt-px shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <div className="text-xs">
                    <span className="font-bold text-slate-800 dark:text-slate-200 block">Free</span>
                  </div>
                </div>
              </div>

              <AccountPromptActions
                googleSignInAvailable={googleSignInAvailable}
                onRequestSignIn={onRequestSignIn}
                onRequestCreateAccount={onRequestCreateAccount}
              />
            </div>
          </div>
        ) : (
          <>
            <div className="my-stations-controls">
              <div className="my-stations-controls-top">
                <FilterSearchRow active={Boolean(query || lineId !== "all" || (mode === "list" && networkFilter !== "all"))} onReset={clearFilters}>
                <label className={`impact-list-search my-stations-search${mode === "add" ? " picker-nudge" : ""}`}>
                  <Search size={15} aria-hidden="true" />
                  <span className="sr-only">{mode === "add" ? "Search all stations" : "Search saved stations"}</span>
                  <input
                    type="search"
                    className="submenu-search-input"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={mode === "add" ? "Search all stations..." : "Search saved stations..."}
                  />
                </label>
                </FilterSearchRow>
                <button
                  ref={modeButtonRef}
                  type="button"
                  className={`my-stations-mode-action ${mode === "list" ? "my-stations-add" : "my-stations-done"}`}
                  onClick={() => {
                    if (mode === "add") leavePicker();
                    else enterPicker();
                  }}
                  aria-label={mode === "list" ? "Add Station" : "Done adding stations"}
                >
                  <span key={mode} className="my-stations-mode-action-content">
                    {mode === "list" ? <Plus size={16} aria-hidden="true" /> : null}
                    {mode === "list" ? (
                      <>
                        <span className="my-stations-add-wide">Add Station</span>
                        <span className="my-stations-add-compact">Add</span>
                      </>
                    ) : <span>Done</span>}
                  </span>
                </button>
              </div>
              {mode === "list" ? (
                <div className="account-network-filter w-full" data-network={networkFilter} data-options-count={ACCOUNT_NETWORK_OPTIONS.length} role="group" aria-label="Filter My Stations by network">
                  <div className="account-network-glider" aria-hidden="true" />
                  {ACCOUNT_NETWORK_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      data-network={option.value}
                      aria-pressed={networkFilter === option.value}
                      onClick={() => {
                        setNetworkFilter(option.value);
                        setLineId("all");
                      }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="my-stations-selects">
                <ToolbarSelectMenu
                  ariaLabel="Filter stations by line"
                  prefix="Line"
                  value={lineId}
                  options={lineOptions}
                  onChange={setLineId}
                />
                {mode === "list" && visible.length > 0 ? (
                  <div className="flex items-center gap-1.5 ml-auto shrink-0" data-testid="station-status-badges">
                    <span className="toolbar-status-badge toolbar-status-badge--total">
                      {visible.length} Total
                    </span>
                    {visibleSavedStationsClearCount > 0 ? (
                      <span className="toolbar-status-badge toolbar-status-badge--clear">
                        {visibleSavedStationsClearCount} Clear
                      </span>
                    ) : null}
                    {visibleSavedStationsAffectedCount > 0 ? (
                      <span className="toolbar-status-badge toolbar-status-badge--affected">
                        {visibleSavedStationsAffectedCount} Affected
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>

            <div className={`my-stations-list${mode === "add" ? " my-stations-picker-list" : ""}`} aria-label={mode === "add" ? "Add stations" : "Saved stations"}>
              {error ? (
              <div className="my-stations-empty" role="alert">
                <p>Could not load saved stations</p>
                <button type="button" onClick={onRetry}>Retry</button>
              </div>
            ) : loading ? (
              <div className="my-stations-empty" role="status"><p>Loading saved stations...</p></div>
            ) : mode === "add" ? (
              <>
                {pickerGroups.map((group) => (
                  <section className="my-stations-picker-section" key={group.id} aria-labelledby={`station-group-${group.id}`}>
                    <h3
                      id={`station-group-${group.id}`}
                      className="my-stations-picker-heading"
                      style={{ "--picker-heading-color": group.line?.color ?? (group.networkId === "regional" ? "#3e7d45" : "#da291c") } as CSSProperties}
                    >
                      {group.line ? (
                        <TransitLineBadge lineId={group.line.id} lineNumber={group.line.number} lineName={group.line.name} size={20} decorative />
                      ) : null}
                      <span className="my-stations-picker-heading-label">{group.label}</span>
                      <NetworkLabel networkId={group.networkId} />
                      <span className="my-stations-picker-section-count">{group.stations.length}</span>
                    </h3>
                    <ul className="my-stations-picker-rows">
                      {group.stations.map((station) => {
                        const saved = savedIds.has(`${group.networkId}:${station.id}`);
                        const pending = pendingStationIds.has(station.id);
                        const otherLineIds = group.line ? station.lineIds.filter((id) => id !== group.line?.id) : station.lineIds;
                        return (
                          <li className="my-stations-picker-item" key={`${group.id}-${station.id}`}>
                            {group.line ? null : <StationLineBadges lineIds={otherLineIds} max={3} />}
                            <strong className="my-stations-picker-name" title={station.name}>{station.name}</strong>
                            {group.line && otherLineIds.length > 0 ? <StationLineBadges lineIds={otherLineIds} max={3} /> : null}
                            <PickerStationConditions station={station} impactKinds={stationImpactKinds[group.networkId].get(station.id) ?? []} />
                            <button
                              type="button"
                              className={`my-stations-picker-action${saved ? " saved" : ""}`}
                              onClick={() => saved ? void onRemove(station.id, group.networkId) : void onSave(station.id, group.networkId)}
                              disabled={pending}
                              aria-pressed={saved}
                              aria-label={saved ? `Remove ${station.name} from My Stations` : `Save ${station.name} to My Stations`}
                            >
                              <Bookmark size={14} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
                              {saved ? "Saved" : "Save"}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
                {pickerStations.length === 0 ? <div className="my-stations-empty"><p>No Stations Match</p></div> : null}
              </>
            ) : savedStations.length === 0 ? (
              <>
                <div className="my-stations-empty">
                  <MapPin className="my-stations-empty-icon" size={22} aria-hidden="true" />
                  <p>No Saved Stations</p>
                  <span>Save stations to see their next trains and disruptions here.</span>
                  <button type="button" className="my-stations-empty-add" onClick={enterPicker}>
                    <Plus size={16} aria-hidden="true" />
                    Add Station
                  </button>
                </div>
                {lastRemoved ? (
                  <div className="saved-station-inline-undo" role="status">
                    <span>{lastRemoved.saved.station.name} Removed</span>
                    <button type="button" onClick={() => void undoRemove()}>Undo</button>
                    <button type="button" onClick={() => setLastRemoved(null)} aria-label="Dismiss undo"><X size={15} /></button>
                  </div>
                ) : null}
              </>
            ) : visible.length === 0 && !lastRemoved ? (
              <div className="my-stations-empty">
                <p>No Saved Stations Match</p>
                <button type="button" onClick={clearFilters}>Clear Filters</button>
              </div>
            ) : (
              <>
                {visible.map((saved, index) => (
                  <div className="saved-station-list-slot" key={`${saved.networkId}:${saved.station.id}`}>
                    {lastRemoved?.index === index ? (
                      <div className="saved-station-inline-undo" role="status">
                        <span>{lastRemoved.saved.station.name} Removed</span>
                        <button type="button" onClick={() => void undoRemove()}>Undo</button>
                        <button type="button" onClick={() => setLastRemoved(null)} aria-label="Dismiss undo"><X size={15} /></button>
                      </div>
                    ) : null}
                    <DataProvider data={dashboards[saved.networkId]}>
                      <SavedStationRow
                        saved={saved}
                        detailResult={stationDetails[`${saved.networkId}:${saved.station.id}`]}
                        regionalArrivalResult={regionalArrivalDetails[saved.station.id]}
                        regionalAccessibilityOutages={regionalAccessibilityByStation.get(saved.station.id) ?? []}
                        regionalDataLoaded={saved.networkId !== "regional" || regionalAccessibility !== null}
                        routeImpactSelections={stationImpactSelections[saved.networkId].get(saved.station.id) ?? []}
                        arrivalTick={arrivalTick}
                        pending={pendingStationIds.has(saved.station.id)}
                        activeNetwork={activeNetwork}
                        showNetworkLabel={networkFilter === "all"}
                        onOpen={() => onSelectStation(saved.station.id, saved.networkId)}
                        onSelectImpactDetails={(selection) => onSelectImpactDetails(selection, saved.networkId)}
                        onSelectAccessibilityOutageDetails={(assetType, stationId) => onSelectAccessibilityOutageDetails(assetType, stationId, saved.networkId)}
                        disruptionExpanded={expandedDisruptionStationIds.has(`${saved.networkId}:${saved.station.id}`)}
                        onDisruptionExpandedChange={(expanded) => onDisruptionExpandedChange(`${saved.networkId}:${saved.station.id}`, expanded)}
                        accessClosures={saved.networkId === "regional" ? stationAccessClosures(regionalNotices, saved.station.id, arrivalTick) : []}
                        accessClosuresExpanded={expandedDisruptionStationIds.has(`${saved.networkId}:${saved.station.id}:access`)}
                        onAccessClosuresExpandedChange={(expanded) => onDisruptionExpandedChange(`${saved.networkId}:${saved.station.id}:access`, expanded)}
                        pageNoticesExpanded={expandedDisruptionStationIds.has(`${saved.networkId}:${saved.station.id}:notices`)}
                        onPageNoticesExpandedChange={(expanded) => onDisruptionExpandedChange(`${saved.networkId}:${saved.station.id}:notices`, expanded)}
                        onViewNotice={onViewNotice}
                        onViewStationNotices={(noticeId) => onViewStationNotices(saved.station.id, noticeId)}
                        onRemove={() => void remove(saved, index)}
                      />
                    </DataProvider>
                  </div>
                ))}
                {lastRemoved && lastRemoved.index >= visible.length ? (
                  <div className="saved-station-inline-undo" role="status">
                    <span>{lastRemoved.saved.station.name} Removed</span>
                    <button type="button" onClick={() => void undoRemove()}>Undo</button>
                    <button type="button" onClick={() => setLastRemoved(null)} aria-label="Dismiss undo"><X size={15} /></button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </>
      )}
      </div>
    </section>
  );
}
