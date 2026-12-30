import { devProdAnalyticsOrigin } from "../../../dev-prod-analytics";

/** Production limits uncached ranges, so dev reuses each good answer, across restarts too. */
const REUSE_SECONDS = 600;
const RELAYED_HEADERS = ["content-type", "content-disposition", "retry-after"];

/**
 * Dev-only relay to production's public analytics API (next.config.ts compiles `*.devproxy.ts`
 * only for LINEWATCH_DEV_PROD_ANALYTICS). A rewrite would also forward the local session cookie,
 * so this sends the path and query and nothing else.
 */
export async function GET(request: Request) {
  const origin = devProdAnalyticsOrigin();
  if (!origin) return new Response(null, { status: 404 });
  const { pathname, search } = new URL(request.url);
  try {
    const upstream = await fetch(`${origin}${pathname}${search}`, {
      // Errors are never stored; exports can be too large to store.
      ...(pathname.endsWith("/export") ? { cache: "no-store" as const } : { next: { revalidate: REUSE_SECONDS } }),
      signal: AbortSignal.timeout(30_000),
    });
    const headers = new Headers({ "cache-control": "no-store" });
    for (const name of RELAYED_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return Response.json(
      { error: "production_unavailable", message: "Production analytics could not be reached." },
      { status: 502 },
    );
  }
}
