"use client";

import { Bookmark, ChevronLeft, LoaderCircle, X } from "lucide-react";
import type { PointerEventHandler, ReactNode } from "react";
import { PanelIconButton } from "./PanelIconButton";

/** The list a station was opened from. */
export type StationListBack = { label: string; onBack: () => void };

type Props = {
  onPointerDown?: PointerEventHandler<HTMLElement>;
  stationName: string;
  /** Drawn before the name: a route's badge. */
  nameBadge?: ReactNode;
  /** The small label over the name; "Station" unless a stop panel says otherwise. */
  eyebrow?: string;
  updating?: boolean;
  saved?: boolean;
  savePending?: boolean;
  saveDisabled?: boolean;
  /** Without it the header has no save control (a surface stop cannot be saved yet). */
  onToggleSaved?: () => void;
  /** Back to the list it was opened from; Close leaves both. */
  listBack?: StationListBack | null;
  onClose: () => void;
  closeLabel?: string;
};

export function StationDetailHeader({
  onPointerDown,
  stationName,
  nameBadge = null,
  eyebrow = "Station",
  updating = false,
  saved = false,
  savePending = false,
  saveDisabled = false,
  onToggleSaved,
  listBack = null,
  onClose,
  closeLabel = "Close station details",
}: Props) {
  // Back takes 56px from the name on a phone, so a long word gets smaller type instead of breaking.
  const longestWord = listBack ? Math.max(...stationName.split(/[\s-]+/).map((word) => word.length)) : 0;
  const phoneNameSize = longestWord > 11 ? "text-xl" : longestWord > 8 ? "text-2xl" : "text-[32px]";
  return (
    <header onPointerDown={onPointerDown} className="station-detail-header flex items-start justify-between gap-3 shrink-0">
      {listBack ? (
        <PanelIconButton onClick={listBack.onBack} label={listBack.label}>
          <ChevronLeft size={20} aria-hidden="true" />
        </PanelIconButton>
      ) : null}
      <div className="min-w-0 flex-1">
        <span className="block leading-none text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {eyebrow}
        </span>
        <h2 className={`my-0.5 md:mb-0 md:mt-0.5 break-words ${phoneNameSize} sm:text-4xl font-bold tracking-tight leading-[1.1] text-slate-950 dark:text-white`}>
          {nameBadge ? <span className="station-detail-name-with-badge">{nameBadge}{" "}<span>{stationName}</span></span> : stationName}
        </h2>
        {updating ? (
          <span className="station-detail-updating" role="status">
            Updating
          </span>
        ) : null}
      </div>
      <div className="station-detail-header-actions">
        {onToggleSaved ? <div className="station-detail-save-control">
          <button
            type="button"
            onClick={onToggleSaved}
            disabled={savePending || saveDisabled}
            className={saved ? "saved" : ""}
            aria-pressed={saved}
            aria-label={`${saved ? "Remove" : "Save"} ${stationName} ${saved ? "from" : "to"} My Stations`}
          >
            {savePending
              ? <LoaderCircle size={20} className="station-detail-save-spinner" />
              : <Bookmark size={20} fill={saved ? "currentColor" : "none"} />}
            <span>{saved ? "Saved" : "Save"}</span>
          </button>
        </div> : null}
        <button
          type="button"
          onClick={onClose}
          className="station-detail-close-button h-11 w-11"
          aria-label={closeLabel}
        >
          <X size={20} />
        </button>
      </div>
    </header>
  );
}
