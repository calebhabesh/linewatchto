import type { CSSProperties, ReactNode } from "react";
import { Megaphone, Plus } from "lucide-react";
import { NoServiceIcon } from "./NoServiceIcon";
import { SPINE_ATTRIBUTE } from "../hooks/useAdvisoryTrunkEnds";
import { lineAdvisoryCountLabel, type LineStatusPresentation } from "../app/current-service";
import { serviceNoticeLabel } from "../app/line-advisories";
import type { LineNoticeView } from "../app/status-categories";
import { ImpactTypeIcon } from "./ImpactTypeIcon";
import { transitLineBadgeColors } from "./TransitLineBadge";

export type { LineNoticeView };

function LineAdvisoryCount({ count }: { count: number }) {
  return (
    <span className="line-service-advisory-count current-service-notice-service">
      <Plus size={12} strokeWidth={2.5} aria-hidden="true" />
      {lineAdvisoryCountLabel(count)}
    </span>
  );
}

/** Lines whose badge colour is under 3:1 on the dark panel; their dark-mode spine is lightened. */
const DARK_LINE_IDS = new Set(["line-4", "regional-br", "regional-lw", "regional-st"]);

/** Lines whose wash stays pale: Line 1's yellow otherwise reads as delay and speed-zone amber. */
const PALE_WASH_LINE_IDS = new Set(["line-1"]);

/**
 * Props for a line group that holds cards: a fading wash of the line's colour behind
 * it (current-service.css), so its cards read as that line's beside the next line's.
 */
export function lineGroupWash(lineId: string) {
  return {
    "data-line-wash": "",
    "data-dark-line": DARK_LINE_IDS.has(lineId) ? "true" : undefined,
    "data-pale-wash": PALE_WASH_LINE_IDS.has(lineId) ? "true" : undefined,
    style: { "--line-wash": transitLineBadgeColors(lineId).backgroundColor } as CSSProperties,
  };
}

/** A line's spine beside its incident cards and into its advisory headings, in its badge colour; useAdvisoryTrunkEnds draws the path. */
export function AdvisorySpine({ lineId }: { lineId: string }) {
  return (
    <svg
      className="advisory-spine"
      aria-hidden="true"
      data-dark-line={DARK_LINE_IDS.has(lineId) ? "true" : undefined}
      style={{ "--advisory-spine-color": transitLineBadgeColors(lineId).backgroundColor } as CSSProperties}
      {...{ [SPINE_ATTRIBUTE]: "" }}
    >
      <path />
    </svg>
  );
}

/** Heads a line's Reduced Speed Zone and notice pills, with what they count together at the right. */
export function LineAdvisorySummary({ count }: { count: number }) {
  return (
    <div className="line-service-advisory-summary">
      <span data-trunk-end="">Other Advisories</span>
      {count > 0 && <LineAdvisoryCount count={count} />}
    </div>
  );
}

/** A line advisory pill's colour: speed zone amber, or teal for Service Notices. */
export type LineServicePillTone = "speed-zone" | "service-notices";

/**
 * One pill under a line's Other Advisories heading, in Current Service and the desktop sidebar
 * alike (current-service.css): a button that opens the line's panel on what the pill counts.
 */
function LineServicePill({ tone, icon, label, title, ariaLabel, onOpen }: {
  tone: LineServicePillTone;
  icon: ReactNode;
  label: string;
  title: string;
  ariaLabel: string;
  onOpen: () => void;
}) {
  return (
    <button type="button" className="line-service-pill-button" onClick={onOpen} title={title} aria-label={ariaLabel}>
      <span className="line-service-pill" data-tone={tone}>
        {icon}
        <span>{label}</span>
      </span>
    </button>
  );
}

/** A TTC line's Reduced Speed Zones pill; it opens the Reduced Speed Zones panel on that line. */
export function LineSpeedZonePill({ lineName, count, onOpen }: {
  lineName: string;
  count: number;
  onOpen: () => void;
}) {
  const label = `${count} Reduced Speed ${count === 1 ? "Zone" : "Zones"}`;
  return (
    <LineServicePill
      tone="speed-zone"
      icon={<ImpactTypeIcon kind="reduced-speed-zone" size={11} />}
      label={label}
      title={`View ${lineName} Reduced Speed Zones`}
      ariaLabel={`${lineName}: ${label}`}
      onOpen={onOpen}
    />
  );
}

/**
 * A GO/UP line's Service Notices (line-advisories.ts), as a pill under its Other Advisories
 * heading beside any Reduced Speed Zones. Opens the line's panel on its Service Notices.
 */
export function LineNoticePills({ lineName, serviceNotices = 0, onOpen }: {
  lineName: string;
  serviceNotices?: number;
  onOpen: (view: LineNoticeView) => void;
}) {
  if (serviceNotices <= 0) return null;
  const label = serviceNoticeLabel(serviceNotices);
  return (
    <LineServicePill
      tone="service-notices"
      icon={<Megaphone size={11} strokeWidth={2.5} aria-hidden="true" />}
      label={label}
      title={`View ${lineName} Service Notices`}
      ariaLabel={`${lineName}: ${label}`}
      onOpen={() => onOpen("line-service-notices")}
    />
  );
}

/** A line with no trains today. Its panel says when they are back (ScheduleGapNote). */
export function LineNotScheduledStatus({ presentation }: { presentation: LineStatusPresentation }) {
  return (
    <span className="line-service-not-scheduled">
      <NoServiceIcon />
      <strong>{presentation.label}</strong>
    </span>
  );
}

/** The timetable's word under a line's status: "Rush Hour Only". */
export function LineStatusNote({ presentation }: { presentation: LineStatusPresentation }) {
  return presentation.note ? <span className="line-service-status-note">{presentation.note}</span> : null;
}

export function LineServiceStatus({ presentation }: { presentation: LineStatusPresentation }) {
  return (
    <span className="line-service-conditional">
      <svg width={16} height={16} viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="7.25" fill="#b58900" />
        <path d="M4.75 8.25L6.75 10.25L11.25 5.75" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <strong>{presentation.label}</strong>
    </span>
  );
}
