import type { CSSProperties, ReactNode } from "react";
import { ChevronRight, Star } from "lucide-react";
import type { BoardRow, BoardTile } from "../app/saved-station-board";
import { TransitLineBadge, transitLineBadgeColors } from "./TransitLineBadge";
import { ArrivalTerminatingBadge } from "./ArrivalSourceBadge";

/**
 * A station board's arrival rows (plan 19): consecutive rows of a line share a
 * spine in the line colour, and each row ends in three fixed-size tiles that
 * line up across every row and card.
 */
export function SavedStationBoardRows({
  rows,
  hiddenCount,
  stationName,
  showPlatform,
  onMore,
}: {
  rows: BoardRow[];
  hiddenCount: number;
  stationName: string;
  /** GO/UP rows end in the next train's platform. */
  showPlatform: boolean;
  onMore: () => void;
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
        <div
          key={`${line.lineId}-${lineIndex}`}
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
              <span className="saved-station-board-marker" aria-hidden="true">
                {rowIndex === 0 ? (
                  <>
                    <TransitLineBadge lineId={row.lineId} lineNumber={row.lineNumber} lineName={row.lineName ?? undefined} size={16} decorative />
                    {row.pinned ? <Star className="saved-station-board-star" size={9} fill="currentColor" strokeWidth={2.5} data-pinned-badge /> : null}
                  </>
                ) : <span className="saved-station-board-node" />}
              </span>
              <span className="saved-station-board-compass" aria-hidden="true">{row.compass ?? ""}</span>
              <span className="saved-station-board-destination" title={row.destination}>
                <span className="saved-station-board-destination-text">{row.destination}</span>
                {row.isTerminating ? <ArrivalTerminatingBadge className="saved-station-board-terminating" /> : null}
              </span>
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
              {/* Every row keeps the platform slot so tiles line up across TTC and GO/UP cards. */}
              <span className="saved-station-board-platform" aria-hidden="true">{showPlatform && row.platform ? `P${row.platform}` : ""}</span>
            </div>
          ))}
        </div>
      ))}
      {hiddenCount > 0 ? (
        <button type="button" className="saved-station-board-more" onClick={onMore} aria-label={`More Departures at ${stationName}`}>
          More Departures
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

function SavedStationBoardTile({ tile }: { tile: BoardTile }) {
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
