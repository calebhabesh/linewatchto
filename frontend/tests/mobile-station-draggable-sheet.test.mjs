import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampSheetRatio,
  computeDampedRatio,
  readStoredSheetHeightRatio,
  writeStoredSheetHeightRatio,
  MOBILE_STATION_SHEET_STORAGE_KEY,
} from "../src/hooks/useMobileDraggableSheet.ts";
import {
  computeBoundedMapFrame,
  computeInsetViewportFocus,
} from "../src/hooks/panZoomMath.ts";

describe("mobile station draggable sheet UX", () => {
  it("clamps sheet height ratio safely within floor and ceiling bounds", () => {
    assert.equal(clampSheetRatio(0.30), 0.50);
    assert.equal(clampSheetRatio(0.50), 0.50);
    assert.equal(clampSheetRatio(0.75), 0.75);
    assert.equal(clampSheetRatio(0.90), 0.90);
    assert.equal(clampSheetRatio(0.92), 0.92);
    assert.equal(clampSheetRatio(0.99), 0.99);
    assert.equal(clampSheetRatio(Number.NaN), 0.50);
    assert.equal(clampSheetRatio(Number.POSITIVE_INFINITY), 0.50);
  });

  it("reads and writes stored sheet height ratio to storage safely", () => {
    const memory = new Map();
    const mockStorage = {
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => memory.set(key, String(value)),
      removeItem: (key) => memory.delete(key),
    };

    assert.equal(readStoredSheetHeightRatio(mockStorage), 0.50);

    writeStoredSheetHeightRatio(mockStorage, 0.85);
    assert.equal(readStoredSheetHeightRatio(mockStorage), 0.85);

    writeStoredSheetHeightRatio(mockStorage, 1.20);
    assert.equal(readStoredSheetHeightRatio(mockStorage), 1);

    writeStoredSheetHeightRatio(mockStorage, 0.20);
    assert.equal(readStoredSheetHeightRatio(mockStorage), 0.50);
    assert.equal(memory.get(MOBILE_STATION_SHEET_STORAGE_KEY), "0.5");

    const throwingStorage = {
      getItem: () => { throw new Error("Blocked"); },
      setItem: () => { throw new Error("Quota exceeded"); },
    };
    assert.equal(readStoredSheetHeightRatio(throwingStorage), 0.50);
    assert.doesNotThrow(() => writeStoredSheetHeightRatio(throwingStorage, 0.70));
  });

  it("clamps firmly at floor and ceiling bounds without rubber-band rebound", () => {
    assert.equal(computeDampedRatio(0.65), 0.65);
    assert.equal(computeDampedRatio(0.50), 0.50);
    assert.equal(computeDampedRatio(0.92), 0.92);
    assert.equal(computeDampedRatio(0.40), 0.50);
    assert.equal(computeDampedRatio(0.20), 0.50);
    assert.equal(computeDampedRatio(0.98), 0.98);
    assert.equal(computeDampedRatio(1.20), 1);
  });

  it("dynamically adjusts the map viewport focus and bounding box to the remaining area above the sheet", () => {
    const viewportWidth = 400;
    const viewportHeight = 800;
    const stationBounds = { x: 100, y: 100, width: 64, height: 64 };

    for (const [ratio, expectedFocusY] of [[0.50, 200], [0.70, 120], [0.80, 80], [0.90, 40]]) {
      const sheetHeight = viewportHeight * ratio;
      const remaining = viewportHeight - sheetHeight;
      const padding = Math.min(24, Math.max(8, Math.round(remaining * 0.08)));
      const insets = { left: padding, right: padding, top: padding, bottom: sheetHeight + padding };
      const focus = computeInsetViewportFocus(viewportWidth, viewportHeight, insets);
      assert.equal(focus.focusY, expectedFocusY);
      const frame = computeBoundedMapFrame(viewportWidth, viewportHeight, stationBounds, insets);
      assert.ok(frame.scale > 0);
    }
  });
});
