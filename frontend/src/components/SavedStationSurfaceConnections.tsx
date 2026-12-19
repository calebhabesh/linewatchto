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
  type SurfaceArrivalSnapshot,
} from "../app/surface-arrivals";
import { recentSurfaceSnapshots, rememberSurfaceSnapshot, surfaceSnapshotKey } from "../app/station-request-lifecycle";
import { buildSurfaceBoardRows, surfaceBoardRow, type SurfaceBoardRow } from "../app/saved-station-board";
import { ttcRouteBadgeStyle } from "../app/ttc-route-badge";
import { InlineCount } from "./InlineCount";
import { SavedStationBoardStar, SavedStationBoardTile } from "./SavedStationBoardRows";

const REFRESH_MS = 15_000;

/**
 * A station board's Surface Connections: one row per route and direction with
 * the board's three tiles, each with a star. Starred rows always show, so a
 * long list's few routes that matter stay in view; opening grows the other
 * routes in below them, the starred rows staying where they are. It is left out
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
    async function load() {
      try {
        const result = await getSurfaceArrivals(networkId, stationId);
        if (!mounted) return;
        rememberSurfaceSnapshot(networkId, stationId, result);
        setSnapshot(result);
      } catch {
        if (mounted) setSnapshot(emptySurfaceArrivalSnapshot(networkId, stationId));
      }
    }
    void load();
    const interval = window.setInterval(load, REFRESH_MS);
    return () => {
      mounted = false;
      window.clearInterval(interval);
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
  const otherRows = useMemo(() => rows.filter((row) => !row.pinned), [rows]);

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
      {starredRows.length > 0 ? <SurfaceRows rows={starredRows} networkId={networkId} stationName={stationName} onTogglePin={onTogglePin} /> : null}
      <div id={listId} className={`saved-station-surface-list${open ? " is-open" : ""}`} inert={!open}>
        <div className="saved-station-surface-list-inner">
          <SurfaceRows rows={otherRows} networkId={networkId} stationName={stationName} onTogglePin={onTogglePin} />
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
}: {
  rows: SurfaceBoardRow[];
  networkId: "ttc" | "regional";
  stationName: string;
  onTogglePin: (lineId: string) => void;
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
              mode, direction and bay ("TTC Bus · North · Bay 3"). */}
          <span className="saved-station-board-destination" title={[row.name, row.destination, row.meta].filter(Boolean).join(" ")}>
            <span className="saved-station-board-heading">{row.name}</span>
            {row.destination ? <span className="saved-station-board-towards">{row.destination}</span> : null}
            <span className="saved-station-surface-meta" aria-hidden="true">
              <span className="saved-station-surface-meta-mode">{row.metaMode}</span>
              {row.metaDirection ? <span className="saved-station-surface-meta-part">{row.metaDirection}</span> : null}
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
