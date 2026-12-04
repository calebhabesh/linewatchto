import type { CSSProperties } from "react";
import { Info, Megaphone, Plus } from "lucide-react";
import { SPINE_ATTRIBUTE } from "../hooks/useAdvisoryTrunkEnds";
import { lineAdvisoryCountLabel, type LineStatusPresentation } from "../app/current-service";
import { possibleImpactLabel, serviceNoticeLabel } from "../app/line-advisories";
import { transitLineBadgeColors } from "./TransitLineBadge";

/** What a line's notice pill opens: its panel on Possible Impacts, or on Service Notices. */
export type LineNoticeView = "line-advisories" | "line-service-notices";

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

/**
 * A GO/UP line's Possible Impacts and Service Notices (line-advisories.ts), as pills under its Other
 * Advisories heading beside any Reduced Speed Zones. Each opens the line's panel on what it counts.
 */
export function LineNoticePills({ lineName, possibleImpacts = 0, serviceNotices = 0, className, onOpen }: {
  lineName: string;
  possibleImpacts?: number;
  serviceNotices?: number;
  /** The panel's pill button reset: desktop-status- or current-service-badge-incident-button. */
  className: string;
  onOpen: (view: LineNoticeView) => void;
}) {
  const pills = [
    { view: "line-advisories", name: "Possible Impacts", count: possibleImpacts, label: possibleImpactLabel(possibleImpacts), Icon: Info },
    { view: "line-service-notices", name: "Service Notices", count: serviceNotices, label: serviceNoticeLabel(serviceNotices), Icon: Megaphone },
  ] as const;
  return pills.filter(({ count }) => count > 0).map(({ view, name, label, Icon }) => (
    <button
      key={view}
      type="button"
      className={className}
      onClick={() => onOpen(view)}
      title={`View ${lineName} ${name}`}
      aria-label={`${lineName}: ${label}`}
    >
      <span className="line-service-notice-pill" data-view={view}>
        <Icon size={11} strokeWidth={2.5} aria-hidden="true" />
        <span>{label}</span>
      </span>
    </button>
  ));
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
