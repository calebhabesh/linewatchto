import { useEffect, useState } from "react";
import type { ImpactSelection } from "../../app/linewatch-data.ts";

/** Frames to wait for a selection's camera flight to start before checking it. */
const FLIGHT_START_FRAMES = 2;

/** The selected station as its ring is drawn: which station, and the attention generation it was drawn in. */
export type SettledMapStation = { id: string; generation: number } | null;

/** A selection with the key its selection intro (fast flashes) belongs to. */
export type SettledMapSelection = {
  selection: ImpactSelection;
  /** The shell's attention key, shared by linked alerts; null when it has none. */
  introKey: string | null;
  /**
   * The station ring drawn with it. It follows the selected station at once,
   * except while an alert's emphasis waits for the camera: then the ring that
   * was drawn stays until the camera lands, so the two swap in one frame.
   */
  station: SettledMapStation;
};

function sameSettled(a: SettledMapSelection, b: SettledMapSelection) {
  return a.selection?.kind === b.selection?.kind
    && a.selection?.id === b.selection?.id
    && a.introKey === b.introKey;
}

function sameStation(a: SettledMapStation, b: SettledMapStation) {
  return a?.id === b?.id && a?.generation === b?.generation;
}

/**
 * The selection a map draws its line alert emphasis for (the raised tube and
 * the flash): the current selection once the camera is still.
 *
 * Selecting an alert flies the camera to it. Drawing its emphasis in the same
 * frame repainted the whole alert just as Chromium promoted the stage for the
 * flight, so a long alert (a whole-line delay) made the flight hitch and
 * flicker, and longer alerts more so. The map's content therefore stays as it
 * was while the camera moves, like a station flight's, and the emphasis
 * appears once it lands (map-renderer-parity.md rule 15). With no flight (the
 * alert is already framed), it appears after `FLIGHT_START_FRAMES` frames.
 * Framing measures the alert's resting tube, which is always drawn.
 *
 * The intro key settles with the selection, so the emphasis that appears
 * plays its own intro: switching keys while the previous alert's flash was
 * still drawn let that flash finish the new key's intro, and the new alert
 * went straight to breathing.
 *
 * Moving between an alert and a station (a station's View Details, and Back
 * to it) keeps the station's ring with the alert's emphasis it replaces: the
 * old highlight stays through the flight and the new one takes its place on
 * landing, rather than both showing in flight and the alert's dropping out
 * mid-pulse. Moving between stations alone is not held.
 */
export function useSettledMapSelection(
  selection: ImpactSelection,
  introKey: string | null,
  isCameraInteracting: () => boolean,
  station: SettledMapStation = null,
): SettledMapSelection {
  const [settled, setSettled] = useState<SettledMapSelection>({ selection, introKey, station });
  const current = { selection, introKey, station };
  const pending = !sameSettled(current, settled);
  // While nothing waits, the drawn ring is the selected station's.
  if (!pending && !sameStation(settled.station, station)) {
    setSettled(current);
  }
  useEffect(() => {
    if (!pending) return;
    let frame = 0;
    let waited = 0;
    let stillFrames = 0;
    const tick = () => {
      waited += 1;
      if (waited <= FLIGHT_START_FRAMES || isCameraInteracting()) {
        stillFrames = 0;
        frame = window.requestAnimationFrame(tick);
        return;
      }
      // One still frame first: the stage re-rasters at its new scale when the
      // flight ends, and the emphasis paints in the frame after.
      stillFrames += 1;
      if (stillFrames < 2) {
        frame = window.requestAnimationFrame(tick);
        return;
      }
      setSettled({ selection, introKey, station });
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [introKey, isCameraInteracting, pending, selection, station]);
  return pending ? settled : current;
}
