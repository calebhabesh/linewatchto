"use client";

import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { useAlertChooserDismissal } from "../hooks/useAlertChooserDismissal";
import { IncidentStationSpan } from "./IncidentStationSpan";
import { X } from "lucide-react";
import type {
  ImpactSelection,
  MapImpact,
  MapImpactKind,
} from "../app/linewatch-data";
import { useDashboardData } from "../app/DataContext";
import { ImpactTypeIcon } from "./ImpactTypeIcon";
import { getSelectedImpactDetails } from "./MobileImpactInspector";
import type { MapViewportOrientation } from "../hooks/panZoomMath";
import { useRotatedListDragScroll } from "../hooks/useRotatedListDragScroll";
import {
  chooserKindFilterLabel,
  chooserKindFilters,
  effectiveChooserKindFilter,
  orderChooserImpacts,
} from "../app/overlap-chooser-rows";
import {
  REGIONAL_ROUTE_CARDINAL_DIRECTIONS,
  REGIONAL_ROUTE_DEFINITIONS,
} from "../app/regional-data";
import { TransitLineBadge, transitLineName } from "./TransitLineBadge";
import type { ChooserFollowAnchor, MapChooserFollower } from "./map-chooser-follow";
import { OVERLAP_CHOOSER_MOBILE_BREAKPOINT } from "./map-chooser-layout";
import type { OverlapChooserScreenLayout } from "./map-chooser-placement";
import { PLANNED_CLOSURE_IN_EFFECT } from "../app/alert-categories";

/**
 * Positions a chooser portal at its solved layout and hands it to the map's
 * follower, which owns the portal's `transform`: it keeps the card on its
 * badge while the camera moves and glides it when a new layout lands.
 */
export function useFollowedChooserPortal({
  follower,
  followAnchor,
  layout,
  size,
  viewportOrientation,
  viewportSize,
  reducedMotion,
}: {
  follower: MapChooserFollower;
  followAnchor: ChooserFollowAnchor;
  layout: { left: number; top: number };
  size: { width: number; height: number };
  viewportOrientation: MapViewportOrientation;
  viewportSize?: { width: number; height: number };
  reducedMotion: boolean;
}): { attachPortal: (element: HTMLDivElement | null) => void; portalStyle: CSSProperties } {
  const rotated = viewportOrientation === "rotated-landscape" && Boolean(viewportSize);
  const left = rotated && viewportSize ? viewportSize.height - layout.top : layout.left;
  const top = rotated ? layout.left : layout.top;
  const effectiveOrientation: MapViewportOrientation = rotated ? "rotated-landscape" : "standard";

  useLayoutEffect(() => {
    follower.place({ x: left, y: top }, followAnchor, effectiveOrientation, reducedMotion);
  }, [effectiveOrientation, followAnchor, follower, left, reducedMotion, top]);

  return {
    attachPortal: follower.attach,
    portalStyle: {
      left,
      top,
      width: size.width,
      height: size.height,
      maxHeight: size.height,
      ...(rotated ? { transformOrigin: "top left" } : null),
    },
  };
}

function impactKindLabel(kind: MapImpactKind): string {
  switch (kind) {
    case "suspension":
      return "Suspension";
    case "planned-closure":
      return PLANNED_CLOSURE_IN_EFFECT;
    case "delay":
      return "Delay";
    case "reduced-speed-zone":
      return "Reduced Speed Zone";
  }
}

/** The alert's line, named on its own row above the stations ("Lakeshore East Line", "UP Express", "Line 1 Yonge-University"). */
function formatLineLabel(details: ReturnType<typeof getSelectedImpactDetails>): string | null {
  if (!details) return null;
  const lineName = transitLineName(details.lineId);
  if (details.lineId.startsWith("regional-")) {
    const name = lineName ?? details.lineNumber;
    return details.lineId === "regional-up" ? name : `${name} Line`;
  }
  if (!details.lineNumber) return lineName ?? null;
  return lineName ? `Line ${details.lineNumber} ${lineName}` : `Line ${details.lineNumber}`;
}

function formatDirection(
  details: ReturnType<typeof getSelectedImpactDetails>,
): string | null {
  const explicitDirection = details?.displayDirection?.trim();
  if (explicitDirection) return explicitDirection;
  if (!details?.lineId.startsWith("regional-")) return null;

  const route = REGIONAL_ROUTE_DEFINITIONS.find(({ id }) => id === details.lineId);
  const direction = route ? REGIONAL_ROUTE_CARDINAL_DIRECTIONS[route.number] : null;
  return direction?.replace(/\s*\/\s*/g, " & ") ?? null;
}

function typeLabel(
  kind: MapImpactKind,
  details: ReturnType<typeof getSelectedImpactDetails>,
): string {
  if (kind === "suspension" || kind === "delay") return details?.categoryLabel ?? impactKindLabel(kind);
  if (kind !== "planned-closure") return impactKindLabel(kind);
  if (details?.categoryLabel === "Upcoming Closure") return "Planned Advisory";
  return details?.categoryLabel ?? "Planned Advisory";
}

/** The alert chooser of an overlap badge, on every System Map. */
export function MapOverlapChooser({
  markerId,
  selectionKey,
  label,
  impacts,
  layout,
  onSelectImpact,
  onHoverImpact,
  onFilterChange,
  onClose,
  reducedMotion,
  viewportOrientation,
  viewportSize,
  follower,
  followAnchor,
}: {
  markerId: string;
  selectionKey: string | null;
  label: string;
  impacts: MapImpact[];
  /** From `useMapOverlapChooser`. */
  layout: OverlapChooserScreenLayout;
  onSelectImpact: (selection: ImpactSelection) => void;
  onHoverImpact: (impact: MapImpact | null) => void;
  /**
   * The kind the filter shows, or null for every alert. The map outlines only
   * the shown alerts while no row is hovered (`chooserShownImpacts`).
   */
  onFilterChange?: (kind: MapImpactKind | null) => void;
  onClose: (restoreFocus: boolean) => void;
  reducedMotion: boolean;
  viewportOrientation: MapViewportOrientation;
  viewportSize: { width: number; height: number };
  follower: MapChooserFollower;
  followAnchor: ChooserFollowAnchor;
}) {
  const compactMotion = viewportSize.width <= OVERLAP_CHOOSER_MOBILE_BREAKPOINT;
  const chooserSize = { width: layout.width, height: layout.height };
  const data = useDashboardData();
  const surfaceRef = useRef<HTMLDivElement>(null);
  useAlertChooserDismissal(selectionKey, onClose);
  const firstChoiceRef = useRef<HTMLButtonElement>(null);
  const initialFocusPendingRef = useRef(true);
  const closingRef = useRef(false);
  const isRotated = viewportOrientation === "rotated-landscape";
  const { scrollContainerProps } = useRotatedListDragScroll(isRotated);
  const orderedImpacts = useMemo(() => orderChooserImpacts(impacts, data), [data, impacts]);
  // Kind filters, matching the badge's kinds and counts. A Map View chooser
  // can move to another badge without remounting, so the picked filter and
  // the height it holds belong to one badge.
  const kindFilters = useMemo(() => chooserKindFilters(impacts), [impacts]);
  const [picked, setPicked] = useState<{ markerId: string; kind: MapImpactKind | null; height: number } | null>(null);
  const pickedHere = picked?.markerId === markerId ? picked : null;
  const filterKind = effectiveChooserKindFilter(impacts, pickedHere?.kind ?? null);
  const shownImpacts = filterKind ? orderedImpacts.filter((impact) => impact.kind === filterKind) : orderedImpacts;
  // The card keeps the height it opened at while filtered, so it never jumps.
  const heldHeight = kindFilters && pickedHere ? Math.min(pickedHere.height, chooserSize.height) : undefined;
  const pickFilter = (kind: MapImpactKind | null) => {
    setPicked({ markerId, kind, height: pickedHere?.height ?? surfaceRef.current?.offsetHeight ?? 0 });
    scrollContainerProps.ref.current?.scrollTo({ top: 0 });
  };
  // The map outlines what the filter shows; closing the chooser ends the filter.
  useLayoutEffect(() => {
    if (!filterKind || !onFilterChange) return;
    onFilterChange(filterKind);
    return () => onFilterChange(null);
  }, [filterKind, onFilterChange]);
  const chooserId = `overlap-chooser-${markerId.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  const stopChooserPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
  };
  const { attachPortal, portalStyle } = useFollowedChooserPortal({
    follower,
    followAnchor,
    layout,
    size: chooserSize,
    viewportOrientation,
    viewportSize,
    reducedMotion,
  });

  useLayoutEffect(() => {
    const focusFrame = window.requestAnimationFrame(() => {
      firstChoiceRef.current?.focus({ preventScroll: true });
      initialFocusPendingRef.current = false;
    });
    const animation = reducedMotion ? undefined : surfaceRef.current?.animate([
      { opacity: 0, transform: "scale(0.98)" },
      { opacity: 1, transform: "scale(1)" },
    ], {
      duration: compactMotion ? 100 : 140,
      easing: "ease-out",
    });
    return () => {
      window.cancelAnimationFrame(focusFrame);
      animation?.cancel();
    };
  }, [compactMotion, reducedMotion]);

  const close = async (restoreFocus: boolean) => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (!reducedMotion) {
      const animation = surfaceRef.current?.animate([
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0, transform: "scale(0.98)" },
      ], {
        duration: compactMotion ? 70 : 100,
        easing: "ease-in",
        fill: "forwards",
      });
      try {
        await animation?.finished;
      } catch {
        // A replaced animation should still close the chooser.
      }
    }
    onClose(restoreFocus);
  };

  return (
    <div
      id={chooserId}
      ref={attachPortal}
      className="overlap-chooser-portal overlap-chooser-object open"
      style={portalStyle}
      data-overlap-chooser-covers-affected-area={layout.coversAffectedArea ? "true" : "false"}
    >
      <div
        ref={surfaceRef}
        className="overlap-chooser-surface"
        style={{ maxHeight: chooserSize.height, minHeight: heldHeight }}
        data-overlap-chooser
        data-map-wheel-scroll-region
        role="dialog"
        aria-label={`Choose Alert on ${label}`}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={stopChooserPointerDown}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          void close(true);
        }}
      >
        <div className="overlap-chooser-header">
          <div className="overlap-chooser-header-title">
            <span className="overlap-chooser-header-count" aria-label={`${impacts.length} overlapping alerts`}>
              {impacts.length}
            </span>
            <strong>Choose Alert</strong>
          </div>
          <button type="button" className="overlap-chooser-close" aria-label="Close alert chooser" onClick={() => void close(true)}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        {kindFilters ? (
          <div className="overlap-chooser-filters" role="group" aria-label="Filter Alerts">
            <button
              type="button"
              className="overlap-chooser-filter all"
              aria-pressed={filterKind === null}
              aria-label={chooserKindFilterLabel(null, impacts.length)}
              title={chooserKindFilterLabel(null, impacts.length)}
              data-overlap-filter-kind="all"
              onClick={() => pickFilter(null)}
            >
              <span className="overlap-chooser-filter-name" aria-hidden="true">All</span>
              <span className="overlap-chooser-filter-count" aria-hidden="true">{impacts.length}</span>
            </button>
            {kindFilters.map(({ kind, count }) => (
              <button
                key={kind}
                type="button"
                className={`overlap-chooser-filter ${kind}`}
                aria-pressed={filterKind === kind}
                aria-label={chooserKindFilterLabel(kind, count)}
                title={chooserKindFilterLabel(kind, count)}
                data-overlap-filter-kind={kind}
                onClick={() => pickFilter(filterKind === kind ? null : kind)}
              >
                <span className={`overlap-chooser-filter-icon ${kind}`} aria-hidden="true">
                  <ImpactTypeIcon kind={kind} size={16} />
                </span>
                <span className="overlap-chooser-filter-count" aria-hidden="true">{count}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="overlap-chooser-list" {...scrollContainerProps}>
          {shownImpacts.map((impact, index) => {
            const details = getSelectedImpactDetails({ kind: impact.kind, id: impact.cardId }, data);
            const isRegional = details?.lineId.startsWith("regional-");
            const dateLabel = details?.closureDateLabel || (isRegional ? details?.window?.trim() : undefined);
            const directionLabel = formatDirection(details);
            const lineLabel = formatLineLabel(details);
            return (
              <button
                key={`${impact.kind}-${impact.cardId}`}
                ref={index === 0 ? firstChoiceRef : undefined}
                type="button"
                className={`overlap-chooser-choice ${impact.kind}`}
                data-overlap-choice-kind={impact.kind}
                data-overlap-choice-id={impact.cardId}
                onPointerEnter={(event) => {
                  if (event.pointerType !== "mouse") return;
                  onHoverImpact(impact);
                }}
                onPointerLeave={(event) => {
                  if (event.pointerType !== "mouse") return;
                  onHoverImpact(null);
                }}
                onFocus={(event) => {
                  if (!initialFocusPendingRef.current && event.currentTarget.matches(":focus-visible")) {
                    onHoverImpact(impact);
                  }
                }}
                onBlur={() => onHoverImpact(null)}
                onClick={() => {
                  onHoverImpact(null);
                  onClose(false);
                  onSelectImpact({ kind: impact.kind, id: impact.cardId });
                }}
              >
                <span className={`overlap-chooser-choice-icon ${impact.kind}`}>
                  <ImpactTypeIcon kind={impact.kind} size={26} />
                </span>
                <span className="overlap-chooser-choice-copy">
                  <span className="overlap-chooser-choice-heading">
                    <strong>{typeLabel(impact.kind, details)}{impact.kind === "planned-closure" && details?.serviceEffect ? (
                      <span className="overlap-chooser-choice-effect"><span aria-hidden="true">{" ·\u00a0"}</span>{details.serviceEffect === "limited-service" ? "Limited Service" : details.serviceEffect === "suspension" ? "Closure" : "Delay"}</span>
                    ) : null}</strong>
                    {details?.lineId ? (
                      // The location line names the line, so the badge is a scanning aid only.
                      <TransitLineBadge lineId={details.lineId} lineNumber={details.lineNumber || undefined} size={22} className="overlap-chooser-choice-line-badge" decorative />
                    ) : null}
                  </span>
                  {/* Rows follow the sidebar cards: stations, direction, then dates. The line comes last
                      because the heading's badge already names it and every row on one line repeats it. */}
                  <span className="overlap-chooser-choice-location"><IncidentStationSpan location={details?.location || label} direction={directionLabel} />{directionLabel ? <span className="overlap-chooser-choice-direction"> {directionLabel}</span> : null}</span>
                  {impact.kind === "planned-closure" && dateLabel ? (
                    <>
                      <span className="sr-only">, </span>
                      <span className="overlap-chooser-choice-date">{dateLabel}{details?.closureTimeLabel ? <><span className="sr-only">, </span><span className="overlap-chooser-choice-time">{details.closureTimeLabel}</span></> : null}</span>
                    </>
                  ) : null}
                  {lineLabel ? (
                    <>
                      <span className="sr-only">, </span>
                      <span className="overlap-chooser-choice-line">{lineLabel}</span>
                    </>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
