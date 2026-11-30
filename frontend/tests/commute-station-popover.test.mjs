import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  calculateMobilePickerAlignmentScroll,
  calculateCommuteStationPopoverCoords,
  isVisualKeyboardOpen,
  untransformedPopoverRect,
} from "../src/components/commute-station-popover.ts";

describe("saved commute station popover geometry", () => {
  it("aligns the active picker label with the top of the My Commutes scroll area", () => {
    assert.equal(calculateMobilePickerAlignmentScroll(260, 62), 190);
    assert.equal(calculateMobilePickerAlignmentScroll(66, 62), -4);
  });

  it("stays below its lifted trigger inside an iPhone SE keyboard viewport", () => {
    const viewport = { top: 0, left: 0, width: 375, height: 347 };

    assert.equal(isVisualKeyboardOpen(viewport, 667), true);
    assert.deepEqual(calculateCommuteStationPopoverCoords({
      trigger: { top: 70, right: 359, bottom: 110, left: 16, width: 343 },
      viewport,
      container: { top: 8, right: 367, bottom: 339, left: 8, width: 359 },
      mobile: true,
      expanded: false,
      mobileSearchActive: true,
    }), {
      top: 116,
      left: 16,
      width: 343,
      maxHeight: 215,
      placement: "below",
    });
  });

  it("uses the stable shared sheet boundary during mobile keyboard animation", () => {
    const coords = calculateCommuteStationPopoverCoords({
      trigger: { top: 120, right: 359, bottom: 160, left: 16, width: 343 },
      viewport: { top: 0, left: 0, width: 375, height: 500 },
      container: { top: 8, right: 367, bottom: 360, left: 8, width: 359 },
      mobile: true,
      expanded: false,
      mobileSearchActive: true,
    });

    assert.equal(coords.top, 166);
    assert.equal(coords.maxHeight, 318);
    assert.equal(coords.placement, "below");
  });

  it("stays below its lifted trigger when Android search focus starts before resize", () => {
    const coords = calculateCommuteStationPopoverCoords({
      trigger: { top: 140, right: 396, bottom: 180, left: 16, width: 380 },
      viewport: { top: 0, left: 0, width: 412, height: 732 },
      container: { top: 120, right: 404, bottom: 650, left: 8, width: 396 },
      mobile: true,
      expanded: false,
      mobileSearchActive: true,
    });

    assert.equal(coords.placement, "below");
    assert.equal(coords.top, 186);
    assert.equal(coords.maxHeight, 320);
  });

  it("always stays below the trigger when the mobile keyboard is closed", () => {
    const coords = calculateCommuteStationPopoverCoords({
      trigger: { top: 420, right: 359, bottom: 460, left: 16, width: 343 },
      viewport: { top: 0, left: 0, width: 375, height: 667 },
      container: { top: 120, right: 367, bottom: 590, left: 8, width: 359 },
      mobile: true,
      expanded: false,
      mobileSearchActive: false,
    });

    assert.equal(coords.placement, "below");
    assert.equal(coords.top, 466);
    assert.equal(coords.maxHeight, 116);
  });

  it("opens a desktop popover wide enough for its search field, inward from the form's far edge", () => {
    const desktop = (trigger, expanded = false) => calculateCommuteStationPopoverCoords({
      trigger: { top: 290, bottom: 330, width: 259, ...trigger },
      viewport: { top: 0, left: 0, width: 1440, height: 900 },
      mobile: false,
      expanded,
      mobileSearchActive: false,
      minWidth: 319,
      alignBounds: { left: 96, right: 624 },
    });
    const origin = { left: 96, right: 355 };
    const destination = { left: 365, right: 624 };

    // Origin grows to the right; destination lines up with its trigger's right edge.
    assert.deepEqual([desktop(origin).left, desktop(origin).width], [96, 319]);
    assert.deepEqual([desktop(destination).left, desktop(destination).width], [305, 319]);
    // An opened line adds the 340px station column to the right of the same left edge.
    assert.deepEqual([desktop(destination, true).left, desktop(destination, true).width], [305, 659]);
    // A trigger already wider than the field keeps its own width.
    assert.equal(desktop({ left: 96, right: 624, width: 528 }).width, 528);
  });

  it("keeps a phone popover at its trigger's width", () => {
    const coords = calculateCommuteStationPopoverCoords({
      trigger: { top: 140, right: 348, bottom: 180, left: 12, width: 336 },
      viewport: { top: 0, left: 0, width: 360, height: 780 },
      mobile: true,
      expanded: false,
      mobileSearchActive: false,
      minWidth: 400,
      alignBounds: { left: 12, right: 348 },
    });
    assert.deepEqual([coords.left, coords.width], [12, 336]);
  });

  it("restores the trigger's resting rect when measured during an active press scale", () => {
    // A 528x40 trigger at (96, 360) scaled by 0.98 around its center measures 517.44px wide at left=101.28.
    const scaled = {
      top: 360.4,
      right: 618.72,
      bottom: 399.6,
      left: 101.28,
      width: 517.44,
    };
    const restored = untransformedPopoverRect(scaled, "matrix(0.98, 0, 0, 0.98, 0, 0)", "264px 20px");
    assert.ok(Math.abs(restored.left - 96) < 1e-6);
    assert.ok(Math.abs(restored.right - 624) < 1e-6);
    assert.ok(Math.abs(restored.width - 528) < 1e-6);
    assert.ok(Math.abs(restored.top - 360) < 1e-6);
    assert.ok(Math.abs(restored.bottom - 400) < 1e-6);

    const coords = calculateCommuteStationPopoverCoords({
      trigger: restored,
      viewport: { top: 0, left: 0, width: 1440, height: 900 },
      mobile: false,
      expanded: false,
      mobileSearchActive: false,
      alignBounds: { left: 96, right: 624 },
    });
    assert.ok(Math.abs(coords.left - 96) < 1e-6);
    assert.ok(Math.abs(coords.width - 528) < 1e-6);
    assert.ok(Math.abs((coords.top ?? 0) - 406) < 1e-6);
  });

  it("handles matrix3d transforms, percentage origins, identity transforms, and falls back on rotations", () => {
    const resting = { top: 100, right: 300, bottom: 140, left: 100, width: 200 };
    assert.deepEqual(untransformedPopoverRect(resting, "none"), resting);
    assert.deepEqual(untransformedPopoverRect(resting, "matrix(1, 0, 0, 1, 0, 0)"), resting);

    const scaled3d = { top: 100.4, right: 298, bottom: 139.6, left: 102, width: 196 };
    const from3d = untransformedPopoverRect(
      scaled3d,
      "matrix3d(0.98, 0, 0, 0, 0, 0.98, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)",
      "50% 50%",
    );
    assert.ok(Math.abs(from3d.left - 100) < 1e-6);
    assert.ok(Math.abs(from3d.width - 200) < 1e-6);
    assert.ok(Math.abs(from3d.top - 100) < 1e-6);
    assert.ok(Math.abs(from3d.bottom - 140) < 1e-6);

    // Rotated transforms cannot be undone from an axis-aligned bounding box alone.
    assert.deepEqual(untransformedPopoverRect(resting, "matrix(0.707, 0.707, -0.707, 0.707, 0, 0)"), resting);
  });
});
