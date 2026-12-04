"use client";

import type { ReactNode } from "react";
import { ChevronDown, ChevronRight, Clock } from "lucide-react";

import { handleAnimatedDisclosureClick } from "./disclosure-motion";

/** A line on a saved card that opens what it names, in place. Its state is kept by the card. */
export function AlertFold({ label, className, isOpen, onToggle, lead, children }: {
  label: string;
  className?: string;
  isOpen: boolean;
  onToggle: (isOpen: boolean) => void;
  /** Shown before the label, in the same line. */
  lead?: ReactNode;
  children: ReactNode;
}) {
  return (
    <details
      className={`commute-alert-fold${className ? ` ${className}` : ""}`}
      open={isOpen}
      onClick={handleAnimatedDisclosureClick}
      onToggle={(event) => onToggle(event.currentTarget.open)}
    >
      <summary>
        {lead}
        <span className="commute-alert-fold-label">
          {label}
          <ChevronDown size={14} aria-hidden="true" />
        </span>
      </summary>
      <div className="saved-commute-impact-content-wrapper">
        <div className="saved-commute-impact-content">{children}</div>
      </div>
    </details>
  );
}

/** A notice, no alert, in a saved card's fold: what it is and when, opening it where it is listed. */
export function NoticeRow({ kind, icon, title, place, when, detail, onView }: {
  kind: string;
  icon: ReactNode;
  title: string;
  place?: string | null;
  when: { label: string; text: string } | null;
  /** The notice's own words, cut short: View has the rest. */
  detail?: string | null;
  onView: () => void;
}) {
  return (
    <li className="commute-alert-row" data-kind={kind}>
      <span className="commute-alert-icon" aria-hidden="true">{icon}</span>
      <div className="commute-alert-text">
        <p className="commute-alert-title"><span>{title}</span></p>
        {place ? <p className="commute-alert-place">{place}</p> : null}
        {when ? (
          <p className="commute-alert-facts">
            <span>
              <Clock size={12} aria-hidden="true" />
              <span className="commute-alert-fact-label">{when.label}:</span>
              <span className="commute-alert-fact-value">{when.text}</span>
            </span>
          </p>
        ) : null}
      </div>
      <button
        type="button"
        className="saved-commute-map-action commute-alert-view"
        onClick={onView}
        aria-label={`View ${title}`}
      >
        <span>View</span>
        <ChevronRight size={12} aria-hidden="true" />
      </button>
      {detail ? <p className="commute-alert-detail">{detail}</p> : null}
    </li>
  );
}
