import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  cameraFromOrientedTransformMatrix,
  clientPointToLogicalViewportPoint,
  clientRectToLogicalViewportBounds,
  logicalViewportSizeForOrientation,
  orientedMapCameraTransform,
} from "../src/hooks/panZoomMath.ts";
import { computeRotatedScrollDelta } from "../src/hooks/useRotatedListDragScroll.ts";

describe("mobile rotated map mode", () => {
  it("maps visual pointer coordinates into the logical landscape viewport", () => {
    const visualRect = { left: 0, top: 0, width: 390, height: 844 };

    assert.deepEqual(
      clientPointToLogicalViewportPoint(
        { x: 20, y: 300 },
        visualRect,
        "rotated-landscape",
      ),
      { x: 300, y: 370 },
    );

    assert.deepEqual(
      clientPointToLogicalViewportPoint(
        { x: 20, y: 300 },
        visualRect,
        "standard",
      ),
      { x: 20, y: 300 },
    );
  });

  it("maps rotated HUD keepouts into the chooser's logical landscape coordinates", () => {
    const visualViewport = {
      left: 0,
      top: 0,
      right: 390,
      bottom: 844,
      width: 390,
      height: 844,
    };
    const visualHud = {
      left: 338,
      top: 10,
      right: 380,
      bottom: 834,
      width: 42,
      height: 824,
    };

    assert.deepEqual(
      clientRectToLogicalViewportBounds(visualHud, visualViewport, "rotated-landscape"),
      { x: 10, y: 10, width: 824, height: 42 },
    );
  });

  it("flattens rotated orientation into the map camera transform math", () => {
    assert.deepEqual(
      logicalViewportSizeForOrientation(390, 844, "rotated-landscape"),
      { width: 844, height: 390 },
    );
    assert.equal(
      orientedMapCameraTransform(
        { x: 12, y: 34, scale: 2 },
        "rotated-landscape",
        390,
      ),
      "translate(390px, 0px) rotate(90deg) translate(12px, 34px) scale(2)",
    );
    assert.deepEqual(
      cameraFromOrientedTransformMatrix(
        { a: 0, b: 2, e: 356, f: 12 },
        "rotated-landscape",
        390,
      ),
      { x: 12, y: 34, scale: 2 },
    );
  });

  it("enables touch drag-scrolling for rotated overlap choosers", () => {
    assert.equal(computeRotatedScrollDelta(20, 5), 20);
    assert.equal(computeRotatedScrollDelta(-20, 5), -20);
    assert.equal(computeRotatedScrollDelta(5, -20), 20);
    assert.equal(computeRotatedScrollDelta(5, 20), -20);
  });
});
