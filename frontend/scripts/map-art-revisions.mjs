import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** Every file of one drawing: the authored SVG and the raster planes generated from it. */
const MAP_ART = {
  ttc: "ttc-subway-map-custom.svg",
  regional: "regional-rail-map.svg",
};
const ASSET_PATH = "/assets/linewatch/";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * Names each System Map's artwork by its content, read when the build starts (next.config.ts):
 * - `revisions`: path prefix to revision, the `?v=` of every file of that map. One revision covers the
 *   map's SVG and all its rasters, so planes from two drawings never share an address.
 * - `offline`: the files the service worker installs, with the SHA-256 it checks them against.
 */
export function readMapArt(publicDirectory) {
  const root = path.join(publicDirectory, ASSET_PATH);
  const rasters = readdirSync(path.join(root, "raster-maps")).sort();
  const maps = Object.entries(MAP_ART).map(([id, svg]) => {
    const files = [svg, ...rasters.filter((name) => name.startsWith(`${id}-`) && name.endsWith(".png")).map((name) => `raster-maps/${name}`)]
      .map((name) => ({ name, sha256: digest(readFileSync(path.join(root, name))) }));
    const revision = digest(files.map(({ name, sha256 }) => `${name} ${sha256}\n`).join("")).slice(0, 16);
    return { id, svg, files, revision };
  });
  return {
    maps: maps.map(({ id, svg, revision }) => ({ id, svg: `${ASSET_PATH}${svg}`, rasterPrefix: `${ASSET_PATH}raster-maps/${id}-`, revision })),
    revisions: Object.fromEntries(maps.flatMap(({ id, svg, revision }) => [
      [`${ASSET_PATH}${svg}`, revision],
      [`${ASSET_PATH}raster-maps/${id}-`, revision],
    ])),
    offline: Object.fromEntries(maps.flatMap(({ files, revision }) => files
      .filter(({ name }) => name.endsWith(".svg") || name.endsWith("-mobile.png"))
      .map(({ name, sha256 }) => [`${ASSET_PATH}${name}?v=${revision}`, sha256]))),
  };
}

/**
 * A request for another drawing's revision (a tab from an older release, or a new page during a
 * rollback) must fail rather than get this release's file, which browsers and the edge would then
 * keep under the wrong address. Release labels (`prod-…`), used before revisions, still answer.
 */
export function otherMapArtRewrites(maps) {
  return maps.flatMap(({ svg, rasterPrefix, revision }) => [svg, `${rasterPrefix}:file`].map((source) => ({
    source,
    has: [{ type: "query", key: "v", value: "[0-9a-f]{16}" }],
    missing: [{ type: "query", key: "v", value: revision }],
    destination: `${ASSET_PATH}another-map-revision`,
  })));
}
