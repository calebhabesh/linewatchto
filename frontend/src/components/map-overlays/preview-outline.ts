import { cancelMapHoverFade, fadeMapHoverElement } from "./hover-fade.ts";
import { MAP_HOVER_OUTLINE_WIDTHS, mapOutlineEndConnectors, mapOverlayId, type MapOverlayPlane } from "./overlay-plane.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const OUTLINE = "map-impact-preview-outline";

/** What each outline draws: its plane, alert keys and their paths. */
const drawnOutlines = new WeakMap<Element, { plane: MapOverlayPlane; drawing: string }>();

function outlinesIn(layer: SVGGElement) {
  return [...layer.children].filter((child): child is SVGGElement => child.classList.contains(OUTLINE));
}

function removeOutline(outline: SVGGElement) {
  cancelMapHoverFade(outline);
  outline.remove();
}

/** Removes every group outline at once (the map's overlays are going away). */
export function removeMapPreviewOutlines(layer: SVGGElement) {
  outlinesIn(layer).forEach(removeOutline);
}

/**
 * Chooser and badge previews: one outline around every previewed alert,
 * matching MapHoverOutline. It is written straight into its layer so a hover
 * starts before the next paint without rendering the map, and it never
 * repaints alert artwork, so the map keeps its resting paint order.
 *
 * With `fade` (a preview starting, ending or changing alerts), the outline
 * fades out while the new one fades in (hover-fade.ts); a fading-out outline
 * stays in the layer, marked `data-map-preview-leaving`, until it is hidden,
 * and comes back if its alerts are previewed again first. Without it (an
 * alert's drawing changed, a remount) an outline is redrawn in place.
 *
 * `keys` are `kind:id` alert keys; `pathsByImpact` gives each alert's paths in
 * overlay coordinates (lineAlertPathsByImpact).
 */
export function renderMapPreviewOutline(
  layer: SVGGElement,
  keys: string[],
  pathsByImpact: Map<string, string[]>,
  plane: MapOverlayPlane,
  { fade = false }: { fade?: boolean } = {},
) {
  const alertPaths = keys.flatMap((key) => pathsByImpact.get(key) ?? []);
  const keyList = keys.join(" ");
  const drawing = alertPaths.length > 0 ? `${keyList}\n${alertPaths.join("|")}` : "";
  const draws = (outline: Element) => {
    const drawn = drawnOutlines.get(outline);
    return drawn?.plane === plane && drawn.drawing === drawing;
  };
  let kept: SVGGElement | null = null;
  let redrawn = false;
  for (const outline of outlinesIn(layer)) {
    const leaving = outline.dataset.mapPreviewLeaving === "true";
    if (drawing && draws(outline) && !kept) {
      kept = outline;
      delete outline.dataset.mapPreviewLeaving;
      fadeMapHoverElement(outline, true, { restore: !fade });
    } else if (drawing && outline.dataset.mapPreviewImpacts === keyList) {
      // The same alerts drawn differently: masks share ids, so replace it.
      redrawn ||= !leaving;
      removeOutline(outline);
    } else if (!leaving) {
      outline.dataset.mapPreviewLeaving = "true";
      fadeMapHoverElement(outline, false, { restore: !fade, onHidden: () => removeOutline(outline) });
    }
  }
  if (kept || !drawing) return;
  const outline = buildPreviewOutline(layer, keys, alertPaths, plane);
  drawnOutlines.set(outline, { plane, drawing });
  layer.append(outline);
  fadeMapHoverElement(outline, true, { restore: redrawn || !fade });
}

function buildPreviewOutline(layer: SVGGElement, keys: string[], alertPaths: string[], plane: MapOverlayPlane) {
  const paths = [...alertPaths, ...mapOutlineEndConnectors(alertPaths, plane.outlineDots)];
  const documentNode = layer.ownerDocument;
  const element = <K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number>) => {
    const node = documentNode.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
    return node;
  };
  const width = (value: number) => value * plane.unit;
  const bounds = plane.maskBounds;
  const maskId = mapOverlayId(plane, "impact-preview-outline", ...keys);
  const mask = (id: string, cutoutClass: string, cutoutWidth: number) => {
    const node = element("mask", {
      id,
      maskUnits: "userSpaceOnUse",
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    });
    const stroke = (className: string, color: string, strokeWidth: number) => paths.map((d) => element("path", {
      class: className,
      d,
      fill: "none",
      stroke: color,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "stroke-width": strokeWidth,
      style: `stroke-width: ${strokeWidth}`,
    }));
    node.append(
      ...stroke("map-impact-hover-outline-mask-outer", "white", width(MAP_HOVER_OUTLINE_WIDTHS.outer)),
      ...stroke(cutoutClass, "black", cutoutWidth),
      ...plane.outlineCutouts.map((cutout) => element("rect", {
        class: "map-impact-hover-outline-cutout",
        x: cutout.x,
        y: cutout.y,
        width: cutout.width,
        height: cutout.height,
        rx: cutout.rx,
        ry: cutout.ry,
        fill: "black",
        stroke: "black",
        "stroke-width": cutout.strokeWidth,
      })),
    );
    return node;
  };
  const defs = element("defs", {});
  defs.append(
    mask(maskId, "map-impact-hover-outline-mask-cutout", width(MAP_HOVER_OUTLINE_WIDTHS.inner)),
    mask(`${maskId}-outer`, "map-impact-hover-outline-mask-divider", width(MAP_HOVER_OUTLINE_WIDTHS.divider)),
  );
  const strokes = (className: string, id: string, color: string) => {
    const group = element("g", { mask: `url(#${id})` });
    group.append(...paths.map((d) => element("path", {
      class: `map-impact-hover-outline ${className}`,
      d,
      style: `stroke: ${color}; stroke-width: ${width(MAP_HOVER_OUTLINE_WIDTHS.outer)}`,
    })));
    return group;
  };
  const outline = element("g", { class: OUTLINE, "data-map-preview-impacts": keys.join(" ") });
  outline.append(
    defs,
    strokes("map-impact-hover-outline-core", maskId, "rgba(15, 23, 42, 0.98)"),
    strokes("map-impact-hover-outline-edge", `${maskId}-outer`, "rgba(248, 250, 252, 0.98)"),
  );
  return outline;
}
