/**
 * The small neutral count inside a button or row, after the label it counts (badges.css): 19px,
 * wider for two digits. In a pressed button it takes the button's own ink. For a count beside a
 * heading see CountPill; for one on an icon's corner, IconCountChip.
 */
export function InlineCount({ count, hidden }: {
  count: number;
  /** For a button whose own label already reads the count out. */
  hidden?: boolean;
}) {
  return <span className="inline-count" aria-hidden={hidden || undefined}>{count}</span>;
}
