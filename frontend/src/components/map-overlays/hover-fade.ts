/**
 * Alert hover fades on both maps (map-renderer-parity.md rule 8): a hover
 * outline, its raised copy, and a chooser or badge group outline fade in and
 * out, so a hover moving between alerts crossfades instead of jumping.
 *
 * The fade writes the element's inline `opacity` on each frame instead of
 * running a CSS transition, animation or WAAPI animation. Chromium gives an
 * SVG element with a running opacity animation its own GPU layer, sized in
 * the map's SVG units (17038 x 9033 on GO/UP), which overflowed tile memory
 * and flickered the page (rule 5). A written opacity repaints in place, and
 * the element leaves rendering once it has faded out.
 */
export const MAP_HOVER_FADE_MS = 160;

/** Ease-out: the change answers the pointer at once and settles softly. */
export function mapHoverFadeEase(progress: number) {
  return 1 - (1 - progress) ** 3;
}

/**
 * No fade under Reduce Animations or the system setting, or while the camera
 * moves or changes scale: hover foregrounds hide then (base-map.css), and a
 * chooser row passing under the cursor during a zoom must not repaint.
 */
const NO_FADE = '.motion-paused, :is([data-map-gesture-active="true"], [data-map-zoom-active="true"], [data-map-camera-moving="true"])';

type FadeElement = HTMLElement | SVGElement;
type Fade = { from: number; to: number; start: number; duration: number; onHidden?: () => void };

const opacities = new WeakMap<FadeElement, number>();
const fades = new Map<FadeElement, Fade>();
let frame: number | null = null;

function write(element: FadeElement, value: number) {
  opacities.set(element, value);
  // Full opacity leaves no inline value, so a shown element has no effect node.
  element.style.opacity = value >= 1 ? "" : String(Math.round(value * 1000) / 1000);
}

function finish(element: FadeElement, fade: Fade) {
  fades.delete(element);
  write(element, fade.to);
  delete element.dataset.mapHoverFading;
  if (fade.to === 0) {
    // Hidden by `display: none` now; no inline value is left behind.
    element.style.opacity = "";
    fade.onHidden?.();
  }
}

function step() {
  frame = null;
  const time = performance.now();
  for (const [element, fade] of fades) {
    const progress = fade.duration > 0 ? Math.min(1, Math.max(0, (time - fade.start) / fade.duration)) : 1;
    if (progress >= 1) {
      finish(element, fade);
    } else {
      write(element, fade.from + (fade.to - fade.from) * mapHoverFadeEase(progress));
    }
  }
  if (fades.size > 0) frame = requestAnimationFrame(step);
}

function fadesAllowed(element: FadeElement) {
  // A hidden page draws no frames, so a fade would hold its element shown.
  if (typeof requestAnimationFrame !== "function") return false;
  if (typeof document !== "undefined" && document.hidden) return false;
  if (element.closest(NO_FADE)) return false;
  return !(typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export type MapHoverFadeOptions = {
  /**
   * Reapplying hover to nodes that have just mounted (a remount after the
   * alert's drawing changed): a fade already running keeps running, anything
   * else takes its state at once, so a redraw never fades.
   */
  restore?: boolean;
  /** Called once the element has faded out, unless it is shown again first. */
  onHidden?: () => void;
};

/**
 * Fades `element` in (`shown`) or out. While it fades it carries
 * `data-map-hover-fading` ("in" or "out"), which keeps a fading-out hover
 * foreground displayed (map-selection.css). Hiding an element that is not
 * shown does nothing, so it never flashes.
 */
export function fadeMapHoverElement(element: FadeElement, shown: boolean, options: MapHoverFadeOptions = {}) {
  const to = shown ? 1 : 0;
  const running = fades.get(element);
  if (running?.to === to) {
    if (options.onHidden) running.onHidden = options.onHidden;
    return;
  }
  const from = opacities.get(element) ?? 0;
  if (!running && from === to) {
    if (to === 0) options.onHidden?.();
    return;
  }
  if ((options.restore && !running) || from === to || !fadesAllowed(element)) {
    finish(element, { from, to, start: 0, duration: 0, onHidden: options.onHidden });
    return;
  }
  // A reversed fade covers only the distance it has left, at the same pace.
  const fade = { from, to, start: performance.now(), duration: MAP_HOVER_FADE_MS * Math.abs(to - from), onHidden: options.onHidden };
  fades.set(element, fade);
  element.dataset.mapHoverFading = shown ? "in" : "out";
  write(element, from);
  if (frame === null) frame = requestAnimationFrame(step);
}

/** Ends any fade on `element` and forgets its state (it is being removed). */
export function cancelMapHoverFade(element: FadeElement) {
  fades.delete(element);
  opacities.delete(element);
  delete element.dataset.mapHoverFading;
  element.style.opacity = "";
}

/** True while `element` is shown or fading in. */
export function mapHoverFadeShown(element: FadeElement) {
  return (fades.get(element)?.to ?? opacities.get(element) ?? 0) === 1;
}
