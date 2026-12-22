export interface MapFadeController {
  fade: (opacity: 0 | 1, duration: number, signal: AbortSignal) => Promise<void>;
  reset: () => void;
}

const owners = new WeakMap<HTMLElement, object>();

/** Prepare a replacement while the current map is usable, then animate opacity only. */
export function startMapSurfaceTransition(
  surface: HTMLElement,
  options: {
    prepare: (signal: AbortSignal) => Promise<unknown>;
    update: () => void;
    reducedMotion?: boolean;
    waitForReady?: boolean;
    fade?: MapFadeController;
    /** Elements outside the map surface (e.g. sidebar body) that crossfade in lockstep with the map. */
    companions?: () => HTMLElement[];
  },
) {
  const owner = {};
  owners.set(surface, owner);
  const controller = new AbortController();
  const { signal } = controller;
  let cancelled = false;
  const animation: { current: Animation | null } = { current: null };
  let companionAnimations: Animation[] = [];
  let releaseReady: (() => void) | null = null;
  const timeout = setTimeout(() => controller.abort(new Error('Map switching timed out. Please retry.')), 12000);

  const clearCompanions = () => {
    for (const companion of companionAnimations) companion.cancel();
    companionAnimations = [];
  };

  const animateCompanions = (opacity: 0 | 1, duration: number, paused = false) => {
    if (options.reducedMotion || !options.companions) return;
    const elements = options.companions();
    const startingOpacities = elements.map((element) => {
      if (opacity === 1) return 0;
      const computed = typeof window !== 'undefined' ? Number(window.getComputedStyle(element).opacity) : 1;
      return Number.isFinite(computed) ? computed : 1;
    });
    clearCompanions();
    for (let index = 0; index < elements.length; index++) {
      const element = elements[index];
      if (typeof element.animate !== 'function') continue;
      const companion = element.animate(
        [{ opacity: startingOpacities[index] }, { opacity }],
        { duration, easing: 'ease-out', fill: 'both' },
      );
      if (paused) companion.pause();
      companionAnimations.push(companion);
    }
  };

  const abortable = <T>(work: Promise<T>) => new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });

  const fade = async (opacity: 0 | 1, duration: number) => {
    if (options.reducedMotion) return;
    if (options.fade) {
      await abortable(options.fade.fade(opacity, duration, signal));
    } else {
      const previous = animation.current;
      const artwork = surface.querySelector<HTMLElement>(
        '.network-diagram-layer:not([data-preparing]) .map-stage',
      );
      if (!artwork) return;
      animation.current = artwork.animate([{ opacity: 1 - opacity }, { opacity }], {
        duration, easing: 'ease-out', fill: 'both',
      });
      previous?.cancel();
      await abortable(Promise.race([
        animation.current.finished,
        new Promise<void>(resolve => setTimeout(resolve, duration + 50)),
      ]));
    }
  };

  const finished = (async () => {
    try {
      surface.dataset.mapSurfaceTransition = 'loading';
      await abortable(options.prepare(signal));
      surface.dataset.mapSurfaceTransition = 'leaving';
      animateCompanions(0, 100);
      await fade(0, 100);
      if (signal.aborted) throw signal.reason;
      const ready = options.waitForReady ? new Promise<void>(resolve => { releaseReady = resolve; }) : Promise.resolve();
      options.update();
      // Hold freshly swapped/mounted companion nodes at opacity 0 until the incoming fade begins.
      animateCompanions(1, 150, true);
      await abortable(ready);
      releaseReady = null;
      surface.dataset.mapSurfaceTransition = 'entering';
      for (const companion of companionAnimations) companion.play();
      await fade(1, 150);
    } catch (error) {
      if (!cancelled) throw error;
    } finally {
      clearTimeout(timeout);
      releaseReady = null;
      animation.current?.cancel();
      clearCompanions();
      if (owners.get(surface) === owner) {
        options.fade?.reset();
        delete surface.dataset.mapSurfaceTransition;
        owners.delete(surface);
      }
    }
  })();

  return {
    finished,
    mapReady: () => releaseReady?.(),
    cancel: () => {
      cancelled = true;
      controller.abort();
      animation.current?.cancel();
      clearCompanions();
      if (owners.get(surface) === owner) options.fade?.reset();
    },
  };
}
