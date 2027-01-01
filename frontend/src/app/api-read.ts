/**
 * The longest one API read may take, headers and body together. A reply that stalls (a dropped
 * mobile socket, a hung proxy) otherwise never ends, and a poll that waits for it never reads again.
 * Generous on purpose: on a slow link the first reads queue behind the map files, and a limit
 * they cannot meet would turn slow into never.
 */
export const API_READ_TIMEOUT_MS = 45_000;

/**
 * Runs `read` with a signal that aborts after `timeoutMs`, or when `signal` does, and settles then
 * even if `read` ignores it. A timeout rejects with a "TimeoutError", so it is never mistaken for a
 * caller's own abort. (`AbortSignal.any` would do half of this, but Safari has it only since 17.4.)
 */
export function boundedRead<T>(
  read: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
  timeoutMs = API_READ_TIMEOUT_MS,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const controller = new AbortController();
    const stop = (reason: unknown) => {
      cleanUp();
      reject(reason);
      controller.abort(reason);
    };
    const onAbort = () => stop(signal?.reason);
    const timer = setTimeout(
      () => stop(new DOMException("The read took too long.", "TimeoutError")),
      timeoutMs,
    );
    const cleanUp = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort);
    read(controller.signal).then(
      (value) => { cleanUp(); resolve(value); },
      (error) => { cleanUp(); reject(error); },
    );
  });
}

export function isTimeoutError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: string }).name === "TimeoutError";
}
