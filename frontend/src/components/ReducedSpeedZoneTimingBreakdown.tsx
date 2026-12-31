import type { ReducedSpeedZone } from "../app/linewatch-data";
import {
  reducedSpeedZoneTimingEntries,
  type ReducedSpeedZoneTimingField,
} from "../app/reduced-speed-zone-timing";
import { ImpactTimestamp } from "./ImpactTimestamp";
import { ReducedSpeedZoneDirectionArrow } from "./DirectionalZoneCount";

export function ReducedSpeedZoneTimingBreakdown({
  zone,
  field,
  saved = false,
}: {
  zone: ReducedSpeedZone;
  field: ReducedSpeedZoneTimingField;
  /** A saved report: ages are not judged. */
  saved?: boolean;
}) {
  const entries = reducedSpeedZoneTimingEntries(zone, field);
  if (entries.length === 0) return null;

  return (
    <span className="rsz-timing-breakdown" role="list">
      {entries.map(({ direction, timestamp, count }) => (
        <span key={direction} className="rsz-timing-row" role="listitem">
          <span className="sr-only">{direction}: </span>
          <ReducedSpeedZoneDirectionArrow direction={direction} lineId={zone.lineId} />
          <ImpactTimestamp
            timestamp={timestamp}
            age={field === "startedAt" && !saved ? { scale: "speed-zone", since: timestamp } : null}
          />
          {count > 1 ? <strong className="rsz-timing-count">({count})</strong> : null}
        </span>
      ))}
    </span>
  );
}
