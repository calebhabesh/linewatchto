"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import type { AccountCommuteLeg, AccountCommuteLegId } from "../app/commute-data.ts";
import { prefersReducedMotion } from "./disclosure-motion";

/** Both fades start together and neither panel moves: the directions share most of their lines, which
    then hold still while what differs dissolves. A sideways shift drew those lines twice, and a pause
    between the fades left the card near empty for a few frames. */
const EXIT = { duration: 170, easing: "linear", fill: "forwards" } as const;
const ENTRANCE = { duration: 220, easing: "ease-out" } as const;
/** The longest of the three, so the switch is over when it ends. */
const RESIZE = { duration: 300, easing: "cubic-bezier(0.4, 0, 0.2, 1)" } as const;

/**
 * Shows one direction of a commute, each in a panel of its own (keyed by leg), and moves between
 * them: the one leaving fades out over the one arriving while the height eases from one to the
 * other. Nothing in one direction's panel is reused for the other, so a list open in both does not
 * rewrite its rows or run its own open and close motion on a switch.
 *
 * The leaving panel is out of the flow, inert and hidden from assistive technology, and unmounts
 * when the switch ends. Switching back part way carries on from what is drawn. Reduced motion, and
 * panels that read the same, change at once.
 */
export function CommuteLegSwitch({ legs, selectedLegId, className, panelClassName, children }: {
  legs: readonly AccountCommuteLeg[];
  selectedLegId: AccountCommuteLegId;
  className?: string;
  panelClassName?: string;
  /** `leaving`: on its way out, so ids belong to the other panel. */
  children: (leg: AccountCommuteLeg, leaving: boolean) => ReactNode;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const resizeRef = useRef<Animation | null>(null);
  const [shown, setShown] = useState<{ legId: AccountCommuteLegId; leavingId: AccountCommuteLegId | null }>({
    legId: selectedLegId,
    leavingId: null,
  });
  if (shown.legId !== selectedLegId) setShown({ legId: selectedLegId, leavingId: shown.legId });
  const { legId, leavingId } = shown;

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || !leavingId) return;
    const settle = () => setShown((current) => (
      current.legId === legId && current.leavingId ? { legId, leavingId: null } : current
    ));
    const panels = Array.from(stage.children) as HTMLElement[];
    const arriving = panels.find((panel) => !panel.inert);
    const leaving = panels.find((panel) => panel.inert);
    const running = resizeRef.current;
    if (!arriving || !leaving || typeof stage.animate !== "function" || prefersReducedMotion(stage)
      || (!running && arriving.textContent === leaving.textContent)) {
      running?.cancel();
      resizeRef.current = null;
      settle();
      return;
    }

    // Everything drawn now is read before the last switch's animations are dropped.
    const fromHeight = (running ? stage : leaving).getBoundingClientRect().height;
    const toHeight = arriving.getBoundingClientRect().height;
    const arrivingFrom = arriving.getAnimations().length > 0 ? getComputedStyle(arriving).opacity : "0";
    const leavingFrom = getComputedStyle(leaving).opacity;
    for (const animation of [running, ...arriving.getAnimations(), ...leaving.getAnimations()]) animation?.cancel();

    leaving.animate([{ opacity: leavingFrom }, { opacity: "0" }], EXIT);
    arriving.animate([{ opacity: arrivingFrom }, { opacity: "1" }], ENTRANCE);
    const resize = stage.animate([{ height: `${fromHeight}px` }, { height: `${toHeight}px` }], RESIZE);
    resizeRef.current = resize;
    resize.onfinish = () => {
      resizeRef.current = null;
      settle();
    };
  }, [legId, leavingId]);

  return (
    <div ref={stageRef} className={`commute-leg-stage${className ? ` ${className}` : ""}`} data-switching={leavingId ? "true" : undefined}>
      {legs.filter((leg) => leg.id === legId || leg.id === leavingId).map((leg) => {
        const leaving = leg.id !== legId;
        return (
          <div
            key={leg.id}
            className={`commute-leg-panel${panelClassName ? ` ${panelClassName}` : ""}`}
            data-leg={leg.id}
            aria-hidden={leaving || undefined}
            inert={leaving}
          >
            {children(leg, leaving)}
          </div>
        );
      })}
    </div>
  );
}
