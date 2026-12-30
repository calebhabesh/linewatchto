"use client";

import { useCallback, useState } from "react";

/** The element's content box, so a chart can draw at the size it is given. Measured before the first paint. */
export function useElementSize(): [(node: HTMLElement | null) => (() => void) | undefined, { width: number; height: number }] {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const ref = useCallback((node: HTMLElement | null) => {
    if (!node) return undefined;
    const measure = (contentWidth: number, contentHeight: number) => {
      const width = Math.max(0, Math.floor(contentWidth));
      const height = Math.max(0, Math.floor(contentHeight));
      setSize((previous) => previous.width === width && previous.height === height ? previous : { width, height });
    };
    // The observer reports a frame late, which would show the chart at a guessed size first.
    const style = getComputedStyle(node);
    measure(
      node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      node.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
    );
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(([entry]) => measure(entry.contentRect.width, entry.contentRect.height));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}
