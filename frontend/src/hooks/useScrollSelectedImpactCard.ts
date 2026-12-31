"use client";

import { useEffect } from "react";
import type { ImpactKind, ImpactSelection } from "../app/linewatch-data";
import { MOBILE_VIEWPORT_QUERY } from "./useMobilePerformanceMode";
import { whenMapSelectionIntroStarts } from "../app/selection-intro-sync";
import { MAP_SELECTION_INTRO_MS } from "../components/map-overlays/selection-intro";

// Shared across panels: the badge that swaps between a planned advisory and its
// current impact moves the selection to another panel, and the outgoing and
// incoming panels can both be mounted during the view transition. Every panel
// reuses the decision made for the same selection object, and the glow's start:
// a selection glows once, when it is made. A panel mounted again with it (Back
// from a view it opened, such as My Commutes from "Affects Work Commute") picks
// up a glow still running and never starts a finished one again.
type SelectionGlow = { skip: boolean; startTime: number | null };
let pendingSkipGlow: NonNullable<ImpactSelection> | null = null;
const selectionGlows = new WeakMap<NonNullable<ImpactSelection>, SelectionGlow>();

function glowFor(selection: NonNullable<ImpactSelection>): SelectionGlow {
  const skipRequested = pendingSkipGlow?.kind === selection.kind && pendingSkipGlow.id === selection.id;
  let glow = selectionGlows.get(selection);
  if (!glow || skipRequested) {
    pendingSkipGlow = null;
    glow = { skip: skipRequested, startTime: glow?.startTime ?? null };
    selectionGlows.set(selection, glow);
  }
  return glow;
}

function timelineNow(): number {
  const now = document.timeline?.currentTime;
  return typeof now === "number" ? now : performance.now();
}

/** Call before selecting from an in-card badge: the card swaps in place, so it should not glow. */
export function skipNextImpactCardGlow(selection: NonNullable<ImpactSelection>) {
  pendingSkipGlow = selection;
}

/** The scrolling list a card is in: a line's panel of lists, or the one list. */
export function impactCardList(card: Element | null | undefined): HTMLElement | null {
  return card?.closest<HTMLElement>(".line-impact-panel-stack")
    ?? card?.closest<HTMLElement>(".alert-stack, .closure-stack")
    ?? null;
}

export function findImpactCard(impactId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-impact-card-id="${CSS.escape(impactId)}"]`);
}

const heldScroll = new WeakSet<NonNullable<ImpactSelection>>();

/** For a selection Back restores along with its list's scroll position: the list stays where it was left. */
export function holdImpactListScroll(selection: NonNullable<ImpactSelection>) {
  heldScroll.add(selection);
}

export function useScrollSelectedImpactCard(
  selection: ImpactSelection,
  kind: ImpactKind,
) {
  useEffect(() => {
    if (!selection) return;
    const isMatch = selection.kind === kind ||
      (kind === "suspension" && selection.kind === "planned-closure");
    if (!isMatch) return;
    const glow = glowFor(selection);

    let highlightTimeout: number | undefined;
    let cancelIntroWait: (() => void) | undefined;

    const selectedCard = () => document.querySelector<HTMLElement>(
      `[data-impact-card-id="${CSS.escape(selection.id)}"]`,
    );

    // The glow pulses with the map's flash when the map flashes this
    // selection: its animation takes the flash's start time, so both run on
    // one clock however late this runs. Its start is kept with the selection,
    // so a card mounted again joins the same glow or, once it has ended, stays
    // still: the selected card's blue already marks it.
    const highlightCard = (flashStartTime: number | null) => {
      const card = selectedCard();
      if (!card) return;

      const now = timelineNow();
      if (glow.startTime === null) {
        glow.startTime = flashStartTime !== null && now - flashStartTime < MAP_SELECTION_INTRO_MS
          ? flashStartTime
          : now;
      }
      // Negative while the flash is still to come.
      const elapsedMs = now - glow.startTime;
      if (elapsedMs >= MAP_SELECTION_INTRO_MS) return;

      card.classList.remove("highlight-active-card");
      void card.offsetWidth;
      card.classList.add("highlight-active-card");
      // Even when the flash starts this instant: left alone, the glow would start a few frames late.
      if (typeof card.getAnimations === "function") {
        const animation = card.getAnimations({ subtree: true }).find((candidate) => (
          (candidate as CSSAnimation).animationName === "selection-card-glow"
        ));
        if (animation) animation.startTime = glow.startTime;
      }
      highlightTimeout = window.setTimeout(() => {
        card.classList.remove("highlight-active-card");
      }, MAP_SELECTION_INTRO_MS + 100 - elapsedMs);
    };

    const scrollToCard = () => {
      if (heldScroll.has(selection)) return;
      const card = selectedCard();
      if (!card) return;

      const isMobile = window.matchMedia(MOBILE_VIEWPORT_QUERY).matches ||
        Boolean(card.closest(".mobile-view-content-wrapper"));
      const list = impactCardList(card);
      if (!list) return;

      const cardRect = card.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      const scrollMarginTop = Number.parseFloat(window.getComputedStyle(card).scrollMarginTop) || 0;
      const alignmentOffset = isMobile
        ? scrollMarginTop
        : Math.max(0, (list.clientHeight - cardRect.height) / 2);
      const targetTop = list.scrollTop + cardRect.top - listRect.top - alignmentOffset;

      list.scrollTo({
        top: Math.max(0, targetTop),
        behavior: "smooth",
      });
    };

    const glowEnded = glow.startTime !== null && timelineNow() - glow.startTime >= MAP_SELECTION_INTRO_MS;
    if (!glow.skip && !glowEnded) {
      cancelIntroWait = whenMapSelectionIntroStarts(selection, highlightCard);
    }

    const wrapper = document.querySelector<HTMLElement>(
      ".desktop-view-content-wrapper, .mobile-view-content-wrapper",
    );
    const wrapperAnimationNames = new Set(
      wrapper
        ? window.getComputedStyle(wrapper).animationName
          .split(",")
          .map((name) => name.trim())
          .filter((name) => name !== "none")
        : [],
    );
    let scrollTimeout: number | undefined;
    let hasScrolled = false;

    const handleWrapperAnimationEnd = (event: AnimationEvent) => {
      if (event.target !== wrapper || !wrapperAnimationNames.has(event.animationName) || hasScrolled) return;
      hasScrolled = true;
      if (scrollTimeout !== undefined) window.clearTimeout(scrollTimeout);
      wrapper?.removeEventListener("animationend", handleWrapperAnimationEnd);
      scrollToCard();
    };

    if (wrapper && wrapperAnimationNames.size > 0) {
      wrapper.addEventListener("animationend", handleWrapperAnimationEnd);
      scrollTimeout = window.setTimeout(() => {
        if (hasScrolled) return;
        hasScrolled = true;
        wrapper.removeEventListener("animationend", handleWrapperAnimationEnd);
        scrollToCard();
      }, 320);
    } else {
      scrollTimeout = window.setTimeout(scrollToCard, 0);
    }

    return () => {
      if (scrollTimeout !== undefined) window.clearTimeout(scrollTimeout);
      if (highlightTimeout !== undefined) window.clearTimeout(highlightTimeout);
      cancelIntroWait?.();
      wrapper?.removeEventListener("animationend", handleWrapperAnimationEnd);
      const card = selectedCard();
      if (card) {
        card.classList.remove("highlight-active-card");
      }
    };
  }, [kind, selection]);
}
