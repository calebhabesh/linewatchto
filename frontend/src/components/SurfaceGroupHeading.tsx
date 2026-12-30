import { Bus, Star, TramFront } from "lucide-react";
import { surfaceModeHeading, type SurfaceArrivalMode } from "../app/surface-arrivals";

/**
 * The band over a group of routes in Surface Connections: "Starred", then "Streetcars", "Buses"
 * or "GO Buses". A mode's shows even when a station has one mode, so the list always says what
 * it holds. Only the star is gold: amber on a whole band reads as a service warning. The board's
 * Starred has no star, since its rows' star buttons start the very next line in the same column.
 */
export function SurfaceGroupHeading({ id, group, networkId, compact = false }: {
  id: string;
  group: SurfaceArrivalMode | "starred";
  networkId: "ttc" | "regional";
  /** The My Stations board's smaller size. */
  compact?: boolean;
}) {
  const size = compact ? 16 : 20;
  const Icon = group === "streetcar" ? TramFront : Bus;
  return (
    <h4 id={id} className={`surface-group-heading text-slate-900 dark:text-white${compact ? " is-compact" : ""}`}>
      {group !== "starred" ? <Icon size={size} aria-hidden="true" /> : compact ? null : (
        <Star size={size} fill="currentColor" className="text-amber-500 dark:text-amber-400" aria-hidden="true" />
      )}
      {group === "starred" ? "Starred" : surfaceModeHeading(group, networkId)}
    </h4>
  );
}
