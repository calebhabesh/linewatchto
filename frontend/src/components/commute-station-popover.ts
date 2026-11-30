export type PopoverRect = {
  top: number;
  right: number;
  bottom: number;
  left: number;
  width: number;
};

export type VisualViewportBounds = {
  top: number;
  left: number;
  width: number;
  height: number;
};

export type CommuteStationPopoverCoords = {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: "below" | "above";
};

type PopoverGeometryOptions = {
  trigger: PopoverRect;
  viewport: VisualViewportBounds;
  container?: PopoverRect | null;
  mobile: boolean;
  expanded: boolean;
  mobileSearchActive: boolean;
  /** Desktop: the width the search field needs to show its whole placeholder. */
  minWidth?: number;
  /** Desktop: the form the trigger sits in; a popover wider than its trigger grows inward within it. */
  alignBounds?: Pick<PopoverRect, "left" | "right"> | null;
};

const MAX_POPOVER_HEIGHT = 320;
const MOBILE_ACTIVE_BOTTOM_INSET = 16;

export function calculateMobilePickerAlignmentScroll(
  pickerTop: number,
  scrollAreaTop: number,
  topInset = 8,
) {
  return pickerTop - scrollAreaTop - topInset;
}

export function isVisualKeyboardOpen(
  viewport: VisualViewportBounds,
  layoutViewportHeight: number,
) {
  const keyboardInset = Math.max(0, layoutViewportHeight - viewport.height - viewport.top);
  return keyboardInset > 120 || viewport.height < layoutViewportHeight * 0.78;
}

function parseTransformOriginAxis(token: string | undefined, size: number) {
  if (!token) return size / 2;
  const value = Number.parseFloat(token);
  if (!Number.isFinite(value)) return size / 2;
  if (token.endsWith("%")) return (value / 100) * size;
  if (token.endsWith("px")) return value;
  return size / 2;
}

/**
 * Undoes an axis-aligned CSS scale/translate on a trigger's measured rect (such as the
 * button press `scale(0.98)` still settling when click opens a popover) so the popover
 * aligns with the trigger's resting layout box on the first frame.
 */
export function untransformedPopoverRect(
  rect: PopoverRect,
  transform: string | null | undefined,
  transformOrigin?: string | null,
): PopoverRect {
  if (!transform || transform === "none") return rect;

  let sx: number;
  let sy: number;
  let tx: number;
  let ty: number;

  const trimmed = transform.trim();
  const matrix2d = /^matrix\(([^)]+)\)$/.exec(trimmed);
  const matrix3d = !matrix2d ? /^matrix3d\(([^)]+)\)$/.exec(trimmed) : null;

  if (matrix2d) {
    const values = matrix2d[1].split(",").map((part) => Number.parseFloat(part.trim()));
    if (values.length !== 6 || values.some((value) => !Number.isFinite(value))) return rect;
    const [a, b, c, d, e, f] = values;
    if (b !== 0 || c !== 0 || a <= 0 || d <= 0) return rect;
    sx = a;
    sy = d;
    tx = e;
    ty = f;
  } else if (matrix3d) {
    const values = matrix3d[1].split(",").map((part) => Number.parseFloat(part.trim()));
    if (values.length !== 16 || values.some((value) => !Number.isFinite(value))) return rect;
    const [m11, m12, m13, m14, m21, m22, m23, m24, m31, m32, , m34, m41, m42, , m44] = values;
    if (
      m12 !== 0 || m13 !== 0 || m14 !== 0 ||
      m21 !== 0 || m23 !== 0 || m24 !== 0 ||
      m31 !== 0 || m32 !== 0 || m34 !== 0 ||
      m44 !== 1 || m11 <= 0 || m22 <= 0
    ) {
      return rect;
    }
    sx = m11;
    sy = m22;
    tx = m41;
    ty = m42;
  } else {
    return rect;
  }

  if (sx === 1 && sy === 1 && tx === 0 && ty === 0) return rect;

  const width = rect.width / sx;
  const height = (rect.bottom - rect.top) / sy;
  const originParts = transformOrigin?.trim().split(/\s+/) ?? [];
  const originX = parseTransformOriginAxis(originParts[0], width);
  const originY = parseTransformOriginAxis(originParts[1], height);

  const left = rect.left - originX * (1 - sx) - tx;
  const top = rect.top - originY * (1 - sy) - ty;
  return {
    top,
    right: left + width,
    bottom: top + height,
    left,
    width,
  };
}

export function calculateCommuteStationPopoverCoords({
  trigger,
  viewport,
  container,
  mobile,
  expanded,
  mobileSearchActive,
  minWidth = 0,
  alignBounds,
}: PopoverGeometryOptions): CommuteStationPopoverCoords {
  const edgeInset = mobile ? 8 : 16;
  const gap = 6;
  const viewportRight = viewport.left + viewport.width;
  const viewportBottom = viewport.top + viewport.height;
  // A desktop popover opens at least wide enough for its search field. Past the form's far
  // edge (the destination picker) it lines up with the trigger's right edge instead, and an
  // opened line widens it to the right from there by the station column's 340px.
  const collapsedWidth = mobile ? trigger.width : Math.max(trigger.width, minWidth);
  let left = trigger.left;
  if (!mobile && alignBounds && left + collapsedWidth > alignBounds.right) {
    left = Math.max(alignBounds.left, trigger.right - collapsedWidth);
  }
  let width = collapsedWidth + (!mobile && expanded ? 340 : 0);

  if (mobile) {
    const leftLimit = Math.max(viewport.left + edgeInset, (container?.left ?? viewport.left) + edgeInset);
    const rightLimit = Math.min(viewportRight - edgeInset, (container?.right ?? viewportRight) - edgeInset);
    const availableWidth = Math.max(0, rightLimit - leftLimit);
    width = Math.min(width, availableWidth);
    left = Math.min(Math.max(left, leftLimit), rightLimit - width);
  } else {
    if (left + width > viewportRight - edgeInset) {
      left = viewportRight - width - edgeInset;
    }
    left = Math.max(left, viewport.left + edgeInset);
  }

  // The parent commute sheet moves to the top of the visual viewport while its
  // search is active. Keep the menu attached to its trigger after that move and
  // use the remaining visual viewport only as an overflow boundary. This avoids
  // both iOS compression and Android's detached, fixed-height overlay effect.
  if (mobile) {
    const top = trigger.bottom + gap;
    const viewportLimit = mobileSearchActive
      ? viewportBottom - MOBILE_ACTIVE_BOTTOM_INSET
      : viewportBottom - edgeInset;
    const containerLimit = (container?.bottom ?? viewportBottom) - edgeInset;
    // Active mobile search gives the My Commutes sheet this same stable
    // visual-viewport boundary in CSS. Do not re-read its animated bottom on
    // iOS; the transient measurement is what previously collapsed the menu.
    const visibleBottom = mobileSearchActive
      ? viewportLimit
      : Math.min(viewportLimit, containerLimit);
    return {
      top,
      left,
      width,
      maxHeight: Math.max(0, Math.min(MAX_POPOVER_HEIGHT, visibleBottom - top)),
      placement: "below",
    };
  }

  const belowTop = trigger.bottom + gap;
  const belowSpace = viewportBottom - belowTop - edgeInset;
  const aboveSpace = trigger.top - viewport.top - gap - edgeInset;

  const minUsableHeight = 100;
  const placeBelow = belowSpace >= minUsableHeight || belowSpace >= aboveSpace;
  const availableHeight = placeBelow ? belowSpace : aboveSpace;
  const maxHeight = Math.max(120, Math.min(MAX_POPOVER_HEIGHT, availableHeight));

  return {
    top: placeBelow
      ? belowTop
      : undefined,
    bottom: !placeBelow ? viewportBottom - trigger.top + gap : undefined,
    left,
    width,
    maxHeight,
    placement: placeBelow ? "below" : "above",
  };
}
