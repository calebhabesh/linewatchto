"use client";
import { IncidentStationSpan } from "./IncidentStationSpan";
import { regionalLineLabel } from "../app/regional-data";

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Bell,
  BellOff,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleHelp,
  Clock,
  Construction,
  Info,
  MapPinned,
  Route,
  SquarePen,
} from "lucide-react";
import { AccountNetworkBadge } from "./CommuteRouteLabel";
import { DelayIcon } from "./DelayIcon";
import { PlannedClosureIcon } from "./PlannedClosureIcon";
import { NotificationEventIcon, SavedCommuteNotificationRuleEditor } from "./SavedCommuteNotificationRuleEditor";
import { transitLineBadgeColors, transitLineName } from "./TransitLineBadge";
import { PLANNED_CLOSURE_IN_EFFECT, plannedClosuresInEffectCountLabel } from "../app/alert-categories";
import { commuteStopSpine } from "../app/commute-stop-spine.ts";
import { formatNextTrip } from "../app/commute-next-trip.ts";
import { commuteRouteCaption, commuteTimingBasisNote, commuteTimingParts, crossNetworkTimingNote } from "../app/commute-timing.ts";
import { handleAnimatedDisclosureClick } from "./disclosure-motion";
import { DisruptionRowFacts } from "./DisruptionRowFacts";
import { dashboardDisruptionFacts, matchedImpactFacts } from "../app/disruption-row-facts";
import { useOptionalDashboardData } from "../app/DataContext";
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
import {
  commuteLegStatus,
  commuteOverallTone,
  commuteStatusPills,
  impactDirectionScope,
  upcomingWorkOnTrips,
  type CommuteLegTone,
  type UpcomingWorkOnTrip,
} from "../app/commute-leg-status.ts";

export function toTitleCase(str: string): string {
  if (!str) return "";
  return str
    .split(/\s+/)
    .map((word) => {
      if (!word) return "";
      if (!/[a-zA-Z]/.test(word)) {
        return word;
      }
      return word
        .split("-")
        .map((subWord) => {
          if (!subWord) return "";
          const cleanWord = subWord.replace(/[^a-zA-Z]/g, "").toLowerCase();
          let formatted: string;
          if (cleanWord === "linewatch") {
            formatted = subWord.replace(/linewatch/i, "LineWatch");
          } else if (cleanWord === "ttc") {
            formatted = subWord.replace(/ttc/i, "TTC");
          } else if (cleanWord === "lrt") {
            formatted = subWord.replace(/lrt/i, "LRT");
          } else if (cleanWord === "tmu") {
            formatted = subWord.replace(/tmu/i, "TMU");
          } else {
            formatted = subWord.charAt(0).toUpperCase() + subWord.slice(1).toLowerCase();
          }
          return formatted;
        })
        .join("-");
    })
    .join(" ");
}

export function ExclaimAlertIcon({ className }: { className?: string }) {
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
      return "neutral";
    default:
      return tone;
  }
}

/**
 * A direction tab's count after its name: how many alerts reach that direction's trips, as a small
 * number tinted in the tab's tone. None when nothing does; the tab's colour carries the rest.
 */
function LegStatusBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return <span className="commute-leg-badge" aria-hidden="true">{count}</span>;
}

/** A direction's state as an icon, in the header pills. */
function LegStatusIcon({ tone, className }: { tone: CommuteLegTone; className?: string }) {
  const iconClass = `commute-leg-status-icon shrink-0 ${className ?? ""}`;
  switch (tone) {
    case "danger":
      return <AlertTriangle className={iconClass} size={14} strokeWidth={2.5} aria-hidden="true" />;
    case "warning":
      return <ExclaimAlertIcon className={`${iconClass} is-exclaim`} />;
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

export function ImpactIcon({
  kind,
  activeClosure = false,
  className,
}: {
  kind: AccountMatchedImpact["kind"];
  activeClosure?: boolean;
  className?: string;
}) {
  switch (kind) {
    case "reduced-speed-zone":
      return <Construction className={`rsz-tone ${className || ""}`} size={14} />;
    case "planned-closure":
      if (activeClosure) {
        return <AlertTriangle className={`text-red-500 dark:text-red-400 ${className || ""}`} size={14} />;
      }
      return <PlannedClosureIcon className={`text-blue-500 dark:text-blue-400 ${className || ""}`} size={14} />;
    case "suspension":
      return <AlertTriangle className={`text-red-500 dark:text-red-400 ${className || ""}`} size={14} />;
    case "delay":
    default:
      return <DelayIcon className={`delay-tone ${className || ""}`} size={14} filled={false} />;
  }
}

export function impactKindLabel(kind: AccountMatchedImpact["kind"], activeClosure = false) {
  switch (kind) {
    case "reduced-speed-zone":
      return "Reduced Speed Zone";
    case "planned-closure":
      return activeClosure ? PLANNED_CLOSURE_IN_EFFECT : "Planned Advisory";
    case "suspension":
      return "Suspension";
    case "delay":
    default:
      return "Delay";
  }
}

/** A disruption row's title, as Current Service names it ("Limited Service" for a delay that limits service). */
export function matchedImpactTitle(impact: AccountMatchedImpact) {
  if (impact.serviceEffect === "limited-service") return impact.status === "planned" ? "Planned Limited Service" : "Limited Service";
  return impactKindLabel(impact.kind, impact.kind === "planned-closure" && impact.status === "current");
}

export const IMPACT_KIND_ORDER: AccountMatchedImpact["kind"][] = [
  "suspension",
  "delay",
  "reduced-speed-zone",
  "planned-closure",
];

export function impactKindCountLabel(kind: AccountMatchedImpact["kind"], count: number) {
  const label = count !== 1 && kind === "planned-closure"
    ? "Planned Advisories"
    : `${impactKindLabel(kind)}${count === 1 ? "" : "s"}`;
  return `${count} ${label}`;
}

export function summarizeMatchedImpacts(impacts: AccountMatchedImpact[]) {
  const summaries: Array<{
    key: string;
    kind: AccountMatchedImpact["kind"];
    activeClosure: boolean;
    count: number;
  }> = [];
  for (const kind of IMPACT_KIND_ORDER) {
    if (kind !== "planned-closure") {
      const count = impacts.filter((impact) => impact.kind === kind).length;
      if (count > 0) summaries.push({ key: kind, kind, activeClosure: false, count });
      continue;
    }
    const activeCount = impacts.filter(
      (impact) => impact.kind === kind && impact.status === "current",
    ).length;
    const plannedCount = impacts.filter(
      (impact) => impact.kind === kind && impact.status !== "current",
    ).length;
    if (activeCount > 0) summaries.push({ key: "active-closure", kind, activeClosure: true, count: activeCount });
    if (plannedCount > 0) summaries.push({ key: kind, kind, activeClosure: false, count: plannedCount });
  }
  return summaries;
}

export function impactLineLabel(impact: AccountMatchedImpact) {
  if (!impact.lineNumber) return "Station";
  return impact.lineId?.startsWith("regional-") ? regionalLineLabel(impact.lineId) : `Line ${impact.lineNumber}`;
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
  return {
    estimate,
    severity: travelTimeSeverity(estimate),
    headline: formatTravelTimeHeadline(estimate, reportedRouteCondition(leg.impact.matchedImpacts)),
  };
}

/** What reaches the leg's next trip, as one label and tone ("Clear", "Suspension", "2 Disruptions"). */
function nextTripVerdict(leg: AccountCommuteLeg, impactIds: readonly string[]) {
  const ids = new Set(impactIds);
  const seen = new Set<string>();
  const matches = leg.impact.matchedImpacts.filter((impact) => ids.has(impact.id) && !seen.has(impact.id) && seen.add(impact.id));
  if (matches.length === 0) return { label: "Clear", tone: "ok" };
  const blocking = matches.some((impact) => impact.kind === "suspension" || impact.serviceEffect === "limited-service"
    || (impact.kind === "planned-closure" && impact.status === "current"));
  const tone = blocking ? "danger" : matches.some((impact) => impact.status === "current") ? "warning" : "planned";
  return { label: matches.length === 1 ? matchedImpactTitle(matches[0]) : `${matches.length} Disruptions`, tone };
}

/**
 * The trip time headline, with an estimate's extra time after a dot. The extra time wraps as one
 * unit: beside the time when it fits, else on its own line, where the dot would only trail the
 * time, so it hides. The dot sits in the gap and takes no width, so hiding it never re-wraps.
 */
function TripTimeHeadline({ severity, value, extra, extraTone }: {
  severity: TravelTimeSeverity;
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
        <Clock className={`saved-commute-time-headline-clock severity-${severity}`} aria-hidden="true" />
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
function CommuteTripSummary({ commute, leg }: { commute: AccountSavedCommute; leg: AccountCommuteLeg }) {
  const [basisOpen, setBasisOpen] = useState(false);
  const networkId = commute.networkId ?? "ttc";
  const legParts = commuteLegParts(commute, leg);
  const { estimate, severity, headline } = legTripHeadline(leg);
  // Unknown impacts (a stale source) are never called on schedule, nor its next trip clear.
  const impactsUnknown = leg.impact.status === "unavailable";
  const nextTrip = formatNextTrip(leg.nextTrip);
  const nextTripStatus = nextTrip && leg.nextTrip && !impactsUnknown ? nextTripVerdict(leg, leg.nextTrip.impactIds) : null;
  const tone = impactsUnknown ? "neutral" : estimate.status === "standard" ? "ok" : estimate.status === "estimated" ? "warning" : "danger";
  // An estimate's extra time joins the headline; a typical time, what blocks the route, or
  // unknown impacts keep their own line.
  const extraInline = !impactsUnknown && estimate.status === "estimated";
  const parts = commuteTimingParts(networkId, leg.path);
  const note = isCrossNetworkCommute(commute)
    ? crossNetworkTimingNote(legParts, leg.crossTransfer ?? null)
    : commuteTimingBasisNote(networkId as NetworkId, leg.path);
  const noteId = `commute-timing-basis-${commute.id}-${leg.id}`;
  // Typical = Ride + Wait + Walk, spelled out; the parts' minutes add up to it (commuteTimingParts).
  const typical = (headline.typical || parts) && estimate.baselineSeconds > 0 ? formatEstimateDuration(estimate.baselineSeconds) : null;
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
      <TripTimeHeadline severity={severity} value={headline.value} extra={extraInline ? headline.context : null} extraTone={tone} />
      {extraInline ? null : (
        <p className={`saved-commute-trip-context tone-${tone}`}>
          {impactsUnknown ? toTitleCase(leg.impact.statusLabel) : headline.context}
        </p>
      )}
      {typical ? (
        <p className="saved-commute-trip-breakdown">
          <span className="is-typical"><span>Typical</span> {typical}</span>
          {parts?.map((part, index) => (
            <span key={part.label}>
              <b className="saved-commute-trip-operator">{index === 0 ? "=" : "+"}</b>
              {/* The walk between networks is a reviewed estimate, so it says so even with the note closed. */}
              <span>{part.label === "Walk" && isCrossNetworkCommute(commute) ? "Est. Walk" : part.label}</span> {part.value}
            </span>
          ))}
        </p>
      ) : null}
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
            onClick={() => setBasisOpen((open) => !open)}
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
 * The heads-up for the soonest upcoming planned work on the selected direction's trips, condensed
 * under "Affecting Trips to …" above the chips: when it takes effect ("Planned Advisory in Effect
 * in 3 Days") and which of the rider's trips it first reaches. It is part of the disruption
 * summary, so it shows with the list open or closed, and tapping it opens the list, where the
 * work's row has its stretch, dates and View Alert (no control of its own inside the toggle).
 * Firmer from the day before.
 */
function UpcomingWorkNotice({ work }: { work: readonly UpcomingWorkOnTrip[] }) {
  if (work.length === 0) return null;
  const [{ impact, text }] = work;
  return (
    <span className={`saved-commute-upcoming-work${text.days <= 1 ? " is-soon" : ""}`}>
      <CalendarClock className="saved-commute-upcoming-work-icon" size={16} aria-hidden="true" />
      <span className="saved-commute-upcoming-work-copy">
        {/* When it takes effect, after its name, so it never reads as in effect now. */}
        <span className="saved-commute-upcoming-work-countdown">
          {matchedImpactTitle(impact)} in Effect {text.countdown}
        </span>
        <strong className="saved-commute-upcoming-work-headline">{text.headline}</strong>
      </span>
    </span>
  );
}

/**
 * A cross-network leg's stops, one network's part at a time, with the walk between them. Each
 * drawable part also has its own View on Map for the System Map.
 */
function CrossNetworkStopList({
  commute,
  leg,
  stationNameFor,
  viewingNetworkId,
  onViewPart,
}: {
  commute: AccountSavedCommute;
  leg: AccountCommuteLeg;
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
    <div id={`commute-stops-${commute.id}`} className="commute-route-part-list" aria-label={`Stops for ${commute.label}`}>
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
                {walkOnly ? `${partIndex === 0 ? "Starts" : "Ends"} at ${part.fromStationName}` : `${part.fromStationName} → ${part.toStationName}`}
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
  stopsExpanded: boolean;
  onToggleStops: (commuteId: string) => void;
  isDisclosureOpen: boolean;
  onToggleDisclosure: (key: string, isOpen: boolean) => void;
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
  stopsExpanded,
  onToggleStops,
  isDisclosureOpen,
  onToggleDisclosure,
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
  // Rows take the full alert record when the dashboard on screen is the alert's
  // network (a cross-network commute has alerts on both); otherwise what the commute API sends.
  const dashboard = useOptionalDashboardData();
  const dashboardForImpact = (impact: AccountMatchedImpact) => {
    const impactNetwork: NetworkId = impact.lineId?.startsWith("regional-") ? "regional" : "ttc";
    return dashboard && dashboard.networkId === (isCrossNetworkCommute(commute) ? impactNetwork : commute.networkId ?? "ttc")
      ? dashboard
      : null;
  };
  const crossNetwork = isCrossNetworkCommute(commute);
  const networkIds = commuteNetworkIds(commute);
  const routeStops = selectedLeg.path.stationIds;
  const canViewPath = selectedLeg.path.status === "available" && selectedLeg.path.segmentIds.length > 0;
  const selectedPreview = commutePathPreviewFromCommute(commute, selectedLeg.id);
  const viewingPath = Boolean(selectedPreview && viewedPathPreviewId === selectedPreview.id);
  const notificationRule = ruleForCommute(commute);
  const activeNotificationDraft = notificationDraft ?? notificationRule;
  const legSchedule = selectedLeg.id === "return" ? notificationRule.returnSchedule : notificationRule.outboundSchedule;
  const legAlertsOn = notificationRule.enabled
    && (selectedLeg.id === "return" ? notificationRule.returnEnabled : notificationRule.outboundEnabled);
  const alertEventTypeCount = formatEventTypeCount(notificationRule, commute.networkId ?? "ttc");
  const alertEventTypes = notificationEventOptionsForNetwork(commute.networkId ?? "ttc")
    .filter((eventType) => notificationRule.eventTypes[eventType.key]);
  // Each direction's own state: the tabs carry it, so the one not shown still says what is on it.
  const legStatuses = legs.map(commuteLegStatus);
  const selectedLegStatus = legStatuses.find((status) => status.legId === selectedLeg.id) ?? commuteLegStatus(selectedLeg);
  const [quietImpactsOpen, setQuietImpactsOpen] = useState(false);
  const disclosureKey = `${commute.id}-${selectedLeg.id}`;

  // What reaches the rider's trips leads; work outside the trip times and alert types the
  // route's filters ignore stay listed, quieter, behind "More on Route".
  const { affecting: affectingImpacts, outside: outsideImpacts, ignored: ignoredImpacts } = groupLegImpacts(selectedLeg.impact.matchedImpacts);
  const quietImpacts = [...outsideImpacts, ...ignoredImpacts];
  const upcomingWork = upcomingWorkOnTrips(selectedLeg);
  const affectingImpactSummary = summarizeMatchedImpacts(affectingImpacts);
  const clearByFilters = affectingImpacts.length === 0 && ignoredImpacts.some((impact) => impact.status === "current");
  // With two directions, the heading names the one it covers ("Affecting Trips to Union").
  const tripsScope = legs.length > 1 ? `Trips to ${selectedLeg.toStationName}` : "Your Trips";
  const impactHeading = affectingImpacts.length > 0
    ? `Affecting ${tripsScope}`
    : clearByFilters ? "Clear by Filters" : `Clear for ${tripsScope}`;
  const quietListId = `commute-quiet-impacts-${commute.id}-${selectedLeg.id}`;
  const renderMatchedImpact = (impact: AccountMatchedImpact) => {
    const inEffect = impact.kind === "planned-closure" && impact.status === "current";
    const location = impact.displayLocation || impact.location;
    const directionScope = impactDirectionScope(impact, selectedLeg.id, legs);
    // Upcoming work that reaches this direction's trips says which trip it first reaches, and how soon.
    const firstTrip = upcomingWork.find((entry) => entry.impact.id === impact.id)?.text ?? null;
    return (
      <li key={`${impact.kind}-${impact.id}`} className={impact.ignoredByRule ? "saved-commute-impact-ignored" : undefined}>
        <span className="saved-commute-impact-icon" aria-hidden="true">
          <ImpactIcon kind={impact.kind} activeClosure={inEffect} className="shrink-0" />
        </span>
        <div className="saved-commute-impact-copy">
          <div className="saved-commute-impact-details">
            <div className="saved-commute-impact-heading">
              <strong className="text-slate-800 dark:text-slate-200">
                <span className="saved-commute-impact-kind-label">{matchedImpactTitle(impact)}</span>
                {impact.ignoredByRule ? (
                  <em className="saved-commute-impact-filter-note">(Ignored by Route Filter)</em>
                ) : impact.outsideTripTimes ? (
                  <em className="saved-commute-impact-filter-note">(Outside Trip Times)</em>
                ) : null}
                {directionScope ? (
                  <em className={`saved-commute-impact-scope is-${directionScope}`}>
                    {directionScope === "this-direction" ? (
                      <ArrowRight size={11} strokeWidth={2.75} aria-hidden="true" />
                    ) : (
                      <ArrowLeftRight size={11} strokeWidth={2.75} aria-hidden="true" />
                    )}
                    {/* About the rider's two trips, not the alert's travel direction (the source's
                        "(Northbound & Southbound)" follows the location), so it names trips. */}
                    {directionScope === "this-direction" ? "This Trip Only" : "Both Trips"}
                  </em>
                ) : null}
              </strong>
            </div>
            <span className="text-slate-600 dark:text-slate-400">
              {toTitleCase(impactLineLabel(impact))}
              {location ? <>: <IncidentStationSpan location={toTitleCase(location)} direction={impact.displayDirection} /></> : null}
              {impact.displayDirection ? ` (${toTitleCase(impact.displayDirection)})` : ""}
            </span>
            <DisruptionRowFacts
              facts={(() => {
                const impactDashboard = dashboardForImpact(impact);
                return (impactDashboard ? dashboardDisruptionFacts(impact.id, impactDashboard) : null) ?? matchedImpactFacts(impact);
              })()}
            />
            {firstTrip ? (
              <span className="saved-commute-impact-first-trip">
                <CalendarClock size={11} aria-hidden="true" />
                <span>{firstTrip.label}: {firstTrip.when}</span>
              </span>
            ) : null}
          </div>
          <div className="saved-commute-impact-action">
            <button
              type="button"
              className="saved-commute-map-action saved-commute-impact-map-button"
              onClick={() => onViewImpactOnPath(commute, selectedLeg.id, impact)}
              aria-label={`View ${impactKindLabel(impact.kind, inEffect)} on the map for ${commute.label}`}
            >
              <MapPinned size={12} aria-hidden="true" />
              View Alert
            </button>
          </div>
        </div>
      </li>
    );
  };

  if (collapsed) {
    // Compact list: name, status and the selected direction's trip time; the whole row opens the card.
    const { severity, headline } = legTripHeadline(selectedLeg);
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
                <Clock className={`saved-commute-time-headline-clock severity-${severity}`} size={13} aria-hidden="true" />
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

        {legs.length > 1 ? (
          <div
            className="commute-leg-toggle"
            role="tablist"
            aria-label={`Route direction for ${commute.label}`}
            data-selected-index={legs.findIndex((l) => l.id === selectedLeg.id) <= 0 ? "0" : "1"}
            data-selected-state={selectedLegStatus.tone}
          >
            <div className="commute-leg-glider" aria-hidden="true" />
            {legs.map((leg, index) => {
              // Each tab says how its own direction stands (icon, tone, and what reaches its trips),
              // so a one-way problem shows on the direction it is on without opening it.
              const status = legStatuses[index];
              const statusText = status.affectingCount > 0
                ? `${status.label}, ${status.affectingCount} ${status.affectingCount === 1 ? "alert" : "alerts"} affecting trips`
                : status.label;
              return (
                <button
                  key={leg.id}
                  type="button"
                  role="tab"
                  aria-selected={selectedLeg.id === leg.id}
                  aria-label={`To ${leg.toStationName}: ${statusText}`}
                  className={`leg-btn-${status.tone}`}
                  data-leg-tone={status.tone}
                  onClick={() => onToggleLeg(commute.id, leg.id, selectedLeg.id)}
                  title={`To ${leg.toStationName}: ${statusText}`}
                >
                  <span className="commute-leg-label">To {leg.toStationName}</span>
                  <LegStatusBadge count={status.affectingCount} />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="commute-single-leg-container">
            <div
              className="commute-single-leg-banner"
              data-selected-state={selectedLegStatus.tone}
              data-leg-tone={selectedLegStatus.tone}
              title={`${selectedLeg.fromStationName} → ${selectedLeg.toStationName}: ${selectedLegStatus.label}`}
            >
              <span className="commute-leg-label">{selectedLeg.fromStationName} → {selectedLeg.toStationName}</span>
              <LegStatusBadge count={selectedLegStatus.affectingCount} />
            </div>
          </div>
        )}

        <CommuteTripSummary commute={commute} leg={selectedLeg} />

        {selectedLeg.impact.matchedImpacts.length > 0 ? (
          <details
            className={`saved-commute-impact-disclosure commute-disruptions${affectingImpacts.length === 0 ? " is-clear" : ""}`}
            open={isDisclosureOpen}
            onClick={handleAnimatedDisclosureClick}
            onToggle={(event) => {
              onToggleDisclosure(disclosureKey, event.currentTarget.open);
            }}
          >
            <summary className="saved-commute-impact-summary">
              <span className="saved-commute-impact-summary-heading">
                {affectingImpacts.length > 0 ? (
                  <AlertCircle className={`saved-commute-impact-summary-icon tone-${selectedLegStatus.tone}`} size={18} aria-hidden="true" />
                ) : (
                  <CircleCheck
                    className={`saved-commute-impact-summary-icon ${clearByFilters ? "is-filtered" : "is-clear"}`}
                    size={18}
                    aria-hidden="true"
                  />
                )}
                <strong title={impactHeading}>{impactHeading}</strong>
                {affectingImpacts.length > 0 ? (
                  <span className={`desktop-menu-count-badge saved-commute-impact-total is-affected tone-${selectedLegStatus.tone}`}>{affectingImpacts.length}</span>
                ) : null}
              </span>
              <UpcomingWorkNotice work={upcomingWork} />
              <span className="saved-commute-impact-summary-chips-row">
                <span className="saved-commute-impact-summary-chips">
                  {affectingImpactSummary.map(({ key, kind, activeClosure, count }) => (
                    <span
                      key={key}
                      className={`saved-commute-impact-summary-chip kind-${activeClosure ? "suspension" : kind}`}
                    >
                      <ImpactIcon kind={kind} activeClosure={activeClosure} className="shrink-0" />
                      {activeClosure
                        ? plannedClosuresInEffectCountLabel(count)
                        : impactKindCountLabel(kind, count)}
                    </span>
                  ))}
                  {outsideImpacts.length > 0 ? (
                    <span className="saved-commute-impact-summary-chip kind-quiet">
                      <Clock size={14} className="shrink-0" aria-hidden="true" />
                      {outsideImpacts.length} Outside Trip Times
                    </span>
                  ) : null}
                  {ignoredImpacts.length > 0 ? (
                    <span className="saved-commute-impact-summary-chip kind-quiet">
                      <BellOff size={14} className="shrink-0" aria-hidden="true" />
                      {ignoredImpacts.length} Ignored
                    </span>
                  ) : null}
                </span>
              </span>
              <span className="saved-commute-impact-summary-action">
                <span className="saved-commute-impact-summary-action-collapsed">List View</span>
                <span className="saved-commute-impact-summary-action-expanded">Hide List</span>
                <ChevronDown className="saved-commute-impact-summary-chevron" size={16} aria-hidden="true" />
              </span>
            </summary>
            <div className="saved-commute-impact-content-wrapper">
              <div className="saved-commute-impact-content">
                {affectingImpacts.length > 0 ? (
                  <ul className="saved-commute-impact-list">
                    {affectingImpacts.map(renderMatchedImpact)}
                  </ul>
                ) : null}
                {quietImpacts.length > 0 && affectingImpacts.length > 0 ? (
                  <button
                    type="button"
                    className="saved-commute-impact-quiet-toggle"
                    aria-expanded={quietImpactsOpen}
                    aria-controls={quietListId}
                    onClick={() => setQuietImpactsOpen((open) => !open)}
                  >
                    <span>{quietImpactsOpen ? "Hide" : "Show"} {quietImpacts.length} More on Route</span>
                    <ChevronDown size={14} aria-hidden="true" />
                  </button>
                ) : null}
                {quietImpacts.length > 0 ? (
                  <ul
                    id={quietListId}
                    className="saved-commute-impact-list is-quiet"
                    hidden={affectingImpacts.length > 0 && !quietImpactsOpen}
                  >
                    {quietImpacts.map(renderMatchedImpact)}
                  </ul>
                ) : null}
              </div>
            </div>
          </details>
        ) : null}

        {selectedLeg.impact.matchedImpacts.length === 0 ? (
          // Unknown impacts are never called clear; with two directions, say which one is clear.
          selectedLegStatus.tone === "unavailable" ? (
            <p className="saved-commute-impact-clear">
              <CircleHelp className="saved-commute-impact-summary-icon is-unknown" size={18} aria-hidden="true" />
              <strong>{selectedLegStatus.label}</strong>
            </p>
          ) : (
            <p className="saved-commute-impact-clear">
              <CircleCheck className="saved-commute-impact-summary-icon is-clear" size={18} aria-hidden="true" />
              <strong>{legs.length > 1 ? `No Disruptions to ${selectedLeg.toStationName}` : "No Disruptions on Route"}</strong>
            </p>
          )
        ) : null}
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
          <div className="saved-commute-rule-summary-copy">
            <strong>
              {legAlertsOn ? "Alerts On" : notificationRule.enabled ? `${selectedLeg.id === "return" ? "Return" : "Outbound"} Alerts Off` : "Alerts Off"}
            </strong>
            {legAlertsOn ? (
              <>
                <span>{formatCompactTripTimes(legSchedule)}</span>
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
                  <span>{alertEventTypeCount}</span>
                </span>
              </>
            ) : null}
          </div>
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
            <span className="commute-action-label-short" aria-hidden="true">{stopsExpanded ? "Hide stops" : `${routeStops.length} stops`}</span>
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

        {stopsExpanded && crossNetwork ? (
          <CrossNetworkStopList
            commute={commute}
            leg={selectedLeg}
            stationNameFor={stationNameFor}
            viewingNetworkId={viewingPath ? viewedPathPreviewNetworkId ?? null : null}
            onViewPart={(networkId) => onViewPath(commute, selectedLeg.id, networkId)}
          />
        ) : null}
        {stopsExpanded && !crossNetwork ? (
          <ol id={`commute-stops-${commute.id}`} className="commute-route-stop-list" aria-label={`Stops for ${commute.label}`}>
            {commuteStopSpine(selectedLeg.path).map(({ stationId, incomingLineId, outgoingLineId }, index) => (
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
                {selectedLeg.path.transferStationIds.includes(stationId) ? <strong>Transfer</strong> : null}
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </div>
  );
}
