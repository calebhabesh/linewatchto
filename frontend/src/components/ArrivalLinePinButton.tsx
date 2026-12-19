"use client";

import { Star } from "lucide-react";

type Props = {
  pinned: boolean;
  lineLabel: string;
  stationName: string;
  onToggle: () => void;
  hovered?: boolean;
  onHoverChange?: (hovered: boolean) => void;
};

export function ArrivalLinePinButton({
  pinned,
  lineLabel,
  stationName,
  onToggle,
  hovered = false,
  onHoverChange,
}: Props) {
  const action = pinned ? "Unpin" : "Pin";
  const isFilled = pinned;
  const starFill = isFilled
    ? "currentColor"
    : "rgba(251, 191, 36, 0.15)";

  return (
    <button
      type="button"
      className={`arrival-line-pin${pinned ? " is-pinned" : ""}${hovered ? " is-hovered" : ""}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === " " || event.key === "Enter") {
          event.stopPropagation();
        }
      }}
      onPointerEnter={(event) => { if (event.pointerType === "mouse") onHoverChange?.(true); }}
      onPointerLeave={(event) => { if (event.pointerType === "mouse") onHoverChange?.(false); }}
      aria-pressed={pinned}
      aria-label={`${action} ${lineLabel} arrivals at ${stationName}`}
      title={`${action} ${lineLabel} arrivals`}
    >
      {/* One size for lines and surface routes; the outline stays when filled, so starring does not shrink it. */}
      <Star size={24} fill={starFill} aria-hidden="true" strokeWidth={1.85} />
    </button>
  );
}
