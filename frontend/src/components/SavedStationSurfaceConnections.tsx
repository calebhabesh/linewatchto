"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Bus, ChevronDown } from "lucide-react";
import { useDashboardData } from "../app/DataContext";
import {
  buildPinnedSurfaceGroups,
  emptySurfaceArrivalSnapshot,
  filterActiveSurfaceArrivals,
  getSurfaceArrivals,
  groupSurfaceArrivals,
  surfaceModeSections,
  type SurfaceArrivalSnapshot,
} from "../app/surface-arrivals";
import { recentSurfaceSnapshots, rememberSurfaceSnapshot, surfaceSnapshotKey } from "../app/station-request-lifecycle";
import { buildSurfaceBoardRows, surfaceBoardRow, type SurfaceBoardRow } from "../app/saved-station-board";
import { ttcRouteBadgeStyle } from "../app/ttc-route-badge";
import { InlineCount } from "./InlineCount";
import { SurfaceGroupHeading } from "./SurfaceGroupHeading";
import { SavedStationBoardStar, SavedStationBoardTile } from "./SavedStationBoardRows";
import { pollWhileVisible } from "../app/visible-polling";

const REFRESH_MS = 15_000;

/**
 * A station board's Surface Connections: one row per route and direction with
 * the board's three tiles, each with a star. Starred rows always show, so a
 * long list's few routes that matter stay in view; opening grows the other
 * routes in below them under Streetcars and Buses headings, the starred rows
 * staying where they are under a Starred heading, open or closed, and naming
 * their own mode. It is left out
 * when the station has no connections listed. A star is one route and
 * direction (`surfaceRowPinId`), shared with the station panel.
 */
export function SavedStationSurfaceConnections({
  networkId,
  stationId,
  stationName,
  now,
  pinnedLineIds,
  onTogglePin,
}: {
  networkId: "ttc" | "regional";
  stationId: string;
  stationName: string;
  now: number;
  pinnedLineIds: string[];
  onTogglePin: (lineId: string) => void;
}) {
  const dashboard = useDashboardData();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<SurfaceArrivalSnapshot | null>(
    () => recentSurfaceSnapshots.get(surfaceSnapshotKey(networkId, stationId)) ?? null,
  );
  const offline = Boolean(dashboard.snapshot);

  useEffect(() => {
    if (offline) return;
    let mounted = true;
    let latestRead = 0;
    let shownRead = 0;
    async function load() {
      const read = ++latestRead;
      try {
        const result = await getSurfaceArrivals(networkId, stationId);
        // A slow read never replaces what a later one brought.
        if (!mounted || read < shownRead) return;
        shownRead = read;
        rememberSurfaceSnapshot(networkId, stationId, result);
        setSnapshot(result);
      } catch {
        if (mounted) setSnapshot(emptySurfaceArrivalSnapshot(networkId, stationId));
      }
    }
    void load();
    const stopPolling = pollWhileVisible(load, REFRESH_MS);
    return () => {
      mounted = false;
      stopPolling();
    };
  }, [networkId, offline, stationId]);

  const groups = useMemo(
    () => snapshot ? groupSurfaceArrivals(snapshot.arrivals, filterActiveSurfaceArrivals(snapshot.arrivals, now)) : [],
    [snapshot, now],
  );
  const rows = useMemo(
    () => buildSurfaceBoardRows(groups, { networkId, now, pinnedLineIds }),
    [groups, networkId, now, pinnedLineIds],
  );
  const starredRows = useMemo(
    () => snapshot
      ? buildPinnedSurfaceGroups(groups, snapshot.arrivals, pinnedLineIds, networkId).map((group) => surfaceBoardRow(group, { networkId, now, pinnedLineIds }))
      : [],
    [groups, snapshot, pinnedLineIds, networkId, now],
  );
  const otherSections = useMemo(() => surfaceModeSections(rows.filter((row) => !row.pinned)), [rows]);

  // Offline, or nothing listed: no section, rather than an empty one.
  if (offline || !snapshot || (rows.length === 0 && starredRows.length === 0)) return null;

  return (
    <section className="saved-station-surface" data-station-section="surface-connections" aria-label={`Surface connections at ${stationName}`}>
      <button
        type="button"
        className="saved-station-surface-toggle"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        <Bus size={16} aria-hidden="true" />
        <span>Surface Connections</span>
        <InlineCount count={rows.length} />
        <ChevronDown className="saved-station-surface-chevron" size={15} aria-hidden="true" />
      </button>
      {starredRows.length > 0 ? (
        <section className="saved-station-surface-group is-starred" aria-labelledby={`${listId}-starred`}>
          <SurfaceGroupHeading id={`${listId}-starred`} group="starred" networkId={networkId} compact />
          <SurfaceRows rows={starredRows} networkId={networkId} stationName={stationName} onTogglePin={onTogglePin} />
        </section>
      ) : null}
      <div id={listId} className={`saved-station-surface-list${open ? " is-open" : ""}`} inert={!open}>
        <div className="saved-station-surface-list-inner">
          {otherSections.map(({ mode, items }) => (
            <section key={mode} className="saved-station-surface-group" aria-labelledby={`${listId}-${mode}`} data-surface-mode-section={mode}>
              <SurfaceGroupHeading id={`${listId}-${mode}`} group={mode} networkId={networkId} compact />
              <SurfaceRows rows={items} networkId={networkId} stationName={stationName} onTogglePin={onTogglePin} modeShownAbove />
            </section>
          ))}
        </div>
      </div>
    </section>
  );
}

function SurfaceRows({
  rows,
  networkId,
  stationName,
  onTogglePin,
  modeShownAbove = false,
}: {
  rows: SurfaceBoardRow[];
  networkId: "ttc" | "regional";
  stationName: string;
  onTogglePin: (lineId: string) => void;
  /** A mode heading above names the mode, so the meta line leaves it out. */
  modeShownAbove?: boolean;
}) {
  return (
    <div className="saved-station-board-rows saved-station-surface-rows">
      {rows.map((row) => (
        <div
          key={row.key}
          role="group"
          aria-label={row.accessibleName}
          className="saved-station-board-row saved-station-surface-row"
          data-surface-route={row.route}
          data-pinned-route={row.pinned ? "true" : "false"}
        >
          {/* The star sits in the train rows' star column; same names as the station panel's pin. */}
          <SavedStationBoardStar
            pinned={row.pinned}
            label={row.pinLabel}
            stationName={stationName}
            onToggle={() => onTogglePin(row.pinToggleId)}
          />
          <span className="saved-station-surface-badge-slot" aria-hidden="true">
            <span
              className={`saved-station-surface-badge${networkId === "regional" ? " is-go-bus" : ""}`}
              style={networkId === "regional" ? undefined : ttcRouteBadgeStyle(row.route)}
            >
              {row.badge}
            </span>
          </span>
          {/* Three lines, as in the station panel: the route's name, "To Jane Station", and the
              mode (unless a heading above names it), direction and bay ("TTC Bus · North · Bay 3"). */}
          <span className="saved-station-board-destination" title={[row.name, row.destination, row.meta].filter(Boolean).join(" ")}>
            <span className="saved-station-board-heading">{row.name}</span>
            {row.destination ? <span className="saved-station-board-towards">{row.destination}</span> : null}
            <span className="saved-station-surface-meta" aria-hidden="true">
              {modeShownAbove ? null : (
                <span className="saved-station-surface-meta-mode">
                  {row.metaMode.startsWith("TTC ") ? <span className="saved-station-surface-meta-agency">TTC </span> : null}
                  {row.metaMode.replace(/^TTC /, "")}
                </span>
              )}
              {row.metaDirection ? <span className="saved-station-surface-meta-part is-direction">{row.metaDirection}</span> : null}
              <span className="saved-station-surface-meta-part">{row.metaBay}</span>
            </span>
          </span>
          <span className="saved-station-board-tiles">
            {row.noDepartures ? (
              <span className="saved-station-board-no-trains">None Listed</span>
            ) : row.tiles.map((tile, index) => tile
              ? <SavedStationBoardTile key={tile.key} tile={tile} />
              : <span key={`empty-${index}`} className="saved-station-board-tile is-empty" aria-hidden="true" />)}
          </span>
        </div>
      ))}
    </div>
  );
}
