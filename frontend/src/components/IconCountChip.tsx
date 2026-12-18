import { OverlappingCountBadge } from "./OverlappingCountBadge";

/** Red for elevators and escalators out of service, orange for a station's or stop's impacts. */
export type IconCountChipTone = "outage" | "impact";

/**
 * The count on the corner of a station's outage or impact icon (badges.css), which is its
 * positioned parent. "regular" sits on a 30px icon, "compact" on a 22px one in a list row.
 */
export function IconCountChip({ count, tone, size = "regular" }: {
  count: number;
  tone: IconCountChipTone;
  size?: "regular" | "compact";
}) {
  return <OverlappingCountBadge className="icon-count-chip" count={count} tone={tone} size={size} />;
}
