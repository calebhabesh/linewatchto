import { Fragment, type CSSProperties, type ReactNode } from "react";
import { ChevronDown, Star } from "lucide-react";
import type { BoardRow, BoardTile } from "../app/saved-station-board";
import { TransitLineBadge, transitLineBadgeColors } from "./TransitLineBadge";
import { ArrivalTerminatingBadge } from "./ArrivalSourceBadge";
import { InlineCount } from "./InlineCount";
import { FewerTrainsNote } from "./FewerTrainsNote";
import { ScheduleGapNote } from "./ScheduleGapNote";
import type { FewerTrainsNote as FewerTrains } from "../app/fewer-trains";
import type { ScheduleGap } from "../app/line-schedule";

/**
 * A station board's arrival rows (plan 19): consecutive rows of a line share a
 * spine in the line colour, the line's first row has its star, and each row
 * ends in three fixed-size tiles that end flush with the card's right edge, so
 * they line up across every row and card. Past the row cap, More Departures
 * shows every direction in place.
 */
export function SavedStationBoardRows({
  rows,
  extraCount,
  expanded,
  stationName,
  showPlatform,
  scheduleGaps,
  fewerTrains,
  onToggleExpanded,
  onTogglePin,
}: {
  rows: BoardRow[];
  /** Directions beyond the row cap: shown only while expanded. */
  extraCount: number;
  expanded: boolean;
  stationName: string;
  /** GO/UP rows end in the next train's platform. */
  showPlatform: boolean;
  /** Lines with no trains here today: their tiles show a later day's times, so the line says which. */
  scheduleGaps?: ReadonlyMap<string, ScheduleGap>;
  /** Lines with few trains here today, and how many. */
  fewerTrains?: ReadonlyMap<string, FewerTrains>;
  onToggleExpanded: () => void;
  /** Stars a line: the station panel's line pin. */
  onTogglePin: (lineId: string) => void;
}) {
  const lines: { lineId: string; rows: BoardRow[] }[] = [];
  for (const row of rows) {
    const last = lines.at(-1);
    if (last && last.lineId === row.lineId) last.rows.push(row);
    else lines.push({ lineId: row.lineId, rows: [row] });
  }

  return (
    <div className="saved-station-board-rows">
      {lines.map((line, lineIndex) => (
        <Fragment key={`${line.lineId}-${lineIndex}`}>
        <div
          className="saved-station-board-line"
          data-arrival-line-section={line.lineId}
          data-pinned-line={line.rows[0].pinned ? "true" : "false"}
          style={{ "--board-line-color": transitLineBadgeColors(line.lineId).backgroundColor } as CSSProperties}
        >
          <span className="saved-station-board-spine" aria-hidden="true" />
          {line.rows.map((row, rowIndex) => (
            <div
              key={row.key}
              role="group"
              aria-label={row.accessibleName}
              className="saved-station-board-row"
              data-arrival-group={row.key}
            >
              {rowIndex === 0 ? (
                <SavedStationBoardStar
                  className="saved-station-board-line-star"
                  pinned={row.pinned}
                  label={row.lineId.startsWith("line-") ? `Line ${row.lineNumber}` : row.lineNumber}
                  stationName={stationName}
                  onToggle={() => onTogglePin(row.lineId)}
                />
              ) : null}
              <span className="saved-station-board-marker" aria-hidden="true">
                {rowIndex === 0
                  ? <TransitLineBadge lineId={row.lineId} lineNumber={row.lineNumber} lineName={row.lineName ?? undefined} size={16} decorative />
                  : <span className="saved-station-board-node" />}
              </span>
              {/* Two lines, as in the station panel: "Northbound" over "To Finch"; Terminating follows the destination. */}
              <span className="saved-station-board-destination" title={[row.heading, row.destination].filter(Boolean).join(" ")}>
                {row.heading ? <span className="saved-station-board-heading">{row.heading}</span> : null}
                <span className="saved-station-board-towards-line">
                  <span className={row.heading ? "saved-station-board-towards" : "saved-station-board-heading"}>{row.destination}</span>
                  {row.isTerminating ? <ArrivalTerminatingBadge className="saved-station-board-terminating" /> : null}
                </span>
              </span>
              {/* GO/UP: the next train's platform, left of the tiles so every card's tiles end flush right. */}
              {showPlatform ? <span className="saved-station-board-platform" aria-hidden="true">{row.platform ? `P${row.platform}` : ""}</span> : null}
              {row.noTrains ? (
                <span className="saved-station-board-tiles">
                  <span className="saved-station-board-no-trains">No Trains Reported</span>
                </span>
              ) : (
                <span className="saved-station-board-tiles">
                  {row.tiles.map((tile, index) => tile
                    ? <SavedStationBoardTile key={tile.key} tile={tile} />
                    : <span key={`empty-${index}`} className="saved-station-board-tile is-empty" aria-hidden="true" />)}
                </span>
              )}
            </div>
          ))}
        </div>
        {scheduleGaps?.has(line.lineId)
          ? <ScheduleGapNote gap={scheduleGaps.get(line.lineId)!} className="saved-station-board-schedule-gap" />
          : fewerTrains?.has(line.lineId)
            ? <FewerTrainsNote note={fewerTrains.get(line.lineId)!} className="saved-station-board-schedule-gap" />
            : null}
        </Fragment>
      ))}
      {extraCount > 0 ? (
        <button type="button" className="saved-station-board-more" onClick={onToggleExpanded} aria-expanded={expanded}>
          {expanded ? "Fewer Departures" : "More Departures"}
          <span className="sr-only"> at {stationName}</span>
          {expanded ? null : <InlineCount count={extraCount} hidden />}
          <ChevronDown className="saved-station-board-more-chevron" size={14} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/**
 * A board star: a quiet slate outline until starred. It names what it stars
 * as the station panel's pin buttons do, so both places read the same.
 */
export function SavedStationBoardStar({
  pinned,
  label,
  stationName,
  onToggle,
  className = "",
}: {
  pinned: boolean;
  label: string;
  stationName: string;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`saved-station-board-star-button${pinned ? " is-starred" : ""}${className ? ` ${className}` : ""}`}
      aria-pressed={pinned}
      aria-label={`${pinned ? "Unpin" : "Pin"} ${label} arrivals at ${stationName}`}
      title={`${pinned ? "Unpin" : "Pin"} ${label} arrivals`}
      onClick={onToggle}
      data-pinned-badge={pinned ? "" : undefined}
    >
      <Star size={16} fill={pinned ? "currentColor" : "none"} strokeWidth={1.9} aria-hidden="true" />
    </button>
  );
}

export function SavedStationBoardTile({ tile }: { tile: BoardTile }) {
  const className = [
    "saved-station-board-tile",
    tile.first ? "is-first" : "",
    tile.due ? "is-due" : "",
    tile.soon ? "is-soon" : "",
    tile.delayMinutes !== null ? "is-delayed" : "",
  ].filter(Boolean).join(" ");
  return (
    <span
      className={className}
      title={tile.accessibleName}
      data-arrival-due={tile.due ? "true" : "false"}
      data-arrival-tile-source={tile.source}
      data-arrival-tile-clock={tile.showsClock ? "true" : undefined}
    >
      <span className="saved-station-board-tile-label" aria-hidden="true">
        {tile.value}
        {tile.unit ? <span className="saved-station-board-tile-unit">{tile.unit}</span> : null}
      </span>
      <span className="sr-only">{tile.accessibleName}</span>
      <span className="saved-station-board-tile-mark" aria-hidden="true" />
      {tile.delayMinutes !== null ? <span className="saved-station-board-tile-delay" aria-hidden="true">+{tile.delayMinutes}</span> : null}
    </span>
  );
}

/** One row-height line for a board without times: loading failures and empty service. */
export function SavedStationBoardMessage({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <p className="saved-station-board-message">
      {icon}
      <span>{children}</span>
    </p>
  );
}

/** Skeleton rows at the final row height while a station's arrivals load. */
export function SavedStationBoardSkeleton({ rows }: { rows: number }) {
  return (
    <div className="saved-station-board-rows saved-station-board-skeleton" role="status" aria-label="Loading arrivals">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="saved-station-board-row" aria-hidden="true">
          <span className="saved-station-board-marker" />
          <span className="saved-station-board-skeleton-bar animate-pulse" style={{ width: `${[58, 74, 46, 64][index % 4]}%` }} />
          <span className="saved-station-board-skeleton-bar is-tiles animate-pulse" />
        </div>
      ))}
    </div>
  );
}
