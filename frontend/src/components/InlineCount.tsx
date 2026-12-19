import type { CountPillTone } from "./CountPill";

export type InlineCountTone = Extract<CountPillTone, "impact" | "affected" | "notice" | "access">;

/**
 * The small neutral count inside a button or row, after the label it counts (badges.css): 19px,
 * wider for two digits. In a pressed button it takes the button's own ink. For a count beside a
 * heading see CountPill; for one on an icon's corner, IconCountChip.
 */
export function InlineCount({ count, hidden, tone }: {
  count: number;
  /** Solid colour, in step with the CountPill on the section it leads to. Left out, it stays grey. */
  tone?: InlineCountTone;
  /** For a button whose own label already reads the count out. */
  hidden?: boolean;
}) {
  return <span className="inline-count" data-tone={tone} aria-hidden={hidden || undefined}>{count}</span>;
}
