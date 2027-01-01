import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  cameraFromOrientedTransformMatrix,
  clampPanZoomScale,
  computeBoundedMapFrame,
  computeDesktopMapFrame,
  computeFittedCameraFlyInStart,
  computeMapFitScale,
  computeInsetViewportFocus,
  distanceBetweenPoints,
  exceedsMapTapMovement,
  mapPointFromViewportPoint,
  midpointBetweenPoints,
  logicalViewportSizeForOrientation,
  orientedMapCameraTransform,
  PAN_ZOOM_MAX_RELATIVE_SCALE,
  snapToDevicePixel,
  snapTransformToDevicePixels,
  transformForMapPointAtViewportPoint,
  transformForViewportResize,
} from "../src/hooks/panZoomMath.ts";

describe("pan zoom math", () => {
  it("centers desktop artwork within the space below the controls", () => {
    const bounds = { x: 100, y: 100, width: 4200, height: 1940 };
    const frame = computeBoundedMapFrame(2048, 1163, bounds, {
      left: 48,
      right: 48,
      top: 145,
    });
    const artworkLeft = frame.x + bounds.x * frame.scale;
    const artworkRight = frame.x + (bounds.x + bounds.width) * frame.scale;
    const artworkTop = frame.y + bounds.y * frame.scale;
    const artworkBottom = frame.y + (bounds.y + bounds.height) * frame.scale;

    assert.ok(Math.abs(artworkLeft - (2048 - artworkRight)) < 1e-9);
    assert.ok(Math.abs(artworkLeft - 48) < 1e-9);
    assert.ok(Math.abs((artworkTop - 145) - (1163 - artworkBottom)) < 1e-9);
    assert.ok(artworkTop >= 145);
    assert.ok(artworkBottom <= 1163);
  });

  it("centers mobile TTC artwork horizontally between the left and right viewport with equal padding", () => {
    const scaleFactor = 4500 / 8250;
    const ttcBounds = {
      x: 65 * scaleFactor,
      y: 120 * scaleFactor,
      width: (7925 - 65) * scaleFactor,
      height: (3840 - 120) * scaleFactor,
    };
    const mobileWidth = 390;
    const mobileHeight = 844;
    const horizontalInset = 12;
    const frame = computeBoundedMapFrame(mobileWidth, mobileHeight, ttcBounds, {
      left: horizontalInset,
      right: horizontalInset,
      top: 0,
      bottom: 0,
    });
    const artworkLeft = frame.x + ttcBounds.x * frame.scale;
    const artworkRight = frame.x + (ttcBounds.x + ttcBounds.width) * frame.scale;
    const paddingLeft = artworkLeft;
    const paddingRight = mobileWidth - artworkRight;

    assert.ok(Math.abs(paddingLeft - paddingRight) < 1e-9);
    assert.ok(Math.abs(paddingLeft - horizontalInset) < 1e-9);
  });

  it("centers mobile Regional artwork horizontally between the left and right viewport with equal padding", () => {
    const regionalBounds = {
      x: 53.08,
      y: 110.78,
      width: 4620.46,
      height: 2395.26,
    };
    const mobileWidth = 390;
    const mobileHeight = 844;
    const horizontalInset = Math.min(32, Math.max(12, mobileWidth * 0.025));
    const insets = {
      left: horizontalInset,
      right: horizontalInset,
      top: mobileHeight * 0.05,
      bottom: mobileHeight * 0.05,
    };
    const frame = computeBoundedMapFrame(mobileWidth, mobileHeight, regionalBounds, insets);
    const focus = computeInsetViewportFocus(mobileWidth, mobileHeight, insets);
    const defaultFrameScale = 1.0;
    const defaultFrame = {
      x: focus.focusX - (focus.focusX - frame.x) * defaultFrameScale,
      y: focus.focusY - (focus.focusY - frame.y) * defaultFrameScale,
      scale: frame.scale * defaultFrameScale,
    };
    const artworkLeft = defaultFrame.x + regionalBounds.x * defaultFrame.scale;
    const artworkRight = defaultFrame.x + (regionalBounds.x + regionalBounds.width) * defaultFrame.scale;
    const paddingLeft = artworkLeft;
    const paddingRight = mobileWidth - artworkRight;

    assert.ok(Math.abs(paddingLeft - paddingRight) < 1e-9);
    assert.ok(paddingLeft >= 12);
  });

  it("centers desktop Regional artwork in the stable workspace with balanced margins", () => {
    const regionalBounds = {
      x: 53.08,
      y: 110.78,
      width: 4620.46,
      height: 2395.26,
    };
    const desktopWidth = 1920;
    const desktopHeight = 1080;
    const frame = computeDesktopMapFrame({
      viewportWidth: desktopWidth,
      viewportHeight: desktopHeight,
      bounds: regionalBounds,
    });

    const workspaceCenterX = desktopWidth / 2;
    const workspaceCenterY = desktopHeight / 2;
    const boundsCenterX = regionalBounds.x + regionalBounds.width / 2;
    const boundsCenterY = regionalBounds.y + regionalBounds.height / 2;

    const transformedCenterX = frame.x + boundsCenterX * frame.scale;
    const transformedCenterY = frame.y + boundsCenterY * frame.scale;

    assert.ok(Math.abs(transformedCenterX - workspaceCenterX) < 1e-9);
    assert.ok(Math.abs(transformedCenterY - workspaceCenterY) < 1e-9);

    const leftGap = frame.x + regionalBounds.x * frame.scale;
    const rightGap = desktopWidth - (frame.x + (regionalBounds.x + regionalBounds.width) * frame.scale);
    assert.ok(Math.abs(leftGap - rightGap) < 1e-9);

    const topGap = frame.y + regionalBounds.y * frame.scale;
    const bottomGap = desktopHeight - (frame.y + (regionalBounds.y + regionalBounds.height) * frame.scale);
    assert.ok(Math.abs(topGap - bottomGap) < 1e-9);
  });

  it("centers desktop TTC artwork in the available workspace beside sidebar with balanced opposite gaps", () => {
    const scaleFactor = 4500 / 8250;
    const ttcBounds = {
      x: 65 * scaleFactor,
      y: 120 * scaleFactor,
      width: (7925 - 65) * scaleFactor,
      height: (3840 - 120) * scaleFactor,
    };
    const desktopWidth = 1440;
    const desktopHeight = 900;
    const frame = computeDesktopMapFrame({
      viewportWidth: desktopWidth,
      viewportHeight: desktopHeight,
      bounds: ttcBounds,
      overlayLeft: 0,
    });

    const workspaceCenterX = desktopWidth / 2;
    const workspaceCenterY = desktopHeight / 2;
    const boundsCenterX = ttcBounds.x + ttcBounds.width / 2;
    const boundsCenterY = ttcBounds.y + ttcBounds.height / 2;

    const transformedCenterX = frame.x + boundsCenterX * frame.scale;
    const transformedCenterY = frame.y + boundsCenterY * frame.scale;

    assert.ok(Math.abs(transformedCenterX - workspaceCenterX) < 1e-9);
    assert.ok(Math.abs(transformedCenterY - workspaceCenterY) < 1e-9);

    const leftGap = frame.x + ttcBounds.x * frame.scale;
    const rightGap = desktopWidth - (frame.x + (ttcBounds.x + ttcBounds.width) * frame.scale);
    assert.ok(Math.abs(leftGap - rightGap) < 1e-9);

    const topGap = frame.y + ttcBounds.y * frame.scale;
    const bottomGap = desktopHeight - (frame.y + (ttcBounds.y + ttcBounds.height) * frame.scale);
    assert.ok(Math.abs(topGap - bottomGap) < 1e-9);
  });

  it("allows detailed selection zoom up to eight times the fitted map scale", () => {
    assert.equal(PAN_ZOOM_MAX_RELATIVE_SCALE, 8);
    assert.equal(clampPanZoomScale(9, 1), 8);
    assert.equal(clampPanZoomScale(7.5, 1), 7.5);
  });

  it("computes fit scale and inset viewport focus", () => {
    assert.equal(computeMapFitScale(900, 600), 0.2);
    assert.deepEqual(
      computeInsetViewportFocus(1536, 864, { left: 720 }),
      { focusX: 1128, focusY: 432 },
    );
  });

  it("keeps small pointer jitter as a tap and promotes deliberate movement to navigation", () => {
    assert.equal(exceedsMapTapMovement({ x: 10, y: 10 }, { x: 16, y: 15 }), false);
    assert.equal(exceedsMapTapMovement({ x: 10, y: 10 }, { x: 19, y: 10 }), true);
  });

  it("snaps default map translations to physical pixels without changing scale", () => {
    assert.equal(snapToDevicePixel(10.24, 2), 10);
    assert.equal(snapToDevicePixel(10.26, 2), 10.5);
    assert.equal(snapToDevicePixel(-3.24, 2), -3);

    const snapped = snapTransformToDevicePixels({ x: 22.26, y: -8.74, scale: 0.1733333333 }, 2);
    assert.deepEqual(snapped, { x: 22.5, y: -8.5, scale: 0.1733333333 });
  });

  it("keeps resize camera updates centered and reversible", () => {
    const original = { x: -740, y: -315, scale: 0.42 };
    const previousViewport = { width: 2048, height: 1160 };
    const collapsedViewport = { width: 320, height: 180 };
    const collapsed = transformForViewportResize(
      original,
      previousViewport,
      collapsedViewport,
      0.4,
      0.06,
    );
    const restored = transformForViewportResize(
      collapsed,
      collapsedViewport,
      previousViewport,
      0.06,
      0.4,
    );

    assert.ok(Math.abs(restored.x - original.x) < 1e-9);
    assert.ok(Math.abs(restored.y - original.y) < 1e-9);
    assert.ok(Math.abs(restored.scale - original.scale) < 1e-9);
  });

  it("starts the fitted-camera entrance slightly zoomed out around the viewport center", () => {
    const fitted = { x: 100, y: 80, scale: 0.2 };
    const entrance = computeFittedCameraFlyInStart(fitted, 1000, 600);
    assert.equal(entrance.x, 172);
    assert.ok(Math.abs(entrance.y - 119.6) < 1e-9);
    assert.equal(entrance.scale, 0.164);
    assert.ok(entrance.scale < fitted.scale);
    const insetEntrance = computeFittedCameraFlyInStart(fitted, 1000, 600, { x: 500, y: 240 });
    assert.equal(insetEntrance.x, 172);
    assert.ok(Math.abs(insetEntrance.y - 108.8) < 1e-9);
    assert.equal(insetEntrance.scale, 0.164);
  });

  it("computes two-pointer pinch geometry without DOM access", () => {
    assert.deepEqual(
      midpointBetweenPoints({ x: 10, y: 20 }, { x: 30, y: 60 }),
      { x: 20, y: 40 },
    );
    assert.equal(distanceBetweenPoints({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  });

  it("keeps the same map point under the pinch midpoint when scale changes", () => {
    const start = { x: -100, y: -50, scale: 2 };
    const viewportPoint = { x: 300, y: 250 };
    const mapPoint = mapPointFromViewportPoint(start, viewportPoint);

    assert.deepEqual(mapPoint, { x: 200, y: 150 });

    const next = transformForMapPointAtViewportPoint(mapPoint, viewportPoint, 3);
    assert.deepEqual(next, { x: -300, y: -200, scale: 3 });
    assert.deepEqual(mapPointFromViewportPoint(next, viewportPoint), mapPoint);
  });

  it("uses logical viewport dimensions and oriented transforms for rotated maps", () => {
    assert.deepEqual(logicalViewportSizeForOrientation(412, 915, "rotated-landscape"), {
      width: 915,
      height: 412,
    });
    assert.equal(
      orientedMapCameraTransform({ x: 20, y: -15, scale: 1.5 }, "rotated-landscape", 412),
      "translate(412px, 0px) rotate(90deg) translate(20px, -15px) scale(1.5)",
    );
    assert.deepEqual(
      cameraFromOrientedTransformMatrix(
        { a: 0, b: 1.5, e: 427, f: 20 },
        "rotated-landscape",
        412,
      ),
      { x: 20, y: -15, scale: 1.5 },
    );
  });

  describe("desktop camera reconciliation across sidebar transitions", () => {
    it("preserves exact zoom scale on desktop when preserveZoom is true", () => {
      const original = { x: -800, y: -400, scale: 0.85 };
      const transformed = transformForViewportResize(
        original,
        { width: 1000, height: 800 },
        { width: 700, height: 800 },
        0.35,
        0.25,
        0,
        0,
        true,
      );

      assert.equal(transformed.scale, 0.85);
    });

    it("keeps geographic focus centered in the usable map area across docked width changes", () => {
      const original = { x: -1200, y: -600, scale: 0.75 };
      const prevViewport = { width: 988, height: 900 };
      const nextViewport = { width: 688, height: 900 };

      const transformed = transformForViewportResize(
        original,
        prevViewport,
        nextViewport,
        0.35,
        0.25,
        0,
        0,
        true,
      );

      const mapPointAtPrevCenter = mapPointFromViewportPoint(original, { x: 494, y: 450 });
      const mapPointAtNextCenter = mapPointFromViewportPoint(transformed, { x: 344, y: 450 });

      assert.ok(Math.abs(mapPointAtNextCenter.x - mapPointAtPrevCenter.x) < 1e-9);
      assert.ok(Math.abs(mapPointAtNextCenter.y - mapPointAtPrevCenter.y) < 1e-9);

      const reversed = transformForViewportResize(
        transformed,
        nextViewport,
        prevViewport,
        0.25,
        0.35,
        0,
        0,
        true,
      );
      assert.ok(Math.abs(reversed.x - original.x) < 1e-9);
      assert.ok(Math.abs(reversed.y - original.y) < 1e-9);
      assert.ok(Math.abs(reversed.scale - original.scale) < 1e-9);
    });

    it("keeps geographic focus centered in the usable map area across overlay width changes", () => {
      const original = { x: -1000, y: -500, scale: 0.65 };
      const viewport = { width: 952, height: 800 };
      const prevOverlayLeft = 380;
      const nextOverlayLeft = 560;

      const transformed = transformForViewportResize(
        original,
        viewport,
        viewport,
        0.3,
        0.3,
        prevOverlayLeft,
        nextOverlayLeft,
        true,
      );

      const prevUsableCenterX = (prevOverlayLeft + viewport.width) / 2;
      const nextUsableCenterX = (nextOverlayLeft + viewport.width) / 2;

      const mapPointAtPrevCenter = mapPointFromViewportPoint(original, { x: prevUsableCenterX, y: 400 });
      const mapPointAtNextCenter = mapPointFromViewportPoint(transformed, { x: nextUsableCenterX, y: 400 });

      assert.ok(Math.abs(mapPointAtNextCenter.x - mapPointAtPrevCenter.x) < 1e-9);
      assert.ok(Math.abs(mapPointAtNextCenter.y - mapPointAtPrevCenter.y) < 1e-9);
    });

    it("keeps geographic focus centered when transitioning between docked and overlay", () => {
      const original = { x: -600, y: -300, scale: 0.5 };
      const dockedViewport = { width: 498, height: 800 };
      const overlayViewport = { width: 1028, height: 800 };

      const transformed = transformForViewportResize(
        original,
        dockedViewport,
        overlayViewport,
        0.2,
        0.4,
        0,
        680,
        true,
      );

      const mapPointPrev = mapPointFromViewportPoint(original, { x: 498 / 2, y: 400 });
      const mapPointNext = mapPointFromViewportPoint(transformed, { x: (680 + 1028) / 2, y: 400 });

      assert.ok(Math.abs(mapPointNext.x - mapPointPrev.x) < 1e-9);
      assert.ok(Math.abs(mapPointNext.y - mapPointPrev.y) < 1e-9);
    });
  });
});
