"use client";

import { useDashboardData } from "../app/DataContext";

import { Bus, ChevronDown, ChevronRight, LoaderCircle } from "lucide-react";
import { Fragment, useEffect, useId, useMemo, useState } from "react";
import {
  buildPinnedSurfaceGroups,
  emptySurfaceArrivalSnapshot,
  filterActiveSurfaceArrivals,
  formatSurfaceArrivalClockTime,
  formatSurfaceArrivalTileLabel,
  getSurfaceArrivalDelayMinutes,
  getSurfaceArrivals,
  groupSurfaceArrivals,
  groupSurfaceArrivalsByBay,
  isSurfaceArrivalDue,
  isSurfaceGroupPinned,
  parseSurfaceRouteDetails,
  surfaceModeSections,
  surfacePinToggleId,
  surfaceRowPinLabel,
  shouldUseDetailedSurfaceArrivalCountdown,
  SURFACE_ARRIVAL_COUNTDOWN_TICK_MS,
  surfaceSourceSummary,
  type SurfaceArrivalGroup,
  type SurfaceArrivalMode,
  type SurfaceArrivalSnapshot,
} from "../app/surface-arrivals";
import { useArrivalLinePins } from "../hooks/useArrivalLinePins";
import { CountPill } from "./CountPill";
import { SurfaceGroupHeading } from "./SurfaceGroupHeading";
import { handleStationSectionClick } from "./disclosure-motion";
import { STARRED_SHADING_SIDES, starredShadingBottom } from "./starred-shading";
import { ArrivalLinePinButton } from "./ArrivalLinePinButton";
import { ArrivalTileSourceIndicator } from "./ArrivalTileSourceIndicator";
import { ArrivalSourceBadge } from "./ArrivalSourceBadge";
import { ArrivalDelayBadge } from "./ArrivalDelayBadge";
import { torontoCalendarDayOffset } from "../app/toronto-date";
import { ttcRouteBadgeStyle } from "../app/ttc-route-badge";
import { recentSurfaceSnapshots, rememberSurfaceSnapshot, surfaceSnapshotKey } from "../app/station-request-lifecycle";
import {
  bayNumberFromPlatform,
  cachedStationBays,
  loadStationBays,
  stationBayStopCode,
  type StationBayIndex,
} from "../app/station-bays";
import { pollWhileVisible } from "../app/visible-polling";

const REFRESH_MS = 15_000;

type Props = {
  networkId: "ttc" | "regional";
  stationId: string;
  className?: string;
  /** Opens a stop's departures (a bay sign's stop number); without it the number is plain text. */
  onOpenSurfaceStop?: (stopCode: string) => void;
};

/**
 * A TTC station bay's sign over its routes (plan 13, S7 review): the bay sign
 * as on the Map View's station plans and in TTC stations, "Bus Bay 2" or
 * "Streetcar Bay 6", and the bay's stop number, which opens that stop's departures. Shown only
 * for a plain bay number at a TTC station; the stop number only when the bay
 * index names exactly one stop for it.
 */
export function SurfaceBayHeader({
  bay,
  mode,
  stopCode,
  onOpenStop,
  compact = false,
}: {
  bay: string;
  mode: SurfaceArrivalMode;
  stopCode: string | null;
  onOpenStop?: (stopCode: string) => void;
  compact?: boolean;
}) {
  const name = `${mode === "streetcar" ? "Streetcar" : "Bus"} Bay ${bay}`;
  return (
    <div className={`surface-bay-header flex min-w-0 items-center gap-2.5${compact ? " is-compact" : ""}`} data-surface-bay-header={bay}>
      <span className="surface-bay-sign" aria-hidden="true">
        <span className="surface-bay-sign-word">Bay</span>
        <span className="surface-bay-sign-number">{bay}</span>
      </span>
      <span className="min-w-0 truncate text-sm font-bold text-slate-900 dark:text-white">{name}</span>
      {stopCode ? (
        onOpenStop ? (
          <button
            type="button"
            className="surface-bay-stop-link ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-1 text-blue-700 hover:bg-blue-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-500 dark:text-sky-300 dark:hover:bg-sky-400/10"
            onClick={() => onOpenStop(stopCode)}
            aria-label={`${name}: open stop ${stopCode} departures`}
          >
            Stop {stopCode}
            <ChevronRight size={15} strokeWidth={2.5} aria-hidden="true" />
          </button>
        ) : (
          <span className="surface-bay-stop-link ml-auto shrink-0 text-slate-500 dark:text-slate-400">Stop {stopCode}</span>
        )
      ) : null}
    </div>
  );
}

/**
 * One route and direction with its arrival tiles, in the station Train Arrivals
 * tile design. Also used by the surface stop panel (plan 13, S3), which has no
 * pins, no bay line and marks times after Toronto midnight "Tomorrow".
 */
export function SurfaceRouteCard({
  group,
  networkId,
  isPinned = false,
  isHoveredPin = false,
  onHoverPinChange,
  onTogglePin,
  stationName,
  tick,
  subtitle,
  showDay = false,
  shadedByGroup = false,
  modeShownAbove = false,
  bayShownAbove = false,
}: {
  group: SurfaceArrivalGroup;
  networkId: "ttc" | "regional";
  isPinned?: boolean;
  isHoveredPin?: boolean;
  onHoverPinChange?: (hovered: boolean) => void;
  onTogglePin?: () => void;
  stationName: string;
  tick: number;
  /** Replaces the mode/direction/bay line under the destination. */
  subtitle?: string;
  /** Adds "Tomorrow" to a time on a later Toronto calendar day. */
  showDay?: boolean;
  /** The Starred block around it has the gold shading. */
  shadedByGroup?: boolean;
  /** A mode heading above names the mode, so the meta line leaves it out. */
  modeShownAbove?: boolean;
  /** A bay sign above, itself under a mode heading, names the bay: the meta line is the direction alone. */
  bayShownAbove?: boolean;
}) {
  const details = parseSurfaceRouteDetails(group, networkId);
  const meta = subtitle ?? (bayShownAbove
    ? details.direction
    : modeShownAbove ? details.metaSubtitleWithoutMode : details.metaSubtitle);
  const hasArrivals = group.arrivals.length > 0;
  const hasLive = group.arrivals.some((arrival) => arrival.status === "live");
  const hasScheduled = group.arrivals.some((arrival) => arrival.status === "scheduled");
  const groupSourceLabel = !hasArrivals
    ? "Unavailable"
    : hasLive
      ? hasScheduled ? "Mixed" : "Live"
      : "Scheduled";

  return (
    <article
      // The starred shading's even room (starred-shading.ts). The top is trimmed by the space above
      // the route name's letters, which is larger at its sm: size.
      className={`flex flex-col gap-2 rounded-lg pt-[10px] sm:pt-[8px] ${STARRED_SHADING_SIDES} ${starredShadingBottom(hasArrivals)} transition-colors duration-200 ${
        shadedByGroup
          ? "bg-transparent"
          : isPinned
          ? "bg-amber-500/[0.08] dark:bg-amber-400/[0.07]"
          : isHoveredPin
            ? "bg-amber-500/[0.03] dark:bg-amber-400/[0.03]"
            : "bg-transparent"
      }`}
      data-surface-route={group.route}
      data-surface-mode={group.mode}
      data-pinned-route={isPinned ? "true" : "false"}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`inline-flex h-8 min-w-8 shrink-0 items-center justify-center rounded-md px-1.5 text-xs font-bold shadow-sm ${
              networkId === "regional" ? "bg-emerald-700 text-white" : ""
            }`}
            style={networkId === "regional" ? undefined : ttcRouteBadgeStyle(group.route)}
          >
            {details.branchCode}
          </span>
          <div className="min-w-0 flex-1">
            <strong className="block truncate text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              {details.displayRouteName}
            </strong>
            {details.destinationTarget ? (
              // Long branch names wrap to a second line instead of running into the badge.
              <p
                className="mt-0.5 line-clamp-2 break-words text-xs font-medium leading-snug text-slate-600 dark:text-slate-300"
                title={details.destinationTarget}
              >
                {details.destinationTarget}
              </p>
            ) : null}
            {meta ? (
              <p className="mt-0.5 truncate text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                {meta}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 self-center">
          <ArrivalSourceBadge label={groupSourceLabel} />
          {onTogglePin && onHoverPinChange ? (
            <ArrivalLinePinButton
              pinned={isPinned}
              hovered={isHoveredPin}
              onHoverChange={onHoverPinChange}
              lineLabel={surfaceRowPinLabel(group, networkId)}
              stationName={stationName || "Station"}
              onToggle={onTogglePin}
            />
          ) : null}
        </div>
      </div>

      {hasArrivals ? (
        <div className="mt-2 grid grid-cols-3 gap-2">
          {group.arrivals.map((arrival, index) => {
            const detailedCountdown = index === 0 && shouldUseDetailedSurfaceArrivalCountdown(arrival, tick);
            const due = isSurfaceArrivalDue(arrival, tick);
            const clockTime = formatSurfaceArrivalClockTime(arrival.predictedAt || arrival.scheduledAt);
            const scheduledClockTime = formatSurfaceArrivalClockTime(arrival.scheduledAt);
            const delayMinutes = getSurfaceArrivalDelayMinutes(arrival, tick);
            const delayed = delayMinutes !== null;
            const isCountdown = detailedCountdown && !due;
            const tomorrow = showDay
              && torontoCalendarDayOffset(Date.parse(arrival.predictedAt || arrival.scheduledAt || ""), tick) === 1;
            const arrivalLabelClassName = isCountdown
              ? "whitespace-nowrap text-base sm:text-lg font-bold leading-none tracking-tight tabular-nums"
              : "text-base sm:text-lg font-bold leading-none";
            const arrivalTileClassName = [
              "surface-departure-tile relative flex min-h-[62px] sm:min-h-[66px] flex-col items-center justify-center rounded-md border px-1.5 pt-4 pb-1.5 text-center transition-colors",
              due
                ? "border-red-400/80 bg-red-900/85 text-red-50 shadow-[0_0_0_1px_rgba(248,113,113,0.25)]"
                : delayed
                  ? "border-orange-400/60 bg-orange-500/10 text-slate-900 shadow-[0_0_0_1px_rgba(251,146,60,0.12)] dark:border-orange-400/45 dark:bg-orange-400/10 dark:text-white"
                : detailedCountdown
                  ? "border-emerald-400/35 bg-emerald-500/10 text-slate-900 shadow-[0_0_0_1px_rgba(52,211,153,0.12)] dark:border-emerald-400/25 dark:bg-emerald-400/10 dark:text-white"
                  : "border-black/10 bg-slate-950/[0.03] text-slate-900 dark:border-white/10 dark:bg-[#0f1117] dark:text-white",
            ].join(" ");

            return (
              <div
                key={index}
                data-arrival-due={due ? "true" : "false"}
                data-departure-status={arrival.status}
                className={arrivalTileClassName}
              >
                <ArrivalTileSourceIndicator status={arrival.status} isDue={due} size={12} />
                {delayMinutes !== null ? (
                  <ArrivalDelayBadge delayMinutes={delayMinutes} isDue={due} />
                ) : null}
                <strong className={arrivalLabelClassName}>
                  {formatSurfaceArrivalTileLabel(arrival, { detailedCountdown, now: tick })}
                </strong>
                {clockTime && (
                  <span className="mt-1 flex items-center justify-center gap-1.5 text-xs font-semibold tabular-nums">
                    {delayed && scheduledClockTime ? (
                      <span className={due
                        ? "whitespace-nowrap text-red-100/55 line-through decoration-current"
                        : "whitespace-nowrap text-slate-500/75 line-through decoration-current dark:text-slate-500"}
                      >
                        {scheduledClockTime}
                      </span>
                    ) : null}
                    <span className={due
                      ? "whitespace-nowrap text-red-100/80"
                      : "whitespace-nowrap text-slate-500 dark:text-slate-400"}
                    >
                      {clockTime}
                    </span>
                  </span>
                )}
                {tomorrow ? (
                  <span className="mt-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                    Tomorrow
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="py-2.5 flex items-center justify-center text-center">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Arrival predictions unavailable
          </p>
        </div>
      )}
    </article>
  );
}

export function SurfaceConnectionsSection({ networkId, stationId, className, onOpenSurfaceStop }: Props) {
  const dashboard = useDashboardData();
  const headingId = useId();
  const { pinnedLineIds, togglePin } = useArrivalLinePins(networkId, stationId);
  const [hoveredPinRoute, setHoveredPinRoute] = useState<string | null>(null);


  const [snapshot, setSnapshot] = useState<SurfaceArrivalSnapshot>(() =>
    recentSurfaceSnapshots.get(surfaceSnapshotKey(networkId, stationId)) ?? emptySurfaceArrivalSnapshot(networkId, stationId),
  );
  const [loading, setLoading] = useState(() => !recentSurfaceSnapshots.get(surfaceSnapshotKey(networkId, stationId)));
  const [tick, setTick] = useState(() => Date.now());

  useEffect(() => {
    let mounted = true;
    let latestRead = 0;
    let shownRead = 0;

    async function load() {
      const read = ++latestRead;
      try {
        const result = await getSurfaceArrivals(networkId, stationId);
        // A slow read never replaces what a later one brought.
        if (mounted && read > shownRead) {
          shownRead = read;
          rememberSurfaceSnapshot(networkId, stationId, result);
          setSnapshot(result);
          setLoading(false);
        }
      } catch {
        if (mounted) {
          setSnapshot(emptySurfaceArrivalSnapshot(networkId, stationId));
          setLoading(false);
        }
      }
    }

    load();
    const stopPolling = pollWhileVisible(load, REFRESH_MS);
    return () => {
      mounted = false;
      stopPolling();
    };
  }, [networkId, stationId]);

  useEffect(() => {
    const timer = window.setInterval(() => setTick(Date.now()), SURFACE_ARRIVAL_COUNTDOWN_TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  const activeArrivals = useMemo(
    () => filterActiveSurfaceArrivals(snapshot.arrivals, tick),
    [snapshot.arrivals, tick],
  );

  const allGroups = useMemo(
    () => groupSurfaceArrivals(snapshot.arrivals, activeArrivals),
    [snapshot.arrivals, activeArrivals],
  );

  // Streetcars, then buses, each by bay. A TTC bay with a plain number gets a sign, and (from the
  // station bay index, loaded once when a station has bays) its stop number. Starred routes stay in
  // the summary, open or closed, so the body lists only the others. A signed bay whose routes are
  // all starred keeps its sign, which holds the link to its stop.
  const modeSections = useMemo(
    () => surfaceModeSections(allGroups)
      .map(({ mode, items }) => ({
        mode,
        bays: groupSurfaceArrivalsByBay(items)
          .map((section) => ({
            bayKey: section.bayKey,
            bay: networkId === "ttc" ? bayNumberFromPlatform(section.groups[0]?.bayPlatform) : null,
            groups: section.groups.filter((group) => !isSurfaceGroupPinned(group, pinnedLineIds)),
          }))
          .filter((section) => section.groups.length > 0 || section.bay),
      }))
      .filter((section) => section.bays.length > 0),
    [allGroups, networkId, pinnedLineIds],
  );
  const hasBaySigns = modeSections.some((section) => section.bays.some(({ bay }) => bay));
  const [bayIndexData, setBayIndexData] = useState<StationBayIndex | null>(cachedStationBays);
  useEffect(() => {
    if (!hasBaySigns || bayIndexData) return;
    let cancelled = false;
    loadStationBays().then((loaded) => {
      if (!cancelled) setBayIndexData(loaded);
    }, () => {
      // Without the index the signs still show; only the stop link waits.
    });
    return () => { cancelled = true; };
  }, [bayIndexData, hasBaySigns]);

  const pinnedGroups = useMemo(
    () => buildPinnedSurfaceGroups(allGroups, snapshot.arrivals, pinnedLineIds, networkId),
    [allGroups, snapshot.arrivals, pinnedLineIds, networkId],
  );

  if (dashboard.snapshot) return <p className="p-3 text-sm text-slate-500" data-station-section="surface-connections">Surface arrivals unavailable — reconnect for current information.</p>;

  return (
    <details
      onClick={handleStationSectionClick}
      className={`station-section surface-connections-details w-full rounded-lg border border-black/10 bg-slate-50 p-3 dark:border-white/10 dark:bg-white/5${className ? ` ${className}` : ""}`}
      data-station-section="surface-connections"
    >
      <summary className="surface-connections-summary block cursor-pointer list-none">
        <div className="flex items-center justify-between gap-2">
          <div className="station-subsection-header flex items-center gap-2.5 min-w-0">
            <span className="w-1 h-4 rounded-full bg-logo-blue shrink-0 shadow-[0_0_4px_rgba(129,201,255,0.35)]" aria-hidden="true" />
            <Bus size={20} className="shrink-0 text-slate-700 dark:text-slate-300" aria-hidden="true" />
            <span className="text-lg font-bold text-slate-900 dark:text-white truncate">Surface Connections</span>
            {!loading && (
              <CountPill tone="neutral" count={allGroups.length} />
            )}
          </div>
          <ChevronDown
            size={18}
            className="surface-connections-chevron station-section-chevron shrink-0 text-slate-500 dark:text-slate-300"
            aria-hidden="true"
          />
        </div>
        <p className="mt-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          {loading
            ? "Checking station connections"
            : surfaceSourceSummary(snapshot)}
        </p>

        {!loading && pinnedGroups.length > 0 && (
          <div
            role="region"
            aria-labelledby={`${headingId}-starred`}
            className="surface-connections-starred mt-2.5"
            onClick={(event) => {
              // The cards sit in the summary, whose native toggle would open or close without motion.
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            <SurfaceGroupHeading id={`${headingId}-starred`} group="starred" networkId={networkId} />
            {/* One gold block joined to the band, however many routes are starred. */}
            <div className="flex flex-col rounded-b-lg bg-amber-500/[0.08] dark:bg-amber-400/[0.07]">
              {pinnedGroups.map((group, index) => (
                <Fragment key={group.key}>
                  {index > 0 ? <div className="station-arrival-line-divider" aria-hidden="true" /> : null}
                  <SurfaceRouteCard
                    group={group}
                    networkId={networkId}
                    isPinned={true}
                    shadedByGroup
                    isHoveredPin={hoveredPinRoute === group.key}
                    onHoverPinChange={(hovered) => setHoveredPinRoute(hovered ? group.key : null)}
                    onTogglePin={() => togglePin(surfacePinToggleId(group, pinnedLineIds))}
                    stationName={snapshot.stationName || "Station"}
                    tick={tick}
                  />
                </Fragment>
              ))}
            </div>
          </div>
        )}
      </summary>

      <div className="station-section-body">
        <div className="station-section-content surface-connections-content">
          {loading ? (
            <div className="flex min-h-16 items-center justify-center rounded-md border border-black/10 bg-white/60 dark:border-white/10 dark:bg-black/10">
              <LoaderCircle size={19} className="animate-spin text-slate-500" aria-label="Loading surface connections" />
            </div>
          ) : allGroups.length > 0 ? (
            <div className="flex flex-col gap-5" aria-label="Upcoming surface connection arrivals">
              {modeSections.map(({ mode, bays }) => (
                <section
                  key={mode}
                  className="flex flex-col gap-3"
                  aria-labelledby={`${headingId}-${mode}`}
                  data-surface-mode-section={mode}
                >
                  <SurfaceGroupHeading id={`${headingId}-${mode}`} group={mode} networkId={networkId} />
                  {bays.map((baySection, bayIndex) => (
                    <Fragment key={baySection.bayKey}>
                      {bayIndex > 0 ? (
                        <div
                          aria-hidden="true"
                          className="station-arrival-line-divider"
                          data-arrival-line-divider
                        />
                      ) : null}
                      <div className="flex flex-col gap-2" data-surface-bay={baySection.bayKey}>
                        {baySection.bay ? (
                          <SurfaceBayHeader
                            bay={baySection.bay}
                            mode={mode}
                            stopCode={stationBayStopCode(bayIndexData, stationId, baySection.bay)}
                            onOpenStop={onOpenSurfaceStop}
                          />
                        ) : null}
                        {baySection.groups.length === 0 ? (
                          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Starred routes shown above</p>
                        ) : null}
                        {baySection.groups.map((group, groupIndex) => (
                          <Fragment key={group.key}>
                            {groupIndex > 0 ? (
                              <div
                                aria-hidden="true"
                                className="station-arrival-line-divider my-0.5 opacity-60"
                                data-arrival-line-divider
                              />
                            ) : null}
                            <SurfaceRouteCard
                              group={group}
                              networkId={networkId}
                              isPinned={false}
                              isHoveredPin={hoveredPinRoute === group.key}
                              onHoverPinChange={(hovered) => setHoveredPinRoute(hovered ? group.key : null)}
                              onTogglePin={() => togglePin(surfacePinToggleId(group, pinnedLineIds))}
                              stationName={snapshot.stationName || "Station"}
                              tick={tick}
                              modeShownAbove
                              bayShownAbove={Boolean(baySection.bay)}
                            />
                          </Fragment>
                        ))}
                      </div>
                    </Fragment>
                  ))}
                </section>
              ))}
            </div>
          ) : (
            <p className="my-4 text-center text-xs font-semibold text-slate-500 dark:text-slate-400">
              {snapshot.message}
            </p>
          )}
          {!loading && (snapshot.availability === "available" || allGroups.length > 0) ? (
            <p className="mt-2 text-[10px] font-semibold leading-relaxed text-slate-500 dark:text-slate-400">
              Surface routes stay off the schematic map. Bay and platform labels are source-published and are never inferred by proximity.
            </p>
          ) : null}
        </div>
      </div>
    </details>
  );
}
