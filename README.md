# <img src="frontend/public/assets/linewatch/logo.svg" width="34" height="34" align="absmiddle" alt="" /> LineWatchTO

**Is my route affected now, later today, or this weekend?**

LineWatchTO is an unofficial transit dashboard for Toronto's TTC subway/LRT and GO/UP rail networks. It brings service disruptions, planned advisories, station information, and saved commute checks into a map you can use on desktop or your phone. Built and maintained as a personal full-stack project, it serves riders who want to understand how a disruption affects their usual route.

**[Open the dashboard](https://linewatchto.ca)** · [Run locally](#run-locally) · [Architecture](#architecture) · [Contributing](CONTRIBUTING.md)

[![TTC desktop dashboard with live service status and the full subway/LRT network in view](docs/assets/ttc-desktop.png)](docs/assets/ttc-desktop.png)

*Captured from [linewatchto.ca](https://linewatchto.ca) on December 19, 2026 at 3:26 p.m. EST, with fresh TTC service data. Screenshots are dated snapshots; open the dashboard for current conditions. Click any image to view it at full resolution.*

## What riders can do

| Rider question | What the dashboard provides |
| --- | --- |
| Where is service affected? | TTC and GO/UP schematic maps, a geographic map option (with the TTC streetcar network drawn from the published schedule, the TTC bus network and the night network behind a layer switch, GO bus routes on the GO/UP map behind their own switch, stop numbers that open a stop's departures, TTC station floor plans with entrances, elevators, stairs, escalators and bus bays when zoomed in, and live streetcar, bus and GO bus GPS positions labeled with their age, with how busy the TTC reports each streetcar and bus, when those sources are enabled; an opened route shows only its own vehicles), and direction-aware disruption overlays. |
| Will it affect my usual route? | **My Commutes** matches disruptions to saved routes, with separate outbound/return legs and optional Web Push rules. |
| What is happening at my station? | Station details, source-labeled live or scheduled arrivals, surface connections, TTC bus and streetcar and GO bus stop departures (each time labeled live or scheduled), accessibility outages, and **My Stations** bookmarks. |
| Which stop do I want? | One search box for lines, stations and notices, plus every TTC and GO route and surface stop, by stop number, route number or street names in either order. Results come from the published schedule and are not service status. Route panels list a route's notices and its stops by direction. **Stops Near Me** asks for location only when tapped and keeps the position on the device; Recent Stops stay in the browser. Stops have links (`?stop=7658`, `?network=regional&stop=00008`). |
| What is coming up? | Planned advisories, searchable service notices (GO Bus in its own list, what is in effect first) with a View that shows their stops or routes on the Map View (selection only, not service status), and station-specific information. |
| What has happened over time? | Alert History: rail alert lifecycles, plus 30 days of TTC streetcar and bus notices and GO Bus and GO/UP service notices, recorded from release 1.6.0 on, behind an All / trains / surface selector each network remembers. Dedicated TTC (`/ttc/analytics`) and GO/UP (`/go-up/analytics`) Reliability Analytics pages with station-weighted disruption classes (Service Stopped, Delays, Slow Zones), interactive charts, episode drill-down, CSV export, and explicit polling and schedule coverage boundaries over any date range with history. |

<table>
  <tr>
    <th>Phone dashboard</th>
    <th>Union station and arrivals</th>
  </tr>
  <tr>
    <td><a href="docs/assets/ttc-mobile.png"><img src="docs/assets/ttc-mobile.png" width="260" alt="Live TTC phone dashboard showing the map, current impact categories, and bottom navigation"></a></td>
    <td><a href="docs/assets/station-details.png"><img src="docs/assets/station-details.png" width="440" alt="Union station details with disruption and access outage summaries, connected GO, UP Express, and VIA Rail networks, amenities, and source-labeled TTC subway arrivals"></a></td>
  </tr>
</table>

*Public production views captured during the same session, without an account. The station detail is a deliberate close-up; the desktop overviews show the full network. Arrival predictions and scheduled departures retain their source labels.*

<details>
<summary>See the GO/UP regional rail dashboard</summary>

[![GO and UP regional dashboard with the full rail network and live network-specific status](docs/assets/regional-desktop.png)](docs/assets/regional-desktop.png)

*Captured at 3:26 p.m. EST with fresh regional service data. TTC and regional source availability were checked independently.*

</details>

## Engineering decisions

The difficult part is turning several feeds into a consistent rider experience while keeping uncertainty visible.

| Problem | Implementation and tradeoff |
| --- | --- |
| A healthy feed can coexist with a failed one. | [Independent source and feature gates](docs/domain-invariants.md#sources-freshness-and-offline-reads) keep TTC, regional alerts, arrivals, schedules, and train markers from borrowing each other's live status. |
| A closure on a line may miss a rider's route or direction. | [Schedule-timed path calculation](backend/src/main/java/com/calebhabesh/linewatch/commute/CommutePathService.java) (rides, waits and in-station transfer walks for each leg's trip times) and [segment/direction matching](backend/src/main/java/com/calebhabesh/linewatch/commute/CommuteImpactService.java) evaluate each commute leg. A route can cross from GO/UP to the TTC (or back) at a [reviewed transfer point](backend/src/main/resources/commute/cross-network-transfers.csv), each part matched only by its own network's fresh source; the feature does not recommend detours or plan journeys. |
| GO/UP notices are free text with inconsistent wording. | An optional [model reader](docs/feature-reference.md) sends each new public notice text to Gemini once, with structured output limited to the line's real stations. Only confident, catalog-valid readings are used, the regex classifier remains the fallback, and readings never change dates, times or rider-facing text. |
| Schedules change every few weeks, and the map and search are built from them. | A [schedule-assets service](docs/refactor-plan/16-runtime-schedule-assets.md) checks the TTC and GO GTFS, regenerates and validates the map and search files, and publishes them under content-hashed names, so a new schedule reaches riders without a release. A failing feed keeps the last good files, and each file names the schedule period it was built from. |
| Large schedule archives can overwhelm a small server. | The [GTFS importer](backend/src/main/java/com/calebhabesh/linewatch/arrival/schedule/GtfsScheduleImportService.java) streams input and [batches stop-time writes](backend/src/main/java/com/calebhabesh/linewatch/arrival/schedule/GtfsScheduleImportWriter.java), rather than keeping the complete feed in memory. |
| Detailed SVG maps are expensive to redraw during gestures. | [Pre-rendered map planes](docs/map-asset-preparation.md) carry static artwork while React overlays handle changing impacts and selections. Geographic mode uses MapLibre GL JS and OpenFreeMap. |
| A saved dashboard can look live after connectivity fails. | [Separate public snapshots](frontend/src/app/dashboard-snapshot.ts) retain each network for up to seven days, label saved context, and make current status unknown. The [service worker](frontend/public/sw.js) excludes API responses and account pages from its offline cache. |

## Architecture

```mermaid
flowchart TB
    subgraph sources[Transit sources]
        alerts[TTC / Metrolinx alerts]
        realtime[GTFS realtime]
        schedules[Static GTFS]
    end

    subgraph server[Server boundary]
        ingest["Poll / normalize<br/>Check freshness"]
        importer["Streaming<br/>schedule import"]
        database[(PostgreSQL / PostGIS)]
        cache[(Redis cache)]
        api["REST API / domain services<br/>Dashboard, accounts,<br/>commute matching"]
        push[Optional Web Push]
        ingest --> database
        ingest -->|invalidate on success| cache
        importer --> database
        database --> api
        cache --> api
        api -->|eligible route / line rules| push
    end

    subgraph browser[Browser]
        web["Next.js dashboard<br/>Interactive maps"]
        saved["Public offline snapshots<br/>PWA shell"]
        notifications[Device notifications]
        web --> saved
    end

    alerts --> ingest
    realtime --> ingest
    schedules --> importer
    api -->|public / authenticated responses| web
    push --> notifications
```

Provider credentials and retained raw source records stay on the server. Public responses expose normalized rider information; authenticated features use session cookies. Operator endpoints are disabled by default and blocked at the production edge.

| Layer | Technologies |
| --- | --- |
| Web | Next.js App Router, React, TypeScript, Tailwind CSS, MapLibre GL JS |
| API | Java 21, Spring Boot 4.1, Spring Data JPA / Hibernate Spatial, Flyway |
| Storage | PostgreSQL with PostGIS, Redis |
| Delivery | Docker Compose, ARM64 container images, Caddy |
| Verification | Node test runner, Playwright, Maven, GitHub Actions |

Exact dependency versions live in [frontend/package.json](frontend/package.json), [frontend/package-lock.json](frontend/package-lock.json), and [backend/pom.xml](backend/pom.xml).

## How data states are chosen

```mermaid
flowchart TD
    connection{Backend reachable?}
    connection -->|Yes| fresh{"This feature / network:<br/>enabled provider and fresh<br/>successful mapped data?"}
    fresh -->|Yes| source["Source-backed results<br/>Source and timestamps"]
    fresh -->|No| schedule{"Arrival request with<br/>an active static schedule?"}
    schedule -->|Yes| scheduled["Scheduled arrivals<br/>Explicitly labeled"]
    schedule -->|No| unknown["Current state unknown / unavailable<br/>Suppress live claims"]
    connection -->|No| snapshot{"Saved network snapshot<br/>within seven days?"}
    snapshot -->|Yes| offline["Offline saved context<br/>Current status unknown"]
    offline --> suppressed["Hide arrivals, train markers,<br/>and current commute checks"]
    snapshot -->|No| fallback["Labeled fixtures /<br/>unavailable state"]
```

Fresh alerts do not establish live arrivals or train positions. Estimated train markers are conservative schematic placements, not physical GPS tracking, in both the System Map and Map View. Surface notices and accessibility outages do not become rail disruption overlays or commute impacts. In Alert History a notice that is no longer listed reads as No Longer Listed, never as service restored. See the [domain invariants](docs/domain-invariants.md) for the exact boundaries.

## Run locally

### Dashboard demo

Use Node.js 24 LTS and npm. No database, backend, account, or provider key is needed to explore the map and fixture fallback.

```bash
npm --prefix frontend ci
npm --prefix frontend run dev
```

Open [localhost:3000](http://localhost:3000). Without a backend, current service is unknown and demo data is labeled. Account persistence, live arrivals, and push delivery require their configured backend services.

### Full stack

You also need Java 21, Maven 3.9+, and Docker Compose. The checked-in [.env.example](.env.example) contains local defaults and empty or placeholder provider credentials.

```bash
cp .env.example .env
docker compose up -d postgres redis
mvn -f backend/pom.xml spring-boot:run
```

In another terminal, run `npm --prefix frontend run dev`. Alert ingestion is disabled by default. For opt-in live development, use `scripts/dev-backend-live.sh`; keep provider credentials in ignored local environment files. See the [operations guide](docs/operations-guide.md) for source configuration and isolated alert scenarios.

## Verification

```bash
npm --prefix frontend run test:fast
npm --prefix frontend run typecheck
npm --prefix frontend run lint
mvn -f backend/pom.xml test
```

The [testing guide](docs/testing.md) describes browser smoke, offline, map-fit, lifecycle, and release gates. Test counts and timings depend on the checkout and environment; a historical passing run is not a claim that the current checkout has been verified.

## Repository and documentation

```text
frontend/  Dashboard, maps, typed fixtures, PWA, web tests
backend/   REST API, source ingestion, schedules, accounts, persistence, API tests
mobile/    Reserved native workspace; no native app yet
docs/      Domain rules, architecture references, runbooks, publication evidence
scripts/   Development scenarios, data/asset tooling, operational commands
infra/     Optional infrastructure configuration
```

| Start here | Purpose |
| --- | --- |
| [Contributing](CONTRIBUTING.md) / [agent guide](AGENTS.md) | Local workflow, safe fixtures, ownership, and proportional checks |
| [Domain invariants](docs/domain-invariants.md) / [feature reference](docs/feature-reference.md) | Behavior and source boundaries |
| [Operations](docs/operations-guide.md) / [script inventory](docs/script-inventory.md) | Setup variants, scenarios, deployment, and tooling |
| [Security policy](SECURITY.md) / [publication audit](docs/publication-audit-2026-09-30.md) | Private reporting and the scope of the latest repository audit |
| [Source launch gates](docs/source-licensing-launch-gates.md) | Source, map, and naming approval requirements |

## License and attribution

Project code and original documentation are licensed under [MIT](LICENSE). This code license does not grant rights to third-party transit data, adapted map artwork, names, or marks. Bundled fonts retain their [own license notices](frontend/public/assets/fonts/README.md).

LineWatchTO is independent and unofficial. It is not affiliated with, endorsed by, or operated by TTC or Metrolinx. The project author drew the schematic maps in Inkscape, using the [TTC route map](https://www.ttc.ca/routes-and-schedules/1/0) and [Metrolinx GO system map](https://assets.metrolinx.com/image/upload/v1695737837/Images/GO/system-map.png) as visual references. See [credits and third-party notices](THIRD_PARTY_NOTICES.md).

Contains information licensed under the Open Government Licence – Toronto.

That attribution applies to identified City of Toronto open-data inputs, including TTC GTFS Realtime. TTC Live Alerts, TTC website material, and Metrolinx API records have separate [source terms](docs/source-licensing-launch-gates.md). Committed alert examples are synthetic; provider credentials and downloaded source responses stay outside Git.
