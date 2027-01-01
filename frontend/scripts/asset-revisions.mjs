import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ASSET_PATH = "/assets/linewatch/";
/** Each System Map's authored SVG; its rasters are raster-maps/<id>-*.webp. */
const MAP_ART = {
  ttc: "ttc-subway-map-custom.svg",
  regional: "regional-rail-map.svg",
};

/**
 * The same drawings shipped earlier as PNG, whose decoded pixels equal these WebP planes: the PNG set's
 * revision, and the WebP set's it stands for. Pages and workers from those releases still ask for .png,
 * so the server answers with the WebP plane (images are decoded by content, not by name). Ends by itself
 * when a drawing changes; remove it once no open tab can predate the WebP planes.
 */
const PNG_RELEASES = {
  ttc: { png: "92220e02593aa730", webp: "d70e8b827c6992fe" },
  regional: { png: "febc32cf15c2f99e", webp: "d75bda0e85a01ce3" },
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
    const files = [svg, ...rasters.filter((name) => name.startsWith(`${id}-`) && name.endsWith(".webp")).map((name) => `raster-maps/${name}`)]
      .map((name) => ({ name, sha256: digest(readFileSync(path.join(root, name))) }));
    const revision = digest(files.map(({ name, sha256 }) => `${name} ${sha256}\n`).join("")).slice(0, 16);
    revisions[`${ASSET_PATH}${svg}`] = revision;
    revisions[`${ASSET_PATH}raster-maps/${id}-`] = revision;
    for (const { name, sha256 } of files) {
      if (name.endsWith(".svg") || name.endsWith("-mobile.webp")) offlineMapArt[`${ASSET_PATH}${name}?v=${revision}`] = sha256;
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
  const sameDrawing = new Map(Object.values(PNG_RELEASES).map(({ png, webp }) => [webp, `(?:${webp}|${png})`]));
  return Object.entries(revisions).map(([prefix, revision]) => ({
    source: prefix.endsWith("-") ? `${prefix}:file` : prefix,
    has: [{ type: /** @type {const} */ ("query"), key: "v", value: "[0-9a-f]{16}" }],
    missing: [{ type: /** @type {const} */ ("query"), key: "v", value: sameDrawing.get(revision) ?? revision }],
    destination: `${ASSET_PATH}another-revision`,
  }));
}

/** Answers the .png addresses of earlier releases while the drawing is still theirs. Goes after the refusals. */
export function pngReleaseRewrites(revisions) {
  return Object.entries(PNG_RELEASES)
    .map(([id, { webp }]) => ({ prefix: `${ASSET_PATH}raster-maps/${id}-`, webp }))
    .filter(({ prefix, webp }) => revisions[prefix] === webp)
    .map(({ prefix }) => ({ source: `${prefix}:file([a-z-]+).png`, destination: `${prefix}:file.webp` }));
}
