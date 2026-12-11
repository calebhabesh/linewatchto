import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mergeTouchingOverlapBadges } from "../src/app/overlap-badge-clusters.ts";
import { mapOverlapIndicatorSize } from "../src/components/map-overlap-badges.ts";

const impact = (kind, cardId) => ({ kind, cardId, travelDirection: "bidirectional", sourceAlertIds: [cardId] });
const segment = (stationAId, stationBId, a, b) => ({
  id: `line-1-${stationAId}-${stationBId}`, label: `${a} to ${b}`, stationAId, stationBId,
});

/** A stretch badge over `segments`, drawn around `at`. */
function stretch(segments, impacts, at) {
  const markerId = segments[0].id;
  return {
    badge: {
      markerId,
      layoutId: `segment:${markerId}`,
      label: segments.map((item) => item.label).join(", "),
      impacts,
      anchor: at,
      position: at,
      placementTargets: [at],
      size: mapOverlapIndicatorSize(impacts),
    },
    stationIds: segments.flatMap((item) => [item.stationAId, item.stationBId]),
    segments,
  };
}

function station(stationId, label, impacts, at, extra = {}) {
  const markerId = `station-${stationId}`;
  return {
    badge: {
      markerId, layoutId: markerId, label, impacts, anchor: at, position: at, placementTargets: [at],
      stationPoint: at, size: mapOverlapIndicatorSize(impacts), ...extra,
    },
    stationIds: [stationId],
    segments: [],
  };
}

const tmuQueen = segment("tmu", "queen", "TMU", "Queen");
const queenKing = segment("queen", "king", "Queen", "King");
const kingUnion = segment("king", "union", "King", "Union");
const planned = impact("planned-closure", "p1");
const REACH = 300;
const merge = (entries) => mergeTouchingOverlapBadges(entries, mapOverlapIndicatorSize, REACH);
const cards = (badge) => badge.impacts.map((item) => `${item.kind}:${item.cardId}`);

describe("overlap badge clusters", () => {
  it("joins touching overlaps that share an alert into one badge listing every alert once", () => {
    // A planned advisory with a different speed zone on each stretch: one badge, not two repeating it.
    const badges = merge([
      stretch([tmuQueen], [planned, impact("reduced-speed-zone", "r1")], { x: 0, y: 0 }),
      stretch([queenKing], [planned, impact("reduced-speed-zone", "r2"), impact("reduced-speed-zone", "r3")], { x: 0, y: 2000 }),
    ]);
    assert.equal(badges.length, 1);
    const [badge] = badges;
    assert.deepEqual(cards(badge), [
      "planned-closure:p1", "reduced-speed-zone:r1", "reduced-speed-zone:r2", "reduced-speed-zone:r3",
    ]);
    assert.equal(badge.label, "TMU to King");
    // The densest overlap names it, so its chooser stays open as neighbours join or leave.
    assert.equal(badge.markerId, queenKing.id);
    assert.deepEqual(badge.anchor, { x: 0, y: 2000 });
    assert.deepEqual(badge.placementTargets, [{ x: 0, y: 0 }, { x: 0, y: 2000 }]);
    assert.deepEqual(badge.size, mapOverlapIndicatorSize(badge.impacts));
  });

  it("keeps touching overlaps apart when they share no alert", () => {
    const badges = merge([
      stretch([tmuQueen], [impact("delay", "d1"), impact("delay", "d2")], { x: 0, y: 0 }),
      stretch([queenKing], [impact("delay", "d3"), impact("delay", "d4")], { x: 0, y: 100 }),
    ]);
    assert.deepEqual(badges.map((badge) => badge.markerId), [tmuQueen.id, queenKing.id]);
  });

  it("joins overlaps sharing an alert that come within reach, and keeps far ones apart", () => {
    const near = merge([
      stretch([tmuQueen], [planned, impact("delay", "d1")], { x: 0, y: 0 }),
      stretch([kingUnion], [planned, impact("delay", "d2")], { x: 0, y: REACH }),
    ]);
    assert.equal(near.length, 1);
    // Stretches apart are each named.
    assert.equal(near[0].label, "TMU to Queen, King to Union");
    const far = merge([
      stretch([tmuQueen], [planned, impact("delay", "d1")], { x: 0, y: 0 }),
      stretch([kingUnion], [planned, impact("delay", "d2")], { x: 0, y: REACH + 1 }),
    ]);
    assert.equal(far.length, 2);
  });

  it("chains neighbours, and names stations off the stretch after it", () => {
    const badges = merge([
      stretch([tmuQueen], [planned, impact("delay", "d1")], { x: 0, y: 0 }),
      stretch([queenKing], [planned, impact("delay", "d2")], { x: 0, y: 2000 }),
      station("union", "Union", [impact("delay", "d2"), impact("suspension", "s1")], { x: 0, y: 4000 }),
      station("king", "King", [impact("delay", "d2"), impact("delay", "d9")], { x: 9000, y: 9000 }),
    ]);
    // Union shares d2 with Queen to King but does not touch it; King touches it.
    assert.equal(badges.length, 2);
    assert.equal(badges[0].label, "TMU to King");
    assert.deepEqual(badges[1].markerId, "station-union");
    const joined = merge([
      stretch([queenKing], [planned, impact("delay", "d2")], { x: 0, y: 0 }),
      station("union", "Union", [impact("delay", "d2"), impact("suspension", "s1")], { x: 0, y: 200 }),
    ]);
    assert.equal(joined.length, 1);
    assert.equal(joined[0].label, "Queen to King, Union");
  });

  it("keeps a station drawn as one mark as the joined badge's connector end", () => {
    const pill = { center: { x: 0, y: 300 }, radius: 60 };
    const [badge] = merge([
      stretch([kingUnion], [planned, impact("delay", "d1")], { x: 0, y: 0 }),
      station("union", "Union", [impact("delay", "d1"), impact("suspension", "s1"), impact("suspension", "s2")], { x: 0, y: 300 }, { stationMark: pill }),
    ]);
    assert.equal(badge.markerId, "station-union");
    assert.equal(badge.stationMark, pill);
    assert.equal(badge.stationPoint, undefined, "a joined badge aims at every member, not one station");
  });

  it("leaves a lone badge as it was built", () => {
    const entry = station("union", "Union", [planned, impact("delay", "d1")], { x: 0, y: 0 });
    assert.equal(merge([entry])[0], entry.badge);
  });
});
