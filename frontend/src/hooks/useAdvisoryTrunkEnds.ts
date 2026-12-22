"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

/** The advisory headings a line's spine branches to ("Upcoming", "Other Advisories"). */
export const TRUNK_END_ATTRIBUTE = "data-trunk-end";
/** The line badge a spine starts under. */
export const SPINE_START_ATTRIBUTE = "data-spine-start";
/** A line's incident cards; with no advisory heading, the spine runs to their bottom. */
export const SPINE_END_ATTRIBUTE = "data-spine-end";
/** The `<svg>` (with one `<path>`) a group's spine is drawn into; see AdvisorySpine. */
export const SPINE_ATTRIBUTE = "data-advisory-spine";

const SPINE_BADGE_GAP = 5;
const SPINE_HEADING_GAP = 5;
const SPINE_RADIUS = 6;
/** Shorter than this, a bare trunk reads as a stray tick under the badge. */
const SPINE_MIN_TRUNK = 12;

const round = (value: number) => Math.round(value * 2) / 2;

/**
 * The spine as one path, so its translucent stroke never double-paints where
 * pieces meet: a trunk from under the badge that curves into the last heading,
 * and a curved branch into each heading above it. A line with incident cards
 * but no heading gets a straight trunk to `trunkEnd`, the cards' bottom, so
 * every affected line's cards read as that line's. Coordinates are relative to
 * the group.
 */
export function advisorySpinePath(
  start: { x: number; y: number },
  headings: { y: number; x: number }[],
  trunkEnd?: number,
): string {
  const { x, y } = start;
  if (!headings.length) {
    return trunkEnd !== undefined && trunkEnd - y >= SPINE_MIN_TRUNK ? `M ${x} ${y} V ${trunkEnd}` : "";
  }
  const segment = (heading: { x: number; y: number }, from: number) => {
    const radius = Math.max(0, Math.min(SPINE_RADIUS, heading.y - from, heading.x - x));
    return `M ${x} ${from} V ${heading.y - radius} A ${radius} ${radius} 0 0 0 ${x + radius} ${heading.y} H ${heading.x}`;
  };
  const last = headings[headings.length - 1];
  return [
    segment(last, y),
    ...headings.slice(0, -1).map((heading) => segment(heading, Math.max(y, heading.y - SPINE_RADIUS))),
  ].join(" ");
}

/**
 * Draws each line's spine: for every `groupSelector` match under the container,
 * measures its badge, advisory headings, and incident cards and writes the path
 * into the group's AdvisorySpine. Cards between headings vary in height and the copy column's
 * offset changes with breakpoints, so the spine is measured, not set in CSS.
 */
export function useAdvisoryTrunkEnds(
  containerRef: RefObject<HTMLElement | null>,
  groupSelector: string,
  layoutKey?: string,
) {
  const observeRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const update = () => {
      const groups = Array.from(container.querySelectorAll<HTMLElement>(groupSelector));
      // Measure every group in one pass before mutating any SVG path to avoid interleaved reflows.
      const writes: Array<{ path: SVGPathElement; d: string }> = [];
      for (const group of groups) {
        const path = group.querySelector<SVGPathElement>(`:scope > svg[${SPINE_ATTRIBUTE}] > path`);
        if (!path) continue;
        const badge = group.querySelector<HTMLElement>(`[${SPINE_START_ATTRIBUTE}]`);
        const ends = Array.from(group.querySelectorAll<HTMLElement>(`[${TRUNK_END_ATTRIBUTE}]`));
        const cards = group.querySelector<HTMLElement>(`[${SPINE_END_ATTRIBUTE}]`);
        if (!badge || (!ends.length && !cards)) {
          writes.push({ path, d: "" });
          continue;
        }
        const groupBox = group.getBoundingClientRect();
        const badgeBox = badge.getBoundingClientRect();
        const start = {
          x: round(badgeBox.left + badgeBox.width / 2 - groupBox.left),
          y: round(badgeBox.bottom - groupBox.top + SPINE_BADGE_GAP),
        };
        const headings = ends.map((end) => {
          const box = end.getBoundingClientRect();
          return { x: round(box.left - groupBox.left - SPINE_HEADING_GAP), y: round(box.top + box.height / 2 - groupBox.top) };
        });
        const trunkEnd = cards ? round(cards.getBoundingClientRect().bottom - groupBox.top) : undefined;
        writes.push({ path, d: advisorySpinePath(start, headings, trunkEnd) });
      }
      for (const { path, d } of writes) {
        const current = path.getAttribute("d") ?? "";
        if (current === d) continue;
        if (d) path.setAttribute("d", d);
        else path.removeAttribute("d");
      }
    };
    const resize = new ResizeObserver(update);
    const observe = () => {
      resize.disconnect();
      resize.observe(container);
      container.querySelectorAll<HTMLElement>(groupSelector).forEach((group) => resize.observe(group));
      update();
    };
    observeRef.current = observe;
    const mutations = new MutationObserver(observe);
    mutations.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-has-spine"],
    });
    observe();
    return () => {
      observeRef.current = null;
      resize.disconnect();
      mutations.disconnect();
    };
  }, [containerRef, groupSelector]);

  // Re-measure synchronously inside React's commit (including flushSync network swaps)
  // before the browser paints, without tearing down observers.
  useLayoutEffect(() => {
    if (layoutKey !== undefined) {
      observeRef.current?.();
    }
  }, [layoutKey]);
}
