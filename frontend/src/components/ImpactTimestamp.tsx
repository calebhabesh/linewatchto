"use client";

import { useEffect, useState } from "react";
import { formatFullImpactTimestamp, impactTimestampParts, publicationTimestampParts } from "../app/impact-time";
import { incidentAgeTone, type IncidentAge } from "../app/incident-age";

export function ImpactTimestamp({ timestamp, format, elapsed = true, age: ageBasis }: {
  timestamp?: string | null;
  format?: "publication";
  /** Publication format only: false omits the age, e.g. for saved reports. */
  elapsed?: boolean;
  /** Colours the age once it is long for its kind of impact; omit for times that say nothing about severity. */
  age?: IncidentAge | null;
}) {
  const [, setTick] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  if (!timestamp) return <>Not Reported</>;

  const now = new Date();
  const { anchor, age } = format === "publication"
    ? publicationTimestampParts(timestamp, now, { elapsed })
    : impactTimestampParts(timestamp, now);

  return (
    <time
      className={format === "publication" ? "incident-publication-timestamp" : "impact-timestamp"}
      dateTime={timestamp}
      title={formatFullImpactTimestamp(timestamp)}
      suppressHydrationWarning
    >
      {anchor}
      {age ? (
        <>
          {" "}
          <span className="impact-age" data-age-tone={incidentAgeTone(ageBasis, now.getTime())} suppressHydrationWarning>
            ({age})
          </span>
        </>
      ) : null}
    </time>
  );
}
