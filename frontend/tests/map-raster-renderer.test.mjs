import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { encodeMapRaster } from "../scripts/map-raster-encoding.mjs";
import {
  RASTER_MAP_WIDTHS,
  listAllRasterMapVariants,
} from "../src/app/map-raster-manifest.ts";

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
});
