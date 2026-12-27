import type { ScheduleGap } from "../app/line-schedule";
import { NoServiceIcon } from "./NoServiceIcon";

/** "No Scheduled Service  Next Trains Tue, Dec 29", beside times that belong to that later day. */
export function ScheduleGapNote({ gap, className = "", iconSize = 14 }: { gap: ScheduleGap; className?: string; iconSize?: number }) {
  return (
    <p className={`schedule-gap-note${className ? ` ${className}` : ""}`}>
      <NoServiceIcon size={iconSize} />
      <span className="schedule-gap-note-text">
        <strong>{gap.label}</strong>
        {gap.next ? <span>{gap.next}</span> : null}
      </span>
    </p>
  );
}
