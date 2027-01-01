type RestDocument = Pick<Document, "activeElement" | "querySelector" | "querySelectorAll">;

const TEXT_ENTRY = "textarea, select, [contenteditable=''], [contenteditable='true'], input:not([type='checkbox']):not([type='radio']):not([type='button']):not([type='range'])";

function shown(element: Element) {
  return (element as HTMLElement).checkVisibility?.({ visibilityProperty: true }) !== false;
}

/**
 * Nothing a reload would take away: the dashboard shows its opening view (the shell says so in
 * `data-at-rest`), and no dialog is open, no field in use and no text entered.
 */
export function isAppAtRest(page: RestDocument = document) {
  if (page.querySelector(".linewatch-shell:not([data-at-rest='true'])")) return false;
  if (page.activeElement?.matches(TEXT_ENTRY)) return false;
  if ([...page.querySelectorAll("[role='dialog'], [aria-modal='true'], dialog[open]")].some(shown)) return false;
  return ![...page.querySelectorAll<HTMLInputElement>("input, textarea")]
    .some((field) => field.matches(TEXT_ENTRY) && field.value !== "" && shown(field));
}
