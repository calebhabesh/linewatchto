import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ASSET_PATH = "/assets/linewatch/";
/** Each System Map's authored SVG; its rasters are raster-maps/<id>-*.png. */
const MAP_ART = {
  ttc: "ttc-subway-map-custom.svg",
  regional: "regional-rail-map.svg",
};

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * Names the authored files whose names stay fixed by their content, read when a build starts
 * (next.config.ts), so a release that leaves one alone keeps its address:
 * - `revisions`: path, or path prefix, to the `?v=` of its files. A System Map's SVG and all its
 *   rasters share one, so planes from two drawings never mix; each geographic JSON has its own.
 * - `offlineMapArt`: the map files the service worker installs, with the SHA-256 it checks them against.
 */
export function readAssetRevisions(publicDirectory) {
  const root = path.join(publicDirectory, ASSET_PATH);
  const revisions = {}, offlineMapArt = {};
  const rasters = readdirSync(path.join(root, "raster-maps")).sort();
  for (const [id, svg] of Object.entries(MAP_ART)) {
    const files = [svg, ...rasters.filter((name) => name.startsWith(`${id}-`) && name.endsWith(".png")).map((name) => `raster-maps/${name}`)]
      .map((name) => ({ name, sha256: digest(readFileSync(path.join(root, name))) }));
    const revision = digest(files.map(({ name, sha256 }) => `${name} ${sha256}\n`).join("")).slice(0, 16);
    revisions[`${ASSET_PATH}${svg}`] = revision;
    revisions[`${ASSET_PATH}raster-maps/${id}-`] = revision;
    for (const { name, sha256 } of files) {
      if (name.endsWith(".svg") || name.endsWith("-mobile.png")) offlineMapArt[`${ASSET_PATH}${name}?v=${revision}`] = sha256;
    }
  }
  for (const name of readdirSync(path.join(root, "geographic")).sort()) {
    if (!name.endsWith(".json") || name === "manifest.json") continue;
    revisions[`${ASSET_PATH}geographic/${name}`] = digest(readFileSync(path.join(root, "geographic", name))).slice(0, 16);
  }
  return { revisions, offlineMapArt };
}

/**
 * A request for another revision (a tab from an older release, or a new page during a rollback) must
 * fail rather than get this release's file, which browsers and the edge would then keep under the
 * wrong address. Release labels (`prod-…`), used before revisions, still answer.
 */
export function otherRevisionRewrites(revisions) {
  return Object.entries(revisions).map(([prefix, revision]) => ({
    source: prefix.endsWith("-") ? `${prefix}:file` : prefix,
    has: [{ type: /** @type {const} */ ("query"), key: "v", value: "[0-9a-f]{16}" }],
    missing: [{ type: /** @type {const} */ ("query"), key: "v", value: revision }],
    destination: `${ASSET_PATH}another-revision`,
  }));
}
