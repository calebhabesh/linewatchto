const fallbackVersion = "1.6.0";
const fallbackBuildLabel = process.env.NODE_ENV === "production" ? "local" : "dev";

export const lineWatchAppVersion = process.env.NEXT_PUBLIC_LINEWATCH_APP_VERSION || fallbackVersion;
export const lineWatchBuildLabel = process.env.NEXT_PUBLIC_LINEWATCH_BUILD_LABEL || fallbackBuildLabel;
export const lineWatchAppVersionLabel = `v${lineWatchAppVersion} · ${lineWatchBuildLabel}`;

const assetRevisions = Object.entries(
  JSON.parse(process.env.NEXT_PUBLIC_LINEWATCH_ASSET_REVISIONS || "{}") as Record<string, string>,
);

/**
 * An authored public file whose name stays fixed between releases: a System Map's SVG and rasters, and
 * the geographic JSON. /assets/* is served immutable for a year and held at Cloudflare's edge, so a bare
 * URL would keep the previous release's maps, routes and stops after a deploy. The address follows the
 * file's content (scripts/asset-revisions.mjs), so a release that leaves it alone costs no download; a
 * file without a revision is addressed per build. Preloads, fetches and images must all use this, so
 * each file has one address.
 */
export function releaseAssetUrl(path: string): string {
  const revision = assetRevisions.find(([prefix]) => path.startsWith(prefix))?.[1];
  return `${path}?v=${encodeURIComponent(revision ?? lineWatchBuildLabel)}`;
}
