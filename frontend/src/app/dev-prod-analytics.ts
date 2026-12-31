const PRODUCTION_ORIGIN = "https://linewatchto.ca";

/**
 * `next dev` with LINEWATCH_DEV_PROD_ANALYTICS=true reads Reliability Analytics from production,
 * because the dev backend only records while it runs. Null everywhere else, including any build.
 */
export function devProdAnalyticsOrigin(env: Record<string, string | undefined> = process.env): string | null {
  return env.NODE_ENV === "development" && env.LINEWATCH_DEV_PROD_ANALYTICS === "true"
    ? PRODUCTION_ORIGIN
    : null;
}
