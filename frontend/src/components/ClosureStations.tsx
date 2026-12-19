"use client";

import type { CSSProperties } from "react";
import { ChevronDown } from "lucide-react";
import { stationLabelLines, type ClosureStop } from "../app/closure-stations";
import { handleStationSectionClick } from "./disclosure-motion";
import { transitLineBadgeColors } from "./TransitLineBadge";

/** Up to this many stops have room for their names on one line. */
const ONE_LINE_STOPS = 3;
const ONE_LINE_NAME_LENGTH = 16;

/**
 * A closure heading's direction line, with how many stations it covers. It opens a strip of them
 * along the line when the heading leaves any out; two stations are both in the heading already.
 * The strip scrolls sideways, so a long closure is no taller than a short one.
 */
export function ClosureStations({ runs, lineId, direction }: {
  runs: ClosureStop[][];
  lineId: string;
  direction?: string | null;
}) {
  const stops = runs.flat();
  const count = `${stops.length} Stations`;
  const directionText = direction ? <><span>{direction} ·</span>{" "}</> : null;
  if (runs.every((run) => run.length < 3)) {
    return <div className="impact-route__direction closure-stations__line">{directionText}<span>{count}</span></div>;
  }

  const labelLines = (name: string) => (
    stops.length <= ONE_LINE_STOPS && name.length <= ONE_LINE_NAME_LENGTH ? [name] : stationLabelLines(name)
  );
  return (
    <details className="station-section closure-stations" onClick={handleStationSectionClick}>
      <summary className="impact-route__direction closure-stations__line">
        {directionText}
        <span className="closure-stations__count">
          {count}
          <ChevronDown size={16} className="station-section-chevron" aria-hidden="true" />
        </span>
      </summary>
      <div className="station-section-body">
        <div className="station-section-content">
          <div
            className="closure-stations__strip"
            role="group"
            aria-label="Stations in This Closure"
            tabIndex={0}
            style={{ "--closure-line-color": transitLineBadgeColors(lineId).backgroundColor } as CSSProperties}
          >
            {runs.map((run) => (
              <ol key={run[0].id} style={{ flexGrow: run.length }}>
                {run.map((stop) => (
                  <li key={stop.id}>
                    {labelLines(stop.name).map((line) => <span key={line}>{line} </span>)}
                  </li>
                ))}
              </ol>
            ))}
          </div>
        </div>
      </div>
    </details>
  );
}
