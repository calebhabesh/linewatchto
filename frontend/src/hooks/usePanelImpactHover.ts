"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import {
  currentMapImpactHover,
  endPanelImpactHover,
  setPanelImpactHover,
  subscribeMapImpactHover,
  type PanelImpactHover,
} from "../components/map-overlays/panel-impact-hover";

/** The card attribute naming the alert it selects, and the mark a map hover of that alert sets. */
const CARD_IMPACT_ATTRIBUTE = "data-panel-impact";
const MAP_HOVERED_ATTRIBUTE = "data-map-hovered";

const cardImpactKey = (impact: PanelImpactHover) => `${impact.kind}:${impact.id}`;

/*
 * Cards light while a map hovers their alert. The marks are written straight to
 * the DOM, as the maps write their own hover, so a hover renders nothing; every
 * panel using this hook shares one subscription.
 */
let markedCards: Element[] = [];
let panelsMounted = 0;
let unsubscribeMapHover: (() => void) | null = null;

function markMapHoveredCards(impact: PanelImpactHover | null) {
  const next = impact && typeof document !== "undefined"
    ? [...document.querySelectorAll(`[${CARD_IMPACT_ATTRIBUTE}="${CSS.escape(cardImpactKey(impact))}"]`)]
    : [];
  for (const card of markedCards) {
    if (!next.includes(card)) card.removeAttribute(MAP_HOVERED_ATTRIBUTE);
  }
  for (const card of next) card.setAttribute(MAP_HOVERED_ATTRIBUTE, "true");
  markedCards = next;
}

/**
 * Hover props for side panel rows that raise their alert on the map, as hovering
 * it there would: mouse hover and keyboard focus only (a touch press must not
 * leave the map raised). Pass the same `{ kind, id }` the row selects with. A row
 * that unmounts while hovered (data refresh, network switch) ends its hover.
 * The other way, a row lights (`data-map-hovered`) while a map hovers its alert,
 * by mouse, keyboard focus or a chooser row.
 */
export function usePanelImpactHover() {
  const hoveredRef = useRef<PanelImpactHover | null>(null);
  useEffect(() => () => {
    if (hoveredRef.current) endPanelImpactHover(hoveredRef.current);
  }, []);

  useEffect(() => {
    panelsMounted += 1;
    if (panelsMounted === 1) unsubscribeMapHover = subscribeMapImpactHover(markMapHoveredCards);
    return () => {
      panelsMounted -= 1;
      if (panelsMounted > 0) return;
      unsubscribeMapHover?.();
      unsubscribeMapHover = null;
      markMapHoveredCards(null);
    };
  }, []);
  // Cards mounted by this render (a data refresh, a line expanding) take the current mark.
  useLayoutEffect(() => {
    if (currentMapImpactHover()) markMapHoveredCards(currentMapImpactHover());
  });

  const hover = useCallback((impact: PanelImpactHover | null) => {
    if (impact) {
      hoveredRef.current = impact;
      setPanelImpactHover(impact);
    } else if (hoveredRef.current) {
      endPanelImpactHover(hoveredRef.current);
      hoveredRef.current = null;
    }
  }, []);

  return useCallback((impact: PanelImpactHover) => ({
    [CARD_IMPACT_ATTRIBUTE]: cardImpactKey(impact),
    onPointerEnter: (event: { pointerType: string }) => { if (event.pointerType === "mouse") hover(impact); },
    onPointerLeave: (event: { pointerType: string }) => { if (event.pointerType === "mouse") hover(null); },
    onFocus: (event: { currentTarget: Element }) => { if (event.currentTarget.matches(":focus-visible")) hover(impact); },
    onBlur: () => hover(null),
  }), [hover]);
}
