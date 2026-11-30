"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  calculateCommuteStationPopoverCoords,
  isVisualKeyboardOpen,
  untransformedPopoverRect,
  type CommuteStationPopoverCoords,
} from "../components/commute-station-popover";
import { MOBILE_VIEWPORT_QUERY } from "./useMobilePerformanceMode";

type Options = {
  open: boolean;
  setOpen: (open: boolean) => void;
  /** The picker: its `.commute-station-trigger` anchors the popover. */
  rootRef: RefObject<HTMLElement | null>;
  popoverRef: RefObject<HTMLElement | null>;
  /** Desktop: a line is open, so the popover widens for its station column. */
  expanded?: boolean;
  /** Phones: the popover's search field has focus (the keyboard is, or is about to be, up). */
  inputFocused?: boolean;
  /** Desktop: the width the popover needs at least, measured once per opening. */
  measureMinWidth?: (popover: HTMLElement | null) => number;
};

/**
 * The shared behaviour of every My Commutes dropdown (the station pickers and Change At):
 * desktop popovers are portalled to the shell and placed against their trigger (flipping above
 * when there is no room below), phones render them inline under the trigger, and a press
 * outside the picker closes it.
 */
export function useCommutePickerPopover({
  open,
  setOpen,
  rootRef,
  popoverRef,
  expanded = false,
  inputFocused = false,
  measureMinWidth,
}: Options) {
  const [mobileInline, setMobileInline] = useState(false);
  const [coords, setCoords] = useState<CommuteStationPopoverCoords | null>(null);
  const minWidthRef = useRef(0);
  const measureRef = useRef(measureMinWidth);
  useLayoutEffect(() => {
    measureRef.current = measureMinWidth;
  });

  useEffect(() => {
    const mediaQuery = window.matchMedia(MOBILE_VIEWPORT_QUERY);
    const sync = () => setMobileInline(mediaQuery.matches);
    sync();
    mediaQuery.addEventListener("change", sync);
    return () => mediaQuery.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (target instanceof Element && target.closest(".panel-heading")) {
        return;
      }
      if (
        rootRef.current && !rootRef.current.contains(target) &&
        popoverRef.current && !popoverRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open, popoverRef, rootRef, setOpen]);

  // Size before paint: expanding must never show the station column inside the
  // collapsed popover width, which squeezes the line list for a frame.
  useLayoutEffect(() => {
    if (!open || !rootRef.current) {
      minWidthRef.current = 0;
      setCoords(null);
      return;
    }

    const updateCoords = () => {
      const trigger = rootRef.current?.querySelector(".commute-station-trigger");
      if (!trigger) return;
      const visualViewport = window.visualViewport;
      const viewport = {
        left: visualViewport?.offsetLeft ?? 0,
        top: visualViewport?.offsetTop ?? 0,
        width: visualViewport?.width ?? window.innerWidth,
        height: visualViewport?.height ?? window.innerHeight,
      };
      const mobileViewport = window.matchMedia(MOBILE_VIEWPORT_QUERY).matches;
      const scrollContainer = rootRef.current?.closest(".floating-panel-scroll");
      const mobileSearchActive = mobileViewport && (
        inputFocused || isVisualKeyboardOpen(viewport, window.innerHeight)
      );
      if (!mobileViewport && !minWidthRef.current && measureRef.current) {
        minWidthRef.current = measureRef.current(popoverRef.current);
      }
      const triggerStyle = window.getComputedStyle(trigger);
      const triggerRect = untransformedPopoverRect(
        trigger.getBoundingClientRect(),
        triggerStyle.transform,
        triggerStyle.transformOrigin,
      );
      setCoords(calculateCommuteStationPopoverCoords({
        trigger: triggerRect,
        viewport,
        container: scrollContainer ? scrollContainer.getBoundingClientRect() : null,
        mobile: mobileViewport,
        expanded,
        mobileSearchActive,
        minWidth: minWidthRef.current,
        alignBounds: rootRef.current?.closest(".saved-commute-form")?.getBoundingClientRect() ?? null,
      }));
    };

    updateCoords();
    const visualViewport = window.visualViewport;
    window.addEventListener("scroll", updateCoords, true);
    window.addEventListener("resize", updateCoords);
    visualViewport?.addEventListener("resize", updateCoords);
    visualViewport?.addEventListener("scroll", updateCoords);
    return () => {
      window.removeEventListener("scroll", updateCoords, true);
      window.removeEventListener("resize", updateCoords);
      visualViewport?.removeEventListener("resize", updateCoords);
      visualViewport?.removeEventListener("scroll", updateCoords);
    };
  }, [open, expanded, inputFocused, popoverRef, rootRef]);

  const popoverStyle: CSSProperties | undefined = coords
    ? mobileInline
      ? { maxHeight: `${coords.maxHeight}px`, zIndex: 9999 }
      : {
          position: "fixed",
          top: coords.top !== undefined ? `${coords.top}px` : "auto",
          bottom: coords.bottom !== undefined ? `${coords.bottom}px` : "auto",
          left: `${coords.left}px`,
          width: `${coords.width}px`,
          maxHeight: `${coords.maxHeight}px`,
          right: "auto",
          zIndex: 9999,
        }
    : undefined;

  function mountPopover(popover: ReactNode) {
    if (mobileInline) return popover;
    return createPortal(popover, document.querySelector(".linewatch-shell") || document.body);
  }

  return { mobileInline, placement: coords?.placement ?? "below", popoverStyle, mountPopover };
}
