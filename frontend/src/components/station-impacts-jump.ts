import { jumpToPanelSection } from "./disclosure-motion";

const SECTION_HIGHLIGHT_CLASS = "station-impact-card-highlight-soft";
const SECTION_HIGHLIGHT_MS = 1650;
const activeHighlightCleanups = new WeakMap<HTMLElement, () => void>();

/**
 * Scrolls the station panel body to its Station Impacts section and briefly
 * outlines every impact card once the scroll arrives, since the summary banner
 * stands for all of them.
 */
export function jumpToStationImpactsSection(origin: HTMLElement, reducedMotion?: boolean) {
  const scroller = origin.closest<HTMLElement>(".station-detail-scroll");
  const section = scroller?.querySelector<HTMLDetailsElement>('[data-station-section="station-impacts"]');
  if (!scroller || !section) return;

  activeHighlightCleanups.get(section)?.();

  const cards = [...section.querySelectorAll<HTMLElement>(".station-impact-card")];
  for (const card of cards) {
    card.classList.remove(SECTION_HIGHLIGHT_CLASS);
  }

  let clearHighlightTimer: number | undefined;
  let cancelled = false;

  activeHighlightCleanups.set(section, () => {
    cancelled = true;
    if (clearHighlightTimer !== undefined) window.clearTimeout(clearHighlightTimer);
    for (const card of cards) {
      card.classList.remove(SECTION_HIGHLIGHT_CLASS);
    }
    activeHighlightCleanups.delete(section);
  });

  jumpToPanelSection(section, {
    reducedMotion,
    onArrive: () => {
      if (cancelled) return;
      for (const card of cards) {
        card.classList.add(SECTION_HIGHLIGHT_CLASS);
      }
      clearHighlightTimer = window.setTimeout(() => {
        activeHighlightCleanups.delete(section);
        for (const card of cards) {
          card.classList.remove(SECTION_HIGHLIGHT_CLASS);
        }
      }, SECTION_HIGHLIGHT_MS);
    },
  });
}
