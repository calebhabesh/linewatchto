"use client";

import { useEffect, useRef, type ReactNode } from "react";

export type SegmentedOption<T extends string> = {
  value: T;
  label: ReactNode;
  /** When the visible label is not enough on its own. */
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
};

/**
 * A row of choices whose selection slides to the pressed one, as the map's TTC and GO/UP selector does.
 * Options keep their own widths and may wrap; until it is measured, the pressed option paints itself.
 * It slides only for a press: a value restored from the URL is simply there.
 */
export function SegmentedControl<T extends string>({ label, options, value, onChange, className, emphasis }: {
  label: string;
  options: readonly SegmentedOption<T>[];
  /** Null while the choice is not known yet. */
  value: T | null;
  onChange: (value: T) => void;
  className: string;
  emphasis?: boolean;
}) {
  const groupRef = useRef<HTMLDivElement>(null);
  const gliderRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const group = groupRef.current;
    const glider = gliderRef.current;
    const pressed = group?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!group || !glider) return;
    if (!pressed) {
      delete group.dataset.measured;
      return;
    }
    const place = () => {
      glider.style.width = `${pressed.offsetWidth}px`;
      glider.style.height = `${pressed.offsetHeight}px`;
      glider.style.transform = `translate(${pressed.offsetLeft}px, ${pressed.offsetTop}px)`;
      group.dataset.measured = "true";
    };
    place();
    const settled = window.setTimeout(() => { delete group.dataset.sliding; }, 240);
    if (typeof ResizeObserver === "undefined") return () => window.clearTimeout(settled);
    const observer = new ResizeObserver(place);
    observer.observe(group);
    observer.observe(pressed);
    return () => {
      window.clearTimeout(settled);
      observer.disconnect();
    };
  }, [value, options.length]);

  return (
    <div ref={groupRef} className={`segmented-control ${className}`} data-emphasis={emphasis || undefined} role="group" aria-label={label}>
      <span className="segmented-control-track" aria-hidden="true">
        <span ref={gliderRef} className="segmented-control-glider" />
      </span>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          title={option.title}
          aria-label={option.ariaLabel}
          aria-pressed={option.value === value}
          disabled={option.disabled}
          onClick={() => {
            if (option.value !== value && groupRef.current) groupRef.current.dataset.sliding = "true";
            onChange(option.value);
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
