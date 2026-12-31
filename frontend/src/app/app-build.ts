const fallbackVersion = "1.6.0";
const fallbackBuildLabel = process.env.NODE_ENV === "production" ? "local" : "dev";

export const lineWatchAppVersion = process.env.NEXT_PUBLIC_LINEWATCH_APP_VERSION || fallbackVersion;
export const lineWatchBuildLabel = process.env.NEXT_PUBLIC_LINEWATCH_BUILD_LABEL || fallbackBuildLabel;
export const lineWatchAppVersionLabel = `v${lineWatchAppVersion} · ${lineWatchBuildLabel}`;

/**
 * An authored public file whose name stays fixed between releases (the geographic JSON under
 * /assets/linewatch/geographic/), addressed per build. /assets/* is served immutable for a year and
 * held at Cloudflare's edge, so a bare URL would keep the previous release's routes, stops and
 * search index after a deploy.
 */
export function releaseAssetUrl(path: string): string {
  return `${path}?v=${encodeURIComponent(lineWatchBuildLabel)}`;
}

const mapArtRevisions = Object.entries(
  JSON.parse(process.env.NEXT_PUBLIC_LINEWATCH_MAP_ART_REVISIONS || "{}") as Record<string, string>,
);

/**
 * A System Map's SVG or raster, addressed by the drawing's content (scripts/map-art-revisions.mjs), so
 * a release that leaves the map alone costs riders no download. Every request for map art must use it:
 * preloads, fetches and images share one address per file.
 */
export function mapArtUrl(path: string): string {
  const revision = mapArtRevisions.find(([prefix]) => path.startsWith(prefix))?.[1];
  return revision ? `${path}?v=${revision}` : releaseAssetUrl(path);
}
