import { Fragment, useContext, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, createLucideIcon } from "lucide-react";
import type { AccountCommutePathPreview } from "../app/commute-data";
import type { ImpactSelection, PlannedClosure } from "../app/linewatch-data";
import { skipNextImpactCardGlow } from "../hooks/useScrollSelectedImpactCard";
import { normalizeDashboardSourceLabel } from "../app/dashboard-source-label";
import { alertCauseReason, causeTitleCase } from "../app/alert-cause";
import { formatImpactLocation } from "../app/impact-location";
import { replacementServiceLabel, skippedStationsLabel } from "../app/current-service";
import type { IncidentRiderDetails } from "../app/linewatch-data";
import { formatStationSpanText, joinSections, parseStationSections, stationSpanAccessibleText } from "../app/station-span";
import { StationSectionJoiner, StationSpanConnector } from "./IncidentStationSpan";
import type { IncidentAge } from "../app/incident-age";
import { ImpactTimestamp } from "./ImpactTimestamp";
import { ImpactTypeIcon } from "./ImpactTypeIcon";
import { PlannedClosureIcon } from "./PlannedClosureIcon";
import { TransitLineBadge } from "./TransitLineBadge";
import { CommutePreviewChipText } from "./CommuteRouteLabel";
import { AffectedCommuteLinks, AffectedCommutesContext } from "./AffectedCommutes";
import { ImpactStationName, StationLinksContext } from "./ImpactStationName";
import { stationListParts } from "../app/station-name-links";

// Preserve the Lucide geometry, painting the folded map before the pin.
export const MapPinned = createLucideIcon("MapPinned", [
  ["path", { d: "M8.714 14h-3.71a1 1 0 0 0-.948.683l-2.004 6A1 1 0 0 0 3 22h18a1 1 0 0 0 .948-1.316l-2-6a1 1 0 0 0-.949-.684h-3.712", className: "map-pinned-base", key: "map" }],
  ["path", { d: "M18 8c0 3.613-3.869 7.429-5.393 8.795a1 1 0 0 1-1.214 0C9.87 15.429 6 11.613 6 8a6 6 0 0 1 12 0", className: "map-pinned-pin", key: "pin" }],
  ["circle", { cx: "12", cy: "8", r: "2", className: "map-pinned-pin", key: "hole" }],
]);

export function formatCause(cause: string | null | undefined): string {
  return causeTitleCase(alertCauseReason(cause) ?? "");
}

export function lineColor(lineId: string) {
  switch (lineId) {
    case "line-1":
      return { backgroundColor: "#F8C300", color: "#000000" };
    case "line-2":
      return { backgroundColor: "#00923F", color: "#ffffff" };
    case "line-4":
      return { backgroundColor: "#A21A68", color: "#ffffff" };
    case "line-5":
      return { backgroundColor: "#EB8738", color: "#ffffff" };
    case "line-6":
      return { backgroundColor: "#969594", color: "#ffffff" };
    default:
      return { backgroundColor: "#64748b", color: "#ffffff" };
  }
}

export function LineBadge({ lineId, lineNumber, size = 28 }: { lineId: string; lineNumber: string; size?: number }) {
  return <TransitLineBadge lineId={lineId} lineNumber={lineNumber} size={size} className="impact-card-line-badge shrink-0" />;
}

export function formatClosureScheduleValue(value: string) {
  const normalized = value
    .replace(/\s*[–—]\s*/g, " – ")
    .replace(/\s+-\s+/g, " – ");

  return normalized
    .split(" – ")
    .map((part) =>
      part
        .replace(/([A-Za-z]{3},?)\s+([A-Za-z]{3})\s+(\d{1,2})/g, "$1\u00A0$2\u00A0$3")
        .replace(/([A-Za-z]{3})\s+(\d{1,2})/g, "$1\u00A0$2")
        .replace(/\s+·/g, "\u00A0·")
        // A line may break after "·" but never inside "All Day".
        .replace(/·\s+/g, "· ")
        .replace(/\bAll\s+Day\b/g, "All\u00A0Day")
        .replace(/([A-Za-z]{3})\s+(\d{1,2}:\d{2})/g, "$1\u00A0$2")
        .replace(/(\d{1,2}:\d{2})\s+([AP]M)/g, "$1\u00A0$2")
        // "at 8:00 AM" and "from 11:00 PM" stay together; the line may break before them.
        .replace(/\b(at|from)\s+(\d{1,2}:\d{2})/g, "$1\u00A0$2")
        // "Resumes Mon, Nov 16 6:00 AM" may break after "Resumes" in a narrow column.
        .replace(/\bResumes\u00A0/g, "Resumes ")
    )
    .join(" – ");
}

/**
 * Leading metadata row for a suspension or delay that a planned advisory spawned,
 * so the card shows the advisory window it belongs to.
 */
export function plannedAdvisoryWindowRows(
  closureId: string | null | undefined,
  closures: Pick<PlannedClosure, "id" | "activeNow" | "activeWindowLabel" | "nextWindowLabel" | "window" | "windowPrecision">[],
) {
  const closure = closureId ? closures.find((item) => item.id === closureId) : undefined;
  // GO/UP's posted period is not a planned service window.
  if (!closure || closure.windowPrecision === "source-period") return undefined;
  const windowLabel = (closure.activeNow ? closure.activeWindowLabel : closure.nextWindowLabel) ?? closure.window;
  return windowLabel
    ? [{ label: PLANNED_WINDOW_LABEL, value: formatClosureScheduleValue(windowLabel) }]
    : undefined;
}

const PLANNED_WINDOW_LABEL = "Planned Window";

/** Replacement service and the stops it skips, when the source names them. */
export function replacementServiceRows(incident: Pick<IncidentRiderDetails, "replacementService" | "replacementSkippedStations">) {
  const replacement = replacementServiceLabel(incident.replacementService);
  if (!replacement) return undefined;
  const skipped = skippedStationsLabel(incident.replacementSkippedStations);
  return [
    { label: "Replacement", value: replacement },
    ...(skipped ? [{ label: "Buses Skip", value: skipped }] : []),
  ];
}

/** The card's badge row: its own badges, then a link to each saved commute it lies on. */
function ImpactCardBadges({ impactId, children }: { impactId?: string; children?: ReactNode }) {
  const affected = useContext(AffectedCommutesContext);
  const onCommute = Boolean(impactId && affected && affected.commutesFor(impactId).length > 0);
  if (!children && !onCommute) return null;
  return (
    <div className="impact-card-badges">
      {children}
      {onCommute && impactId ? <AffectedCommuteLinks impactId={impactId} /> : null}
    </div>
  );
}

export function RelatedPlannedClosureButton({
  closureId,
  onSelectImpact,
}: {
  closureId: string;
  onSelectImpact: (selection: ImpactSelection) => void;
}) {
  return (
    <ImpactLinkButton
      tone="planned"
      label="View related planned advisory details"
      onClick={() => {
        const selection = { kind: "planned-closure", id: closureId } as const;
        skipNextImpactCardGlow(selection);
        onSelectImpact(selection);
      }}
    >
      <PlannedClosureIcon size={13} aria-hidden="true" />
      <span>From Planned Advisory</span>
    </ImpactLinkButton>
  );
}

/** On a planned advisory: opens the suspension or delay it has in effect. */
export function ActiveNowButton({ kind, onClick }: { kind: "suspension" | "delay"; onClick: () => void }) {
  return (
    <ImpactLinkButton tone={kind} label="View current impact" onClick={onClick}>
      <ImpactTypeIcon kind={kind} size={13} />
      <span>Active Now</span>
    </ImpactLinkButton>
  );
}

/** A filled button between a planned advisory's card and its current impact's (alerts.css). */
function ImpactLinkButton({ tone, label, onClick, children }: {
  tone: "planned" | "suspension" | "delay";
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" className="impact-link-button" data-tone={tone} onClick={onClick} aria-label={label}>
      {children}
      <ArrowRight size={13} aria-hidden="true" />
    </button>
  );
}

function formatElapsed(timeStr: string) {
  const match = timeStr.match(/(\d+)\s+min/i);
  if (!match) return timeStr.replace(/^Updated\s+/i, "");

  const mins = parseInt(match[1], 10);
  if (mins < 60) {
    return `${mins} min ago`;
  } else if (mins < 24 * 60) {
    const hrs = Math.floor(mins / 60);
    const m = mins % 60;
    return `${hrs} hr${hrs > 1 ? "s" : ""} ${m > 0 ? `${m} min ` : ""}ago`;
  } else if (mins < 7 * 24 * 60) {
    const days = Math.floor(mins / (24 * 60));
    const remainingHrs = Math.floor((mins % (24 * 60)) / 60);
    return `${days} day${days > 1 ? "s" : ""}${remainingHrs > 0 ? ` ${remainingHrs} hr${remainingHrs > 1 ? "s" : ""}` : ""} ago`;
  } else if (mins < 30 * 24 * 60) {
    const weeks = Math.floor(mins / (7 * 24 * 60));
    const remainingDays = Math.floor((mins % (7 * 24 * 60)) / (24 * 60));
    return `${weeks} week${weeks > 1 ? "s" : ""}${remainingDays > 0 ? ` ${remainingDays} day${remainingDays > 1 ? "s" : ""}` : ""} ago`;
  } else {
    const months = Math.floor(mins / (30 * 24 * 60));
    const remainingWeeks = Math.floor((mins % (30 * 24 * 60)) / (7 * 24 * 60));
    return `${months} month${months > 1 ? "s" : ""}${remainingWeeks > 0 ? ` ${remainingWeeks} week${remainingWeeks > 1 ? "s" : ""}` : ""} ago`;
  }
}

export function formatCompactLocation(location: string, direction?: string | null): string {
  const sections = parseStationSections(location, direction);
  if (!sections) return formatImpactLocation(location) || "Affected Segment Unavailable";
  return joinSections(sections.map(formatStationSpanText));
}

export function CompactImpactLocation({ location, direction }: { location: string; direction?: string | null }) {
  const sections = parseStationSections(location, direction);
  if (!sections) {
    return (
      <span className="compact-impact-location">
        <span className="compact-impact-location__station">{formatImpactLocation(location) || "Affected Segment Unavailable"}</span>
      </span>
    );
  }

  return (
    <span className="compact-impact-location" aria-label={joinSections(sections.map(stationSpanAccessibleText))}>
      {sections.map((span, index) => (
        <Fragment key={index}>
          {index > 0 ? (
            <StationSectionJoiner last={index === sections.length - 1} className="compact-impact-location__joiner" />
          ) : null}
          <span className="compact-impact-location__station">{span.from}</span>
          <StationSpanConnector travel={span.travel} size={14} className="compact-impact-location__arrow" />
          <span className="compact-impact-location__station">{span.to}</span>
        </Fragment>
      ))}
    </span>
  );
}

export function ImpactRouteHeader({
  location,
  direction,
  directionLine,
  impactId,
}: {
  location: string;
  direction?: string | null;
  /** Shown in place of the plain direction text; `direction` still reads the span. */
  directionLine?: ReactNode;
  /** Makes each station's name open it, with Back returning to this impact's card. */
  impactId?: string;
}) {
  const links = useContext(StationLinksContext);
  const sections = parseStationSections(location, direction);
  const listed = !sections && links && impactId ? stationListParts(location, links.stationIdFor) : null;
  return (
    <div className="impact-route">
      {sections ? (
        <div
          className="impact-route__bounds impact-route__bounds--segment"
          role="group"
          aria-label={joinSections(sections.map(stationSpanAccessibleText))}
        >
          {sections.map((span, index) => (
            <Fragment key={index}>
              {index > 0 ? (
                <StationSectionJoiner last={index === sections.length - 1} className="impact-route__joiner" />
              ) : null}
              <ImpactStationName name={span.from} impactId={impactId} className="impact-route__station" />
              <span className="impact-route__target">
                <StationSpanConnector travel={span.travel} size={20} className="impact-route__arrow" />
                <ImpactStationName name={span.to} impactId={impactId} className="impact-route__station" />
              </span>
            </Fragment>
          ))}
        </div>
      ) : (
        <div className="impact-route__bounds">
          <span>
            {listed
              ? listed.map((part, index) => part.stationId
                ? <ImpactStationName key={index} name={part.text} impactId={impactId} />
                : <Fragment key={index}>{part.text}</Fragment>)
              : formatImpactLocation(location) || "Affected Segment Unavailable"}
          </span>
        </div>
      )}
      {directionLine ?? (direction && <div className="impact-route__direction">{direction}</div>)}
    </div>
  );
}

/**
 * Each "·" piece stays whole, but a narrow column may break between pieces, so a
 * long window ("Sun, Nov 15 · All Day · Resumes Mon 6:00 AM") wraps inside its
 * column instead of running into the next one.
 */
function closureWindowSegments(text: string, className: string): ReactNode[] {
  const pieces = text.split(/[\s\u00A0]*·[\s\u00A0]*/).filter(Boolean);
  return pieces.map((piece, index) => (
    <span key={`${className}-${index}`} className={className}>
      {index < pieces.length - 1 ? `${piece}\u00A0·` : piece}
    </span>
  ));
}

export function renderClosureScheduleValue(value: ReactNode, isWindowField: boolean): ReactNode {
  if (!isWindowField || typeof value !== "string") {
    return value;
  }

  const rangeMatch = value.match(/^(.*?)\s+([\u2013\u2014-])\s+(.*?)$/);
  if (rangeMatch) {
    const [, rangeStart, separator, rangeEnd] = rangeMatch;

    return (
      <span className="closure-window-value">
        {closureWindowSegments(`${rangeStart} ${separator}`, "closure-window-date")}
        {closureWindowSegments(rangeEnd, "closure-window-time")}
      </span>
    );
  }

  if (!value.includes("·")) {
    return value;
  }

  const dotIndex = value.indexOf("·");
  const datePart = value.slice(0, dotIndex).trim();
  const timePart = value.slice(dotIndex + 1).trim();

  return (
    <span className="closure-window-value">
      <span className="closure-window-date">{datePart}</span>
      {closureWindowSegments(timePart, "closure-window-time")}
    </span>
  );
}

export function MetadataGrid({
  cause,
  resolution,
  reason,
  targetRemoval,
  startedAt,
  startedAge,
  updatedAt,
  updatedAgo,
  startedValue,
  updatedValue,
  leadingRows,
  extraRows,
  trailingRows,
  omitStarted = false,
  className = "",
}: {
  cause?: string | null;
  resolution?: string | null;
  reason?: string | null;
  targetRemoval?: string | null;
  startedAt?: string | null;
  /** What the Started age is judged by; omit for planned work and saved reports. */
  startedAge?: IncidentAge | null;
  updatedAt?: string | null;
  updatedAgo?: string | null;
  startedValue?: ReactNode;
  updatedValue?: ReactNode;
  leadingRows?: Array<{ label: string; value?: ReactNode }>;
  extraRows?: Array<{ label: string; labelSuffix?: ReactNode; value?: ReactNode }>;
  trailingRows?: Array<{ label: string; value?: ReactNode }>;
  /** Planned advisories show their start in the schedule block instead. */
  omitStarted?: boolean;
  className?: string;
}) {
  const causeValue = formatCause(cause ?? reason);
  const resolutionValue = resolution ?? targetRemoval;
  const renderedLeadingRows = (leadingRows ?? [])
    .filter((row) => row.value !== null && row.value !== undefined && (typeof row.value !== "string" || row.value.trim().length > 0))
    .map((row) => [row.label, row.value, null] as const);
  const renderedExtraRows = (extraRows ?? [])
    .filter((row) => row.value !== null && row.value !== undefined && row.value !== "")
    .map((row) => [row.label, row.value, row.labelSuffix ?? null] as const);
  const renderedTrailingRows = (trailingRows ?? [])
    .filter((row) => row.value !== null && row.value !== undefined && row.value !== "")
    .map((row) => [row.label, row.value, null] as const);

  const rows = [
    ...renderedLeadingRows,
    causeValue ? ["Source Cause", causeValue, null] as const : null,
    resolutionValue ? ["Est. Resolution", resolutionValue, null] as const : null,
    ...renderedExtraRows,
    omitStarted ? null : ["Started", startedValue ?? <ImpactTimestamp key="started" timestamp={startedAt} age={startedAge} />, null] as const,
    [
      "Updated",
      updatedValue ?? (updatedAt
        ? <ImpactTimestamp key="updated" timestamp={updatedAt} />
        : updatedAgo
          ? formatElapsed(updatedAgo)
          : <ImpactTimestamp key="updated" timestamp={updatedAt} />),
      null,
    ] as const,
    ...renderedTrailingRows,
  ].filter(Boolean) as Array<[string, ReactNode, ReactNode | null]>;

  if (rows.length === 0) return null;

  return (
    <dl className={`impact-metadata-grid ${className}`.trim()}>
      {rows.map(([label, value, labelSuffix], index) => {
        const isWindowField = label.toLowerCase().includes("window");
        const isClosureSchedule =
          isWindowField ||
          label.toLowerCase().includes("closure date") ||
          label.toLowerCase().includes("closure hour") ||
          label.toLowerCase().includes("schedule");
        const isNarrativeOrLong =
          !isClosureSchedule &&
          !isWindowField &&
          label !== "Started" &&
          label !== "Updated" &&
          label !== "Zone Count" &&
          label !== "Est. Resolution" &&
          typeof value === "string" &&
          (
            (label.toLowerCase() === "cause" && value.length > 50) ||
            (label.toLowerCase() === "reason" && value.length > 50) ||
            (label.toLowerCase().includes("description") && value.length > 40) ||
            (label.toLowerCase().includes("notes") && value.length > 40)
          );

        return (
          <div
            key={label}
            className={[
              index < renderedLeadingRows.length ? "is-emphasized" + (isWindowField ? " is-window-row" : "") : "",
              isClosureSchedule && !isWindowField ? "is-closure-schedule-row" : "",
              label === "Planned Advisory" || label === PLANNED_WINDOW_LABEL ? "is-planned-closure-row" : "",
              label === "Status" ? "is-status-row" : "",
              (label === "Started" && startedValue) || (label === "Updated" && updatedValue)
                ? "has-directional-timing"
                : "",
              isNarrativeOrLong ? "is-span-columns is-narrative-row" : "",
            ].filter(Boolean).join(" ") || undefined}
          >
            <dt>{label}{labelSuffix}</dt>
            <dd>{renderClosureScheduleValue(value, isWindowField || isClosureSchedule)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export interface ImpactCardMapButtonProps {
  onClick: (e?: React.MouseEvent) => void;
  onFocusMap?: () => void;
  title: string;
  actionLabel?: string;
  /** Names where the Back action goes, for its accessible name and tooltip. */
  backLabel?: string;
  variant?: "icon-only" | "labeled";
  className?: string;
  /** Waiting for what it frames to load (a card with nothing to frame has no View). */
  disabled?: boolean;
}

export function ImpactCardMapButton({
  onClick,
  title,
  actionLabel,
  backLabel = "Back to Map",
  variant = "labeled",
  className = "",
  disabled = false,
}: ImpactCardMapButtonProps) {
  const labelText = actionLabel ?? "View";
  const isBack = labelText.toLowerCase().includes("back") || labelText.toLowerCase().includes("unfocus");
  const ariaText = disabled
    ? `${title}: loading map location`
    : isBack ? `${backLabel}: ${title}` : `View ${title} on map`;
  const tooltipText = isBack ? backLabel : "View on Map";

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      className={`impact-card-map-btn ${variant === "icon-only" ? "impact-card-map-btn--icon-only" : "impact-card-map-btn--labeled"} ${className}`.trim()}
      aria-label={ariaText}
      title={disabled ? "Loading map location" : tooltipText}
      disabled={disabled}
      data-variant={variant}
    >
      {isBack ? (
        <ArrowLeft size={18} className="impact-card-back-icon shrink-0" aria-hidden="true" />
      ) : (
        <MapPinned size={18} className="map-pinned-icon shrink-0" aria-hidden="true" />
      )}
      {variant !== "icon-only" ? (
        <span className="impact-card-map-btn__label">
          {labelText}
        </span>
      ) : null}
    </button>
  );
}

export function ImpactCardShell({
  lineId,
  lineNumber,
  lineBadgeSize,
  title,
  description,
  showNarrative = true,
  location,
  direction,
  isMapActive,
  onMapAction,
  onReturnToMap,
  onFocusMap,
  mapActionVariant,
  mapActionLabel,
  mapBackLabel,
  mapUnavailable = false,
  badges,
  overlaps,
  impactId,
}: {
  lineId: string;
  lineNumber: string;
  lineBadgeSize?: number;
  title: string;
  description?: string | null;
  showNarrative?: boolean;
  location: string;
  direction?: string | null;
  isMapActive: boolean;
  onMapAction: () => void;
  onReturnToMap?: () => void;
  onFocusMap?: () => void;
  mapActionVariant?: "icon-only" | "labeled";
  mapActionLabel?: string;
  mapBackLabel?: string;
  mapUnavailable?: boolean;
  badges?: ReactNode;
  overlaps?: ReactNode;
  /** Links the card to the saved commutes it lies on (AffectedCommuteLinks). */
  impactId?: string;
}) {
  const hasSecondaryDescription = Boolean(description && description !== title);

  return (
    <>
      <div className="impact-card-utility-row">
        <LineBadge lineId={lineId} lineNumber={lineNumber} size={lineBadgeSize} />
        {/* Nothing to frame: no View. */}
        {mapUnavailable ? null : (
          <ImpactCardMapButton
            onClick={isMapActive && onReturnToMap ? onReturnToMap : onMapAction}
            onFocusMap={onFocusMap}
            title={title}
            variant={mapActionVariant}
            actionLabel={isMapActive && onReturnToMap ? "Back" : mapActionLabel}
            backLabel={mapBackLabel}
          />
        )}
      </div>

      <ImpactRouteHeader location={location} direction={direction} impactId={impactId} />

      <ImpactCardBadges impactId={impactId}>{badges}</ImpactCardBadges>

      {showNarrative ? (
        <div className="impact-card-narrative">
          <strong className="impact-card-title">{title}</strong>
          {hasSecondaryDescription ? (
            <p className="impact-card-description">{description}</p>
          ) : null}
        </div>
      ) : (
        <span className="sr-only">{title}</span>
      )}

      {overlaps}
    </>
  );
}

export function CardSource({ source, className = "" }: { source: string; className?: string }) {
  if (!source) return null;
  const displaySource = normalizeDashboardSourceLabel(source);
  const sourceLabel = `Source: ${displaySource}`;
  return (
    <span
      className={`card-source inline-block shrink min-w-0 max-w-[min(14rem,46vw)] overflow-hidden text-ellipsis text-[7px] sm:text-[8px] text-slate-500/80 dark:text-slate-400/80 font-bold px-1 sm:px-1.5 py-0.5 rounded-full border-none uppercase tracking-wide sm:tracking-widest bg-black/5 dark:bg-white/5 whitespace-nowrap ${className}`.trim()}
      title={sourceLabel}
    >
      {sourceLabel}
    </span>
  );
}

export function JumpToLocationIcon({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg className={`jump-to-location-icon ${className}`.trim()} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      {/* focus corners */}
      <g className="jump-to-corners">
        <path d="M4 8V5.5C4 4.67 4.67 4 5.5 4H8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M16 4H18.5C19.33 4 20 4.67 20 5.5V8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M20 16V18.5C20 19.33 19.33 20 18.5 20H16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M8 20H5.5C4.67 20 4 19.33 4 18.5V16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </g>

      {/* map pin */}
      <g className="jump-to-pin">
        <path d="M12 7.5C10.07 7.5 8.5 9.07 8.5 11C8.5 13.6 12 16.5 12 16.5C12 16.5 15.5 13.6 15.5 11C15.5 9.07 13.93 7.5 12 7.5Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="12" cy="11" r="1.25" fill="currentColor" stroke="none" />
      </g>
    </svg>
  );
}

export function CommutePathPreviewCardBanner({
  commutePathPreview,
  onClearCommutePathPreview,
  className = "",
}: {
  commutePathPreview: AccountCommutePathPreview;
  onClearCommutePathPreview?: () => void;
  className?: string;
}) {
  return (
    <div
      className={`commute-path-preview-chip commute-path-preview-embedded ${className}`.trim()}
      role="status"
      aria-live="polite"
      data-commute-path-preview-embedded
    >
      <span>
        <CommutePreviewChipText preview={commutePathPreview} />
      </span>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onClearCommutePathPreview?.();
        }}
        aria-label={commutePathPreview.returnView === "alert-history" ? "Back to Alert History" : "Back to My Commutes"}
      >
        Back
      </button>
    </div>
  );
}
