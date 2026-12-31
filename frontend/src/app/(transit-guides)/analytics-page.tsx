import { AnalyticsDashboard, type AnalyticsNetworkPage } from "../../components/analytics/AnalyticsDashboard";
import { JsonLd } from "../../components/JsonLd";
import { getLineWatchSiteOrigin } from "../seo";
import {
  regionalGuideRoutes,
  stationsForGuideRoute,
  ttcGuideRoutes,
  type TransitGuideNetworkSlug,
} from "../transit-guide-data";
import styles from "./transit-guide.module.css";

export const ttcAnalyticsTitle = "TTC Subway Reliability Analytics";
export const regionalAnalyticsTitle = "GO & UP Rail Reliability Analytics";

function networkPage(networkSlug: TransitGuideNetworkSlug): AnalyticsNetworkPage {
  const ttc = networkSlug === "ttc";
  return {
    title: ttc ? "TTC Subway & LRT" : "GO Transit & UP Express",
    documentTitle: ttc ? ttcAnalyticsTitle : regionalAnalyticsTitle,
    lines: (ttc ? ttcGuideRoutes : regionalGuideRoutes).map((route) => ({
      id: route.id,
      number: route.number,
      name: route.name,
      stations: stationsForGuideRoute(route).map((station) => ({ id: station.id, name: station.name })),
    })),
  };
}

/** The shell is prerendered and holds no readings; the dashboard fetches them in the browser. */
export function AnalyticsPage({ networkSlug }: { networkSlug: TransitGuideNetworkSlug }) {
  // Both networks are here, so the switch between them happens in place.
  const networks = { ttc: networkPage("ttc"), regional: networkPage("go-up") };
  const networkId = networkSlug === "ttc" ? "ttc" : "regional";

  return (
    <main className={styles.main}>
      <JsonLd data={{
        "@context": "https://schema.org",
        "@type": "WebPage",
        name: `${networks[networkId].title} Reliability Analytics`,
        url: new URL(`/${networkSlug}/analytics`, getLineWatchSiteOrigin()).toString(),
      }} />
      <AnalyticsDashboard initialNetworkId={networkId} networks={networks} />
    </main>
  );
}
