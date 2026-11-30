"use client";

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { ChevronDown, Search, X } from "lucide-react";
import {
  buildStationLineGroups,
  lineNetworkId,
  networkOrder,
  stationSearchLineById,
  type StationSearchLine,
} from "../app/station-search";
import {
  CROSS_NETWORK_HEADINGS,
  crossNetworkStationNetwork,
  searchCrossNetworkStations,
  sharedNameNetworkCaptions,
} from "../app/cross-network-draft";
import { regionalLineLabel, type NetworkId } from "../app/regional-data";
import type { StationSummary } from "../app/station-data";
import { calculateMobilePickerAlignmentScroll } from "./commute-station-popover";
import { MOBILE_VIEWPORT_QUERY } from "../hooks/useMobilePerformanceMode";
import { useCommutePickerPopover } from "../hooks/useCommutePickerPopover";
import { TransitLineBadge } from "./TransitLineBadge";

type Props = {
  label: string;
  placeholder: string;
  value: string;
  /** One network's stations, or both keyed by network (`ttc:union`), which the picker sections by network. */
  stations: StationSummary[];
  /** The map's network: its section comes first, and its matches lead equally good ones. */
  currentNetworkId?: NetworkId;
  blockedStationId?: string;
  blockedLabel?: string;
  /** More stations to refuse, each with its reason (the via picker refuses both route ends). */
  blockedStations?: Record<string, string>;
  onChange: (stationId: string) => void;
  /** With `clearLabel`, offers a first popover choice (optional picker); without `clearLabel`, renders a quiet label-row Clear button once a station is chosen. */
  onClear?: () => void;
  clearLabel?: string;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
};

/** A line's stations, and its network when the picker lists both. */
type NetworkLineGroup = ReturnType<typeof buildStationLineGroups>[number] & { networkId: NetworkId | null };

/**
 * The popover width at which the search field shows its whole placeholder ("Search TTC and
 * GO/UP stations..."): the text's width plus the row's icon, gaps, clear button and insets,
 * which stay the same at any popover width.
 */
function measureSearchFieldWidth(popover: HTMLElement | null) {
  const input = popover?.querySelector<HTMLInputElement>(".commute-station-search-row input");
  const context = input?.placeholder ? document.createElement("canvas").getContext("2d") : null;
  if (!popover || !input || !context) return 0;
  const style = window.getComputedStyle(input, "::placeholder");
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const chrome = popover.getBoundingClientRect().width - input.getBoundingClientRect().width;
  return Math.ceil(context.measureText(input.placeholder).width + chrome) + 4;
}

/** "Line 1 Yonge-University", "Barrie Line", "UP Express": a tile shows only the badge. */
function lineTileLabel(line: StationSearchLine) {
  return lineNetworkId(line.id) === "regional" ? regionalLineLabel(line.id) : `Line ${line.number} ${line.name}`;
}

function lineById(lineId: string) {
  return stationSearchLineById(lineId);
}

function NetworkSectionHeading({ networkId, current }: { networkId: NetworkId; current: boolean }) {
  return (
    <div className={`station-search-network-heading commute-station-network-heading ${networkId}`} aria-hidden="true">
      {CROSS_NETWORK_HEADINGS[networkId]}
      {current ? <span>Current Map</span> : null}
    </div>
  );
}

function StationLineBadge({ line }: { line: StationSearchLine }) {
  return <TransitLineBadge lineId={line.id} lineNumber={line.number} lineName={line.name} size={20} decorative />;
}

/** A station's name, with a quiet network caption where both networks use it ("Union  TTC"). */
function StationName({ name, caption }: { name: string; caption?: string }) {
  return (
    <>
      <span className="commute-station-name-text">{name}</span>
      {caption ? <span className="commute-station-network-caption">{caption}</span> : null}
    </>
  );
}

function StationOption({
  station,
  caption,
  selected,
  disabled,
  disabledReason,
  onChoose,
}: {
  station: StationSummary;
  caption?: string;
  selected: boolean;
  disabled: boolean;
  disabledReason: string;
  onChoose: (stationId: string) => void;
}) {
  const lines = station.lineIds
    .map((lineId) => lineById(lineId))
    .filter((line): line is StationSearchLine => Boolean(line));

  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      disabled={disabled}
      className={`site-dropdown-option commute-station-option ${selected ? "selected" : ""}`}
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => onChoose(station.id)}
      title={disabled ? disabledReason : station.name}
    >
      <span className="commute-station-option-name">
        <StationName name={station.name} caption={caption} />
      </span>
      <span className="commute-station-line-badges">
        {lines.map((line) => (
          <StationLineBadge key={line.id} line={line} />
        ))}
      </span>
    </button>
  );
}

export function SavedCommuteStationPicker({
  label,
  placeholder,
  value,
  stations,
  currentNetworkId = "ttc",
  blockedStationId,
  blockedLabel = "Already selected",
  blockedStations,
  onChange,
  onClear,
  clearLabel,
  isOpen,
  onOpenChange,
}: Props) {
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [localOpen, setLocalOpen] = useState(false);
  const open = isOpen !== undefined ? isOpen : localOpen;
  const setOpen = onOpenChange !== undefined ? onOpenChange : setLocalOpen;
  const [query, setQuery] = useState("");
  const [expandedLineId, setExpandedLineId] = useState<string | null>(null);
  const [inputFocused, setInputFocused] = useState(false);
  const { mobileInline, placement, popoverStyle, mountPopover } = useCommutePickerPopover({
    open,
    setOpen,
    rootRef,
    popoverRef,
    expanded: Boolean(expandedLineId),
    inputFocused,
    // Wide enough to show the whole search placeholder.
    measureMinWidth: measureSearchFieldWidth,
  });

  const selectedStation = useMemo(
    () => stations.find((station) => station.id === value) ?? null,
    [stations, value],
  );
  const spansNetworks = useMemo(
    () => stations.some((station) => crossNetworkStationNetwork(station) !== null),
    [stations],
  );
  const networkCaptions = useMemo(() => sharedNameNetworkCaptions(stations), [stations]);
  // A list of both networks shows a few more matches, sectioned by network.
  const searchGroups = useMemo(
    () => query.trim() ? searchCrossNetworkStations(stations, query, currentNetworkId, spansNetworks ? 10 : 8) : [],
    [currentNetworkId, query, spansNetworks, stations],
  );
  const lineGroups = useMemo((): NetworkLineGroup[] => {
    const groups = buildStationLineGroups(stations);
    if (!spansNetworks) return groups.map((group) => ({ ...group, networkId: null }));
    return networkOrder(currentNetworkId).flatMap((networkId) => groups
      .filter((group) => lineNetworkId(group.line.id) === networkId)
      .map((group) => ({ ...group, networkId })));
  }, [currentNetworkId, spansNetworks, stations]);
  // Section a list only when it holds both networks, or another network than the map's.
  const showNetworkHeadings = (networkIds: Array<NetworkId | null>) =>
    networkIds.length > 1 || (networkIds[0] !== null && networkIds[0] !== currentNetworkId);
  const searchShowsHeadings = showNetworkHeadings(searchGroups.map((group) => group.networkId));
  const lineSections = useMemo(() => {
    const sections: Array<{ networkId: NetworkId | null; groups: NetworkLineGroup[] }> = [];
    for (const group of lineGroups) {
      const last = sections.at(-1);
      if (last && last.networkId === group.networkId) last.groups.push(group);
      else sections.push({ networkId: group.networkId, groups: [group] });
    }
    return sections;
  }, [lineGroups]);
  const linesShowHeadings = showNetworkHeadings(lineSections.map((section) => section.networkId));
  const isExpanded = Boolean(expandedLineId) && !query.trim();
  // Say which networks the list holds: one editor lists both, the via picker only the TTC.
  const searchPlaceholder = useMemo(() => {
    const networks = new Set(stations.flatMap((station) => station.lineIds.map(lineNetworkId)));
    if (networks.size > 1) return "Search TTC and GO/UP stations...";
    return networks.has("regional") ? "Search GO/UP stations..." : "Search TTC stations...";
  }, [stations]);

  // Desktop: type straight away. Phones wait for a tap so the keyboard doesn't jump up.
  useEffect(() => {
    if (!open || window.matchMedia(MOBILE_VIEWPORT_QUERY).matches) return;
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(focusTimer);
  }, [open]);

  useEffect(() => {
    if (!open || !inputFocused || !mobileInline) return;

    const picker = rootRef.current;
    const scrollArea = picker?.closest<HTMLElement>(".commute-grid");
    if (!picker || !scrollArea) return;

    let alignmentFrame: number | null = null;
    const alignPickerToScrollTop = () => {
      const scrollBy = calculateMobilePickerAlignmentScroll(
        picker.getBoundingClientRect().top,
        scrollArea.getBoundingClientRect().top,
      );
      if (Math.abs(scrollBy) > 1) {
        const targetScrollTop = Math.max(0, scrollArea.scrollTop + scrollBy);
        const maximumScrollTop = Math.max(0, scrollArea.scrollHeight - scrollArea.clientHeight);
        if (maximumScrollTop < targetScrollTop) {
          const currentPaddingBottom = Number.parseFloat(window.getComputedStyle(scrollArea).paddingBottom) || 0;
          scrollArea.style.setProperty(
            "padding-bottom",
            `${currentPaddingBottom + targetScrollTop - maximumScrollTop}px`,
            "important",
          );
        }
        scrollArea.scrollTop = targetScrollTop;
      }
    };
    const scheduleAlignment = () => {
      if (alignmentFrame !== null) window.cancelAnimationFrame(alignmentFrame);
      alignmentFrame = window.requestAnimationFrame(alignPickerToScrollTop);
    };

    scheduleAlignment();
    const earlyAlignmentTimer = window.setTimeout(alignPickerToScrollTop, 80);
    const settledAlignmentTimer = window.setTimeout(alignPickerToScrollTop, 240);
    const visualViewport = window.visualViewport;
    visualViewport?.addEventListener("resize", scheduleAlignment);

    return () => {
      if (alignmentFrame !== null) window.cancelAnimationFrame(alignmentFrame);
      window.clearTimeout(earlyAlignmentTimer);
      window.clearTimeout(settledAlignmentTimer);
      visualViewport?.removeEventListener("resize", scheduleAlignment);
      scrollArea.style.removeProperty("padding-bottom");
    };
  }, [open, inputFocused, mobileInline, query]);

  function blockedReasonFor(stationId: string): string | null {
    if (blockedStations && Object.hasOwn(blockedStations, stationId)) return blockedStations[stationId];
    return stationId === blockedStationId ? blockedLabel : null;
  }

  function chooseStation(stationId: string) {
    if (blockedReasonFor(stationId) !== null) return;
    onChange(stationId);
    setOpen(false);
    setQuery("");
    setExpandedLineId(null);
    setInputFocused(false);
  }

  function clearSearchOrClose() {
    if (query.trim()) {
      setQuery("");
      return;
    }
    setOpen(false);
  }

  return (
    <div ref={rootRef} className="commute-station-picker" data-open={open ? "true" : "false"}>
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
        <span className="commute-station-trigger-text">
          {selectedStation
            ? <StationName name={selectedStation.name} caption={networkCaptions.get(selectedStation.id)} />
            : placeholder}
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {onClear && !clearLabel && value ? (
        <button
          type="button"
          className="commute-station-label-clear"
          aria-label={`Clear ${label.toLowerCase()}`}
          onClick={() => {
            onClear();
            setOpen(false);
            setQuery("");
            setExpandedLineId(null);
            setInputFocused(false);
            triggerRef.current?.focus({ preventScroll: true });
          }}
        >
          Clear
        </button>
      ) : null}

      {open
        ? mountPopover(
            <div
              ref={popoverRef}
              id={panelId}
              className="site-dropdown-menu commute-station-popover"
              role="listbox"
              aria-label={`${label} station choices`}
              data-expanded={isExpanded ? "true" : "false"}
              data-searching={query.trim() ? "true" : "false"}
              data-input-focused={inputFocused ? "true" : "false"}
              data-mobile-inline={mobileInline ? "true" : "false"}
              data-placement={placement}
              style={popoverStyle}
            >
              <div className="commute-station-search-row">
                <Search size={15} aria-hidden="true" />
                <input
                  ref={inputRef}
                  type="search"
                  role="searchbox"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onFocus={() => setInputFocused(true)}
                  onBlur={() => setInputFocused(false)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      clearSearchOrClose();
                    }
                  }}
                  placeholder={searchPlaceholder}
                  className="submenu-search-input"
                  aria-label={`Search ${label.toLowerCase()} stations`}
                />
                <button type="button" onClick={clearSearchOrClose} aria-label={query ? "Clear station search" : "Close station choices"}>
                  <X size={15} />
                </button>
              </div>

              {onClear && clearLabel && !query.trim() ? (
                <button
                  type="button"
                  role="option"
                  aria-selected={!value}
                  className={`site-dropdown-option commute-station-option commute-station-clear-option ${!value ? "selected" : ""}`}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onClear();
                    setOpen(false);
                    setExpandedLineId(null);
                    setInputFocused(false);
                    triggerRef.current?.focus({ preventScroll: true });
                  }}
                >
                  <span className="commute-station-option-name">
                    <span className="commute-station-name-text">{clearLabel}</span>
                  </span>
                </button>
              ) : null}

              {query.trim() ? (
                <div className="commute-station-options">
                  {searchGroups.length > 0 ? (
                    searchGroups.map((group) => {
                      const options = group.results.map((result) => (
                        <StationOption
                          key={result.station.id}
                          station={result.station}
                          caption={networkCaptions.get(result.station.id)}
                          selected={result.station.id === value}
                          disabled={blockedReasonFor(result.station.id) !== null}
                          disabledReason={blockedReasonFor(result.station.id) ?? ""}
                          onChoose={chooseStation}
                        />
                      ));
                      if (!group.networkId || !searchShowsHeadings) return options;
                      return (
                        <div
                          key={group.networkId}
                          className="commute-station-network-group"
                          role="group"
                          aria-label={CROSS_NETWORK_HEADINGS[group.networkId]}
                        >
                          <NetworkSectionHeading networkId={group.networkId} current={group.networkId === currentNetworkId} />
                          {options}
                        </div>
                      );
                    })
                  ) : (
                    <p className="commute-station-empty">No mapped station matches.</p>
                  )}
                </div>
              ) : (
                <div className="commute-station-browse-container">
                  <div className="commute-station-lines-column">
                    <div className="commute-station-lines-list">
                      {lineSections.map((section) => {
                        // Badge tiles keep every line of both networks in view at once.
                        const tiles = (
                          <div className="commute-station-line-tiles">
                            {section.groups.map((group) => {
                              const expanded = expandedLineId === group.line.id;
                              const name = lineTileLabel(group.line);
                              return (
                                <button
                                  key={group.line.id}
                                  type="button"
                                  className={`site-dropdown-option commute-station-line-trigger commute-station-line-tile ${expanded ? "selected active" : ""}`}
                                  style={{ "--line-color": group.line.color } as CSSProperties}
                                  onClick={() => setExpandedLineId((current) => current === group.line.id ? null : group.line.id)}
                                  aria-expanded={expanded}
                                  aria-label={name}
                                  title={name}
                                >
                                  <TransitLineBadge
                                    lineId={group.line.id}
                                    lineNumber={group.line.number}
                                    lineName={group.line.name}
                                    size={28}
                                    decorative
                                  />
                                </button>
                              );
                            })}
                          </div>
                        );
                        if (!section.networkId || !linesShowHeadings) {
                          return <div key={section.networkId ?? "lines"}>{tiles}</div>;
                        }
                        return (
                          <div
                            key={section.networkId}
                            className="commute-station-network-group"
                            role="group"
                            aria-label={CROSS_NETWORK_HEADINGS[section.networkId]}
                          >
                            <NetworkSectionHeading networkId={section.networkId} current={section.networkId === currentNetworkId} />
                            {tiles}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {expandedLineId ? (
                    <div className="commute-station-stations-column">
                      <button
                        type="button"
                        className="commute-station-mobile-back"
                        onClick={() => setExpandedLineId(null)}
                      >
                        Back to Lines
                      </button>
                      <div className="commute-station-stations-scroll">
                        <div className="commute-station-stations-scroll-content">
                          <div className="commute-station-stations-column-header">
                            <div className="flex items-center gap-2 mb-0 pl-0 pr-1">
                              {(() => {
                                const line = lineGroups.find((g) => g.line.id === expandedLineId)?.line;
                                if (!line) return null;
                                return (
                                  <>
                                    <TransitLineBadge lineId={line.id} lineNumber={line.number} lineName={line.name} size={20} decorative />
                                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                      {line.name} Stations
                                    </span>
                                  </>
                                );
                              })()}
                            </div>
                          </div>
                          <div className="commute-station-options">
                            {lineGroups
                              .find((group) => group.line.id === expandedLineId)
                              ?.stations.map((station) => (
                                <StationOption
                                  key={`${expandedLineId}-${station.id}`}
                                  station={station}
                                  caption={networkCaptions.get(station.id)}
                                  selected={station.id === value}
                                  disabled={blockedReasonFor(station.id) !== null}
                                  disabledReason={blockedReasonFor(station.id) ?? ""}
                                  onChoose={chooseStation}
                                />
                              ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </div>,
          )
        : null}
    </div>
  );
}
