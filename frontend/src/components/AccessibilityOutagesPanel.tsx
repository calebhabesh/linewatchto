"use client";

import Image from "next/image";
import React, { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronDown } from "lucide-react";
import { PanelHeader } from "./PanelHeader";
import { StationOutageBadge } from "./StationOutageBadge";
import { TransitLineBadge, transitLineBadgeColors, transitLineName } from "./TransitLineBadge";
import { ImpactCardMapButton } from "./ImpactCardFields";
import { AccessibilityOutageResponse } from "../app/accessibility-outage-data";
import { formatImpactTimestamp } from "../app/impact-time";
import { suppliedAlertCause } from "../app/alert-cause";
import { regionalLineLabel, type NetworkId } from "../app/regional-data";
import type { AccessibilityOutageTarget } from "../hooks/useNavigationTransitions";
import "../styles/panels/accessibility-outages.css";

interface Props {
  accessibilityOutageResult: AccessibilityOutageResponse | null;
  initialTarget?: AccessibilityOutageTarget | null;
  onSelectStation: (stationId: string, lineId: string) => void;
  onBack: () => void;
  onClose: () => void;
  networkId?: NetworkId;
}

const ASSET_TYPES = ["elevator", "escalator"] as const;

const outageCountLabel = (count: number) => `${count} ${count === 1 ? "Outage" : "Outages"}`;

/** The row a "View Outage" link, or Back from a station, opens. */
function targetRowKey(
  accessibilityOutageResult: AccessibilityOutageResponse | null,
  initialTarget: AccessibilityOutageTarget | null,
) {
  if (!initialTarget) return null;
  const group = accessibilityOutageResult?.groups.find((candidate) =>
    (!initialTarget.lineId || candidate.lineId === initialTarget.lineId)
    && candidate.stations.some((station) => station.stationId === initialTarget.stationId));
  return group ? `${group.lineId}-${initialTarget.stationId}` : null;
}

export function AccessibilityOutagesPanel({
  accessibilityOutageResult,
  initialTarget = null,
  onSelectStation,
  onBack,
  onClose,
  networkId = "ttc",
}: Props) {
  const [initialRowKey] = useState(() => targetRowKey(accessibilityOutageResult, initialTarget));
  const [expandedStations, setExpandedStations] = useState<Record<string, boolean>>(
    () => initialRowKey ? { [initialRowKey]: true } : {},
  );
  const initialRowRef = useRef<HTMLDivElement>(null);
  const regional = networkId === "regional";
  const emptySourceLabel = regional ? "Metrolinx" : "TTC";

  const groups = accessibilityOutageResult?.groups ?? [];
  const outageCount = accessibilityOutageResult?.assetTypes.reduce((total, asset) => total + asset.count, 0) ?? 0;

  // Only the list itself scrolls: scrollIntoView would also move the clipped panels around it.
  useLayoutEffect(() => {
    const row = initialRowRef.current;
    let scroller = row?.parentElement ?? null;
    while (scroller && !/^(auto|scroll)$/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    if (row && scroller) scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
  }, []);

  const toggleStation = (lineId: string, stationId: string) => {
    const key = `${lineId}-${stationId}`;
    setExpandedStations((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  return (
    <section className="panel min-w-0 border border-black/10 dark:border-white/10 rounded-lg shadow-xl flex flex-col h-full bg-white dark:bg-[#0a0c10]">
      <PanelHeader
        title="Accessibility Outages"
        titleCompact
        icon={
          <Image
            src="/assets/linewatch/accessibility-alert.svg"
            alt=""
            width={22}
            height={22}
            className="w-5 h-5 shrink-0"
          />
        }
        onBack={onBack}
        onClose={onClose}
        metadata={
          <>
            <span className="panel-header-badge accessibility-count-badge shrink-0">
              {outageCountLabel(outageCount)}
            </span>
            {accessibilityOutageResult?.source ? (
              <span className="card-source text-xs uppercase tracking-wider font-semibold whitespace-nowrap">
                {accessibilityOutageResult.source}
              </span>
            ) : null}
          </>
        }
      />

      <div className="flex-1 overflow-y-auto min-w-0 p-3 sm:p-4 accessibility-outages-scroll">
        <div className="flex flex-col gap-4">
          {groups.length === 0 ? (
            <p className="text-center py-8 text-slate-500 dark:text-slate-400 text-sm">
              No active {emptySourceLabel} elevator or escalator outages linked to mapped stations.
            </p>
          ) : groups.map((group) => (
            <div key={group.lineId} className="accessibility-outage-group rounded-lg overflow-hidden">
              <div
                className="accessibility-outage-heading px-3 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white"
                style={{ "--line-tint": transitLineBadgeColors(group.lineId).backgroundColor } as CSSProperties}
              >
                <TransitLineBadge lineId={group.lineId} size={22} decorative />
                <h3 className="min-w-0">
                  {regional
                    ? regionalLineLabel(group.lineId)
                    : `Line ${group.lineNumber} ${transitLineName(group.lineId) ?? group.lineName}`}
                </h3>
                <span className="ml-auto shrink-0 text-xs font-bold text-slate-600 dark:text-slate-300">
                  {outageCountLabel(group.stations.reduce((total, station) => total + station.outages.length, 0))}
                </span>
              </div>

              <div className="divide-y divide-black/5 dark:divide-white/[0.06]">
                {group.stations.map((station) => {
                  const expandedKey = `${group.lineId}-${station.stationId}`;
                  const expanded = !!expandedStations[expandedKey];
                  return (
                    <div
                      key={station.stationId}
                      ref={expandedKey === initialRowKey ? initialRowRef : undefined}
                      className="flex flex-col"
                    >
                      <button
                        type="button"
                        onClick={() => toggleStation(group.lineId, station.stationId)}
                        aria-expanded={expanded}
                        aria-controls={`outages-list-${expandedKey}`}
                        className="w-full min-h-12 flex items-center gap-3 px-3 py-2 text-left text-sm text-slate-900 dark:text-white aria-expanded:bg-black/[0.03] dark:aria-expanded:bg-white/[0.03] hover:bg-black/5 dark:hover:bg-white/5 aria-expanded:hover:bg-black/5 dark:aria-expanded:hover:bg-white/5 transition-colors cursor-pointer"
                      >
                        <span className="min-w-0 flex-1 font-semibold">{station.stationName}</span>
                        <span className="flex shrink-0 items-center gap-2.5">
                          {ASSET_TYPES.map((assetType) => {
                            const count = station.outages.filter((outage) => outage.assetType === assetType).length;
                            return count > 0 ? <StationOutageBadge key={assetType} assetType={assetType} count={count} /> : null;
                          })}
                        </span>
                        <ChevronDown
                          aria-hidden="true"
                          className="w-4 h-4 shrink-0 text-slate-500 accessibility-accordion-chevron"
                          data-expanded={expanded ? "true" : "false"}
                        />
                      </button>

                      <div
                        id={`outages-list-${expandedKey}`}
                        className="accessibility-accordion-wrapper"
                        data-expanded={expanded ? "true" : "false"}
                        inert={!expanded}
                      >
                        <div className="overflow-hidden">
                          <div className="px-3 py-3 flex flex-col gap-3">
                            {station.outages.map((outage) => {
                              const cause = suppliedAlertCause(outage.cause);
                              return (
                                <div key={outage.id} className="accessibility-outage-message rounded-md px-3 py-2.5">
                                  <p className="text-sm font-medium text-slate-900 dark:text-white leading-snug">{outage.title}</p>
                                  {outage.description ? (
                                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{outage.description}</p>
                                  ) : null}
                                  <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                                    {cause ? <span>Cause: {cause}</span> : null}
                                    <span>Updated: {formatImpactTimestamp(outage.updatedAt)}</span>
                                  </p>
                                </div>
                              );
                            })}
                            <div className="flex justify-end">
                              <ImpactCardMapButton
                                onClick={() => onSelectStation(station.stationId, group.lineId)}
                                title={`Station ${station.stationName}`}
                                actionLabel="View Station"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
