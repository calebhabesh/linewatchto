import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  RASTER_MAP_WIDTHS,
  listAllRasterMapVariants,
} from "../src/app/map-raster-manifest.ts";

const frontendRoot = fileURLToPath(new URL("..", import.meta.url));
const assetRoot = `${frontendRoot}/public/assets/linewatch/raster-maps`;

function pngDimensions(buffer) {
  assert.deepEqual(
    [...buffer.subarray(0, 8)],
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    "generated map surface must be a PNG",
  );
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

describe("stable raster map renderer", () => {
  it("ships static artwork planes for every network, theme, and density", async () => {
    const variants = listAllRasterMapVariants();
    assert.equal(variants.length, 63, "must advertise exactly 63 static raster variants (36 TTC + 27 Regional)");

    for (const { map, density, filename } of variants) {
      const buffer = await readFile(`${assetRoot}/${filename}`);
      const dimensions = pngDimensions(buffer);
      assert.equal(dimensions.width, RASTER_MAP_WIDTHS[map][density]);
      assert.ok(dimensions.height > 1000);
      assert.ok(buffer.byteLength > 10_000, `raster plane ${filename} must contain rendered artwork`);
    }
  });
});
