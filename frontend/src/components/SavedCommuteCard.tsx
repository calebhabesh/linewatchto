"use client";
import { IncidentStationSpan } from "./IncidentStationSpan";

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  AlertTriangle,
  CalendarDays,
  ArrowLeft,
  Bell,
  BellOff,
  Check,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  Clock,
  Info,
  MapPinned,
  Route,
  SquarePen,
} from "lucide-react";
import { CommuteAlerts } from "./CommuteAlerts";
import { commuteLegEndNetworks } from "../app/station-page-notices";
import type { StationNotice } from "../app/station-data";
import { CommuteEndpoints } from "./CommuteEndpoints";
import { CommuteLegSwitch } from "./CommuteLegSwitch";
import { AccountNetworkBadge, StationToStation } from "./CommuteRouteLabel";
import { FewerTrainsNote } from "./FewerTrainsNote";
import { NoServiceIcon } from "./NoServiceIcon";
import { PlannedClosureIcon } from "./PlannedClosureIcon";
import { NotificationEventIcon, SavedCommuteNotificationRuleEditor } from "./SavedCommuteNotificationRuleEditor";
import { transitLineBadgeColors, transitLineName } from "./TransitLineBadge";
import { matchedImpactTitle } from "../app/commute-alert-groups.ts";
import { commuteStopSpine } from "../app/commute-stop-spine.ts";
import { formatNextTrip, tripFewTrains, tripWithoutTrains } from "../app/commute-next-trip.ts";
import { NO_SCHEDULED_SERVICE } from "../app/line-schedule.ts";
import { commuteRouteCaption, commuteTimingBasisNote, commuteTimingParts, crossNetworkTimingNote } from "../app/commute-timing.ts";
import {
  commuteLegParts,
  commuteLegsForCommute,
  commuteNetworkIds,
  commutePartIsWalkOnly,
  commutePathPreviewFromCommute,
  groupLegImpacts,
  isCrossNetworkCommute,
  type AccountCommuteLeg,
  type AccountCommuteLegId,
  type AccountCommuteTravelTimeEstimate,
  type AccountLineNotice,
  type AccountMatchedImpact,
  type AccountSavedCommute,
  type AccountSavedCommuteNotificationRule,
} from "../app/commute-data.ts";
import {
  formatEstimateDuration,
  formatTravelTimeHeadline,
  reportedRouteCondition,
} from "../app/commute-duration.ts";
import {
  formatCompactTripTimes,
  formatEventTypeCount,
  notificationEventOptionsForNetwork,
  ruleForCommute,
} from "../app/commute-notification-edit-model.ts";
import type { NetworkId } from "../app/regional-data.ts";
import { toTitleCase } from "../app/text-format";
import {
  commuteLegStatus,
  commuteOverallTone,
  commuteStatusPills,
  impactIsLiveOutsideTrip,
  impactLeavesTripOpen,
  impactMayAffectTrip,
  type CommuteLegStatus,
  type CommuteLegTone,
} from "../app/commute-leg-status.ts";

function ExclaimAlertIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="-0.5 0 25 25" fill="none" className={className} xmlns="http://www.w3.org/2000/svg">
      <path
        d="M10.8809 16.15C10.8809 16.0021 10.9101 15.8556 10.967 15.7191C11.024 15.5825 11.1073 15.4586 11.2124 15.3545C11.3175 15.2504 11.4422 15.1681 11.5792 15.1124C11.7163 15.0567 11.8629 15.0287 12.0109 15.03C12.2291 15.034 12.4413 15.1021 12.621 15.226C12.8006 15.3499 12.9399 15.5241 13.0211 15.7266C13.1024 15.9292 13.122 16.1512 13.0778 16.3649C13.0335 16.5786 12.9272 16.7745 12.7722 16.9282C12.6172 17.0818 12.4204 17.1863 12.2063 17.2287C11.9922 17.2711 11.7703 17.2494 11.5685 17.1663C11.3666 17.0833 11.1938 16.9426 11.0715 16.7618C10.9492 16.5811 10.8829 16.3683 10.8809 16.15ZM11.2408 13.42L11.1008 8.20001C11.0875 8.07453 11.1008 7.94766 11.1398 7.82764C11.1787 7.70761 11.2424 7.5971 11.3268 7.5033C11.4112 7.40949 11.5144 7.33449 11.6296 7.28314C11.7449 7.2318 11.8697 7.20526 11.9958 7.20526C12.122 7.20526 12.2468 7.2318 12.3621 7.28314C12.4773 7.33449 12.5805 7.40949 12.6649 7.5033C12.7493 7.5971 12.813 7.70761 12.8519 7.82764C12.8909 7.94766 12.9042 8.07453 12.8909 8.20001L12.7609 13.42C12.7609 13.6215 12.6809 13.8149 12.5383 13.9574C12.3958 14.0999 12.2024 14.18 12.0009 14.18C11.7993 14.18 11.606 14.0999 11.4635 13.9574C11.321 13.8149 11.2408 13.6215 11.2408 13.42Z"
        fill="currentColor"
      />
      <path
        d="M12 21.5C17.1086 21.5 21.25 17.3586 21.25 12.25C21.25 7.14137 17.1086 3 12 3C6.89137 3 2.75 7.14137 2.75 12.25C2.75 17.3586 6.89137 21.5 12 21.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function commuteLegs(commute: AccountSavedCommute) {
  return commuteLegsForCommute(commute);
}

/** The card's edge and status tone: the worst direction's. */
export function commuteTone(commute: AccountSavedCommute) {
  return cardToneForLegTone(commuteOverallTone(commuteLegs(commute).map(commuteLegStatus)));
}

function cardToneForLegTone(tone: CommuteLegTone) {
  switch (tone) {
    case "clear":
      return "ok";
    case "unavailable":
    case "live":
    case "unscheduled":
      return "neutral";
    case "maybe":
      return "warning";
    default:
      return tone;
  }
}

/**
 * After a direction tab's name: how many alerts reach that direction's trips, as a small number
 * tinted in the tab's tone, and a dot when something is on right now that is not known to reach them:
 * amber when it may, grey when not. Neither when there is nothing; the tab's colour carries the rest.
 */
/**
 * How a direction's tab is drawn. Planned work alone is coming, not on now: the tab looks as the next
 * trip stands (clear, or blocked when the work reaches it), and its chip says the work is coming. A trip on a
 * day with no scheduled trains is grey, as an alert outside the trip times is: neither disrupted nor clear.
 */
function legTabLook(status: CommuteLegStatus) {
  if (status.tone === "unscheduled") return "live";
  if (status.tone !== "planned") return status.tone;
  if (status.plannedNext) return "danger";
  return status.noTrains ? "live" : "clear";
}

/**
 * After a direction's name: how many alerts reach its trips, or, for planned work alone, a calendar and
 * the day it first reaches one ("Sat, Dec 5"), since nothing is wrong yet, and how many more there are
 * ("+2"). Then a dot for what is on now.
 */
function LegStatusBadge({ status: { tone, affectingCount: count, liveCount: live, mayAffect, plannedDay } }: { status: CommuteLegStatus }) {
  return (
    <>
      {tone === "planned" && count > 0 ? (
        <span className="commute-leg-badge is-planned" aria-hidden="true">
          <CalendarDays size={11} strokeWidth={2.5} aria-hidden="true" />
          <span className="commute-leg-badge-day">{plannedDay ?? count}</span>
          {plannedDay && count > 1 ? <span className="commute-leg-badge-more">{`+${count - 1}`}</span> : null}
        </span>
      ) : count > 0 ? <span className="commute-leg-badge" aria-hidden="true">{count}</span>
        : tone === "unscheduled" ? <NoServiceIcon className="commute-leg-unscheduled-icon" size={14} /> : null}
      {live > 0 ? <span className={`commute-leg-live-dot${mayAffect ? " is-maybe" : ""}`} aria-hidden="true" /> : null}
    </>
  );
}

/** A direction's state in full, for its tab's name: "May Be Affected, 1 alert on right now". */
function legStatusText(status: CommuteLegStatus) {
  return [
    status.label,
    status.affectingCount > 0 ? `${status.affectingCount} ${status.affectingCount === 1 ? "alert" : "alerts"} affecting trips` : null,
    status.liveCount > 0 ? `${status.liveCount} ${status.liveCount === 1 ? "alert" : "alerts"} on right now` : null,
  ].filter(Boolean).join(", ");
}

/** A direction's state as an icon, in the header pills. */
function LegStatusIcon({ tone, className }: { tone: CommuteLegTone; className?: string }) {
  const iconClass = `commute-leg-status-icon shrink-0 ${className ?? ""}`;
  switch (tone) {
    case "danger":
      return <AlertTriangle className={iconClass} size={14} strokeWidth={2.5} aria-hidden="true" />;
    case "warning":
    case "maybe":
      return <ExclaimAlertIcon className={`${iconClass} is-exclaim`} />;
    case "live":
      return <Clock className={iconClass} size={14} strokeWidth={2.5} aria-hidden="true" />;
    case "unscheduled":
      return <NoServiceIcon className={iconClass} size={14} />;
    case "planned":
      return <PlannedClosureIcon className={iconClass} size={14} strokeWidth={2.25} aria-hidden="true" />;
    case "unavailable":
      return <CircleHelp className={iconClass} size={14} strokeWidth={2.5} aria-hidden="true" />;
    case "filtered":
    case "clear":
    default:
      return <Check className={iconClass} size={14} strokeWidth={3} aria-hidden="true" />;
  }
}

export type TravelTimeSeverity = "good" | "decent" | "moderate" | "poor" | "severe";

export function travelTimeSeverity(estimate: AccountCommuteTravelTimeEstimate): TravelTimeSeverity {
  if (estimate.status === "unreliable") return "severe";
  if (estimate.status === "standard") return "good";
  if (estimate.status !== "estimated" || estimate.baselineSeconds <= 0) return "severe";

  const lowExtraSeconds = Math.max(0, estimate.extraLowSeconds ?? 0);
  const highExtraSeconds = Math.max(lowExtraSeconds, estimate.extraHighSeconds ?? lowExtraSeconds);
  const representativeExtraSeconds = (lowExtraSeconds + highExtraSeconds) / 2;
  const extraMinutes = representativeExtraSeconds / 60;
  const percentageIncrease = (representativeExtraSeconds / estimate.baselineSeconds) * 100;

  if (percentageIncrease >= 30 || extraMinutes >= 15) return "severe";
  if (percentageIncrease >= 15 || extraMinutes >= 8) return "poor";
  if (percentageIncrease >= 5 || extraMinutes >= 4) return "moderate";
  if (representativeExtraSeconds > 0) return "decent";
  return "good";
}

export function fallbackTravelTimeEstimate(leg: AccountCommuteLeg): AccountCommuteTravelTimeEstimate {
  if (leg.path.status !== "available") {
    return {
      status: "unavailable",
      baselineSeconds: 0,
      estimatedLowSeconds: null,
      estimatedHighSeconds: null,
      extraLowSeconds: null,
      extraHighSeconds: null,
      confidence: "none",
      summary: "Travel time estimate unavailable because no route path could be computed.",
    };
  }
  return {
    status: "standard",
    baselineSeconds: leg.path.estimatedTravelSeconds,
    estimatedLowSeconds: leg.path.estimatedTravelSeconds,
    estimatedHighSeconds: leg.path.estimatedTravelSeconds,
    extraLowSeconds: 0,
    extraHighSeconds: 0,
    confidence: "high",
    summary: `Typical commute: about ${formatEstimateDuration(leg.path.estimatedTravelSeconds)}.`,
  };
}

/**
 * The Compact row's status, where the direction tabs are not shown: names the direction each
 * problem is on as the tabs do ("Suspended to Union", "Affected Both Ways"), one pill per
 * direction when they differ. The open card leaves status to its tabs, so it has none.
 */
function CommuteStatusPills({ commute }: { commute: AccountSavedCommute }) {
  const pills = commuteStatusPills(commuteLegs(commute).map(commuteLegStatus));
  return (
    <>
      {pills.map((pill) => (
        <span
          key={pill.legIds.join("-")}
          className={`status-pill saved-commute-status-pill tone-${pill.tone}`}
          data-legs={pill.legIds.join(" ")}
          title={pill.text}
        >
          <LegStatusIcon tone={pill.tone} />
          <span className="saved-commute-status-pill-text">{pill.text}</span>
        </span>
      ))}
    </>
  );
}

/** A leg's trip time headline and how it reads (TravelTimeSeverity), shared by the card and its compact row. */
function legTripHeadline(leg: AccountCommuteLeg) {
  const estimate = leg.impact.travelTimeEstimate ?? fallbackTravelTimeEstimate(leg);
  // The time is for the leg's trip, so only what reaches that trip explains it.
  const condition = reportedRouteCondition(leg.impact.matchedImpacts.filter((impact) => !impactIsLiveOutsideTrip(impact)));
  const severity = travelTimeSeverity(estimate);
  // Something on now may reach the trip, or nobody can say it will not: the typical time is still the
  // best there is, but it is not shown as a good sign.
  const tripOpen = leg.impact.matchedImpacts.some((impact) => !impact.ignoredByRule && impactLeavesTripOpen(impact));
  return {
    estimate,
    severity,
    tripOpen,
    clockTone: (tripOpen || tripWithoutTrains(leg.nextTrip)) && severity === "good" ? "typical" as const : severity,
    headline: formatTravelTimeHeadline(estimate, condition),
    // Only an unreliable time's context names the stretch.
    stretch: estimate.status === "unreliable" ? condition?.stretch ?? null : null,
  };
}

/**
 * What reaches the leg's next trip, as one label and tone ("Clear", "Suspension", "2 Disruptions"), or
 * "May Be Affected" for an alert on now that may still be on by then. Null when one is on now and
 * nobody can say it will be over: the trip is neither affected nor clear.
 */
function nextTripVerdict(leg: AccountCommuteLeg, impactIds: readonly string[]) {
  const ids = new Set(impactIds);
  const seen = new Set<string>();
  const matches = leg.impact.matchedImpacts.filter((impact) => ids.has(impact.id) && !seen.has(impact.id) && seen.add(impact.id));
  const { live } = groupLegImpacts(leg.impact.matchedImpacts);
  // A closure naming no place may affect the trip, never known to block it (impactMayAffectTrip).
  const blocking = matches.some((impact) => !impact.locationUnknown && (impact.kind === "suspension"
    || impact.serviceEffect === "limited-service" || (impact.kind === "planned-closure" && impact.status === "current")));
  if (!blocking && live.some(impactMayAffectTrip)) return { label: "May Be Affected", tone: "warning" };
  if (matches.length === 0 && tripWithoutTrains(leg.nextTrip)) return { label: NO_SCHEDULED_SERVICE, tone: "neutral" };
  if (matches.length === 0) return live.some(impactLeavesTripOpen) ? null : { label: "Clear", tone: "ok" };
  const tone = blocking ? "danger" : matches.some((impact) => impact.status === "current") ? "warning" : "planned";
  return { label: matches.length === 1 ? matchedImpactTitle(matches[0]) : `${matches.length} Disruptions`, tone };
}

/**
 * The trip time headline, with an estimate's extra time after a dot. The extra time wraps as one
 * unit: beside the time when it fits, else on its own line, where the dot would only trail the
 * time, so it hides. The dot sits in the gap and takes no width, so hiding it never re-wraps.
 */
function TripTimeHeadline({ clockTone, value, extra, extraTone }: {
  clockTone: TravelTimeSeverity | "typical";
  value: string;
  extra: string | null;
  extraTone: string;
}) {
  const rowRef = useRef<HTMLParagraphElement>(null);
  const valueRef = useRef<HTMLSpanElement>(null);
  const extraRef = useRef<HTMLSpanElement>(null);
  const [extraWrapped, setExtraWrapped] = useState(false);

  useLayoutEffect(() => {
    const row = rowRef.current;
    const valueElement = valueRef.current;
    const extraElement = extraRef.current;
    if (!row || !valueElement || !extraElement) return;
    const measure = () => setExtraWrapped(
      extraElement.getBoundingClientRect().top >= valueElement.getBoundingClientRect().bottom - 1,
    );
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [value, extra]);

  return (
    <p ref={rowRef} className="saved-commute-trip-time" data-extra-wrapped={extra && extraWrapped ? "true" : undefined}>
      <span ref={valueRef} className="saved-commute-trip-time-value">
        <Clock className={`saved-commute-time-headline-clock severity-${clockTone}`} aria-hidden="true" />
        <span>{value}</span>
        {extra ? <span className="saved-commute-trip-time-separator" aria-hidden="true">·</span> : null}
      </span>
      {extra ? (
        <span ref={extraRef} className={`saved-commute-trip-context saved-commute-trip-extra tone-${extraTone}`}>{extra}</span>
      ) : null}
    </p>
  );
}

/**
 * The selected leg's trip time: the time now (or what blocks the route) and what it means, the
 * typical time and how it adds up, and which route it times. What the time is worked out from
 * stays behind the info button.
 */
function CommuteTripSummary({ commute, leg, basisOpen, onToggleBasis }: {
  commute: AccountSavedCommute;
  leg: AccountCommuteLeg;
  basisOpen: boolean;
  onToggleBasis: () => void;
}) {
  const networkId = commute.networkId ?? "ttc";
  const legParts = commuteLegParts(commute, leg);
  const { estimate, severity, tripOpen, clockTone, headline, stretch } = legTripHeadline(leg);
  // Unknown impacts (a stale source) are never called on schedule, nor its next trip clear.
  const impactsUnknown = leg.impact.status === "unavailable";
  const nextTrip = formatNextTrip(leg.nextTrip);
  const nextTripStatus = nextTrip && leg.nextTrip && !impactsUnknown ? nextTripVerdict(leg, leg.nextTrip.impactIds) : null;
  // No trains on the next trip's day: the time is still the typical one, but nothing is on schedule.
  const noTrains = impactsUnknown || estimate.status !== "standard" ? null : tripWithoutTrains(leg.nextTrip);
  // A route with a disruption says that instead.
  const fewTrains = impactsUnknown || estimate.status !== "standard" ? null : tripFewTrains(leg.nextTrip);
  const tone = impactsUnknown || ((tripOpen || noTrains) && estimate.status === "standard") ? "neutral" : estimate.status === "standard" ? "ok" : estimate.status === "estimated" ? "warning" : "danger";
  // An estimate's extra time joins the headline; a typical time, what blocks the route, or
  // unknown impacts keep their own line.
  const extraInline = !impactsUnknown && estimate.status === "estimated";
  const parts = commuteTimingParts(networkId, leg.path);
  const note = isCrossNetworkCommute(commute)
    ? crossNetworkTimingNote(legParts, leg.crossTransfer ?? null)
    : commuteTimingBasisNote(networkId as NetworkId, leg.path);
  const noteId = `commute-timing-basis-${commute.id}-${leg.id}`;
  // Typical = Ride + Wait + Walk, spelled out; the parts' minutes add up to it (commuteTimingParts).
  // A headline that is the typical time already ("About 49 min") is not repeated.
  const typical = headline.typical;
  return (
    <div className="saved-commute-trip" data-travel-time-severity={severity} aria-label={`Travel time to ${leg.toStationName}`}>
      {nextTrip ? (
        <p className="saved-commute-next-trip">
          <span className="saved-commute-next-trip-label">{nextTrip.underway ? "Trip Under Way" : "Next Trip"}</span>
          <span className="saved-commute-next-trip-when">{nextTrip.when}</span>
          {nextTripStatus ? (
            <span className={`saved-commute-next-trip-status tone-${nextTripStatus.tone}`}>{nextTripStatus.label}</span>
          ) : null}
        </p>
      ) : null}
      <TripTimeHeadline clockTone={clockTone} value={headline.value} extra={extraInline ? headline.context : null} extraTone={tone} />
      {extraInline ? null : (
        <p className={`saved-commute-trip-context tone-${tone}`}>
          {impactsUnknown
            ? toTitleCase(leg.impact.statusLabel)
            : stretch
              ? <>{stretch.effect}: <IncidentStationSpan location={stretch.location} direction={stretch.direction} /></>
              : noTrains?.next ?? headline.context}
        </p>
      )}
      {typical || parts ? (
        <p className="saved-commute-trip-breakdown">
          {typical ? <span className="is-typical"><span>Typical</span> {typical}</span> : null}
          {parts?.map((part, index) => (
            <span key={part.label}>
              {index > 0 || typical ? <b className="saved-commute-trip-operator">{index === 0 ? "=" : "+"}</b> : null}
              {/* The walk between networks is a reviewed estimate, so it says so even with the note closed. */}
              <span>{part.label === "Walk" && isCrossNetworkCommute(commute) ? "Est. Walk" : part.label}</span> {part.value}
            </span>
          ))}
        </p>
      ) : null}
      {fewTrains ? <FewerTrainsNote note={fewTrains} className="saved-commute-few-trains" iconSize={null} /> : null}
      <p className="saved-commute-trip-route">
        <span>
          {commuteRouteCaption(
            networkId,
            leg.path,
            commute.viaStationName,
            leg.crossTransfer?.name ?? commute.transferPoint?.name,
            legParts.map((part) => part.path),
          )}
        </span>
        {note ? (
          <button
            type="button"
            className="saved-commute-timing-info-toggle"
            aria-expanded={basisOpen}
            aria-controls={noteId}
            aria-label="How this trip time is worked out"
            title="How this trip time is worked out"
            onClick={onToggleBasis}
          >
            <Info size={13} aria-hidden="true" />
          </button>
        ) : null}
      </p>
      {note ? (
        <p id={noteId} className="saved-commute-timing-note" hidden={!basisOpen}>{note}</p>
      ) : null}
    </div>
  );
}

/**
 * A cross-network leg's stops, one network's part at a time, with the walk between them. Each
 * drawable part also has its own View on Map for the System Map.
 */
function CrossNetworkStopList({
  commute,
  leg,
  listId,
  stationNameFor,
  viewingNetworkId,
  onViewPart,
}: {
  commute: AccountSavedCommute;
  leg: AccountCommuteLeg;
  listId: string | undefined;
  stationNameFor: (stationId: string, networkId: NetworkId) => string;
  viewingNetworkId: NetworkId | null;
  onViewPart: (networkId: NetworkId) => void;
}) {
  const parts = commuteLegParts(commute, leg);
  const transfer = leg.crossTransfer ?? null;
  // Stops number on across parts (a walk-only part lists none).
  const firstStopNumbers = parts.map((_, partIndex) => parts.slice(0, partIndex)
    .filter((part) => !commutePartIsWalkOnly(part))
    .reduce((count, part) => count + part.path.stationIds.length, 0));
  return (
    <div id={listId} className="commute-route-part-list" aria-label={`Stops for ${commute.label}`}>
      {parts.map((part, partIndex) => {
        const walkOnly = commutePartIsWalkOnly(part);
        const drawable = part.path.status === "available" && part.path.segmentIds.length > 0;
        return (
          <section key={`${part.networkId}-${partIndex}`} className="commute-route-part" data-network={part.networkId}>
            {partIndex > 0 && transfer ? (
              <p className="commute-route-part-transfer">
                <strong>{transfer.outdoor ? "Street Walk" : "Walk"}</strong>
                {` to ${transfer.toNetworkId === "regional" ? "GO & UP" : "TTC"} ${transfer.toStationName}`}
                {` · About ${formatEstimateDuration(transfer.walkSeconds)}`}
                <span className="commute-route-part-transfer-note">
                  {transfer.outdoor ? "Outside both stations; an estimate." : "An estimate."}
                </span>
              </p>
            ) : null}
            <div className="commute-route-part-header">
              <AccountNetworkBadge networkId={part.networkId} />
              <span className="commute-route-part-title">
                {walkOnly
                  ? `${partIndex === 0 ? "Starts" : "Ends"} at ${part.fromStationName}`
                  : <StationToStation from={part.fromStationName} to={part.toStationName} />}
              </span>
              {drawable ? (
                <button
                  type="button"
                  className="saved-commute-map-action commute-route-part-map-button"
                  onClick={() => onViewPart(part.networkId)}
                  aria-pressed={viewingNetworkId === part.networkId}
                  aria-label={`View the ${part.networkId === "regional" ? "GO and UP" : "TTC"} part of ${commute.label} on the map`}
                >
                  <MapPinned size={12} aria-hidden="true" />
                  View on Map
                </button>
              ) : null}
            </div>
            {walkOnly ? null : (
              <ol className="commute-route-stop-list">
                {commuteStopSpine(part.path).map(({ stationId, incomingLineId, outgoingLineId }, index) => {
                  const stopNumber = firstStopNumbers[partIndex] + index + 1;
                  return (
                    <li
                      key={`${commute.id}-${part.networkId}-${stationId}-${index}`}
                      className="commute-route-stop"
                      data-incoming-line={incomingLineId ?? undefined}
                      data-outgoing-line={outgoingLineId ?? undefined}
                      style={{
                        "--stop-incoming": incomingLineId ? transitLineBadgeColors(incomingLineId).backgroundColor : "transparent",
                        "--stop-outgoing": outgoingLineId ? transitLineBadgeColors(outgoingLineId).backgroundColor : "transparent",
                      } as CSSProperties}
                    >
                      <span className="commute-route-stop-index">{stopNumber}</span>
                      <span>
                        <span>{stationNameFor(stationId, part.networkId)}</span>
                        <span className="sr-only">
                          {outgoingLineId ? `, continue on ${transitLineName(outgoingLineId) ?? outgoingLineId}` : ""}
                        </span>
                      </span>
                      {part.path.transferStationIds.includes(stationId) ? <strong>Transfer</strong> : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        );
      })}
    </div>
  );
}

export interface SavedCommuteCardProps {
  commute: AccountSavedCommute;
  selectedLegId: AccountCommuteLegId;
  onToggleLeg: (commuteId: string, nextLegId: AccountCommuteLegId, currentLegId: AccountCommuteLegId) => void;
  stationNameFor: (stationId: string, commuteNetworkId: NetworkId) => string;
  /** The route preview on the map now (`${commuteId}-${legId}`); its leg's View on Map turns to Back. */
  viewedPathPreviewId?: string | null;
  /** The network of the part on the map, for a cross-network commute's per-part View on Map. */
  viewedPathPreviewNetworkId?: NetworkId | null;
  /** `networkId`: the part of a cross-network leg to draw (its map's own part when unset). */
  onViewPath: (commute: AccountSavedCommute, legId?: AccountCommuteLegId, networkId?: NetworkId) => void;
  /** Takes this commute's route off the map, as the map chip's Back does. */
  onClearPath: (commuteId: string) => void;
  onViewImpactOnPath: (commute: AccountSavedCommute, legId: AccountCommuteLegId, impact: AccountMatchedImpact) => void;
  /** The GO/UP lines' notices; each direction shows those of the lines it rides. */
  lineNotices?: readonly AccountLineNotice[];
  onViewLineNotice: (commute: AccountSavedCommute, notice: AccountLineNotice) => void;
  /** TTC station-page notices by station, read for the commutes' TTC ends (useTtcStationNotices). */
  stationNotices?: Readonly<Record<string, readonly StationNotice[]>>;
  /** Opens a TTC station's panel on its Notices section. */
  onViewStationNotices?: (commute: AccountSavedCommute, stationId: string) => void;
  /** The alert whose card opened this commute ("Affects Work Commute"): its row is marked. */
  targetImpactId?: string | null;
  stopsExpanded: boolean;
  onToggleStops: (commuteId: string) => void;
  /** Each direction's folded alerts are open or closed on their own (`fold`, from CommuteAlerts). */
  isAlertFoldOpen: (commuteId: string, legId: AccountCommuteLegId, fold: string) => boolean;
  onToggleAlertFold: (commuteId: string, legId: AccountCommuteLegId, fold: string, isOpen: boolean) => void;
  notificationDraft?: AccountSavedCommuteNotificationRule;
  onNotificationDraftChange: (commuteId: string, rule: AccountSavedCommuteNotificationRule) => void;
  isEditingNotificationRule: boolean;
  onStartEditingNotificationRule: (commute: AccountSavedCommute) => void;
  onCloseEditingNotificationRule: () => void;
  onSaveNotificationRule: (commute: AccountSavedCommute) => void;
  isSavingNotificationRule: boolean;
  notificationRuleError?: string | null;
  onStartEditingRoute: (commute: AccountSavedCommute) => void;
  /** Compact list: the card shows as one row until opened. */
  collapsed?: boolean;
  /** Compact list only: opens the row, or closes the card back to its row. */
  onToggleCollapsed?: (commuteId: string) => void;
}

export function SavedCommuteCard({
  commute,
  selectedLegId,
  onToggleLeg,
  stationNameFor,
  viewedPathPreviewId,
  viewedPathPreviewNetworkId,
  onViewPath,
  onClearPath,
  onViewImpactOnPath,
  lineNotices,
  onViewLineNotice,
  stationNotices,
  onViewStationNotices,
  targetImpactId = null,
  stopsExpanded,
  onToggleStops,
  isAlertFoldOpen,
  onToggleAlertFold,
  notificationDraft,
  onNotificationDraftChange,
  isEditingNotificationRule,
  onStartEditingNotificationRule,
  onCloseEditingNotificationRule,
  onSaveNotificationRule,
  isSavingNotificationRule,
  notificationRuleError,
  onStartEditingRoute,
  collapsed = false,
  onToggleCollapsed,
}: SavedCommuteCardProps) {
  const legs = commuteLegs(commute);
  const selectedLeg = legs.find((leg) => leg.id === selectedLegId) ?? legs[0];
  const crossNetwork = isCrossNetworkCommute(commute);
  const networkIds = commuteNetworkIds(commute);
  const routeStops = selectedLeg.path.stationIds;
  const selectedEndNetworks = commuteLegEndNetworks(commute, selectedLeg);
  const canViewPath = selectedLeg.path.status === "available" && selectedLeg.path.segmentIds.length > 0;
  const selectedPreview = commutePathPreviewFromCommute(commute, selectedLeg.id);
  const viewingPath = Boolean(selectedPreview && viewedPathPreviewId === selectedPreview.id);
  const notificationRule = ruleForCommute(commute);
  const activeNotificationDraft = notificationDraft ?? notificationRule;
  const alertsOnFor = (legId: AccountCommuteLegId) => notificationRule.enabled
    && (legId === "return" ? notificationRule.returnEnabled : notificationRule.outboundEnabled);
  const scheduleFor = (legId: AccountCommuteLegId) => (
    legId === "return" ? notificationRule.returnSchedule : notificationRule.outboundSchedule
  );
  const legAlertsOn = alertsOnFor(selectedLeg.id);
  const alertEventTypeCount = formatEventTypeCount(notificationRule, commute.networkId ?? "ttc");
  const alertEventTypes = notificationEventOptionsForNetwork(commute.networkId ?? "ttc")
    .filter((eventType) => notificationRule.eventTypes[eventType.key]);
  // Each direction's own state: the tabs carry it, so the one not shown still says what is on it.
  const legStatuses = legs.map(commuteLegStatus);
  const selectedLegStatus = legStatuses.find((status) => status.legId === selectedLeg.id) ?? commuteLegStatus(selectedLeg);
  // How each direction's trip time is worked out, open or not: a switch leaves each as it was.
  const [openBasis, setOpenBasis] = useState<Partial<Record<AccountCommuteLegId, boolean>>>({});

  if (collapsed) {
    // Compact list: name, status and the selected direction's trip time; the whole row opens the card.
    const { clockTone, headline } = legTripHeadline(selectedLeg);
    return (
      <div
        id={`commute-card-${commute.id}`}
        data-commute-card-id={commute.id}
        data-compact="true"
        className={`commute-card saved-commute-compact ${commuteTone(commute)} min-w-0 max-w-full w-full rounded-lg border-2 border-transparent !bg-slate-50 dark:border-transparent dark:!bg-[#12151c]`}
      >
        <h3 className="saved-commute-compact-heading">
          <button
            type="button"
            className="saved-commute-compact-toggle"
            aria-expanded="false"
            onClick={() => onToggleCollapsed?.(commute.id)}
          >
            <span className="saved-commute-compact-title">
              <Route size={15} aria-hidden="true" className="saved-commute-title-icon shrink-0" />
              <span>{commute.label}</span>
            </span>
            <ChevronDown className="saved-commute-compact-chevron" size={16} aria-hidden="true" />
            <span className="saved-commute-compact-meta">
              {networkIds.map((networkId) => (
                <AccountNetworkBadge key={networkId} networkId={networkId} />
              ))}
              <CommuteStatusPills commute={commute} />
              <span className="saved-commute-compact-time">
                <Clock className={`saved-commute-time-headline-clock severity-${clockTone}`} size={13} aria-hidden="true" />
                {legs.length > 1 ? <span className="saved-commute-compact-direction">To {selectedLeg.toStationName}:</span> : null}
                <span>{headline.value}</span>
              </span>
            </span>
          </button>
        </h3>
      </div>
    );
  }

  return (
    <div
      id={`commute-card-${commute.id}`}
      data-commute-card-id={commute.id}
      className={`commute-card ${commuteTone(commute)} min-w-0 max-w-full w-full rounded-lg border-2 border-transparent !bg-slate-50 p-3 dark:border-transparent dark:!bg-[#12151c]`}
    >
      <div className="min-w-0 max-w-full w-full">
        <div className="saved-commute-card-header">
          <div className="saved-commute-card-identity">
            <div className="min-w-0 flex-1 self-stretch">
              <h3 className="min-w-0 flex items-center gap-1.5 text-sm font-bold text-slate-800 dark:text-white whitespace-normal break-words">
                <Route
                  size={15}
                  aria-hidden="true"
                  className="saved-commute-title-icon shrink-0 text-[#0284c7] dark:text-logo-blue"
                />
                <span>{commute.label}</span>
              </h3>
              <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                {networkIds.map((networkId) => (
                  <AccountNetworkBadge key={networkId} networkId={networkId} />
                ))}
              </div>
            </div>
          </div>
          {onToggleCollapsed ? (
            <button
              type="button"
              className="saved-commute-collapse-button"
              aria-expanded="true"
              aria-label={`Collapse ${commute.label}`}
              title="Collapse"
              onClick={() => onToggleCollapsed(commute.id)}
            >
              <ChevronUp size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <CommuteEndpoints
          leg={selectedLeg}
          originNoticeCount={selectedEndNetworks.from === "ttc" ? stationNotices?.[selectedLeg.fromStationId]?.length ?? 0 : 0}
          destinationNoticeCount={selectedEndNetworks.to === "ttc" ? stationNotices?.[selectedLeg.toStationId]?.length ?? 0 : 0}
          onViewStationNotices={onViewStationNotices ? (stationId) => onViewStationNotices(commute, stationId) : undefined}
        />

        {legs.length > 1 ? (
          <div
            className="commute-leg-toggle"
            role="tablist"
            aria-label={`Route direction for ${commute.label}`}
            data-selected-index={legs.findIndex((l) => l.id === selectedLeg.id) <= 0 ? "0" : "1"}
            data-selected-state={legTabLook(selectedLegStatus)}
          >
            <div className="commute-leg-glider" aria-hidden="true" />
            {legs.map((leg, index) => {
              // Each tab says how its own direction stands (icon, tone, and what reaches its trips),
              // so a one-way problem shows on the direction it is on without opening it.
              const status = legStatuses[index];
              const statusText = legStatusText(status);
              return (
                <button
                  key={leg.id}
                  type="button"
                  role="tab"
                  aria-selected={selectedLeg.id === leg.id}
                  aria-label={`To ${leg.toStationName}: ${statusText}`}
                  className={`leg-btn-${legTabLook(status)}`}
                  data-leg-tone={status.tone}
                  onClick={() => onToggleLeg(commute.id, leg.id, selectedLeg.id)}
                  title={`To ${leg.toStationName}: ${statusText}`}
                >
                  <span className="commute-leg-label">To {leg.toStationName}</span>
                  <LegStatusBadge status={status} />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="commute-single-leg-container">
            <div
              className="commute-single-leg-banner"
              data-selected-state={legTabLook(selectedLegStatus)}
              data-leg-tone={selectedLegStatus.tone}
              title={`To ${selectedLeg.toStationName}: ${legStatusText(selectedLegStatus)}`}
            >
              <span className="commute-leg-label">To {selectedLeg.toStationName}</span>
              <LegStatusBadge status={selectedLegStatus} />
            </div>
          </div>
        )}

        <CommuteLegSwitch legs={legs} selectedLegId={selectedLeg.id}>
          {(leg) => (
            <>
              <CommuteTripSummary
                commute={commute}
                leg={leg}
                basisOpen={openBasis[leg.id] ?? false}
                onToggleBasis={() => setOpenBasis((open) => ({ ...open, [leg.id]: !open[leg.id] }))}
              />
              <CommuteAlerts
                commute={commute}
                leg={leg}
                legs={legs}
                isFoldOpen={(fold) => isAlertFoldOpen(commute.id, leg.id, fold)}
                onToggleFold={(fold, isOpen) => onToggleAlertFold(commute.id, leg.id, fold, isOpen)}
                onView={(impact) => onViewImpactOnPath(commute, leg.id, impact)}
                lineNotices={lineNotices}
                targetImpactId={targetImpactId}
                onViewLineNotice={(notice) => onViewLineNotice(commute, notice)}
              />
            </>
          )}
        </CommuteLegSwitch>

        {/* Alerts at a glance, for the direction shown: on or off, its trip times, and the alert
            types it sends (the editor's icons and a count). Edit Alerts has the rest. */}
        <div className="saved-commute-rule-summary" data-alerts={legAlertsOn ? "on" : "off"}>
          <span className="saved-commute-rule-summary-tile" aria-hidden="true">
            {legAlertsOn ? (
              <Bell size={16} className="saved-commute-rule-summary-icon" />
            ) : (
              <BellOff size={16} className="saved-commute-rule-summary-icon" />
            )}
          </span>
          <CommuteLegSwitch
            legs={legs}
            selectedLegId={selectedLeg.id}
            className="saved-commute-rule-summary-stage"
            panelClassName="saved-commute-rule-summary-copy"
          >
            {(leg) => {
              const alertsOn = alertsOnFor(leg.id);
              return (
                <>
                  <strong>
                    {alertsOn ? "Alerts On" : notificationRule.enabled ? `${leg.id === "return" ? "Return" : "Outbound"} Alerts Off` : "Alerts Off"}
                  </strong>
                  {alertsOn ? (
                    <>
                      <span>{formatCompactTripTimes(scheduleFor(leg.id))}</span>
                      <span className="saved-commute-rule-summary-types">
                        {alertEventTypes.length > 0 ? (
                          <span
                            className="saved-commute-rule-summary-type-icons"
                            role="img"
                            aria-label={alertEventTypes.map((eventType) => eventType.label).join(", ")}
                          >
                            {alertEventTypes.map((eventType) => (
                              <span key={eventType.key} title={eventType.label}>
                                <NotificationEventIcon eventType={eventType.key} />
                              </span>
                            ))}
                          </span>
                        ) : null}
                        {alertEventTypes.length > 0 ? <span className="saved-commute-rule-summary-types-dot" aria-hidden="true">·</span> : null}
                        <span>{alertEventTypeCount}</span>
                      </span>
                    </>
                  ) : null}
                </>
              );
            }}
          </CommuteLegSwitch>
          <button
            type="button"
            onClick={() => (isEditingNotificationRule ? onCloseEditingNotificationRule() : onStartEditingNotificationRule(commute))}
            aria-expanded={isEditingNotificationRule}
            aria-label={isEditingNotificationRule ? "Close" : "Edit Alerts"}
          >
            {isEditingNotificationRule ? "Close" : (
              <>
                <span className="commute-action-label-full">Edit Alerts</span>
                <span className="commute-action-label-short" aria-hidden="true">Edit</span>
              </>
            )}
          </button>
        </div>

        {isEditingNotificationRule ? (
          <div className="saved-commute-rule-editor">
            <SavedCommuteNotificationRuleEditor
              rule={activeNotificationDraft}
              onChange={(rule) => onNotificationDraftChange(commute.id, rule)}
              allowReturnLeg={commute.watchReturnTrip}
              networkId={commute.networkId ?? "ttc"}
            />
            {notificationRuleError ? (
              <p className="text-xs font-semibold text-red-600 dark:text-red-300">{notificationRuleError}</p>
            ) : null}
            <div className="saved-commute-rule-actions">
              <button
                type="button"
                onClick={() => onSaveNotificationRule(commute)}
                disabled={isSavingNotificationRule}
                aria-busy={isSavingNotificationRule}
              >
                {isSavingNotificationRule ? "Saving" : "Save Alerts"}
              </button>
              <button type="button" onClick={onCloseEditingNotificationRule}>
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        <div className="commute-route-actions">
          <button
            type="button"
            className="commute-route-stop-toggle commute-route-edit-button"
            onClick={() => onStartEditingRoute(commute)}
            aria-label={`Edit commute ${commute.label}`}
          >
            <SquarePen size={16} aria-hidden="true" />
            <span className="commute-action-label-full">Edit Route</span>
            <span className="commute-action-label-short" aria-hidden="true">Edit</span>
          </button>
          <button
            type="button"
            className="commute-route-stop-toggle"
            onClick={() => onToggleStops(commute.id)}
            aria-expanded={stopsExpanded}
            aria-controls={`commute-stops-${commute.id}`}
            disabled={routeStops.length === 0}
            aria-label={stopsExpanded ? `Hide stops for ${commute.label}` : `View ${routeStops.length} stops for ${commute.label}`}
          >
            <span className="commute-action-label-full">{stopsExpanded ? "Hide Stops" : `View ${routeStops.length} Stops`}</span>
            <span className="commute-action-label-short" aria-hidden="true">{stopsExpanded ? "Hide Stops" : `${routeStops.length} Stops`}</span>
            <ChevronDown size={16} aria-hidden="true" className={`transition-transform duration-200 ${stopsExpanded ? "rotate-180" : ""}`} />
          </button>
          <button
            type="button"
            className="saved-commute-map-action commute-route-map-button"
            onClick={() => (viewingPath ? onClearPath(commute.id) : onViewPath(commute, selectedLeg.id))}
            disabled={!canViewPath}
            data-viewing={viewingPath ? "true" : undefined}
            aria-label={viewingPath ? `Back: stop viewing ${commute.label} on the map` : `View on map for ${commute.label}`}
          >
            {viewingPath ? <ArrowLeft size={14} aria-hidden="true" /> : <MapPinned size={14} aria-hidden="true" />}
            <span className="commute-action-label-full">{viewingPath ? "Back" : "View on Map"}</span>
            <span className="commute-action-label-short" aria-hidden="true">{viewingPath ? "Back" : "View on Map"}</span>
          </button>
        </div>

        {stopsExpanded ? (
          <CommuteLegSwitch legs={legs} selectedLegId={selectedLeg.id}>
            {(leg, leaving) => crossNetwork ? (
              <CrossNetworkStopList
                commute={commute}
                leg={leg}
                listId={leaving ? undefined : `commute-stops-${commute.id}`}
                stationNameFor={stationNameFor}
                viewingNetworkId={viewingPath ? viewedPathPreviewNetworkId ?? null : null}
                onViewPart={(networkId) => onViewPath(commute, leg.id, networkId)}
              />
            ) : (
              <ol id={leaving ? undefined : `commute-stops-${commute.id}`} className="commute-route-stop-list" aria-label={`Stops for ${commute.label}`}>
                {commuteStopSpine(leg.path).map(({ stationId, incomingLineId, outgoingLineId }, index) => (
                  <li
                    key={`${commute.id}-${stationId}-${index}`}
                    className="commute-route-stop"
                    data-incoming-line={incomingLineId ?? undefined}
                    data-outgoing-line={outgoingLineId ?? undefined}
                    style={{
                      "--stop-incoming": incomingLineId ? transitLineBadgeColors(incomingLineId).backgroundColor : "transparent",
                      "--stop-outgoing": outgoingLineId ? transitLineBadgeColors(outgoingLineId).backgroundColor : "transparent",
                    } as CSSProperties}
                  >
                    <span className="commute-route-stop-index">{index + 1}</span>
                    <span>
                      <span>{stationNameFor(stationId, networkIds[0])}</span>
                      <span className="sr-only">
                        {outgoingLineId ? `, continue on ${transitLineName(outgoingLineId) ?? outgoingLineId}` : ""}
                      </span>
                    </span>
                    {leg.path.transferStationIds.includes(stationId) ? <strong>Transfer</strong> : null}
                  </li>
                ))}
              </ol>
            )}
          </CommuteLegSwitch>
        ) : null}
      </div>
    </div>
  );
}
