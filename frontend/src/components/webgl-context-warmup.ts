/**
 * The first WebGL2 context a page creates costs about 250 ms on the thread
 * that creates it, most of it the first synchronous GPU round trip (the first
 * `getExtension`); later contexts on the page cost a few milliseconds, even
 * after the first is lost (measured December 2026, Chrome on Linux). MapLibre
 * creates its context in the Map View's constructor, so a first open paid it
 * on the press. A 1×1 context made and lost in a worker pays it off the main
 * thread instead.
 *
 * The worker comes from a Blob URL: it makes no network request, and does
 * nothing where workers, OffscreenCanvas or WebGL2 are missing.
 */

const WORKER_SOURCE = `onmessage = () => {
  let warmed = false;
  try {
    const gl = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(1, 1).getContext("webgl2") : null;
    if (gl) {
      gl.getExtension("EXT_texture_filter_anisotropic");
      const lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
      warmed = true;
    }
  } catch (error) {}
  postMessage(warmed);
};`;

/** A worker that has not answered by then is let go: the warm-up is only a head start. */
const WARMUP_GIVE_UP_MS = 4000;

let warmup: Promise<boolean> | null = null;

/** Whether this page can warm a WebGL2 context in a worker. */
export function canWarmWebGL2InWorker(): boolean {
  return typeof window !== "undefined"
    && typeof Worker === "function"
    && typeof OffscreenCanvas === "function"
    && typeof Blob === "function"
    && typeof URL.createObjectURL === "function"
    && Boolean(window.WebGL2RenderingContext);
}

/**
 * Once per page: creates and loses a WebGL2 context in a short-lived worker.
 * Resolves to whether a context was made (false where unsupported).
 */
export function warmWebGL2Context(): Promise<boolean> {
  if (warmup) return warmup;
  if (!canWarmWebGL2InWorker()) return Promise.resolve(false);
  warmup = new Promise<boolean>((resolve) => {
    let url: string | null = null;
    let worker: Worker | null = null;
    let timer: number | null = null;
    const finish = (warmed: boolean) => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      worker?.terminate();
      worker = null;
      if (url) URL.revokeObjectURL(url);
      url = null;
      resolve(warmed);
    };
    try {
      url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
      worker = new Worker(url);
    } catch {
      finish(false);
      return;
    }
    worker.onmessage = (event: MessageEvent<unknown>) => finish(event.data === true);
    worker.onerror = () => finish(false);
    timer = window.setTimeout(() => finish(false), WARMUP_GIVE_UP_MS);
    worker.postMessage(null);
  });
  return warmup;
}
