/**
 * Repeats `load` every `intervalMs` while the page is visible. A hidden tab or a locked phone makes no
 * requests; coming back loads at once if a refresh came due meanwhile, so the rider never waits out
 * another interval on old times. So does the connection returning, or, while hidden, the next return
 * to the page: one load, not one each. The caller makes the first load itself. Returns the stop function.
 */
export function pollWhileVisible(load: () => void, intervalMs: number): () => void {
  let missed = false;
  let loadedAt = Date.now();
  const loadNow = () => {
    missed = false;
    loadedAt = Date.now();
    load();
  };
  const tick = () => {
    if (document.visibilityState === "hidden") missed = true;
    else loadNow();
  };
  let timer = window.setInterval(tick, intervalMs);
  const loadAndRestart = () => {
    window.clearInterval(timer);
    timer = window.setInterval(tick, intervalMs);
    loadNow();
  };
  const onVisibility = () => {
    if (document.visibilityState === "hidden") return;
    // A suspended phone runs no ticks, so the clock also says when a refresh came due.
    if (missed || Date.now() - loadedAt >= intervalMs) loadAndRestart();
  };
  const onOnline = () => {
    if (document.visibilityState === "hidden") missed = true;
    else loadAndRestart();
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", onOnline);
  };
}
