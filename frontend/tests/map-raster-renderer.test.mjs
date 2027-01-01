import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { encodeMapRaster } from "../scripts/map-raster-encoding.mjs";
import { readAppStylesheet } from "./helpers/stylesheet-graph.mjs";
import {
  RASTER_MAP_RENDERED_SIZES,
  RASTER_MAP_WIDTHS,
  listAllRasterMapVariants,
} from "../src/app/map-raster-manifest.ts";
import { readSystemMapSource } from "./helpers/map-source.mjs";

const frontendRoot = fileURLToPath(new URL("..", import.meta.url));
const assetRoot = `${frontendRoot}/public/assets/linewatch/raster-maps`;

/** A bare VP8L file: lossless, and with no colour profile or metadata that could change its colours. */
function webpDimensions(buffer) {
  assert.equal(buffer.toString("latin1", 0, 4) + buffer.toString("latin1", 8, 16), "RIFFWEBPVP8L", "generated map surface must be lossless WebP");
  assert.equal(buffer[20], 0x2f);
  const bits = buffer.readUInt32LE(21);
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, alpha: Boolean((bits >>> 28) & 1) };
}

describe("stable raster map renderer", () => {
  it("ships static artwork planes for every network, theme, and density", async () => {
    const variants = listAllRasterMapVariants();
    assert.equal(variants.length, 63, "must advertise exactly 63 static raster variants (36 TTC + 27 Regional)");

    for (const { map, density, filename } of variants) {
      const buffer = await readFile(`${assetRoot}/${filename}`);
      const dimensions = webpDimensions(buffer);
      assert.ok(dimensions.alpha);
      assert.equal(dimensions.width, RASTER_MAP_WIDTHS[map][density]);
      assert.ok(dimensions.height > 1000);
      assert.ok(buffer.byteLength > 10_000, `raster plane ${filename} must contain rendered artwork`);
    }
  });

  it("packs planes without changing a pixel, including colour under transparency, and the same way each time", async () => {
    const width = 64, height = 64;
    const pixels = Buffer.from(Array.from({ length: width * height * 4 }, (_, index) => (index % 4 === 3 ? [0, 1, 128, 255][(index >> 4) % 4] : (index * 37) % 256)));
    const png = await sharp(pixels, { raw: { width, height, channels: 4 } }).png().toBuffer();
    const webp = await encodeMapRaster(png);
    assert.ok((await sharp(webp).raw().toBuffer()).equals(pixels));
    assert.ok((await encodeMapRaster(png)).equals(webp));
    assert.equal(webpDimensions(webp).width, width);
  });

  it("names every plane of the home map in the start page, so the service worker stores it only with a complete map", async () => {
    const page = await readFile(`${frontendRoot}/src/app/page.tsx`, "utf8");
    assert.match(page, /initialMap\.rasterPlanes\.map\(\(plane\) => \(\s*<link key=\{plane\} rel="preload" as="image"/);
  });

  it("reuses decoded textures across map remounts and keeps the previous texture until replacements decode", async () => {
    const source = await readFile(`${frontendRoot}/src/components/RasterMapPlane.tsx`, "utf8");
    const assets = await readFile(`${frontendRoot}/src/app/map-assets.ts`, "utf8");
    assert.match(assets, /import \{ releaseAssetUrl \} from "\.\/app-build"/);
    assert.match(assets, /return releaseAssetUrl\(`/);
    assert.match(source, /const decodedRasterSources = new Set<string>\(\)/);
    assert.match(source, /rasterMapSourceIsDecoded\(desiredSource\) \? desiredSource : null/);
    assert.match(source, /const decode = image\.decode\(\)\.then/);
    assert.match(source, /decodedRasterSources\.add\(source\)/);
    assert.match(source, /if \(!cancelled\) setDisplayedSource\(desiredSource\)/);
    assert.match(source, /decoding="sync"/);
    assert.doesNotMatch(source, /next\/image/);
  });

  it("keeps mobile hydration on compact artwork planes flattened into one camera surface", async () => {
    const [map, plane, mobileHook, css] = await Promise.all([
      Promise.resolve(readSystemMapSource()),
      readFile(`${frontendRoot}/src/components/RasterMapPlane.tsx`, "utf8"),
      readFile(`${frontendRoot}/src/hooks/useMobilePerformanceMode.ts`, "utf8"),
      readAppStylesheet(),
    ]);

    // One engine renders every map's planes.
    assert.match(mobileHook, /export function mobilePerformanceModeMatches\(\)/);
    assert.match(map, /mobilePerformanceMode \|\| mobilePerformanceModeMatches\(\)/);
    assert.match(map, /useMobileRendering\s*\?\s*"mobile"\s*:\s*"balanced"/);
    assert.match(
      await readFile(`${frontendRoot}/src/app/map-raster-manifest.ts`, "utf8"),
      /"mobile" \| "balanced" \| "desktop"/,
    );
    assert.match(map, /mapEffectMotionPaused = reducedMotion \|\| !pageVisible/);
    assert.match(map, /animate=\{!mapEffectMotionPaused\}/);
    assert.doesNotMatch(map, /useMapPulseSync/);
    // Ready once every plane the manifest lists has decoded (TTC also has line badges).
    assert.match(map, /manifest\.rasterPlanes\.every\(\(plane\) => readyRasterPlanes\.has\(`\$\{rasterVariantKey\}:\$\{plane\}`\)\)/);
    assert.match(map, /\{overPlanes\.map\(renderRasterPlane\)\}/);
    assert.doesNotMatch(map, /rasterDensity === "desktop"/);
    assert.doesNotMatch(plane, /density === "mobile" && svgViewBox/);
    assert.match(css, /\.linewatch-shell\.mobile-performance-mode \.map-stage\s*\{[^}]*will-change:\s*auto/s);
    // The planes paint into the camera stage; promoted full-map plane layers
    // overflowed tile memory on whole-line framings (base-map.css).
    assert.doesNotMatch(css, /\.raster-map-plane[^{}]*\{[^}]*(?:transform|will-change|backface-visibility)\s*:/);
  });

  it("sandwiches live overlays between raster artwork and keeps interaction planes on top", async () => {
    const [map, css] = await Promise.all([
      Promise.resolve(readSystemMapSource()),
      readAppStylesheet(),
    ]);

    const under = map.indexOf("{underPlanes.map(renderRasterPlane)}");
    const artwork = map.indexOf("<AuthoredArtwork", under);
    const overlays = map.indexOf("raster-map-dynamic-plane map-overlay-plane", artwork);
    const over = map.indexOf("{overPlanes.map(renderRasterPlane)}", overlays);
    const top = map.indexOf("raster-map-top-plane", over);
    const interaction = map.indexOf("raster-map-interaction-plane", top);
    assert.ok(under > -1 && artwork > under && overlays > artwork && over > overlays);
    assert.ok(top > over && interaction > top);
    assert.match(map, /const UNDER_PLANES: readonly RasterMapPlaneName\[\] = \["background", "badges"\];/);
    assert.match(map, /data-raster-map-ready=\{rasterMapReady/);
    assert.match(css, /\.raster-map-plane--background \{ z-index: 0; \}/);
    assert.match(css, /\.raster-map-interaction-plane \{ z-index: 4; \}/);
    // A map with no raster planes keeps painting its authored SVG.
    assert.match(css, /\.map-stage\[data-raster-map-ready="true"\]:not\(\[data-raster-planes="none"\]\) \.map-authored-svg\s*\{[^}]*visibility:\s*hidden/s);
    assert.match(map, /data-raster-planes=\{rasterless \? "none" : undefined\}/);
    // and paints its authored stations and names over the overlays, as the raster planes do.
    assert.match(map, /rasterless \? splitMapArtwork\(artwork, \[stationsLayer, stationLabelsLayer\]\)/);
    assert.ok(map.indexOf("{artworkParts?.over ? <AuthoredArtwork") > map.indexOf("{overPlanes.map(renderRasterPlane)}"));
  });

  it("preserves authored label weights and theme-aware interchange leaders", async () => {
    const [generator, map, stationLayers, artworkPreparation, manifests, css, mapLabelFontHook] = await Promise.all([
      readFile(`${frontendRoot}/scripts/generate-map-rasters.mjs`, "utf8"),
      Promise.resolve(readSystemMapSource()),
      readFile(`${frontendRoot}/src/components/MapStationLayers.tsx`, "utf8"),
      readFile(`${frontendRoot}/src/app/map-artwork.ts`, "utf8"),
      readFile(`${frontendRoot}/src/app/map-manifests.ts`, "utf8"),
      readAppStylesheet(),
      readFile(`${frontendRoot}/src/hooks/useMapLabelFontReady.ts`, "utf8"),
    ]);

    const ttcLabelsCss = generator.match(/id: "ttc"[\s\S]*?labelsCss: `([\s\S]*?)`,\n    darkCss:/)?.[1] ?? "";
    const regionalLabelsCss = generator.match(/id: "regional"[\s\S]*?labelsCss: `([\s\S]*?)`,\n    darkCss:/)?.[1] ?? "";
    assert.doesNotMatch(ttcLabelsCss, /font-weight:\s*700/);
    assert.doesNotMatch(regionalLabelsCss, /font-weight:\s*700/);
    assert.doesNotMatch(regionalLabelsCss, /stroke-width:\s*2px !important/);
    assert.doesNotMatch(generator, /mobileForegroundCss/);
    assert.match(generator, /map\.id === "regional" && plane === "labels" && theme !== "light"[\s\S]*?source\.replaceAll\("stroke:#000000", "stroke:#ffffff"\)/);
    assert.match(generator, /#polygon771-7,[\s\S]*?#polygon771-7-4-1-5 \{ fill: #f1f5f9 !important; \}/);
    // The hovered name: one copy for every map, masked to its glyphs, lifted
    // over the label texture, which cuts the same glyphs out underneath.
    assert.match(stationLayers, /className="raster-station-label-text-hover"/);
    assert.match(css, /scale\(1\.035\)/);
    assert.match(stationLayers, /targetMask: `\$\{idPrefix\}-hovered-station-target-mask`/);
    assert.match(stationLayers, /<mask id=\{ids\.labelMask\} maskUnits="userSpaceOnUse" \{\.\.\.bounds\}>\s*<g mask=\{`url\(#\$\{ids\.targetMask\}\)`\}>/);
    assert.match(stationLayers, /<feMorphology in="SourceAlpha" operator="dilate" radius=\{dilate\} result="expandedTargetAlpha" \/>/);
    assert.match(stationLayers, /clipPath=\{`url\(#\$\{ids\.clip\}\)`\} filter=\{`url\(#\$\{ids\.whiteAlpha\}\)`\}/);
    assert.match(map, /labelsSource = manifest\.rasterPlanes\.includes\("labels"\)\s*\? rasterMapSource\(manifest\.id as RasterMapId, "labels", rasterTheme, rasterDensity\)\s*: null;/);
    assert.match(map, /labelsSource=\{labelsSource\}/);
    assert.match(map, /cutoutElementHref: labelCutout && "href" in labelCutout \? labelCutout\.href : null,/);
    assert.match(map, /cutoutMarkup: labelCutout && "markup" in labelCutout \? labelCutout\.markup : null,/);
    assert.match(
      await readFile(`${frontendRoot}/src/components/RasterMapPlane.tsx`, "utf8"),
      /<feMorphology[\s\S]*?result="expandedAlpha"/,
    );
    // TTC cuts with its authored label; GO/UP, whose names sit in a
    // transformed layer, with a prepared glyph copy, without ids.
    assert.match(manifests, /cutout: \{ kind: "use", idPrefix: "station-label-", dilate: 4 \}/);
    assert.match(manifests, /cutout: \{ kind: "copy", idPrefix: "regional-station-label-cutout-source-", dilate: 6 \}/);
    assert.match(map, /removeDescendantIds\(copy\)/);
    // One preparation for every map: a `copy` cutout gets glyph copies by id prefix.
    assert.match(artworkPreparation, /sources\.id = `\$\{manifest\.id\}-station-label-cutout-sources`/);
    assert.match(artworkPreparation, /source\.id = `\$\{cutout\.idPrefix\}\$\{stationId\}`/);
    assert.match(
      generator,
      /labelsRenderedSize:\s*(?:RASTER_MAP_RENDERED_SIZES\.regionalLabels|\{ width: 17036\.959, height: 9031\.6719 \})/,
    );
    assert.deepEqual(RASTER_MAP_RENDERED_SIZES.regionalLabels, { width: 17036.959, height: 9031.6719 });
    // Hide the authored SVG with visibility: opacity: 0 on its label layer gave
    // Chromium ~55 GPU layers for invisible text, which tore the GO/UP map
    // after a pan. Its targets are React elements elsewhere.
    assert.match(css, /\.map-authored-svg\s*\{\s*pointer-events:\s*none;/s);
    assert.doesNotMatch(css, /data-raster-map-ready="true"\][^{,]*#regional-station-labels-layer\s*\{[^}]*opacity:\s*0/s);
    assert.doesNotMatch(css, /\.regional-raster-station-label-live-copy/);
    assert.doesNotMatch(css, /\.station-label-hover-effect/);
    assert.match(css, /\.raster-station-label-text-hover\s*\{[^}]*filter:\s*drop-shadow/s);
    assert.match(mapLabelFontHook, /MAP_LABEL_FONT_SPECS\.map\(\(spec\) => document\.fonts\.load\(spec, MAP_LABEL_FONT_SAMPLE\)\)/);
    assert.match(mapLabelFontHook, /fontFaces\.every/);
    assert.match(mapLabelFontHook, /faces\.length > 0 && faces\.every\(\(face\) => face\.status === "loaded"\)/);
    // The name lifts, and its glyphs are cut, only once the label font is ready.
    assert.match(map, /const labelHover = useMemo\(\(\) => \(hoveredLabel && mapLabelFontReady/);
    assert.match(map, /const labelCutout = labelHover \? hoveredLabel\?\.cutout \?\? null : null;/);
    assert.match(map, /data-map-label-font-ready=\{mapLabelFontReady \? "true" : "false"\}/);
  });
});
