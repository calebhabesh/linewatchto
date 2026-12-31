import { Clock } from "lucide-react";
import type { FewerTrainsNote as Note } from "../app/fewer-trains";

/** "Fewer Trains Past Aurora  8–9 scheduled each way today": the timetable's plan, beside a line or station. */
export function FewerTrainsNote({ note, className = "", iconSize = 14 }: {
  note: Note;
  className?: string;
  /** Null for text alone, where the note is centred. */
  iconSize?: number | null;
}) {
  return (
    <p className={`schedule-gap-note${className ? ` ${className}` : ""}`}>
      {iconSize === null ? null : <Clock size={iconSize} className="shrink-0" aria-hidden="true" />}
      <span className="schedule-gap-note-text">
        <strong>{note.label}</strong>
        {note.detail ? <span>{note.detail}</span> : null}
      </span>
    </p>
  );
}
