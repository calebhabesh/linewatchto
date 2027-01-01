import type { NextConfig } from "next";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { otherRevisionRewrites, pngReleaseRewrites, readAssetRevisions } from "./scripts/asset-revisions.mjs";

const packageJson = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version?: string };

function shortSha(value: string | undefined) {
  return value ? value.slice(0, 7) : "";
}

function environmentLabel() {
  if (process.env.NEXT_PUBLIC_LINEWATCH_ENVIRONMENT_LABEL !== undefined) {
    return process.env.NEXT_PUBLIC_LINEWATCH_ENVIRONMENT_LABEL;
  }

  return process.env.NODE_ENV === "development" ? "Dev" : "";
}

const rawDevOrigins = [
  process.env.LINEWATCH_DEV_ALLOWED_ORIGIN,
  ...(process.env.LINEWATCH_DEV_ALLOWED_ORIGINS
    ? process.env.LINEWATCH_DEV_ALLOWED_ORIGINS.split(/[\s,]+/)
    : []),
];
const allowedDevOrigins = Array.from(
  new Set(
    rawDevOrigins
      .map((origin) => origin?.trim())
      .filter((origin): origin is string => Boolean(origin)),
  ),
);

// Mirrors devProdAnalyticsOrigin() in src/app/dev-prod-analytics.ts.
const devProdAnalytics =
  process.env.NODE_ENV === "development" && process.env.LINEWATCH_DEV_PROD_ANALYTICS === "true";

const staticGuideCacheControl = "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800";
const staticGuideSources = ["/explore", "/ttc", "/ttc/:path*", "/go-up", "/go-up/:path*"];

const buildLabel =
  process.env.NEXT_PUBLIC_LINEWATCH_BUILD_LABEL ||
  shortSha(process.env.VERCEL_GIT_COMMIT_SHA) ||
  shortSha(process.env.CF_PAGES_COMMIT_SHA) ||
  shortSha(process.env.GITHUB_SHA) ||
  (process.env.NODE_ENV === "production" ? "local" : "dev");

// The build a local browser run makes for itself (scripts/start-playwright-app.mjs). `npm run typecheck`
// is the type gate there; every other build, CI's and production's included, still checks types.
const localTestBuild = process.env.LINEWATCH_LOCAL_TEST_BUILD === "true";

// Map art and geographic JSON keep their addresses across releases until their content changes.
const { revisions, offlineMapArt } = readAssetRevisions(fileURLToPath(new URL("./public", import.meta.url)));

const nextConfig: NextConfig = {
  // Lets a page from an older deploy hard-navigate instead of mixing builds.
  // Unlabelled local builds share one label, so they opt out.
  deploymentId: buildLabel === "local" || buildLabel === "dev" ? undefined : buildLabel,
  // Keep the development badge from covering mobile search/account controls.
  devIndicators: false,
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Test harness routes (`*.harness.tsx`, such as the drop-in map's) exist only
  // in test builds; scripts/start-playwright-app.mjs sets the flag.
  pageExtensions: [
    "tsx", "ts", "jsx", "js",
    ...(process.env.LINEWATCH_TEST_HARNESS === "true" ? ["harness.tsx"] : []),
    ...(devProdAnalytics ? ["devproxy.ts"] : []),
  ],
  env: {
    NEXT_PUBLIC_LINEWATCH_APP_VERSION:
      process.env.NEXT_PUBLIC_LINEWATCH_APP_VERSION ||
      packageJson.version ||
      "1.6.0",
    NEXT_PUBLIC_LINEWATCH_BUILD_LABEL: buildLabel,
    NEXT_PUBLIC_LINEWATCH_ASSET_REVISIONS: JSON.stringify(revisions),
    // Read only by the offline page, whose HTML the service worker installs from.
    LINEWATCH_OFFLINE_MAP_ART: JSON.stringify(offlineMapArt),
    NEXT_PUBLIC_LINEWATCH_ENVIRONMENT_LABEL: environmentLabel(),
  },
  output: "standalone",
  experimental: {
    agentUpgrade: "security",
    // One worker per core costs more memory and CPU than it saves in time.
    ...(localTestBuild ? { cpus: 4 } : {}),
  },
  typescript: { ignoreBuildErrors: localTestBuild },
  turbopack: {
    root: process.cwd(),
  },
  allowedDevOrigins,
  async headers() {
    return [
      ...staticGuideSources.map((source) => ({
        source,
        headers: [
          {
            key: "Cache-Control",
            value: staticGuideCacheControl,
          },
        ],
      })),
      // After the guide rules, which it overrides: the page is nothing without its scripts, so
      // a day-old cached document must not outlive the build that those scripts came from.
      ...["/ttc/analytics", "/go-up/analytics"].map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: "public, max-age=0, must-revalidate" }],
      })),
      {
        source: '/sw.js',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/javascript; charset=utf-8',
          },
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
          {
            key: 'Service-Worker-Allowed',
            value: '/',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
        ],
      },
      {
        source: '/dev-reset.html',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-store, no-cache, must-revalidate',
          },
          {
            key: 'Pragma',
            value: 'no-cache',
          },
          {
            key: 'Expires',
            value: '0',
          },
          {
            key: 'Clear-Site-Data',
            value: '"cache", "storage"',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
        ],
      },
      {
        source: '/app-update.html',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-store, no-cache, must-revalidate',
          },
          {
            key: 'Pragma',
            value: 'no-cache',
          },
          {
            key: 'Expires',
            value: '0',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
        ],
      },
    ];
  },
  async rewrites() {
    const backendUrl =
      process.env.LINEWATCH_BACKEND_URL ||
      process.env.BACKEND_URL ||
      process.env.NEXT_PUBLIC_LINEWATCH_API_BASE_URL ||
      "http://localhost:8080";
    const apiRewrites = [
      {
        source: '/api/:path*',
        destination: `${backendUrl}/api/:path*`
      }
    ];
    // Fallback rewrites run after dynamic routes, so the analytics relay answers its own paths.
    return {
      beforeFiles: [...otherRevisionRewrites(revisions), ...pngReleaseRewrites(revisions)],
      afterFiles: devProdAnalytics ? [] : apiRewrites,
      fallback: devProdAnalytics ? apiRewrites : [],
    };
  },
  webpack: (config, { dev }) => {
    if (dev) {
      config.watchOptions = config.watchOptions || {};
      config.watchOptions.ignored = [
        ...(Array.isArray(config.watchOptions.ignored)
          ? config.watchOptions.ignored
          : config.watchOptions.ignored
          ? [config.watchOptions.ignored]
          : []),
        '**/.git',
      ];
    }
    return config;
  },
};

export default nextConfig;
