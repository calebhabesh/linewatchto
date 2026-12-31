import type { CSSProperties, ReactNode } from "react";
import Image from "next/image";
import { Activity, ArrowLeft, ArrowRight, BarChart3, ChevronRight, Map, Wifi } from "lucide-react";
import { JsonLd } from "../../components/JsonLd";
import { TransitLineBadge } from "../../components/TransitLineBadge";
import { getLineWatchSiteOrigin } from "../seo";
import {
  dataPracticeSections,
  legalNoticesUpdated,
  lineWatchSourceRepositoryUrl,
  termsSections,
  type NoticeSection,
} from "../privacy-acknowledgements-data";
import {
  adjacentStationsForGuideStation,
  guideRouteStops,
  regionalGuideRoutes,
  regionalGuideStations,
  routeGuidePath,
  stationGuidePath,
  stationsForGuideRoute,
  ttcGuideRoutes,
  ttcGuideStations,
  type TransitGuideNetworkSlug,
  type TransitGuideRoute,
  type TransitGuideStation,
} from "../transit-guide-data";
import { LineStrip, NetworkDiagram, StationLocator } from "./transit-guide-diagrams";
import { StationDirectoryFilter, StationFinder } from "./transit-guide-interactive";
import styles from "./transit-guide.module.css";

type Breadcrumb = { label: string; href?: string };

function absoluteUrl(path: string) {
  return new URL(path, getLineWatchSiteOrigin()).toString();
}

function networkName(networkSlug: TransitGuideNetworkSlug) {
  return networkSlug === "ttc" ? "TTC Subway & LRT" : "GO Transit and UP Express";
}

function networkPageTitle(networkSlug: TransitGuideNetworkSlug) {
  return networkSlug === "ttc" ? "TTC Subway, LRT Lines, and Stations" : "GO Transit and UP Express Lines and Stations";
}

function networkShortName(networkSlug: TransitGuideNetworkSlug) {
  return networkSlug === "ttc" ? "TTC" : "GO & UP";
}

function networkDashboardUrl(networkSlug: TransitGuideNetworkSlug, panel?: string) {
  const params = new URLSearchParams({ network: networkSlug === "ttc" ? "ttc" : "regional" });
  if (panel) params.set("panel", panel);
  return `/?${params.toString()}`;
}

function routeDashboardUrl(route: TransitGuideRoute) {
  const params = new URLSearchParams({
    network: route.networkSlug === "ttc" ? "ttc" : "regional",
    line: route.id,
  });
  return `/?${params.toString()}`;
}

function stationDashboardUrl(station: TransitGuideStation) {
  const params = new URLSearchParams({
    network: station.networkId,
    station: station.id,
  });
  return `/?${params.toString()}`;
}

function Breadcrumbs({ items }: { items: Breadcrumb[] }) {
  return (
    <nav className={styles.breadcrumbs} aria-label="Breadcrumb">
      <ol className={styles.breadcrumbList}>
        {items.map((item, index) => (
          <li key={`${item.label}-${index}`} className={styles.breadcrumbItem}>
            {index > 0 && (
              <span className={styles.breadcrumbSeparator} aria-hidden="true">
                /
              </span>
            )}
            {item.href ? (
              <a href={item.href} className={styles.breadcrumbLink}>
                {item.label}
              </a>
            ) : (
              <span className={styles.breadcrumbCurrent} aria-current="page">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

function BreadcrumbJsonLd({ items }: { items: Breadcrumb[] }) {
  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: items.map((item, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: item.label,
          item: item.href ? absoluteUrl(item.href) : undefined,
        })),
      }}
    />
  );
}

function SectionJumps({ items }: { items: Array<{ href: string; label: string }> }) {
  return (
    <nav className={styles.sectionJumps} aria-label="On this page">
      <span>On This Page</span>
      <ul>
        {items.map((item) => (
          <li key={item.href}><a href={item.href}>{item.label}</a></li>
        ))}
      </ul>
    </nav>
  );
}

function RouteBadge({ route, size = 38 }: { route: TransitGuideRoute; size?: number }) {
  return (
    <TransitLineBadge
      lineId={route.id}
      lineNumber={route.number}
      lineName={route.name}
      size={size}
      className={styles.routeBadge}
    />
  );
}

function PageHero({
  title,
  children,
  actions,
  badge,
  meta,
  aside,
  footer,
}: {
  title: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  badge?: ReactNode;
  /** A short line of facts under the title. */
  meta?: ReactNode;
  /** A drawing beside the text, or under it on narrow screens. */
  aside?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <header className={aside ? `${styles.hero} ${styles.heroSplit}` : styles.hero}>
      <div className={styles.heroText}>
        <div className={styles.heroTitle}>
          {badge}
          <h1>{title}</h1>
        </div>
        {meta ? <div className={styles.heroMeta}>{meta}</div> : null}
        <div className={styles.lede}>{children}</div>
        {actions ? <div className={styles.actions}>{actions}</div> : null}
      </div>
      {aside}
      {footer}
    </header>
  );
}

function SectionHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={styles.sectionHeading}>
      <h2>{title}</h2>
      {children}
    </div>
  );
}

function routeEnds(route: TransitGuideRoute) {
  const stations = stationsForGuideRoute(route);
  return { first: stations[0].name, last: stations[stations.length - 1].name };
}

function RouteList({ routes }: { routes: TransitGuideRoute[] }) {
  return (
    <ul className={styles.routeList} data-route-list>
      {routes.map((route) => {
        const { first, last } = routeEnds(route);
        return (
          <li key={route.id}>
            <a className={styles.routeLink} href={routeGuidePath(route)} style={{ "--line-color": route.color } as CSSProperties}>
              <RouteBadge route={route} size={36} />
              <span className={styles.routeName}>
                <strong>{route.name}</strong>
                <small>{route.stationIds.length} Stops</small>
              </span>
              <span className={styles.routeStrip}>
                <LineStrip route={route} />
                <span className={styles.routeEnds}>
                  <span>{first}</span>
                  <span>{last}</span>
                </span>
              </span>
              <ChevronRight size={18} className={styles.routeArrow} aria-hidden="true" />
            </a>
          </li>
        );
      })}
    </ul>
  );
}

function StationDirectory({ stations, routes }: { stations: TransitGuideStation[]; routes: TransitGuideRoute[] }) {
  return (
    <StationDirectoryFilter
      lines={routes.map((route) => ({ id: route.id, number: route.number, name: route.name }))}
      stations={stations.map((station) => ({
        id: station.id,
        name: station.name,
        href: stationGuidePath(station),
        wheelchairAccessible: station.wheelchairAccessible,
        lineIds: station.routes.map((route) => route.id),
      }))}
    />
  );
}

function AccessibleIcon({ alt = "Accessible" }: { alt?: string }) {
  return <Image src="/assets/linewatch/accessible.svg" alt={alt} title={alt || undefined} width={18} height={18} className={styles.accessibleIcon} />;
}

function RouteStationSequence({ route }: { route: TransitGuideRoute }) {
  const stops = guideRouteStops(route);
  return (
    <ol className={styles.sequence} style={{ "--line-color": route.color } as CSSProperties}>
      {stops.map(({ station, branchFrom }, index) => {
        const isEnd = index === 0 || index === stops.length - 1;
        const transferRoutes = station.routes.filter((candidate) => candidate.id !== route.id);
        const note = branchFrom ? `Branch from ${branchFrom.name}` : isEnd ? "Terminal" : null;
        return (
          <li
            key={station.id}
            className={styles.stop}
            data-end={isEnd || undefined}
            data-branch={branchFrom ? true : undefined}
            data-transfer={transferRoutes.length > 0 || undefined}
          >
            <a className={styles.stopName} href={stationGuidePath(station)}>{station.name}</a>
            {transferRoutes.length > 0 ? (
              <span className={styles.stopTransfers}>
                {transferRoutes.map((transfer) => <RouteBadge key={transfer.id} route={transfer} size={22} />)}
              </span>
            ) : null}
            {note ? <span className={styles.stopNote}>{note}</span> : null}
            {station.wheelchairAccessible ? <span className={styles.stopAccess}><AccessibleIcon /></span> : null}
          </li>
        );
      })}
    </ol>
  );
}

type AmenityDisplay = { label: string; iconSrc?: string };

/** How each reviewed amenity is drawn, by a word in its label. */
const AMENITY_DISPLAY: Array<{ match: RegExp; display: (ttc: boolean) => AmenityDisplay }> = [
  { match: /elevator/, display: () => ({ label: "Elevators", iconSrc: "/assets/linewatch/outages/elevator.svg" }) },
  { match: /washroom/, display: () => ({ label: "Washrooms", iconSrc: "/assets/linewatch/washroom.svg" }) },
  { match: /parking/, display: () => ({ label: "Parking", iconSrc: "/assets/linewatch/parking.svg" }) },
  { match: /lock-?up|rack/, display: (ttc) => ({ label: ttc ? "Bike Lock-up" : "Bike Rack", iconSrc: "/assets/linewatch/bicycle-lockup.svg" }) },
  { match: /repair/, display: () => ({ label: "Bike Repair", iconSrc: "/assets/linewatch/bicycle-repair.svg" }) },
  { match: /share/, display: () => ({ label: "Bike Share", iconSrc: "/assets/linewatch/bike-share-toronto.svg" }) },
  { match: /pick-up|drop-off|ppudo/, display: () => ({ label: "Passenger Pick-up", iconSrc: "/assets/linewatch/passenger-pick-up.svg" }) },
  { match: /wi-?fi/, display: () => ({ label: "Wi-Fi" }) },
];

function StationAmenitiesSection({ station }: { station: TransitGuideStation }) {
  const items: AmenityDisplay[] = station.wheelchairAccessible
    ? [{ label: "Accessible", iconSrc: "/assets/linewatch/accessible.svg" }]
    : [];
  for (const amenity of station.amenities) {
    if (!amenity.available) continue;
    const known = AMENITY_DISPLAY.find(({ match }) => match.test(amenity.label.toLowerCase()));
    if (known) items.push(known.display(station.networkSlug === "ttc"));
  }

  return (
    <section className={styles.section} id="amenities" data-station-section="services-and-amenities">
      <SectionHeading title="Services and Amenities" />
      {items.length > 0 ? (
        <ul className={styles.amenities}>
          {items.map((item) => (
            <li key={item.label}>
              {item.iconSrc
                ? <Image src={item.iconSrc} alt="" width={32} height={32} />
                : <span className={styles.amenityGlyph}><Wifi size={20} aria-hidden="true" /></span>}
              {item.label}
            </li>
          ))}
        </ul>
      ) : (
        <p>No amenities are listed for this station.</p>
      )}
      <p className={styles.note}>These are reviewed station-map attributes, not current facility-operation guarantees.</p>
    </section>
  );
}

function SourceDisclaimer({ networkSlug }: { networkSlug?: TransitGuideNetworkSlug }) {
  const ttcLink = <a className={styles.link} href="https://www.ttc.ca/" rel="noreferrer">TTC website</a>;
  const goLink = <a className={styles.link} href="https://www.gotransit.com/" rel="noreferrer">GO Transit website</a>;
  return (
    <section className={styles.sources} id="sources">
      <h2>Sources and Freshness</h2>
      <p>
        <strong>Unofficial:</strong> LineWatchTO is not a TTC or Metrolinx product. Static guide pages explain the mapped network; they are not a current service guarantee. The interactive dashboard identifies source and freshness and only presents supported current information when ingestion is fresh. LineWatchTO is{" "}
        <a className={styles.link} href={lineWatchSourceRepositoryUrl} rel="noreferrer">open source on GitHub</a>.
      </p>
      <p>
        Check the official {networkSlug === "ttc" ? ttcLink : networkSlug === "go-up" ? goLink : <>{ttcLink} or {goLink}</>} before time-sensitive travel.
      </p>
    </section>
  );
}

function NetworkPanel({ networkSlug }: { networkSlug: TransitGuideNetworkSlug }) {
  const ttc = networkSlug === "ttc";
  const routes = ttc ? ttcGuideRoutes : regionalGuideRoutes;
  const stations = ttc ? ttcGuideStations : regionalGuideStations;
  return (
    <section className={styles.networkPanel} id={ttc ? "ttc-guides" : "regional-guides"}>
      <div className={styles.networkPanelHead}>
        <div>
          <h2>{ttc ? "TTC Subway and LRT" : "GO Transit and UP Express"}</h2>
          <p>{routes.length} Lines, {stations.length} Stations</p>
        </div>
        <a className={styles.secondaryCta} href={ttc ? "/ttc" : "/go-up"}>
          {ttc ? "Browse TTC" : "Browse GO & UP"}
          <ArrowRight size={16} aria-hidden="true" />
        </a>
      </div>
      <NetworkDiagram networkSlug={networkSlug} />
      <RouteList routes={routes} />
    </section>
  );
}

export function ExploreGuidePage() {
  const breadcrumbs = [{ label: "Dashboard", href: "/" }, { label: "Explore" }];
  return (
    <main className={styles.main}>
      <Breadcrumbs items={breadcrumbs} />
      <BreadcrumbJsonLd items={breadcrumbs} />
      <JsonLd data={{
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: "Toronto Rapid Transit Information",
        url: absoluteUrl("/explore"),
        description: "TTC subway and LRT, GO Transit, UP Express, station, corridor, and reliability guides from LineWatchTO.",
      }} />
      <PageHero title="Explore Toronto Rapid Transit">
        <p>Line maps, stop order, and station details for the TTC subway and LRT, GO Transit, and UP Express. Pick a line, or go straight to a station.</p>
        <StationFinder
          stations={[...ttcGuideStations, ...regionalGuideStations].map((station) => ({
            id: `${station.networkSlug}-${station.id}`,
            name: station.name,
            href: stationGuidePath(station),
            network: networkShortName(station.networkSlug),
            lineIds: station.routes.map((route) => route.id),
          }))}
        />
      </PageHero>
      <div className={styles.networkPanels}>
        <NetworkPanel networkSlug="ttc" />
        <NetworkPanel networkSlug="go-up" />
        <section className={styles.reliabilityPanel} id="reliability-guides">
          <div>
            <h2>How Reliable Is Each Line?</h2>
            <p>How often service stopped, slowed, or ran late.</p>
          </div>
          <ul>
            <li><a href="/ttc/analytics"><BarChart3 size={18} aria-hidden="true" />TTC Analytics</a></li>
            <li><a href="/go-up/analytics"><BarChart3 size={18} aria-hidden="true" />GO & UP Analytics</a></li>
            <li><a className={styles.link} href="/ttc/reliability">How TTC is measured</a></li>
            <li><a className={styles.link} href="/go-up/reliability">How GO & UP are measured</a></li>
          </ul>
        </section>
      </div>
      <SourceDisclaimer />
    </main>
  );
}

export function NetworkGuidePage({ networkSlug }: { networkSlug: TransitGuideNetworkSlug }) {
  const ttc = networkSlug === "ttc";
  const routes = ttc ? ttcGuideRoutes : regionalGuideRoutes;
  const stations = ttc ? ttcGuideStations : regionalGuideStations;
  const path = ttc ? "/ttc" : "/go-up";
  const breadcrumbs = [{ label: "Dashboard", href: "/" }, { label: "Explore", href: "/explore" }, { label: networkShortName(networkSlug) }];
  const description = ttc
    ? "Browse TTC subway and LRT lines and mapped stations, then open the LineWatchTO dashboard for source-labeled service alerts, closures, accessibility outages, and reliability."
    : "Browse GO rail corridors, UP Express, and mapped stations, then open the LineWatchTO dashboard for freshness-gated regional service information and reliability.";

  return (
    <main className={styles.main}>
      <Breadcrumbs items={breadcrumbs} />
      <BreadcrumbJsonLd items={breadcrumbs} />
      <JsonLd data={{
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: networkPageTitle(networkSlug),
        url: absoluteUrl(path),
        description,
      }} />
      <PageHero
        title={networkPageTitle(networkSlug)}
        actions={(
          <>
            <a className={styles.cta} href={networkDashboardUrl(networkSlug)}>
              <Map size={16} aria-hidden="true" />
              Open {networkShortName(networkSlug)} Map
            </a>
            <a className={styles.secondaryCta} href={`${path}/analytics`}>
              <BarChart3 size={16} aria-hidden="true" />
              Reliability Analytics
            </a>
          </>
        )}
      >
        <p>
          {ttc
            ? `${routes.length} lines and ${stations.length} stations. Open any of them for its stops, connections, and accessibility, or open the live map for current service.`
            : `Seven GO rail lines and UP Express, with ${stations.length} stations between them. Open any of them for its stops, connections, and amenities, or open the live map for current service.`}
        </p>
      </PageHero>
      <SectionJumps items={[
        { href: "#routes", label: "Lines" },
        { href: "#station-directory", label: "Stations" },
        { href: "#dashboard-coverage", label: "On the Live Map" },
        { href: "#sources", label: "Sources" },
      ]} />
      <section className={styles.mapPanel} id="routes" data-network-lines>
        <figure>
          <NetworkDiagram networkSlug={networkSlug} labelled />
          <figcaption>Select a line<span> or a station</span> to open its guide.</figcaption>
        </figure>
        <h2 className="sr-only">Lines</h2>
        <RouteList routes={routes} />
      </section>
      <section className={styles.section} id="station-directory">
        <SectionHeading title="Stations" />
        <StationDirectory stations={stations} routes={routes} />
      </section>
      <div className={styles.closing}>
        <section id="dashboard-coverage">
          <h2>On the Live Map</h2>
          <ul className={styles.plainList}>
            <li>Source- and freshness-labeled rail service impacts</li>
            <li>Station details and accessibility outages</li>
            <li>{ttc ? "Fresh TTC arrivals with schedule fallback where supported" : "Fresh regional arrivals where supported, with published schedules kept distinct"}</li>
            <li>{ttc ? "Planned advisories, surface connections, and reviewed station notices" : "GO trip changes and service notices kept separate from corridor status"}</li>
            <li>Station-weighted reliability with explicit coverage confidence</li>
          </ul>
        </section>
        <SourceDisclaimer networkSlug={networkSlug} />
      </div>
    </main>
  );
}

export function RouteGuidePage({ route }: { route: TransitGuideRoute }) {
  const ttc = route.networkSlug === "ttc";
  const stations = stationsForGuideRoute(route);
  const parentPath = ttc ? "/ttc" : "/go-up";
  const path = routeGuidePath(route);
  const breadcrumbs = [
    { label: "Dashboard", href: "/" },
    { label: networkShortName(route.networkSlug), href: parentPath },
    { label: ttc ? "Lines" : "Corridors", href: parentPath },
    { label: route.name },
  ];

  const { first, last } = routeEnds(route);
  const accessibleCount = stations.filter((station) => station.wheelchairAccessible).length;
  const transferCount = stations.filter((station) => station.interchange).length;

  return (
    <main className={styles.main}>
      <Breadcrumbs items={breadcrumbs} />
      <BreadcrumbJsonLd items={breadcrumbs} />
      <JsonLd data={{
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: `${ttc ? `TTC Line ${route.number}` : route.number} ${route.name}`,
        url: absoluteUrl(path),
        description: route.description,
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: stations.length,
          itemListElement: stations.map((station, index) => ({
            "@type": "ListItem",
            position: index + 1,
            name: station.name,
            url: absoluteUrl(stationGuidePath(station)),
          })),
        },
      }} />
      <PageHero
        title={ttc ? `Line ${route.number} ${route.name}` : <><span className="sr-only">{route.number} </span>{route.name}</>}
        badge={<RouteBadge route={route} size={56} />}
        actions={(
          <>
            <a className={styles.cta} href={routeDashboardUrl(route)}>
              <Activity size={16} aria-hidden="true" />
              View Current Status
            </a>
            <a className={styles.secondaryCta} href={`${parentPath}/analytics`}>
              <BarChart3 size={16} aria-hidden="true" />
              Reliability Analytics
            </a>
          </>
        )}
        footer={(
          <div className={styles.heroStrip}>
            <LineStrip route={route} detailed />
            <div className={styles.heroStripEnds}>
              <a href={stationGuidePath(stations[0])}>{first}</a>
              <a href={stationGuidePath(stations[stations.length - 1])}>{last}</a>
            </div>
          </div>
        )}
      >
        <p>{route.description}</p>
      </PageHero>
      <div className={styles.contentGrid}>
        <section className={styles.section} id="stations">
          <SectionHeading title="Stations">
            <span className={styles.note}>{stations.length} Stops</span>
          </SectionHeading>
          <RouteStationSequence route={route} />
        </section>
        <aside className={styles.sidebar} id="route-reference">
          <NetworkDiagram networkSlug={route.networkSlug} highlightRouteId={route.id} />
          <dl className={styles.facts}>
            <div><dt>Network</dt><dd><a className={styles.link} href={parentPath}>{networkName(route.networkSlug)}</a></dd></div>
            <div><dt>Directions</dt><dd>{route.directionLabel}</dd></div>
            <div><dt>Connections</dt><dd>{transferCount} of {stations.length} Stations</dd></div>
            <div><dt>Wheelchair Accessible</dt><dd>{accessibleCount} of {stations.length} Stations</dd></div>
          </dl>
        </aside>
      </div>
      <SourceDisclaimer networkSlug={route.networkSlug} />
    </main>
  );
}

const listFormat = new Intl.ListFormat("en-CA", { type: "conjunction" });

function routeSentenceName(route: TransitGuideRoute) {
  if (route.networkSlug === "ttc") return `TTC Line ${route.number} ${route.name}`;
  return route.number === "UP" ? route.name : `the GO ${route.name} line`;
}

function routeSentenceList(routes: TransitGuideRoute[]) {
  if (routes[0].networkSlug === "ttc") {
    return `TTC ${listFormat.format(routes.map((route) => `Line ${route.number} ${route.name}`))}`;
  }
  const go = routes.filter((route) => route.number !== "UP");
  const goLines = `the GO ${listFormat.format(go.map((route) => route.name))} ${go.length > 1 ? "lines" : "line"}`;
  return go.length === routes.length ? goLines : `${goLines}, and by UP Express`;
}

/** Where the station is, in a sentence: its lines and the stations either side. */
function stationSummary(station: TransitGuideStation, groups: ReturnType<typeof adjacentStationsForGuideStation>) {
  if (groups.length === 0) return `${station.name} is on ${networkName(station.networkSlug)}.`;
  if (groups.length > 1) return `${station.name} is served by ${routeSentenceList(groups.map(({ route }) => route))}.`;
  const [{ route, stations }] = groups;
  const names = stations.map((adjacent) => adjacent.name);
  const branch = guideRouteStops(route).some((stop) => stop.station.id === station.id && stop.branchFrom);
  if (names.length === 1) {
    return `${station.name} is ${branch ? "on a branch" : "at the end"} of ${routeSentenceName(route)}, one stop from ${names[0]}.`;
  }
  return names.length === 2
    ? `${station.name} is on ${routeSentenceName(route)}, between ${names[0]} and ${names[1]}.`
    : `${station.name} is on ${routeSentenceName(route)}, one stop from ${listFormat.format(names)}.`;
}

/** The stations either side on one line, drawn as the platform sign does: back, here, onward. */
function PlatformSign({ station, route, stations }: {
  station: TransitGuideStation;
  route: TransitGuideRoute;
  stations: TransitGuideStation[];
}) {
  const position = route.stationIds.indexOf(station.id);
  const before = stations.filter((adjacent) => route.stationIds.indexOf(adjacent.id) < position);
  const after = stations.filter((adjacent) => route.stationIds.indexOf(adjacent.id) > position);
  const { first, last } = routeEnds(route);
  return (
    <li className={styles.sign} style={{ "--line-color": route.color } as CSSProperties}>
      <a className={styles.signLine} href={routeGuidePath(route)}>
        <RouteBadge route={route} size={32} />
        <strong>{route.networkSlug === "ttc" ? `Line ${route.number} ${route.name}` : route.name}</strong>
        <small>{first} to {last}</small>
      </a>
      <div className={styles.signTrack} data-start={before.length === 0 || undefined} data-end={after.length === 0 || undefined}>
        <span className={styles.signSide}>
          {before.map((adjacent) => (
            <a key={adjacent.id} href={stationGuidePath(adjacent)}><ArrowLeft size={16} aria-hidden="true" />{adjacent.name}</a>
          ))}
        </span>
        <span className={styles.signHere}><i aria-hidden="true" />{station.name}</span>
        <span className={styles.signSide}>
          {after.map((adjacent) => (
            <a key={adjacent.id} href={stationGuidePath(adjacent)}>{adjacent.name}<ArrowRight size={16} aria-hidden="true" /></a>
          ))}
        </span>
      </div>
    </li>
  );
}

export function StationGuidePage({ station }: { station: TransitGuideStation }) {
  const ttc = station.networkSlug === "ttc";
  const parentPath = ttc ? "/ttc" : "/go-up";
  const path = stationGuidePath(station);
  const adjacentGroups = adjacentStationsForGuideStation(station);
  const breadcrumbs = [
    { label: "Dashboard", href: "/" },
    { label: networkShortName(station.networkSlug), href: parentPath },
    { label: "Stations", href: parentPath },
    { label: station.name },
  ];
  const description = `${stationSummary(station, adjacentGroups)} Open it on the live map for current service and accessibility information.`;

  return (
    <main className={styles.main}>
      <Breadcrumbs items={breadcrumbs} />
      <BreadcrumbJsonLd items={breadcrumbs} />
      <JsonLd data={[
        {
          "@context": "https://schema.org",
          "@type": "WebPage",
          name: `${station.name} ${ttc ? "TTC" : "GO/UP"} Station Guide`,
          url: absoluteUrl(path),
          description,
          about: { "@type": "TrainStation", name: station.name },
        },
        {
          "@context": "https://schema.org",
          "@type": "TrainStation",
          name: station.name,
          url: absoluteUrl(path),
        },
      ]} />
      <PageHero
        title={station.name}
        meta={(
          <>
            {station.routes.map((route) => <RouteBadge key={route.id} route={route} size={32} />)}
            <span className={styles.heroFact}>
              {station.wheelchairAccessible ? <><AccessibleIcon alt="" />Wheelchair Accessible</> : "No Wheelchair Access Listed"}
            </span>
          </>
        )}
        actions={(
          <>
            <a className={styles.cta} href={stationDashboardUrl(station)}>
              <Map size={16} aria-hidden="true" />
              Open Station on Map
            </a>
            <a className={styles.secondaryCta} href={`${parentPath}#station-directory`}>Browse All Stations</a>
          </>
        )}
        aside={<StationLocator station={station} />}
      >
        <p>{description}</p>
      </PageHero>
      <section className={styles.section} id="adjacent-stations">
        <SectionHeading title={station.routes.length > 1 ? "Lines and Next Stations" : "Line and Next Stations"} />
        <ul className={styles.signs} data-many={station.routes.length > 2 || undefined}>
          {adjacentGroups.map(({ route, stations }) => (
            <PlatformSign key={route.id} station={station} route={route} stations={stations} />
          ))}
        </ul>
      </section>
      <StationAmenitiesSection station={station} />
      <SourceDisclaimer networkSlug={station.networkSlug} />
    </main>
  );
}

/** A worked example of the station weighting, with made-up numbers and labelled so. */
function StationWeightingExample({ lineWord }: { lineWord: string }) {
  return (
    <figure className={styles.example}>
      <figcaption>
        <strong>Station-Weighted Classes</strong>
        Example: service is stopped at 4 of a {lineWord}&apos;s 20 stations, so 20% of the {lineWord} counts as stopped while the alert is active.
      </figcaption>
      <div className={styles.exampleTrack} aria-hidden="true">
        {Array.from({ length: 20 }, (_, index) => <i key={index} data-stopped={(index > 5 && index < 10) || undefined} />)}
      </div>
    </figure>
  );
}

const confidenceLevels = [
  { label: "Low", range: "Below 75%" },
  { label: "Medium", range: "75% to Below 95%" },
  { label: "High", range: "95% or Above" },
];

export function ReliabilityGuidePage({ networkSlug }: { networkSlug: TransitGuideNetworkSlug }) {
  const ttc = networkSlug === "ttc";
  const parentPath = ttc ? "/ttc" : "/go-up";
  const path = `${parentPath}/reliability`;
  const breadcrumbs = [{ label: "Dashboard", href: "/" }, { label: networkShortName(networkSlug), href: parentPath }, { label: "Reliability" }];
  const source = ttc ? "retained normalized TTC alert lifecycles" : "retained normalized Metrolinx alert lifecycles";


  return (
    <main className={styles.main}>
      <Breadcrumbs items={breadcrumbs} />
      <BreadcrumbJsonLd items={breadcrumbs} />
      <JsonLd data={{
        "@context": "https://schema.org",
        "@type": "WebPage",
        name: `${networkName(networkSlug)} Reliability Methodology`,
        url: absoluteUrl(path),
        description: `How LineWatchTO calculates coverage-aware, station-weighted ${networkShortName(networkSlug)} disruption classes over Toronto service dates.`,
      }} />
      <PageHero
        title={`How LineWatchTO Measures ${networkShortName(networkSlug)} Reliability`}
        actions={(
          <>
            <a className={styles.cta} href={`${parentPath}/analytics`}>
              <BarChart3 size={16} aria-hidden="true" />
              Open Analytics
            </a>
            <a className={styles.secondaryCta} href={networkDashboardUrl(networkSlug, "analytics")}>
              <Activity size={16} aria-hidden="true" />
              View Reliability
            </a>
          </>
        )}
      >
        <p>LineWatchTO summarizes {source} across inclusive Toronto service dates (including today so far in the dashboard&apos;s Last 30 Days panel). Disruptions are grouped into classes and weighted by the share of scheduled stations affected. Results are coverage-aware and are not presented as official agency performance statistics.</p>
      </PageHero>
      <div className={styles.article}>
        <SectionJumps items={[
          { href: "#counted", label: "What Is Counted" },
          { href: "#coverage", label: "Coverage" },
          { href: "#excluded", label: "Exclusions" },
          { href: "#interpretation", label: "Interpretation" },
          { href: "#sources", label: "Sources" },
        ]} />
        <div className={styles.prose}>
          <section id="counted">
            <h2>What Is Counted</h2>
            <StationWeightingExample lineWord={ttc ? "line" : "corridor"} />
            <ul className={styles.plainList}>
              <li>Normalized rail service-impact intervals that overlap verified successful polling and the frozen published daily service span for that Toronto service date.</li>
              <li>Three disruption classes, each flagged planned (planned closures) or unplanned: <strong>Service Stopped</strong> (suspensions, closures, and planned closures during their applicable active windows), <strong>Delays</strong> (delays and limited service),{ttc ? <> and <strong>Slow Zones</strong> (explicit Reduced Speed Zones)</> : <> and <strong>Slow Zones</strong> where published</>}.</li>
              <li><strong>Station-weighted impact:</strong> at each instant during observed service, a class&apos;s share is the union of affected stations divided by that {ttc ? "line" : "corridor"}&apos;s stations with scheduled service on that date. Alerts without listed stations cover the whole {ttc ? "line" : "corridor"}, and interchange stations count on each of their {ttc ? "lines" : "corridors"}.</li>
              <li><strong>Service-Stopped Hours</strong> reports unique stopped-service time; <strong>Time With Any Alert</strong> keeps the unweighted wall-clock metric as a secondary figure for continuity; additive <strong>Incident-Hours</strong> sums concurrent alerts separately.</li>
              {!ttc ? <li>Distinct observed train cancellations as a separate count, with exact schedule matches distinguished from source-labeled unmatched notices.</li> : null}
            </ul>
          </section>
          <section id="coverage">
            <h2>Coverage and Confidence</h2>
            <p>Polling coverage (preserved daily observation windows) and schedule-date coverage (frozen daily service spans captured from published GTFS) are reported separately. Days missing either are excluded as gaps rather than treated as zero disruption. Confidence uses the weaker available coverage source: high at 95% or above, medium from 75% to below 95%, and low below 75%.</p>
            <dl className={styles.confidence}>
              {confidenceLevels.map((level) => (
                <div key={level.label}><dt>{level.label}</dt><dd>{level.range}</dd></div>
              ))}
            </dl>
            {!ttc ? <p>Regional dates require both GO and UP schedule coverage. Because regional history accumulates from the network&apos;s schedule capture and reliability migration, earlier windows stay explicitly low-confidence until full coverage is recorded.</p> : null}
          </section>
          <section id="excluded">
            <h2>What Is Excluded</h2>
            <ul className={styles.plainList}>
              <li>Accessibility outages and surface service notices.</li>
              <li>Station arrivals and estimated schematic train markers.</li>
              {!ttc ? <li>General GO/UP advisories, train cancellations, and other operational trip changes from reliability incidents, corridor status, and duration calculations; only the separate cancellation insight counts cancellations.</li> : null}
              <li>Slow zones from Service Stopped totals, and any claim that a whole {ttc ? "line" : "corridor"} was stopped when an alert affected only part of it.</li>
            </ul>
          </section>
          <section id="interpretation">
            <h2>Reading the Results</h2>
            <p>Station-weighted class shares distinguish a brief two-station slow zone or local delay from a multi-station service stoppage. A 100% Time With Any Alert figure means at least one counted alert existed somewhere on that {ttc ? "line" : "corridor"} during all observed service minutes, even when the station-weighted share is small.</p>
            <p>On the <a className={styles.link} href={`${parentPath}/analytics`}>{networkShortName(networkSlug)} Analytics page</a>, completed days come from derived daily facts and episodes while the current service day is computed on request and labelled Today So Far. Ranges starting before the first analyzable date are clipped and say so; an incident spanning multiple days counts once across the range while its minutes sum from daily rows. Every chart includes a table view, episode drill-down, and CSV export.</p>
            <p>Derived history is versioned by methodology. When calculation rules change, the new version is rebuilt beside the prior version from preserved inputs and switched in one step so views never mix versions.</p>
          </section>
          <SourceDisclaimer networkSlug={networkSlug} />
        </div>
      </div>
    </main>
  );
}

const legalNotices = {
  privacy: {
    path: "/privacy",
    label: "Privacy Policy",
    title: "LineWatchTO Privacy Policy",
    sections: dataPracticeSections,
    lede: "What LineWatchTO collects when you use the dashboard, sign in, or turn on notifications, and how it is used. The same notice is in the app under Privacy & Acknowledgements.",
    other: { href: "/terms", label: "Terms of Use" },
  },
  terms: {
    path: "/terms",
    label: "Terms of Use",
    title: "LineWatchTO Terms of Use",
    sections: termsSections,
    lede: "The terms for using LineWatchTO, an unofficial and independent Toronto transit dashboard.",
    other: { href: "/privacy", label: "Privacy Policy" },
  },
} as const;

function noticeSectionId(section: NoticeSection) {
  return section.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function LegalNoticePage({ notice }: { notice: keyof typeof legalNotices }) {
  const page = legalNotices[notice];
  const breadcrumbs = [{ label: "Dashboard", href: "/" }, { label: page.label }];

  return (
    <main className={styles.main}>
      <Breadcrumbs items={breadcrumbs} />
      <BreadcrumbJsonLd items={breadcrumbs} />
      <JsonLd data={{
        "@context": "https://schema.org",
        "@type": "WebPage",
        name: page.title,
        url: absoluteUrl(page.path),
        dateModified: "2026-11-16",
      }} />
      <PageHero title={page.title} meta={<span className={styles.heroFact}>Last Updated {legalNoticesUpdated}</span>}>
        <p>{page.lede}</p>
      </PageHero>
      <div className={styles.article}>
        <SectionJumps items={page.sections.map((section) => ({ href: `#${noticeSectionId(section)}`, label: section.title }))} />
        <div className={styles.prose}>
          {page.sections.map((section) => (
            <section key={section.title} id={noticeSectionId(section)}>
              <h2>{section.title}</h2>
              <p>{section.body}</p>
              {section.bullets?.length ? (
                <ul className={styles.plainList}>
                  {section.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}
                </ul>
              ) : null}
            </section>
          ))}
          <p className={styles.note}>
            See also the <a className={styles.link} href={page.other.href}>{page.other.label}</a>.
          </p>
        </div>
      </div>
    </main>
  );
}
