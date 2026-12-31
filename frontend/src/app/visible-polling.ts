/**
 * Repeats `load` every `intervalMs` while the page is visible. A hidden tab or a locked phone makes no
 * requests; coming back loads at once if a refresh came due meanwhile, so the rider never waits out
 * another interval on old times. The caller makes the first load itself. Returns the stop function.
 */
export function pollWhileVisible(load: () => void, intervalMs: number): () => void {
  let missed = false;
  const tick = () => {
    if (document.visibilityState === "hidden") {
      missed = true;
      return;
    }
    load();
  };
  let timer = window.setInterval(tick, intervalMs);
  const onVisibility = () => {
    if (document.visibilityState === "hidden" || !missed) return;
    missed = false;
    window.clearInterval(timer);
    timer = window.setInterval(tick, intervalMs);
    load();
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
