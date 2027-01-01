import sharp from "sharp";

/**
 * Packs one exported raster plane as lossless WebP. `exact` keeps the colour stored under fully
 * transparent pixels, which the encoder otherwise rewrites. Without an explicit quality sharp packs
 * lossless files at 80: a little larger, never lossy. The same pixels and sharp version (pinned by
 * package-lock.json) give the same bytes, so an unchanged drawing keeps its address.
 */
export async function encodeMapRaster(png) {
  const webp = await sharp(png).webp({ lossless: true, exact: true, quality: 100, effort: 6 }).toBuffer();
  const [before, after] = await Promise.all([png, webp].map((image) =>
    sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true })));
  if (before.info.width !== after.info.width || before.info.height !== after.info.height || !before.data.equals(after.data)) {
    throw new Error("The WebP plane does not decode to the exported pixels");
  }
  return webp;
}
