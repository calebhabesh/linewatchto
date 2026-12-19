import { jumpToPanelSection } from "./disclosure-motion";

const SECTION_HIGHLIGHT_CLASS = "station-impact-card-highlight-soft";
const SECTION_HIGHLIGHT_MS = 1650;
const activeHighlightCleanups = new WeakMap<HTMLElement, () => void>();

function jumpToSectionAndHighlightCards(
  section: HTMLElement,
  cards: HTMLElement[],
  reducedMotion?: boolean,
) {
  activeHighlightCleanups.get(section)?.();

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

/**
 * Scrolls the station panel body to its Station Impacts section and briefly
 * outlines every impact card once the scroll arrives, since the summary banner
 * stands for all of them.
 */
export function jumpToStationImpactsSection(origin: HTMLElement, reducedMotion?: boolean) {
  const scroller = origin.closest<HTMLElement>(".station-detail-scroll");
  const section = scroller?.querySelector<HTMLDetailsElement>('[data-station-section="station-impacts"]');
  if (!scroller || !section) return;

  const cards = [...section.querySelectorAll<HTMLElement>(".station-impact-card")];
  jumpToSectionAndHighlightCards(section, cards, reducedMotion);
}

/**
 * Scrolls the station panel body to its Notices section and plays the same
 * highlight pulse on the target notice card (or every notice card when opened
 * from a summary count).
 */
export function jumpToStationNoticesSection(
  section: HTMLElement,
  { noticeId, reducedMotion }: { noticeId?: string; reducedMotion?: boolean } = {},
) {
  const allCards = [...section.querySelectorAll<HTMLElement>(".station-notice-card")];
  const matched = noticeId
    ? allCards.filter((card) => card.dataset.stationNoticeId === noticeId)
    : [];
  const cards = matched.length > 0 ? matched : allCards;
  jumpToSectionAndHighlightCards(section, cards, reducedMotion);
}
