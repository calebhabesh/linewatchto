import { useEffect, useRef, useState, type RefObject } from "react";
import type { ImpactSelection } from "../../app/linewatch-data.ts";

/** How long a new selection flashes before it settles into breathing. */
export const MAP_SELECTION_INTRO_MS = 2000;

/**
 * What the selection intro belongs to. A new key replays the intro; the same
 * key (a dashboard refresh, a re-render) keeps the selection breathing.
 */
export function mapSelectionIntroKey({
  selection,
  linkedSelectionIntroKey,
  selectedStationId,
  commutePreviewKey,
  generation,
}: {
  selection: ImpactSelection;
  /** Shared by alerts that are one disruption, so moving between them does not replay. */
  linkedSelectionIntroKey?: string | null;
  selectedStationId?: string | null;
  commutePreviewKey?: string | null;
  /** Bumped when the rider asks to see the same selection again. */
  generation: number;
}): string | null {
  if (selection) return linkedSelectionIntroKey ?? `${selection.kind}:${selection.id}:${generation}`;
  if (selectedStationId) return `station:${selectedStationId}:${generation}`;
  if (commutePreviewKey) return `commute:${commutePreviewKey}:${generation}`;
  return null;
}

/** The line alert flash's intro: it settles with the camera (settled-selection.ts). */
export const LINE_ALERT_INTRO_SCOPE = ".asset-alert-path.map-selection-attention";
/** Every other selection overlay's intro (station alert rings). */
export const OTHER_SELECTION_INTRO_SCOPE = ".map-selection-attention:not(.asset-alert-path):not([data-station-selection-foreground])";
/** The selected station's ring: it settles with the line alert emphasis (settled-selection.ts). */
export const STATION_RING_INTRO_SCOPE = "[data-station-selection-foreground].map-selection-attention";

/** Longest an intro may take before breathing starts anyway (a long gesture holds it). */
const MAP_SELECTION_INTRO_LIMIT_MS = 15_000;

/**
 * Both maps' selection intro: the flash plays when `key` changes, then the
 * selection breathes. The intro ends when its CSS animation finishes, so a
 * pan or zoom, which pauses selection animations, delays it rather than
 * cutting it short. With nothing animating (reduced motion, mobile
 * performance mode) it ends after `MAP_SELECTION_INTRO_MS`. Returns whether
 * the intro has finished; `onComplete` runs once when it does.
 *
 * A map that mounts with a selection `introduced` elsewhere (the Map View, before
 * a switch) plays no intro for it: it breathes from the start. A key that
 * arrives `resumed` (the rider stepped Back to it, so its intro already
 * played) breathes from the frame it is drawn, and keeps breathing after.
 */
export function useMapSelectionIntro(
  key: string | null,
  rootRef?: RefObject<Element | null>,
  onComplete?: () => void,
  /** The selection overlays this intro belongs to; a map can run one per kind. */
  scope = ".map-selection-attention",
  /** When the intro starts (document timeline ms), or null when nothing animates. */
  onStart?: (startTime: number | null) => void,
  introduced = false,
  resumed = false,
): boolean {
  const [completedKey, setCompletedKey] = useState(introduced ? key : null);
  // In render, so the overlay mounts already breathing (no frame of the intro).
  if (resumed && key && completedKey !== key) setCompletedKey(key);
  // Closed: choosing the same station again is a new selection, under the same key.
  if (!key && completedKey !== null) setCompletedKey(null);
  const introducedKeyRef = useRef(introduced ? key : null);
  const onCompleteRef = useRef(onComplete);
  const onStartRef = useRef(onStart);
  useEffect(() => {
    onCompleteRef.current = onComplete;
    onStartRef.current = onStart;
  }, [onComplete, onStart]);
  useEffect(() => {
    if (resumed && key) introducedKeyRef.current = key;
    // Moving on forgets it, so selecting it again plays its intro.
    if (introducedKeyRef.current !== key) introducedKeyRef.current = null;
    if (!key || introducedKeyRef.current === key) return;
    let done = false;
    const complete = () => {
      if (done) return;
      done = true;
      setCompletedKey(key);
      onCompleteRef.current?.();
    };
    let timer = window.setTimeout(complete, MAP_SELECTION_INTRO_MS);
    // The selection's overlays mount in the same commit; read their intros a frame later.
    const frame = window.requestAnimationFrame(() => {
      const root = rootRef?.current;
      if (!root || typeof root.getAnimations !== "function") {
        onStartRef.current?.(null);
        return;
      }
      const intros = [...root.querySelectorAll(scope)]
        .flatMap((element) => element.getAnimations())
        .filter((animation) => (
          typeof CSSAnimation !== "undefined"
          && animation instanceof CSSAnimation
          && animation.animationName.endsWith("-intro")
        ));
      if (intros.length === 0) {
        onStartRef.current?.(null);
        return;
      }
      // Start times resolve once the animations are running.
      void Promise.all(intros.map((animation) => animation.ready)).then(() => {
        if (done) return;
        const starts = intros
          // The flash begins after its delay (it follows the raise over a commute's route).
          .map((animation) => (typeof animation.startTime === "number"
            ? animation.startTime + Number(animation.effect?.getTiming().delay ?? 0)
            : null))
          .filter((time): time is number => time !== null);
        onStartRef.current?.(starts.length > 0 ? Math.min(...starts) : null);
      }, () => undefined);
      window.clearTimeout(timer);
      timer = window.setTimeout(complete, MAP_SELECTION_INTRO_LIMIT_MS);
      // A remounted overlay cancels its animation; the selection then breathes.
      void Promise.all(intros.map((animation) => animation.finished)).then(complete, complete);
    });
    return () => {
      done = true;
      window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
    };
  }, [key, resumed, rootRef, scope]);
  return Boolean(key && (completedKey === key || resumed));
}
