"use client";

import { createContext, useContext } from "react";

/**
 * Which stations an alert card's heading can open, and how. Provided by the shell for the network
 * on view; without it names stay plain text.
 */
export type StationLinksValue = {
  stationIdFor: (name: string) => string | null;
  /** Opens the station's details; Back returns to the card (`impactId`). */
  openStation: (stationId: string, impactId: string) => void;
};

export const StationLinksContext = createContext<StationLinksValue | null>(null);

/** A station named in an alert card's heading: a button that opens the station when it is one we know. */
export function ImpactStationName({ name, impactId, className }: { name: string; impactId?: string; className?: string }) {
  const links = useContext(StationLinksContext);
  const stationId = impactId ? links?.stationIdFor(name) ?? null : null;
  if (!links || !stationId || !impactId) return <span className={className}>{name}</span>;
  return (
    <button
      type="button"
      className={`impact-station-link ${className ?? ""}`.trim()}
      data-impact-station-link={stationId}
      title="View Station"
      aria-label={`${name}, view station`}
      onClick={(event) => {
        event.stopPropagation();
        links.openStation(stationId, impactId);
      }}
    >
      {name}
    </button>
  );
}
