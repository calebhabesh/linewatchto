"use client";

import React, { type CSSProperties } from "react";
import { Check, Info } from "lucide-react";
import { useDashboardData } from "../app/DataContext";
import { countReducedSpeedZones } from "../app/reduced-speed-zone-count";
import { lineAdvisoryCount, unverifiedNoticeLabel } from "../app/line-advisories";
import { ImpactTypeIcon } from "./ImpactTypeIcon";
import { MapBadgeVectorLabel } from "./MapOverlapIndicator";
import { transitLineBadgeColors } from "./TransitLineBadge";

function LegendImpactCountBadge({ count, isRegional = false }: { count: number; isRegional?: boolean }) {
  const isMultiple = count >= 10;
  const viewBoxWidth = isMultiple ? 46 : 36;
  const viewBoxHeight = 36;
  const halfWidth = viewBoxWidth / 2;
  const halfHeight = viewBoxHeight / 2;

  return (
    <span
      className={`legend-impact-count ${isRegional ? "legend-impact-count--regional" : ""}`}
      data-digit-count={isMultiple ? "multiple" : "single"}
      aria-hidden="true"
    >
      <svg
        viewBox={`-${halfWidth} -${halfHeight} ${viewBoxWidth} ${viewBoxHeight}`}
        className="legend-impact-count-svg"
        aria-hidden="true"
        focusable="false"
      >
        <MapBadgeVectorLabel
          label={String(count)}
          targetHeight={isRegional ? 17.5 : 15}
          maxWidth={viewBoxWidth - 14}
        />
      </svg>
    </span>
  );
}

const TTC_LINES = [
  { id: "line-1", number: "1", name: "Line 1 Yonge-University" },
  { id: "line-2", number: "2", name: "Line 2 Bloor-Danforth" },
  { id: "line-4", number: "4", name: "Line 4 Sheppard" },
  { id: "line-5", number: "5", name: "Line 5 Eglinton" },
  { id: "line-6", number: "6", name: "Line 6 Finch West" },
];

const REGIONAL_LINES = [
  { id: "go-br", number: "BR", name: "Barrie Line" },
  { id: "go-ki", number: "KI", name: "Kitchener Line" },
  { id: "go-le", number: "LE", name: "Lakeshore East Line" },
  { id: "go-lw", number: "LW", name: "Lakeshore West Line" },
  { id: "go-mi", number: "MI", name: "Milton Line" },
  { id: "go-rh", number: "RH", name: "Richmond Hill Line" },
  { id: "go-st", number: "ST", name: "Stouffville Line" },
  { id: "up-express", number: "UP", name: "UP Express" },
];

const LINE_COLORS: Record<string, string> = {
  "line-1": "#F8C300",
  "line-2": "#00923F",
  "line-4": "#A21A68",
  "line-5": "#EB8738",
  "line-6": "#969594",
  "go-br": "#155BA0",
  "go-ki": "#138336",
  "go-le": "#EE2722",
  "go-lw": "#8B0A31",
  "go-mi": "#F47216",
  "go-rh": "#27ADEA",
  "go-st": "#774111",
  "up-express": "#4084CD",
};

export function LineLegend({ 
  mode = "ttc",
  onAlertClick, 
  onDelayClick,
  onClosureClick,
  onReducedSpeedZoneClick,
  onAdvisoryClick,
  onLineClick,
}: { 
  mode?: "ttc" | "regional";
  onAlertClick?: (lineId: string) => void;
  onDelayClick?: (lineId: string) => void;
  onClosureClick?: (lineId: string) => void;
  onReducedSpeedZoneClick?: (lineId: string) => void;
  onAdvisoryClick?: (lineId: string) => void;
  onLineClick: (lineId: string) => void;
}) {
  const { activeAlerts, delays, reducedSpeedZones, plannedClosures, lineStatuses, snapshot } = useDashboardData();
  const isRegional = mode === "regional";

  const dataLineIdFor = (lineId: string) => (isRegional
    ? lineId === "up-express"
      ? "regional-up"
      : `regional-${lineId.replace("go-", "")}`
    : lineId);
  const impactCountsFor = (lineId: string) => {
    const dataLineId = dataLineIdFor(lineId);
    return {
      alertCount: activeAlerts.filter((a) => a.lineId === dataLineId).length,
      delayCount: delays.filter((a) => a.lineId === dataLineId).length,
      rszCount: isRegional ? 0 : countReducedSpeedZones(reducedSpeedZones.filter((a) => a.lineId === dataLineId)),
      closureCount: plannedClosures.filter((c) => c.lineId === dataLineId).length,
      // GO/UP advisories (Unverified Notices): shown as TTC shows its Reduced Speed Zones, so the
      // line is never drawn as an all-clear.
      noticeCount: lineAdvisoryCount(lineStatuses.find((status) => status.id === dataLineId)),
    };
  };
  const impactKindCount = (lineId: string) => Object.values(impactCountsFor(lineId)).filter((count) => count > 0).length;

  // GO/UP icon slots are sized per legend column to the most icons any line in it shows (one
  // column of stacked icons, or a 2x2 grid), and dropped when none do, so the legend's edges
  // hug what is drawn and its backdrop sits evenly around it.
  const regionalSlotClass = (lines: { id: string }[]) => {
    const most = Math.max(0, ...lines.map((line) => impactKindCount(line.id)));
    return most === 0 ? null : most <= 2 ? "w-6" : "w-[48px]";
  };

  const renderLineItem = (line: { id: string; number: string; name: string }, slotClass: string | null = null) => {
    const dataLineId = dataLineIdFor(line.id);
    const { alertCount, delayCount, rszCount, closureCount, noticeCount } = impactCountsFor(line.id);

    const serviceImpactCount = alertCount + delayCount + rszCount + closureCount;
    const totalImpactCount = serviceImpactCount + noticeCount;
    const noticeLabel = unverifiedNoticeLabel(noticeCount);
    const statusDescription = [
      serviceImpactCount > 0 ? `${serviceImpactCount} service impacts` : null,
      noticeCount > 0 ? noticeLabel : null,
    ].filter(Boolean).join(", ") || "regular service";
    const tone = snapshot ? "unknown" : totalImpactCount > 0 ? "affected" : "good";

    const buttons: React.ReactNode[] = [];

    if (alertCount > 0) {
      buttons.push(
        <button
          type="button"
          key="alert"
          onClick={(e) => {
            e.stopPropagation();
            onAlertClick?.(dataLineId);
          }}
          className={`pointer-events-auto cursor-pointer text-red-500 bg-white/95 dark:bg-[#12151c] rounded-full shadow-lg border border-red-500/30 hover:bg-red-50 dark:hover:bg-red-950/30 hover:scale-110 transition-all flex items-center justify-center relative ${
            isRegional ? "w-6 h-6 shrink-0" : "p-1.5"
          }`}
          title={`View Alert for ${line.name}`}
          aria-label={`View Alert for ${line.name}`}
        >
          <ImpactTypeIcon kind="suspension" size={isRegional ? 15 : 17} />
          {alertCount > 1 && <LegendImpactCountBadge count={alertCount} isRegional={isRegional} />}
        </button>
      );
    }

    if (delayCount > 0) {
      buttons.push(
        <button
          type="button"
          key="delay"
          onClick={(e) => {
            e.stopPropagation();
            onDelayClick?.(dataLineId);
          }}
          className={`legend-delay-button pointer-events-auto cursor-pointer bg-white/95 dark:bg-[#12151c] rounded-full shadow-lg border hover:scale-110 transition-all flex items-center justify-center relative ${
            isRegional ? "w-6 h-6 shrink-0" : "p-1.5"
          }`}
          title={`View delay for ${line.name}`}
          aria-label={`View delay for ${line.name}`}
        >
          <ImpactTypeIcon kind="delay" size={isRegional ? 15 : 17} />
          {delayCount > 1 && <LegendImpactCountBadge count={delayCount} isRegional={isRegional} />}
        </button>
      );
    }

    if (rszCount > 0) {
      buttons.push(
        <button
          type="button"
          key="rsz"
          onClick={(e) => {
            e.stopPropagation();
            onReducedSpeedZoneClick?.(dataLineId);
          }}
          className={`legend-rsz-button pointer-events-auto cursor-pointer bg-white/95 dark:bg-[#12151c] rounded-full shadow-lg border hover:scale-110 transition-all flex items-center justify-center relative ${
            isRegional ? "w-6 h-6 shrink-0" : "p-1.5"
          }`}
          title={`View reduced speed zone for ${line.name}`}
          aria-label={`View reduced speed zone for ${line.name}`}
        >
          <ImpactTypeIcon kind="reduced-speed-zone" size={isRegional ? 15 : 17} />
          {rszCount > 1 && <LegendImpactCountBadge count={rszCount} isRegional={isRegional} />}
        </button>
      );
    }

    if (closureCount > 0) {
      buttons.push(
        <button
          type="button"
          key="closure"
          onClick={(e) => {
            e.stopPropagation();
            onClosureClick?.(dataLineId);
          }}
          className={`pointer-events-auto cursor-pointer text-blue-500 bg-white/95 dark:bg-[#12151c] rounded-full shadow-lg border border-blue-500/30 hover:bg-blue-50 dark:hover:bg-blue-950/30 hover:scale-110 transition-all flex items-center justify-center relative ${
            isRegional ? "w-6 h-6 shrink-0" : "p-1.5"
          }`}
          title={`View Closure for ${line.name}`}
          aria-label={`View Closure for ${line.name}`}
        >
          <ImpactTypeIcon kind="planned-closure" size={isRegional ? 15 : 17} />
          {closureCount > 1 && <LegendImpactCountBadge count={closureCount} isRegional={isRegional} />}
        </button>
      );
    }

    if (noticeCount > 0) {
      buttons.push(
        <button
          type="button"
          key="notice"
          onClick={(e) => {
            e.stopPropagation();
            (onAdvisoryClick ?? onLineClick)(dataLineId);
          }}
          className={`pointer-events-auto cursor-pointer text-sky-600 dark:text-sky-400 bg-white/95 dark:bg-[#12151c] rounded-full shadow-lg border border-sky-500/30 hover:bg-sky-50 dark:hover:bg-sky-950/30 hover:scale-110 transition-all flex items-center justify-center relative ${
            isRegional ? "w-6 h-6 shrink-0" : "p-1.5"
          }`}
          title={`View ${line.name} Unverified Notices`}
          aria-label={`${line.name}: ${noticeLabel}`}
        >
          <Info size={isRegional ? 15 : 17} strokeWidth={2.5} aria-hidden="true" />
          {noticeCount > 1 && <LegendImpactCountBadge count={noticeCount} isRegional={isRegional} />}
        </button>
      );
    }

    const renderIconsContainer = () => {
      if (!isRegional) {
        return (
          <div className="h-[40px] flex items-center gap-1.5 justify-end">
            {buttons}
          </div>
        );
      }

      const count = buttons.length;
      if (!slotClass) return null;
      if (count === 0) {
        return <div className={`${slotClass} h-[48px] shrink-0`} aria-hidden="true" />;
      }

      if (count === 1) {
        return (
          <div className={`${slotClass} h-[48px] flex items-center justify-end shrink-0`}>
            {buttons[0]}
          </div>
        );
      }

      if (count === 2) {
        return (
          <div className={`${slotClass} h-[48px] flex flex-col justify-center items-end gap-0.5 shrink-0`}>
            {buttons[0]}
            {buttons[1]}
          </div>
        );
      }

      if (count === 3) {
        return (
          <div className={`${slotClass} h-[48px] grid grid-cols-2 gap-0.5 items-center justify-items-center shrink-0`}>
            <div className="col-span-2 flex justify-center">
              {buttons[0]}
            </div>
            <div>{buttons[1]}</div>
            <div>{buttons[2]}</div>
          </div>
        );
      }

      return (
        <div className={`${slotClass} h-[48px] grid grid-cols-2 gap-0.5 items-center justify-items-center shrink-0`}>
          <div>{buttons[0]}</div>
          <div>{buttons[1]}</div>
          <div>{buttons[2]}</div>
          <div>{buttons[3]}</div>
        </div>
      );
    };

    const ttcBadgeColors = transitLineBadgeColors(line.id);
    const ttcBadgeStyle = {
      "--desktop-legend-badge-fill-color": ttcBadgeColors.backgroundColor,
      "--desktop-legend-badge-number-color": ttcBadgeColors.color,
    } as CSSProperties;

    return (
      <div
        key={line.id}
        className={isRegional ? "flex items-center gap-2 min-w-0" : "contents"}
      >
        {renderIconsContainer()}

        {isRegional && (
          <div
            className="legend-line-segment relative shrink-0 flex items-center justify-center rounded-none overflow-hidden"
            style={{
              backgroundColor: LINE_COLORS[line.id] ?? "#64748b",
              width: "15px",
              height: "36px",
            }}
            aria-hidden="true"
          >
            {line.id === "up-express" && (
              <svg
                className="absolute inset-0 w-full h-full pointer-events-none z-0"
                viewBox="0 0 15 36"
                fill="none"
              >
                <line
                  x1="7.5"
                  y1="0"
                  x2="7.5"
                  y2="36"
                  stroke="#ffffff"
                  strokeWidth="2"
                  strokeDasharray="8 3"
                />
              </svg>
            )}
            <span
              className="rounded-full bg-white shrink-0 relative z-10"
              style={{
                width: "11px",
                height: "11px",
                border: "2px solid #000000",
              }}
            />
          </div>
        )}

        {isRegional ? (
          <span
            className={`desktop-legend-route-badge desktop-legend-route-badge--regional service-tone-${tone} shrink-0 cursor-pointer pointer-events-auto`}
            aria-hidden="true"
            onClick={(event) => {
              event.stopPropagation();
              onLineClick(dataLineId);
            }}
          >
            <span
              className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-[4px] text-[18px] font-extrabold leading-none text-white opacity-95"
              style={{ backgroundColor: LINE_COLORS[line.id] ?? "#64748b" }}
              aria-hidden="true"
            >
              {line.number}
            </span>
          </span>
        ) : (
          <span
            className={`desktop-legend-route-badge desktop-legend-route-badge--ttc service-tone-${tone} opacity-95 shrink-0 cursor-pointer pointer-events-auto`}
            style={ttcBadgeStyle}
            aria-hidden="true"
            onClick={(event) => {
              event.stopPropagation();
              onLineClick(dataLineId);
            }}
          >
            <span className="desktop-legend-route-number">{line.number}</span>
          </span>
        )}
        <button
          type="button"
          className={`desktop-legend-line-button service-tone-${tone}`}
          onClick={(event) => {
            event.stopPropagation();
            onLineClick(dataLineId);
          }}
          aria-label={`View all service impacts for ${line.name}: ${snapshot ? "current status unknown" : statusDescription}`}
        >
          <span
            className={`legend-line-name font-subway text-black dark:text-white drop-shadow-md font-bold tracking-normal whitespace-nowrap leading-none ${
              isRegional ? "text-[22px]" : "text-[24px]"
            }`}
          >
            {line.name}
          </span>
          <span className="desktop-legend-status-chip" aria-hidden="true">
            {snapshot ? <Info size={13} aria-label="Current status unknown" /> : totalImpactCount > 0 ? (
              <>
                <Info size={13} strokeWidth={2.5} />
                <span>{totalImpactCount}</span>
              </>
            ) : (
              <Check size={13} strokeWidth={3} />
            )}
          </span>
        </button>
      </div>
    );
  };

  const REGULAR_SERVICE_GREY = "#94a3b8";
  const LIMITED_SERVICE_GREY = "#8292a7";

  const renderLimitedServiceItem = (slotClass: string | null) => (
    <div key="limited-service" className="legend-service-key flex items-center gap-2 min-w-0">
      {slotClass ? <div className={`${slotClass} h-[48px] shrink-0`} aria-hidden="true" /> : null}
      <div
        className="legend-line-segment relative shrink-0 flex items-center justify-center rounded-none overflow-hidden"
        style={{
          backgroundColor: LIMITED_SERVICE_GREY,
          width: "64px",
          height: "15px",
        }}
        aria-hidden="true"
      >
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none z-0"
          viewBox="0 0 64 15"
          fill="none"
        >
          <line
            x1="0"
            y1="7.5"
            x2="64"
            y2="7.5"
            stroke="#ffffff"
            strokeWidth="2"
            strokeDasharray="8 3"
          />
        </svg>
      </div>
      <span className="legend-line-name font-subway text-black dark:text-white drop-shadow-md font-bold tracking-normal whitespace-nowrap text-[22px] leading-none">
        Limited Service
      </span>
    </div>
  );

  const renderRegularServiceItem = (slotClass: string | null) => (
    <div key="regular-service" className="legend-service-key flex items-center gap-2 min-w-0">
      {slotClass ? <div className={`${slotClass} h-[48px] shrink-0`} aria-hidden="true" /> : null}
      <div
        className="legend-line-segment relative shrink-0 flex items-center justify-center rounded-none overflow-hidden"
        style={{
          backgroundColor: REGULAR_SERVICE_GREY,
          width: "64px",
          height: "15px",
        }}
        aria-hidden="true"
      />
      <span className="legend-line-name font-subway text-black dark:text-white drop-shadow-md font-bold tracking-normal whitespace-nowrap text-[22px] leading-none">
        Regular Service
      </span>
    </div>
  );

  const leftSlotClass = isRegional ? regionalSlotClass(REGIONAL_LINES.filter((_, index) => index % 2 === 0)) : null;
  const rightSlotClass = isRegional ? regionalSlotClass(REGIONAL_LINES.filter((_, index) => index % 2 === 1)) : null;
  const regionalRows = [
    [REGIONAL_LINES[0], REGIONAL_LINES[1]],
    [REGIONAL_LINES[2], REGIONAL_LINES[3]],
    [REGIONAL_LINES[4], REGIONAL_LINES[5]],
    [REGIONAL_LINES[6], REGIONAL_LINES[7]],
  ];

  return (
    <div
      className={`select-none pointer-events-none ${
        isRegional
          ? "grid grid-cols-[max-content_max-content] gap-x-3 gap-y-2.5"
          : "grid grid-cols-[repeat(3,max-content)] items-center gap-2.5"
      }`}
    >
      {isRegional ? (
        <>
          {regionalRows.map(([leftLine, rightLine], idx) => (
            <React.Fragment key={idx}>
              {renderLineItem(leftLine, leftSlotClass)}
              {renderLineItem(rightLine, rightSlotClass)}
            </React.Fragment>
          ))}
          {renderLimitedServiceItem(leftSlotClass)}
          {renderRegularServiceItem(rightSlotClass)}
        </>
      ) : (
        TTC_LINES.map((line) => renderLineItem(line))
      )}
    </div>
  );
}
