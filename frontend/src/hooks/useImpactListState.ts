"use client";

import { useEffect, useState } from "react";

/** What an impact list is filtered to and sorted by, by "<panel>:<field>". */
export type ImpactListState = ReadonlyMap<string, unknown>;

const shown = new Map<string, unknown>();
let returning: ImpactListState | null = null;

/** The filters of the lists on screen, to hand back to restoreImpactListState. */
export function captureImpactListState(): ImpactListState {
  return new Map(shown);
}

/** Lists that mount before this is called again with null open on these filters. */
export function restoreImpactListState(state: ImpactListState | null) {
  returning = state;
}

/**
 * useState for a list's filter or sort. A list opens on its own defaults, except when Back returns
 * to it from a station opened from one of its cards.
 */
export function useImpactListState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => (returning?.has(key) ? returning.get(key) as T : initial));
  useEffect(() => {
    shown.set(key, value);
    return () => { shown.delete(key); };
  }, [key, value]);
  return [value, setValue] as const;
}
