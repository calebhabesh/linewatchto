"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronRight, X } from "lucide-react";
import { useFollowedChooserPortal } from "./MapOverlapChooser";
import type { ChooserFollowAnchor, MapChooserFollower } from "./map-chooser-follow";
import { OVERLAP_CHOOSER_MOBILE_BREAKPOINT } from "./map-chooser-layout";
import type { OverlapChooserScreenLayout } from "./map-chooser-placement";
import { TransitLineBadge } from "./TransitLineBadge";
import { estimatedTrainCardModel } from "../app/estimated-train-card";
import type { EstimatedTrainMarker } from "../app/train-markers";
import type { MapViewportOrientation } from "../hooks/panZoomMath";

/**
 * What a press on an estimated train shows (2026-12-21), on both System Maps
 * and the Map View, in the live vehicle card's frame: the line and direction,
 * how old the estimate is, the next station (which opens, with Back to this
 * card), and that the marker is placed from predictions, not GPS.
 */
export function EstimatedTrainCard({
  marker,
  regional,
  stationName,
  onOpenStation,
  selectionKey,
  layout,
  follower,
  followAnchor,
  viewportSize,
  viewportOrientation = "standard",
  reducedMotion,
  onClose,
}: {
  /** The train as it is now (advanced every second). */
  marker: EstimatedTrainMarker;
  regional: boolean;
  stationName: (stationId: string) => string | undefined;
  /** Opens the next station; `back` words its Back link to this card. */
  onOpenStation?: (stationId: string, back: { title: string; detail: string }) => void;
  selectionKey: string | null;
  layout: OverlapChooserScreenLayout;
  follower: MapChooserFollower;
  followAnchor: ChooserFollowAnchor;
  viewportSize: { width: number; height: number };
  viewportOrientation?: MapViewportOrientation;
  reducedMotion: boolean;
  onClose: (restoreFocus: boolean) => void;
}) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const size = { width: layout.width, height: layout.height };
  const { attachPortal, portalStyle } = useFollowedChooserPortal({
    follower,
    followAnchor,
    layout,
    size,
    viewportOrientation,
    viewportSize,
    reducedMotion,
  });

  // A new map selection replaces the card, as it does the alert chooser.
  const openedWith = useRef(selectionKey);
  useLayoutEffect(() => {
    if (selectionKey && selectionKey !== openedWith.current) onClose(false);
  }, [onClose, selectionKey]);

  useLayoutEffect(() => {
    const frame = window.requestAnimationFrame(() => closeRef.current?.focus({ preventScroll: true }));
    const compact = viewportSize.width <= OVERLAP_CHOOSER_MOBILE_BREAKPOINT;
    const animation = reducedMotion ? undefined : surfaceRef.current?.animate([
      { opacity: 0, transform: "scale(0.98)" },
      { opacity: 1, transform: "scale(1)" },
    ], { duration: compact ? 100 : 140, easing: "ease-out" });
    return () => {
      window.cancelAnimationFrame(frame);
      animation?.cancel();
    };
  }, [reducedMotion, viewportSize.width]);

  // The estimate's age and the prediction count on while the card is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  const model = estimatedTrainCardModel(marker, { regional, stationName, now });
  const { next } = model;
  return (
    <div
      ref={attachPortal}
      className="overlap-chooser-portal overlap-chooser-object open"
      style={portalStyle}
      data-train-card=""
    >
      <div
        ref={surfaceRef}
        className="overlap-chooser-surface streetcar-card-surface"
        style={{ maxHeight: size.height }}
        role="dialog"
        aria-label={`${model.title}: ${model.lineName}, ${model.heading}`}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          onClose(true);
        }}
      >
        <div className="overlap-chooser-header">
          <div className="overlap-chooser-header-title streetcar-vehicle-header-title">
            <strong>{model.title}</strong>
            {model.vehicleLabel ? <span className="streetcar-vehicle-header-id">{model.vehicleLabel}</span> : null}
          </div>
          <button
            ref={closeRef}
            type="button"
            className="overlap-chooser-close"
            aria-label="Close train"
            onClick={() => onClose(true)}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="streetcar-card-item">
          <div className="streetcar-card-row">
            <TransitLineBadge lineId={model.badgeLineId} size={28} className="train-card-badge" decorative />
            <span className="streetcar-card-copy">
              <strong>{model.lineName}</strong>
              {model.heading ? <span className="streetcar-card-note">{model.heading}</span> : null}
            </span>
          </div>
        </div>
        <p className="streetcar-vehicle-status" data-state="estimated">
          <span className="streetcar-vehicle-status-dot" aria-hidden="true" />
          <span>{model.status}</span>
        </p>
        {onOpenStation ? (
          <button
            type="button"
            className="streetcar-card-stop"
            data-train-card-station={next.stationId}
            onClick={() => onOpenStation(next.stationId, {
              title: `${model.lineName} ${model.heading}`.trim(),
              detail: `Back to Train${model.vehicleLabel ? ` ${model.vehicleLabel.replace(/^Vehicle /, "")}` : ""}`,
            })}
          >
            <TransitLineBadge lineId={model.badgeLineId} size={22} className="train-card-station-badge" decorative />
            <span className="streetcar-card-stop-copy">
              <strong>{next.label}: {next.stationName}</strong>
              {next.timing ? <span>{next.timing}</span> : <span>Station Departures</span>}
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        ) : (
          <p className="streetcar-vehicle-note">
            {next.label}: {next.stationName}{next.timing ? ` · ${next.timing}` : ""}
          </p>
        )}
        <p className="streetcar-card-source">{model.source}</p>
      </div>
    </div>
  );
}
