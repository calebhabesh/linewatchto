"use client";

import type { ReactNode } from "react";
import { AlertTriangle, ArrowLeftRight, Bus, CalendarClock, CircleCheck, CircleHelp, Clock, Construction, Info, MapPin, MapPinned } from "lucide-react";

import {
  commuteAlertGroups,
  LATER_TRIPS_FOLD,
  matchedImpactTitle,
  type CommuteAlertFold,
  type CommuteAlertGroup,
  type CommuteAlertRow,
} from "../app/commute-alert-groups.ts";
import {
  isCrossNetworkCommute,
  type AccountCommuteLeg,
  type AccountLineNotice,
  type AccountMatchedImpact,
  type AccountSavedCommute,
} from "../app/commute-data.ts";
import { reportedRouteCondition } from "../app/commute-duration.ts";
import { commuteLegStatus, impactDirectionScope } from "../app/commute-leg-status.ts";
import { commuteLineNoticeFolds, lineNoticeWhen } from "../app/commute-line-notices.ts";
import { useOptionalDashboardData } from "../app/DataContext";
import { compactDisruptionWhen, dashboardDisruptionFacts, matchedImpactFacts } from "../app/disruption-row-facts";
import { regionalLineLabel, type NetworkId } from "../app/regional-data";
import { parseStationSections } from "../app/station-span";
import { toTitleCase } from "../app/text-format";
import { DelayIcon } from "./DelayIcon";
import { formatCause } from "./ImpactCardFields";
import { IncidentStationSpan } from "./IncidentStationSpan";
import { AlertFold, NoticeRow } from "./NoticeFold";
import { PlannedClosureIcon } from "./PlannedClosureIcon";
import { transitLineName } from "./TransitLineBadge";

/** Planned work that misses the trips keeps the calendar: it is on the route, not on a trip. */
function ImpactIcon({ impact, quiet }: { impact: AccountMatchedImpact; quiet: boolean }) {
  if (quiet && impact.status === "planned") return <PlannedClosureIcon className="is-planned" size={16} aria-hidden="true" />;
  switch (impact.kind) {
    case "reduced-speed-zone":
      return <Construction className="rsz-tone" size={16} aria-hidden="true" />;
    case "planned-closure":
    case "suspension":
      return <AlertTriangle className="is-stop" size={16} aria-hidden="true" />;
    default:
      return <DelayIcon className="delay-tone" size={16} filled={false} />;
  }
}

function impactLineLabel(impact: AccountMatchedImpact) {
  if (!impact.lineNumber) return null;
  return toTitleCase(impact.lineId?.startsWith("regional-") ? regionalLineLabel(impact.lineId) : `Line ${impact.lineNumber}`);
}

/**
 * Where an alert is: "Lawrence ⇄ Eglinton", led by what a stop in service means there ("No Trains: …")
 * and by the line when the route uses several. The arrows say which way; the source's own direction is
 * added only where they cannot (one station, or a stretch it gives no direction for).
 */
function ImpactPlace({ impact, leg }: { impact: AccountMatchedImpact; leg: AccountCommuteLeg }) {
  const line = impactLineLabel(impact);
  const location = impact.displayLocation || impact.location;
  const effect = reportedRouteCondition([impact])?.stretch?.effect ?? null;
  const lead = [leg.path.lineIds.length > 1 || !location ? line : null, effect].filter(Boolean).join(", ");
  if (!location) return <>{lead || "On Your Route"}</>;
  const place = toTitleCase(location);
  const sections = parseStationSections(place, impact.displayDirection);
  const direction = impact.displayDirection && !sections?.every((section) => section.travel !== "unspecified")
    ? ` (${toTitleCase(impact.displayDirection)})`
    : "";
  return (
    <>
      {lead ? `${lead}: ` : ""}
      <IncidentStationSpan location={place} direction={impact.displayDirection} size={14} />
      {direction}
    </>
  );
}

/**
 * One alert: what it is, where, then when, with its View Alert. The same for every kind and box.
 * `isTarget`: the alert whose card opened this commute ("Affects Work Commute"), shaded as a selected card.
 */
function AlertRow({ row, quiet, isTarget, commute, leg, legs, onView }: {
  row: CommuteAlertRow;
  quiet: boolean;
  isTarget: boolean;
  commute: AccountSavedCommute;
  leg: AccountCommuteLeg;
  legs: readonly AccountCommuteLeg[];
  onView: (impact: AccountMatchedImpact) => void;
}) {
  const { impact, title, note } = row;
  // The full alert record when the dashboard on screen is the alert's network (a cross-network
  // commute has alerts on both); otherwise what the commute API sends.
  const dashboard = useOptionalDashboardData();
  const impactNetwork: NetworkId = impact.lineId?.startsWith("regional-") ? "regional" : "ttc";
  const network = isCrossNetworkCommute(commute) ? impactNetwork : commute.networkId ?? "ttc";
  const facts = (dashboard && dashboard.networkId === network ? dashboardDisruptionFacts(impact.id, dashboard) : null)
    ?? matchedImpactFacts(impact);
  // Work on now and back for a later trip: its series says when, the window under way does not.
  const onNowForLater = note !== null && impact.status === "planned";
  const when = facts?.when && !(onNowForLater && /^(Started|Until|Ends|Through)\b/.test(facts.when))
    ? compactDisruptionWhen(facts.when)
    : null;
  const cause = formatCause(facts?.cause);
  // Each fact is named ("Cause: Track Issue"); a when names itself by its first word ("Started …").
  const timing = (text: string) => {
    const named = text.match(/^(Started|Starts|Until|Ends|Through|Nights|Dates)\s(.+)$/);
    return named ? { label: named[1], text: named[2] } : { label: note === text ? null : "When", text };
  };
  const details: Array<{ key: string; icon?: ReactNode; label: ReactNode; text: string }> = [
    ...(onNowForLater ? [note, when] : [when, note])
      .filter((text) => text !== null)
      .map((text, index) => ({ key: text, icon: index === 0 ? <Clock size={12} aria-hidden="true" /> : undefined, ...timing(text) })),
    ...(facts?.reducedSpeed ? [{ key: "speed", label: <><span className="commute-alert-fact-extra">Reduced </span>Speed</>, text: facts.reducedSpeed }] : []),
    // "Planned" is in the title.
    ...(cause ? [{ key: "cause", label: "Cause", text: title.startsWith("Planned") ? cause.replace(/^Planned\s+/i, "") : cause }] : []),
    ...(facts?.shuttle ? [{ key: "shuttle", icon: <Bus size={12} aria-hidden="true" />, label: null, text: "Shuttle Buses" }] : []),
  ];
  const scope = impactDirectionScope(impact, leg.id, legs);
  return (
    <li
      className={`commute-alert-row${isTarget ? " is-target" : ""}`}
      data-kind={impact.kind}
      aria-current={isTarget ? "true" : undefined}
    >
      <span className="commute-alert-icon" aria-hidden="true"><ImpactIcon impact={impact} quiet={quiet} /></span>
      <div className="commute-alert-text">
        <p className="commute-alert-title">
          <span>{title}</span>
          {scope === "this-direction" ? (
            <em className="commute-alert-scope" title={`Affects trips to ${leg.toStationName} only`}>
              <MapPin size={11} strokeWidth={2.75} aria-hidden="true" />
              <span className="commute-alert-scope-place">To {leg.toStationName}</span>{" "}
              <span>Only</span>
            </em>
          ) : scope === "both-directions" ? (
            <em className="commute-alert-scope" title="Affects trips in both directions">
              <ArrowLeftRight size={11} strokeWidth={2.75} aria-hidden="true" />
              <span>Both Directions</span>
            </em>
          ) : null}
        </p>
        <p className="commute-alert-place"><ImpactPlace impact={impact} leg={leg} /></p>
      </div>
      <button
        type="button"
        className="saved-commute-map-action commute-alert-view"
        onClick={() => onView(impact)}
        aria-label={`View ${matchedImpactTitle(impact)} on the map for ${commute.label}`}
      >
        <MapPinned size={12} aria-hidden="true" />
        <span className="commute-action-label-full">View Alert</span>
        <span className="commute-action-label-short" aria-hidden="true">View</span>
      </button>
      {details.length > 0 ? (
        <p className="commute-alert-facts">
          {details.map(({ key, icon, label, text }) => (
            <span key={key}>
              {icon}
              {label ? <span className="commute-alert-fact-label">{label}:</span> : null}
              <span className="commute-alert-fact-value">{text}</span>
            </span>
          ))}
        </p>
      ) : null}
    </li>
  );
}

/** A box's heading, its trip's date ("… on Sat, Dec 5") set brighter so the day is found at a glance. */
function Standing({ text }: { text: string }) {
  const dated = text.match(/^(.* on )(.+)$/);
  if (!dated) return <>{text}</>;
  return <>{dated[1]}<span className="commute-alert-standing-date">{dated[2]}</span></>;
}

/**
 * A direction's alerts, one box per answer (commuteAlertGroups): each is headed by how its alerts meet
 * the rider's trips, with how soon or how many beside it. What misses the trips folds into a line.
 * With no box, one line says the direction is clear, or why that is not known. Last, a line per kind of
 * notice on the GO/UP lines ridden, which says nothing about the direction's status. `targetImpactId`
 * marks the alert whose card opened the commute.
 */
export function CommuteAlerts({ commute, leg, legs, lineNotices = [], targetImpactId = null, isFoldOpen, onToggleFold, onView, onViewLineNotice }: {
  commute: AccountSavedCommute;
  leg: AccountCommuteLeg;
  legs: readonly AccountCommuteLeg[];
  lineNotices?: readonly AccountLineNotice[];
  targetImpactId?: string | null;
  isFoldOpen: (fold: string) => boolean;
  onToggleFold: (fold: string, isOpen: boolean) => void;
  onView: (impact: AccountMatchedImpact) => void;
  onViewLineNotice: (notice: AccountLineNotice) => void;
}) {
  const { groups, laterTrips, folds } = commuteAlertGroups(leg);
  const rows = (items: readonly CommuteAlertRow[], quiet = false) => (
    <ul className="commute-alert-rows">
      {items.map((row, index) => (
        <AlertRow
          key={`${row.impact.kind}-${row.impact.id}-${index}`}
          row={row}
          quiet={quiet}
          isTarget={row.impact.id === targetImpactId}
          commute={commute}
          leg={leg}
          legs={legs}
          onView={onView}
        />
      ))}
    </ul>
  );
  const box = (group: CommuteAlertGroup) => (
    <section key={group.key} className={`commute-alert-group tone-${group.tone}`} aria-label={`${group.standing}, to ${leg.toStationName}`}>
      <header>
        <h4><Standing text={group.standing} /></h4>
        {group.when ? <span>{group.when}</span> : null}
      </header>
      {rows(group.shown)}
      {group.more.length > 0 ? (
        <AlertFold
          className="is-more"
          label={group.moreLabel}
          isOpen={isFoldOpen(group.key)}
          onToggle={(isOpen) => onToggleFold(group.key, isOpen)}
        >
          {rows(group.more)}
        </AlertFold>
      ) : null}
    </section>
  );
  const fold = (entry: CommuteAlertFold, lead?: ReactNode) => (
    <AlertFold
      key={entry.key}
      className={lead ? "is-clear" : undefined}
      label={lead ? entry.shortLabel : entry.label}
      lead={lead}
      isOpen={isFoldOpen(entry.key)}
      onToggle={(isOpen) => onToggleFold(entry.key, isOpen)}
    >
      <div className="commute-alert-group tone-quiet">{rows(entry.rows, true)}</div>
    </AlertFold>
  );

  const noticeFolds = commuteLineNoticeFolds(leg, lineNotices, transitLineName).map(({ key, label, notices }) => {
    const showLines = new Set(notices.flatMap((notice) => notice.lineIds)).size > 1;
    return (
      <AlertFold key={key} label={label} isOpen={isFoldOpen(key)} onToggle={(isOpen) => onToggleFold(key, isOpen)}>
        <div className="commute-alert-group tone-quiet">
          <ul className="commute-alert-rows">
            {notices.map((notice) => (
              <NoticeRow
                key={notice.id}
                kind={notice.kind}
                icon={notice.kind === "possible-impact"
                  ? <Info className="is-notice" size={16} /> : <CalendarClock className="is-notice" size={16} />}
                title={notice.title}
                // The label named no line, so the row does.
                place={showLines ? notice.lineIds.map((lineId) => transitLineName(lineId) ?? lineId).join(", ") : null}
                when={lineNoticeWhen(notice)}
                onView={() => onViewLineNotice(notice)}
              />
            ))}
          </ul>
        </div>
      </AlertFold>
    );
  });

  if (groups.length === 0) {
    // Unknown impacts are never called clear; with two directions, say which one is clear.
    const status = commuteLegStatus(leg);
    const unknown = status.tone === "unavailable";
    const filtered = status.tone === "filtered";
    const heading = unknown ? status.label
      : filtered ? "Clear by Filters"
        : folds.length > 0 ? `Clear for ${legs.length > 1 ? `Trips to ${leg.toStationName}` : "Your Trips"}`
          : legs.length > 1 ? `No Disruptions to ${leg.toStationName}` : "No Disruptions on Route";
    const Icon = unknown ? CircleHelp : CircleCheck;
    const line = (
      <span className="commute-alerts-clear">
        <Icon className={unknown || filtered ? "is-quiet" : "is-clear"} size={18} aria-hidden="true" />
        <strong>{heading}</strong>
      </span>
    );
    return (
      <div className="commute-alerts is-clear">
        {folds.length > 0 ? folds.map((entry, index) => fold(entry, index === 0 ? line : undefined)) : line}
        {noticeFolds}
      </div>
    );
  }

  return (
    <div className="commute-alerts">
      {groups.map(box)}
      {laterTrips.length > 0 ? (
        <AlertFold
          label={`${laterTrips.reduce((count, group) => count + group.shown.length + group.more.length, 0)} More on Later Trips`}
          isOpen={isFoldOpen(LATER_TRIPS_FOLD)}
          onToggle={(isOpen) => onToggleFold(LATER_TRIPS_FOLD, isOpen)}
        >
          <div className="commute-alert-groups">{laterTrips.map(box)}</div>
        </AlertFold>
      ) : null}
      {folds.map((entry) => fold(entry))}
      {noticeFolds}
    </div>
  );
}
