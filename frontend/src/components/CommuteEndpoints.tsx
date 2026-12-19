"use client";

import { useState } from "react";
import { FileText } from "lucide-react";

import type { AccountCommuteLeg } from "../app/commute-data.ts";
import { stationNoticesLabel } from "../app/station-page-notices.ts";

function OriginRingIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <circle cx="8" cy="8" r="4.5" />
    </svg>
  );
}

function DestinationPinIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2C8.13401 2 5 5.13401 5 9C5 14.25 12 22 12 22C12 22 19 14.25 19 9C19 5.13401 15.866 2 12 2ZM12 11.5C10.6193 11.5 9.5 10.3807 9.5 9C9.5 7.61929 10.6193 6.5 12 6.5C13.3807 6.5 14.5 7.61929 14.5 9C14.5 10.3807 13.3807 11.5 12 11.5Z"
      />
    </svg>
  );
}

function ConnectingDots() {
  return (
    <svg viewBox="0 0 4 15" fill="currentColor" aria-hidden="true">
      <circle cx="2" cy="2" r="1.15" />
      <circle cx="2" cy="7.5" r="1.15" />
      <circle cx="2" cy="13" r="1.15" />
    </svg>
  );
}

/** An end's TTC station-page notices: how many, opening the station panel's Notices section. Never an alert. */
function EndpointNotices({
  count,
  stationName,
  swapClass,
  onView,
}: {
  count: number;
  stationName: string;
  swapClass?: string;
  onView: () => void;
}) {
  if (count === 0) return null;
  const label = stationNoticesLabel(count);
  return (
    <button
      type="button"
      className={`saved-commute-endpoint-notices${swapClass ? ` ${swapClass}` : ""}`}
      onClick={onView}
      aria-label={`${label} at ${stationName}`}
      title={`${stationName} station page`}
    >
      <FileText size={12} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

/**
 * The shown direction's ends, origin (ring) over destination (red pin), so a card says plainly
 * which way it is reading. A direction switch slides the two names past each other; the first
 * draw, paused motion and reduced motion show them still. A TTC end with station-page notices
 * says how many.
 */
export function CommuteEndpoints({
  leg,
  originNoticeCount = 0,
  destinationNoticeCount = 0,
  onViewStationNotices,
}: {
  leg: AccountCommuteLeg;
  originNoticeCount?: number;
  destinationNoticeCount?: number;
  onViewStationNotices?: (stationId: string) => void;
}) {
  const [shownLegId, setShownLegId] = useState(leg.id);
  const [switched, setSwitched] = useState(false);
  if (shownLegId !== leg.id) {
    setShownLegId(leg.id);
    setSwitched(true);
  }

  return (
    <div className="saved-commute-endpoints" data-leg={leg.id}>
      <div className="saved-commute-endpoint-row is-origin">
        <span className="saved-commute-endpoint-icon"><OriginRingIcon /></span>
        <span className="saved-commute-endpoint-prefix">Origin:</span>
        <span className="saved-commute-endpoint-station">
          <span
            key={`origin-${leg.id}`}
            className={`saved-commute-station-text${switched ? " saved-commute-origin-swap" : ""}`}
            title={leg.fromStationName}
          >
            {leg.fromStationName}
          </span>
        </span>
        {onViewStationNotices ? (
          <EndpointNotices
            key={`origin-notices-${leg.id}`}
            count={originNoticeCount}
            stationName={leg.fromStationName}
            swapClass={switched ? "saved-commute-origin-swap" : undefined}
            onView={() => onViewStationNotices(leg.fromStationId)}
          />
        ) : null}
      </div>
      <span className="saved-commute-endpoint-connector" aria-hidden="true"><ConnectingDots /></span>
      <div className="saved-commute-endpoint-row is-destination">
        <span className="saved-commute-endpoint-icon"><DestinationPinIcon /></span>
        <span className="saved-commute-endpoint-prefix">Destination:</span>
        <span className="saved-commute-endpoint-station">
          <span
            key={`dest-${leg.id}`}
            className={`saved-commute-station-text${switched ? " saved-commute-dest-swap" : ""}`}
            title={leg.toStationName}
          >
            {leg.toStationName}
          </span>
        </span>
        {onViewStationNotices ? (
          <EndpointNotices
            key={`dest-notices-${leg.id}`}
            count={destinationNoticeCount}
            stationName={leg.toStationName}
            swapClass={switched ? "saved-commute-dest-swap" : undefined}
            onView={() => onViewStationNotices(leg.toStationId)}
          />
        ) : null}
      </div>
    </div>
  );
}
