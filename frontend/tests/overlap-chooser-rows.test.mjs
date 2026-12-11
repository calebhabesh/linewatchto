import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  chooserKindFilterLabel,
  chooserKindFilters,
  chooserShownImpacts,
  effectiveChooserKindFilter,
  orderChooserImpacts,
} from "../src/app/overlap-chooser-rows.ts";
import { getImpactPriority, IMPACT_KIND_LIST_ORDER } from "../src/app/map-alert-selector.ts";
import { overlapChooserSize } from "../src/components/map-chooser-layout.ts";

const impact = (kind, cardId, travelDirection = "bidirectional") => ({ kind, cardId, travelDirection, sourceAlertIds: [cardId] });

/** A segment of `lineId` drawing `impacts` ([kind, cardId, travelDirection]). */
const segment = (lineId, stationAId, stationBId, impacts = []) => ({
  id: `${lineId}-${stationAId}-${stationBId}`,
  lineId,
  label: `${stationAId} to ${stationBId}`,
  stationAId,
  stationBId,
  pathD: "",
  overlay: "none",
  impacts: impacts.map(([kind, cardId, travelDirection]) => impact(kind, cardId, travelDirection)),
});

const rsz = (id, lineId = "line-1") => ({ id, lineId, affectedSegmentIds: [] });
const lines = (...ids) => ids.map((id) => ({ id }));

function data(overrides) {
  return {
    activeAlerts: [],
    delays: [],
    reducedSpeedZones: [],
    plannedClosures: [],
    networkSegments: [],
    lineStatuses: lines("line-1", "line-2", "line-4", "line-5", "line-6"),
    ...overrides,
  };
}

const ids = (impacts) => impacts.map(({ cardId }) => cardId);

describe("Choose Alert row order", () => {
  it("reads a line's current alerts in station order, not by alert ID", () => {
    // Today's downtown Line 1 zones, whose IDs ran Union→King, Queen→TMU, St Andrew→Union, St Andrew→Osgoode.
    const input = data({
      reducedSpeedZones: ["rsz-73843", "rsz-79110", "rsz-82006", "rsz-82120"].map((id) => rsz(id)),
      networkSegments: [
        segment("line-1", "osgoode", "st-andrew", [["reduced-speed-zone", "rsz-82120", "bidirectional"]]),
        segment("line-1", "st-andrew", "union", [["reduced-speed-zone", "rsz-82006", "forward"]]),
        segment("line-1", "king", "union", [["reduced-speed-zone", "rsz-73843", "reverse"]]),
        segment("line-1", "tmu", "queen", [["reduced-speed-zone", "rsz-79110", "reverse"]]),
      ],
    });
    const ordered = orderChooserImpacts(
      ["rsz-73843", "rsz-79110", "rsz-82006", "rsz-82120"].map((id) => impact("reduced-speed-zone", id)),
      input,
    );
    assert.deepEqual(ids(ordered), ["rsz-82120", "rsz-82006", "rsz-73843", "rsz-79110"]);
  });

  it("keeps kinds by severity, and each line's rows together in the sidebar's line order", () => {
    const input = data({
      activeAlerts: [{ id: "suspension-2", lineId: "line-2", affectedSegmentIds: [] }],
      delays: [{ id: "delay-1", lineId: "line-1", affectedSegmentIds: [] }],
      reducedSpeedZones: [rsz("rsz-a", "line-2"), rsz("rsz-b", "line-1"), rsz("rsz-c", "line-1")],
      networkSegments: [
        segment("line-2", "spadina", "st-george", [["reduced-speed-zone", "rsz-a", "forward"]]),
        segment("line-1", "st-george", "museum", [["reduced-speed-zone", "rsz-c", "forward"]]),
        segment("line-1", "spadina", "st-george", [["reduced-speed-zone", "rsz-b", "forward"]]),
      ],
    });
    const ordered = orderChooserImpacts([
      impact("reduced-speed-zone", "rsz-a"),
      impact("reduced-speed-zone", "rsz-c"),
      impact("delay", "delay-1"),
      impact("reduced-speed-zone", "rsz-b"),
      impact("suspension", "suspension-2"),
    ], input);
    assert.deepEqual(ids(ordered), ["suspension-2", "delay-1", "rsz-b", "rsz-c", "rsz-a"]);
  });

  it("breaks a tie on one stretch by direction: along the line, against it, then both ways", () => {
    const input = data({
      reducedSpeedZones: [rsz("a-both"), rsz("b-against"), rsz("c-along")],
      networkSegments: [
        // Drawn St Andrew to Osgoode, against the catalog's Osgoode-then-St Andrew order.
        segment("line-1", "st-andrew", "osgoode", [
          ["reduced-speed-zone", "a-both", "bidirectional"],
          ["reduced-speed-zone", "b-against", "forward"],
          ["reduced-speed-zone", "c-along", "reverse"],
        ]),
      ],
    });
    const ordered = orderChooserImpacts(["a-both", "b-against", "c-along"].map((id) => impact("reduced-speed-zone", id)), input);
    assert.deepEqual(ids(ordered), ["c-along", "b-against", "a-both"]);
  });

  it("orders GO/UP alerts outward from Union", () => {
    const input = data({
      lineStatuses: lines("regional-ki", "regional-st"),
      delays: [
        { id: "ki-far", lineId: "regional-ki", affectedSegmentIds: [] },
        { id: "ki-near", lineId: "regional-ki", affectedSegmentIds: [] },
      ],
      networkSegments: [
        segment("regional-ki", "georgetown", "acton", [["delay", "ki-far", "bidirectional"]]),
        segment("regional-ki", "union", "bloor", [["delay", "ki-near", "bidirectional"]]),
      ],
    });
    assert.deepEqual(ids(orderChooserImpacts([impact("delay", "ki-far"), impact("delay", "ki-near")], input)), ["ki-near", "ki-far"]);
  });

  it("puts planned advisories in effect first, then the soonest start, wherever they are", () => {
    const input = data({
      plannedClosures: [
        { id: "planned-later", lineId: "line-1", previewSegmentIds: ["line-1-osgoode-st-andrew"], activeNow: false, nextWindowStart: "2026-12-19T04:00:00Z" },
        { id: "planned-now", lineId: "line-1", previewSegmentIds: ["line-1-tmu-queen"], activeNow: true, activeWindowStart: "2026-12-11T04:00:00Z", nextWindowStart: "2026-12-12T04:00:00Z" },
        { id: "planned-soon", lineId: "line-2", previewSegmentIds: [], activeNow: false, nextWindowStart: "2026-12-12T05:00:00Z" },
        { id: "planned-undated", lineId: "line-1", previewSegmentIds: [], activeNow: false },
      ],
      reducedSpeedZones: [rsz("rsz-1")],
      networkSegments: [
        segment("line-1", "osgoode", "st-andrew"),
        segment("line-1", "tmu", "queen", [["reduced-speed-zone", "rsz-1", "reverse"]]),
      ],
    });
    const ordered = orderChooserImpacts([
      impact("planned-closure", "planned-undated"),
      impact("planned-closure", "planned-later"),
      impact("planned-closure", "planned-soon"),
      impact("reduced-speed-zone", "rsz-1"),
      impact("planned-closure", "planned-now"),
    ], input);
    assert.deepEqual(ids(ordered), ["planned-now", "planned-soon", "planned-later", "planned-undated", "rsz-1"]);
  });

  it("places an alert drawn only as a preview by its own segments", () => {
    const input = data({
      reducedSpeedZones: [
        { id: "drawn", lineId: "line-1", affectedSegmentIds: [] },
        { id: "listed", lineId: "line-1", affectedSegmentIds: ["line-1-osgoode-st-andrew"] },
      ],
      networkSegments: [
        segment("line-1", "osgoode", "st-andrew"),
        segment("line-1", "king", "queen", [["reduced-speed-zone", "drawn", "forward"]]),
      ],
    });
    assert.deepEqual(ids(orderChooserImpacts([impact("reduced-speed-zone", "drawn"), impact("reduced-speed-zone", "listed")], input)), ["listed", "drawn"]);
  });
});

describe("Choose Alert kind filters", () => {
  const six = [
    impact("planned-closure", "p1"),
    impact("reduced-speed-zone", "r1"),
    impact("reduced-speed-zone", "r2"),
    impact("planned-closure", "p2"),
    impact("reduced-speed-zone", "r3"),
    impact("reduced-speed-zone", "r4"),
  ];

  it("appear only with two or more kinds and four or more rows, in list order", () => {
    assert.deepEqual(chooserKindFilters(six), [
      { kind: "planned-closure", count: 2 },
      { kind: "reduced-speed-zone", count: 4 },
    ]);
    assert.equal(chooserKindFilters(six.slice(0, 3)), null, "three rows stay as they are");
    assert.equal(chooserKindFilters(six.filter(({ kind }) => kind === "reduced-speed-zone")), null, "one kind needs no filter");
  });

  it("show exactly the picked kind, and every row once it has gone", () => {
    assert.deepEqual(ids(chooserShownImpacts(six, "planned-closure")), ["p1", "p2"]);
    assert.deepEqual(ids(chooserShownImpacts(six, null)), ids(six));
    assert.equal(effectiveChooserKindFilter(six, "delay"), null, "a kind that left the list");
    assert.equal(effectiveChooserKindFilter(six.slice(0, 3), "planned-closure"), null, "the filters have gone");
    assert.deepEqual(ids(chooserShownImpacts(six.slice(0, 3), "planned-closure")), ids(six.slice(0, 3)));
  });

  it("name what they count", () => {
    assert.equal(chooserKindFilterLabel("reduced-speed-zone", 4), "Reduced Speed Zones, 4");
    assert.equal(chooserKindFilterLabel("planned-closure", 2), "Planned Advisories, 2");
    assert.equal(chooserKindFilterLabel(null, 6), "All Alerts, 6");
  });

  it("make room for their row in the chooser's size", () => {
    const plain = overlapChooserSize(4, 375);
    const filtered = overlapChooserSize(4, 375, { kindFilter: true });
    assert.equal(filtered.width, plain.width);
    assert.equal(filtered.height, plain.height + 43);
    assert.equal(overlapChooserSize(12, 1440, { kindFilter: true }).height, overlapChooserSize(12, 1440).height, "within the cap");
  });
});

describe("alert kind order", () => {
  it("lists a planned advisory before a Reduced Speed Zone, while the map paints the speed zone over the preview", () => {
    assert.deepEqual(IMPACT_KIND_LIST_ORDER, ["suspension", "delay", "planned-closure", "reduced-speed-zone"]);
    assert.ok(getImpactPriority("reduced-speed-zone") > getImpactPriority("planned-closure"));
  });
});
