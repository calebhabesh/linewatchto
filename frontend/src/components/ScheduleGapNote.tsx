import type { ScheduleGap } from "../app/line-schedule";
import { NoServiceIcon } from "./NoServiceIcon";

/** "No Scheduled Service  Next Trains Tue, Dec 29", beside times that belong to that later day. */
export function ScheduleGapNote({ gap, className = "" }: { gap: ScheduleGap; className?: string }) {
  return (
    <p className={`schedule-gap-note${className ? ` ${className}` : ""}`}>
      <NoServiceIcon size={14} />
      <span className="schedule-gap-note-text">
        <strong>{gap.label}</strong>
        {gap.next ? <span>{gap.next}</span> : null}
      </span>
    </p>
  );
}
