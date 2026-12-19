/**
 * Room inside the gold shading behind a starred line or route (station panel line blocks and
 * route cards): 11px of clear space to the nearest thing drawn, on every side, as the eye reads
 * it. Arrival tiles cast a resting shadow (0 1px 3px) that darkens about 1px beside them and 3px
 * below them, so the right side, where tiles meet it, and the bottom of a block that ends in tiles
 * add that back. A block ending in a "Show more" button or a line of text keeps 11px.
 */
export const STARRED_SHADING_SIDES = "pl-[11px] pr-[12px]";

export function starredShadingBottom(endsWithTiles: boolean) {
  return endsWithTiles ? "pb-[14px]" : "pb-[11px]";
}
