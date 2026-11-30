"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { MOBILE_VIEWPORT_QUERY } from "../hooks/useMobilePerformanceMode";
import { useCommutePickerPopover } from "../hooks/useCommutePickerPopover";

export type SavedCommuteOption = {
  value: string;
  label: string;
  /** A short right-hand chip, such as a walk time. */
  detail?: string;
};

type Props = {
  label: string;
  value: string;
  options: SavedCommuteOption[];
  onChange: (value: string) => void;
  /** One line under the choices, shown only while they are open. */
  footnote?: string;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
};

/**
 * A short fixed list (Change At) in the My Commutes dropdown language: the station pickers'
 * trigger, popover and option cards, without their search or line browsing.
 */
export function SavedCommuteOptionPicker({ label, value, options, onChange, footnote, isOpen, onOpenChange }: Props) {
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [localOpen, setLocalOpen] = useState(false);
  const open = isOpen ?? localOpen;
  const setOpen = onOpenChange ?? setLocalOpen;
  const { mobileInline, placement, popoverStyle, mountPopover } = useCommutePickerPopover({
    open,
    setOpen,
    rootRef,
    popoverRef,
  });
  const selected = options.find((option) => option.value === value) ?? options[0];

  // Desktop: keyboard users land on the current choice.
  useEffect(() => {
    if (!open || window.matchMedia(MOBILE_VIEWPORT_QUERY).matches) return;
    const frame = window.requestAnimationFrame(() => {
      popoverRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  function close() {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  return (
    <div ref={rootRef} className="commute-station-picker commute-option-picker" data-open={open ? "true" : "false"}>
      <span className="commute-station-label">{label}</span>
      <button
        ref={triggerRef}
        type="button"
        className="site-dropdown-trigger commute-station-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
      >
        <span className="commute-option-trigger-text">
          {selected?.label}
          {selected?.detail ? <span className="commute-option-trigger-detail">{selected.detail}</span> : null}
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>

      {open
        ? mountPopover(
            <div
              ref={popoverRef}
              id={panelId}
              className="site-dropdown-menu commute-station-popover commute-option-popover"
              role="listbox"
              aria-label={`${label} choices`}
              data-mobile-inline={mobileInline ? "true" : "false"}
              data-placement={placement}
              style={popoverStyle}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  close();
                }
              }}
            >
              <div className="commute-station-options">
                {options.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={option.value === selected?.value}
                    className={`site-dropdown-option commute-station-option ${option.value === selected?.value ? "selected" : ""}`}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => {
                      onChange(option.value);
                      close();
                    }}
                  >
                    <span className="commute-station-option-name">
                      <span className="commute-station-name-text">{option.label}</span>
                    </span>
                    {option.detail ? <span className="commute-option-detail">{option.detail}</span> : null}
                  </button>
                ))}
              </div>
              {footnote ? <p className="commute-option-footnote">{footnote}</p> : null}
            </div>,
          )
        : null}
    </div>
  );
}
