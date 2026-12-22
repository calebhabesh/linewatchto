"use client";

import { useEffect, useState } from "react";

let clientHydrated = false;

/** Marks the client runtime as hydrated so subsequent mounts read the live clock immediately. */
export function markClientHydrated(): void {
  clientHydrated = true;
}

/**
 * Wall-clock timestamp that stays 0 during SSR and initial hydration to avoid
 * mismatches, then initializes immediately on later client mounts so views
 * never flash an empty first frame before their effect runs.
 */
export function useClientNow(intervalMs = 30_000): number {
  const [now, setNow] = useState<number>(() => (clientHydrated ? Date.now() : 0));

  useEffect(() => {
    clientHydrated = true;
    // Only triggers a re-render when this mount started at 0 (SSR hydration).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNow((current) => (current === 0 ? Date.now() : current));
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);

  return now;
}
