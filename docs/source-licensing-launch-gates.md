# Source Licensing and Naming Launch Gates

Last reviewed: 2026-11-05

LineWatchTO is an unofficial, independent project. Technical readiness does not by itself authorize public use of a source, name, map, or mark.

## Public Data Boundaries

- Public source-status panels may expose only allowlisted availability, freshness, timestamps, counts, and normalized processing summaries.
- Public APIs must not return retained TTC Live Alerts or Metrolinx source payloads. `GET /api/alerts?type=raw` and `GET /api/regional/alerts/raw` are retired.
- Retained source records are available through the disabled-by-default operator endpoints under `/api/admin/raw-alerts/*`. Those endpoints require a bearer token, paginate responses, send `Cache-Control: no-store`, and are blocked by every checked-in Caddy configuration.
- Development and staging may explicitly enable the paginated browser diagnostic endpoints under `/api/diagnostics/raw-alerts/*`. They send `Cache-Control: no-store`, carry a non-production warning in the UI, and must remain disabled and edge-blocked in production. The checked-in production and AWS-lab Caddy configurations return `404` for these paths; staging enables them explicitly.
- Public health contracts must not include persisted exception messages. Detailed failures belong in protected application logs.

## Attribution

The public acknowledgements panel must include the exact statement:

> Contains information licensed under the Open Government Licence – Toronto.

That statement applies only to identified City of Toronto open-data inputs, including the official TTC GTFS Realtime dataset. It must not be presented as licensing TTC Live Alerts, TTC website assets, or Metrolinx API records.

## TTC vehicle positions (plan 13, S4)

Recorded 2026-11-02. Live streetcar positions read the TTC GTFS-RT VehiclePosition feed at `https://bustime.ttc.ca/gtfsrt/vehicles` (text form `?debug`). Open Data Toronto lists it under *TTC BusTime Real-Time Next Vehicle Arrival (NVAS)* (Open Government Licence – Toronto), which describes vehicle locations and is to be used with TTC static GTFS; the OGL–Toronto acknowledgement above covers it. `gtfsrt.ttc.ca/vehicles/position` serves the same data, but its dataset page (*TTC GTFS-Realtime Service Disruptions*) describes only alerts, so it is not the default. The feed is off unless `LINEWATCH_TTC_STREETCAR_POSITIONS_ENABLED=true`. Only normalized streetcar positions are served (route, headsign, coordinates, bearing, report age, vehicle number); the raw payload is not stored or returned. Vehicle numbers are published in the open feed; enabling the source in production remains the owner's decision.

Widened 2026-11-03 (plan 13, S8): live TTC bus positions use the same feed read (one poll serves streetcars and buses; nothing new is polled) under their own flag, `LINEWATCH_TTC_BUS_POSITIONS_ENABLED`, off by default. Only normalized bus positions on trips of the active schedule are served (the same fields, plus whether the trip is a streetcar route's replacement bus), and only for the area the Map View asks for. The licence and attribution are unchanged. Enabling bus positions in production remains the owner's decision. GO bus vehicle positions are a Metrolinx source with their own entry below (S9); TTC sources never authorize them.

Widened 2026-12-20: the same feed read also serves each streetcar's and bus's `occupancy_status` (the TTC's own EMPTY, FEW_SEATS_AVAILABLE or FULL; other levels are not served) as `occupancy`, shown only on a live report and labelled as the TTC's. Buses may also be asked for by route number (`?route=`, one route's buses wherever they are) while that route is shown on the Map View. No new source, upstream read, licence or attribution.

## TTC station plans (plan 13, S7)

Owner decision, 2026-11-03: station floor plans may be drawn from the TTC's public ArcGIS Online feature service `StationFootprints_View` (`services2.arcgis.com/4bxnkNIQISOHuO8V`, owned by the TTC GIS account; the data behind livemap.ttc.ca), credited to the TTC in Privacy & Acknowledgements and on the map. The service publishes no licence, access or copyright text and is not an Open Data Toronto dataset, so OGL–Toronto does not cover it; attribution is a courtesy, not a licence. Using it rests on the owner's decision, not on written permission. A request to the TTC for written permission (OGL–Toronto reuse with attribution) is still advisable; if the TTC objects, the layer and its asset are removed. Only geometry and public station-feature attributes are used; nothing is fetched from the service at runtime. Built 2026-11-03: `scripts/generate-station-plans.mjs` reads layers 1 (StationPaths) and 3 (StationExits) once and writes `frontend/public/assets/linewatch/geographic/ttc-station-plans.json` (footprints with floor numbers, entrances with bearing, name and letter, elevator, stair and escalator positions with the source's up/down; the service's styling, icon artwork and other feature types are not copied). Bus bays on the plans, and the bay index `ttc-station-bays.json` behind the station panel's bay signs, come from TTC static GTFS station stops under OGL–Toronto, not from this service. Raw service responses are not kept in the repository. To remove the layer, delete that asset, the generator and `geographic-station-plan-layers.ts`, and the credits.

## GO bus routes and stop departures (plan 13, S6)

Recorded 2026-11-03. GO bus corridors and stops on the GO/UP Map View come from the GO Transit static GTFS archive (Metrolinx Open Data, the archive the regional rail catalog already uses). GO bus stop departures widen the existing Metrolinx API use: the backend calls GO Next Service (`Stop/NextService/{stopCode}`, the call already made for GO Bus rows at GO/UP stations) for any GO stop number in `backend/src/main/resources/regional/go-bus-stops.csv`, on demand when a rider opens that stop, instead of only the stop codes listed at stations. It is off unless `LINEWATCH_REGIONAL_SURFACE_ARRIVALS_ENABLED=true`, caches each stop for 30 s, and makes at most `LINEWATCH_REGIONAL_SURFACE_ARRIVALS_STOP_FETCHES_PER_MINUTE` (60) upstream reads across all stops. Only normalized departures are returned (route, route name, destination, times, bay when published, trip number, live or scheduled); the raw payload is not stored or returned and the key stays backend-only. The owner confirmed on 2026-11-05 that the registered Metrolinx API agreement covers per-stop reads at this scope: any GO stop a rider opens on the GO/UP Map View, as any TTC stop can be opened on the TTC Map View.

## Runtime schedule assets (plan 16)

Recorded 2026-11-05. The `schedule-assets` service reads the same two public static GTFS archives the generators already used, at runtime instead of at build time: the TTC *Merged GTFS - TTC Routes and Schedules* zip listed by Open Data Toronto's CKAN package (Open Government Licence – Toronto; the OGL–Toronto acknowledgement above covers it), checked hourly as the backend's schedule import does, and the GO Transit GTFS zip from Metrolinx Open Data, checked every 6 hours with conditional requests. Archives stay in the service's private volume state and are never served. Only the normalized generated files (route corridors, stops with pole numbers and names, route stop lists, search indexes, each carrying its source name, licence, feed version and period) are public, at `/data/schedule/files/` with `/data/schedule/manifest.json`, as they were before under `/assets/linewatch/geographic/`. The backend's GO stop list for stop departures is read from the same output; the Metrolinx API use it gates is unchanged (S6 above). No new source, credential or API call is added.

## My Commutes transfer walks and timetable routing

Recorded 2026-11-29. My Commutes times transfers from files already read, with no new source or API call. The TTC schedule import also reads `pathways.txt` (in-station walkways, stairs, escalators, elevators and fare gates with traversal times) from the same *Merged GTFS - TTC Routes and Schedules* archive under the Open Government Licence – Toronto; the OGL–Toronto acknowledgement above covers it. The GO minimum connection at Union (`min_transfer_time` 300 s) comes from `transfers.txt` in the same Metrolinx Open Data GO GTFS archive the regional schedule already uses, recorded as a reviewed row of `backend/src/main/resources/commute/transfer-rules.csv` rather than imported. The file's other rows (Spadina, Cedarvale, Eglinton, Kennedy, UP Express at Union, network defaults) are LineWatchTO estimates from published stop positions, labelled `reviewed-estimate`, not provider data. Pathways stay in the private database like the rest of the schedule; only computed walk and wait seconds reach the API.

Cross-network transfer points (recorded 2026-11-29) use no new source either. `backend/src/main/resources/commute/cross-network-transfers.csv` pairs a GO/UP station with a TTC station and a walk between them; the walks are LineWatchTO estimates from the station positions already published in the GO and TTC GTFS (the distances in each row's note), labelled `reviewed-estimate`. Bloor GO–Dundas West and Danforth GO–Main Street are walks outside both stations and are shown to riders as street walks. Each part of a cross-network commute is matched only by its own network's source under that source's freshness gate; neither network's availability authorizes the other part's status.

## Reliability Analytics supplemental sources & schedule backfill (plan 17: A2, A10)

Recorded 2026-11-24 with owner approval (D2, D5, D6):

- **Archived GTFS schedule backfill (A2 / D2):** `ReliabilityScheduleBackfillRunner` imports archived copies of the same City of Toronto (OGL–Toronto) and Metrolinx Open Data static GTFS feeds (e.g. Mobility Database `mdb-732` TTC, `mdb-1993` GO, `mdb-1995` UP, or Internet Archive snapshots of those exact open-data URLs) through the normal bounded-memory importer as temporary inactive imports, captures only missing historical dates (`source_kind = 'archive'`) into `reliability_schedule_days` / `reliability_service_spans` / `regional_scheduled_trip_counts`, and immediately deletes the temporary import. Archives are read once, never served, and never activate. Each production backfill records the archive URL and SHA-256 in plan 17 A2.
- **GO & UP on-time performance (A10 / D5):** `RegionalTripObservationPollingJob` (`LINEWATCH_RELIABILITY_REGIONAL_OTP_ENABLED`, off by default in code) reads the same Metrolinx GO and UP GTFS-RT TripUpdates feeds already used by `MetrolinxTripUpdateSnapshots` under the registered Metrolinx API agreement, and derives one upserted row per trip-day into `regional_trip_observations` (first/last seen, latest delay, terminal arrival delay, observed stop count, cancelled). Raw payloads are never stored or returned; the key stays backend-only. On-time performance uses Metrolinx's published 5-minute final-destination arrival threshold, reports coverage as observed share of scheduled trips (unobserved trips are unknown, never on time), and stays strictly separate from LineWatchTO-observed alert minutes and schematic train markers.
- **TTC Official Subway Delay Log (A10 / D6):** `TtcOfficialDelayLogRefreshJob` (`LINEWATCH_RELIABILITY_TTC_DELAY_LOG_ENABLED`, off by default in code) imports *TTC Subway Delay Data* (`ttc-subway-delay-data`, CSV + `Code Descriptions.csv`) from Open Data Toronto under the Open Government Licence – Toronto (covered by the OGL–Toronto acknowledgement above) into `ttc_official_delay_incidents`. It is served at `/api/reliability/ttc-delay-log` and displayed on `/ttc/analytics` as its own labelled series ("TTC Delay Log") with its publication period, never merged into LineWatchTO-observed minutes.
- **Official TTC Performance History (A10):** `TtcPerformanceHistoryRepository` persists each fresh `TtcPerformanceService` snapshot reading from `TTC.ca` into `ttc_performance_readings` (no new upstream calls; source and terms unchanged) and serves stored daily readings at `/api/reliability/ttc-performance`, separate from LineWatchTO-observed disruptions.

## GO bus positions (plan 13, S9)

Recorded 2026-11-03. The owner confirmed on 2026-11-03 that the registered Metrolinx API agreement covers this use. Live GO bus positions on the GO/UP Map View come from the Metrolinx GO GTFS-RT VehiclePosition feed (`api/V1/Gtfs/Feed/VehiclePosition`), the read the backend already makes for GO estimated train markers; the bus entities in it are dropped today. One read serves both trains and buses; nothing new is polled upstream. Service at a Glance (`api/V1/ServiceataGlance/Buses/All`) is not used. It is off unless its own flag is on (`LINEWATCH_REGIONAL_GO_BUS_POSITIONS_ENABLED`, off by default) and independent of the regional train-marker flag's claims: GO buses never affect GO/UP rail status or train markers, and no TTC source authorizes them. Only normalized positions are served (route, trip, coordinates, bearing, report age, vehicle number, next stop number), only for the area the Map View asks for or, from 2026-12-20, one route's buses while that route is shown, `no-store`; the raw payload is not stored or returned, and the key stays backend-only. Vehicle numbers are in the feed. Enabling it in production remains the owner's decision, with the other live integration terms below.

Production, 2026-11-05: the owner enabled TTC streetcar positions, TTC bus positions and GO bus positions (`LINEWATCH_TTC_STREETCAR_POSITIONS_ENABLED`, `LINEWATCH_TTC_BUS_POSITIONS_ENABLED`, `LINEWATCH_REGIONAL_GO_BUS_POSITIONS_ENABLED`) for the next release. The backend still answers `no-store`. At the public edge, Caddy gives the three position endpoints the train-marker policy (`s-maxage=4`), so Cloudflare may share a response for a few seconds. Each response keeps its vehicles' report times and the source's freshness. Stop departures stay uncached.

## Alert History notices (plan 18)

Recorded 2026-11-30. Alert History will also list TTC streetcar and bus notices and GO/UP Service Notices (GO Bus and rail) from reads the backend already makes; no new source or upstream call is added. It keeps the normalized notice text and display fields the Service Notices panels already serve (title, description, routes, stops, timing, source link), never raw payloads, until 31 days after a notice's occurrence ends (the retention setting arrives with plan 18 N2). The sources and terms are those already recorded: TTC GTFS-RT service alerts under the Open Government Licence – Toronto (the acknowledgement above); TTC Live Alerts under the owner-confirmed terms for their normalized republication (Live integration terms below), which OGL–Toronto does not cover; Metrolinx notices under the registered API agreement, which already covers GO/UP rail alert text in Alert History.

## TTC station-page notices and station connections

Recorded 2026-12-19. The owner chose to show TTC station-page notices automatically, replacing the manual review that held every detected notice back. The backend reads the public station pages listed in the TTC sitemap once a day, one request a second, and serves only the text of the notice boxes, the link inside them, and the date last checked, labelled as the TTC station page. Page HTML is hashed, not stored. The TTC website is not an Open Data Toronto dataset, so OGL–Toronto does not cover this text. `LINEWATCH_STATION_NOTICES_MONITOR_ENABLED=false` stops the reads, and listed notices disappear within 3 days.

The other transit agencies shown at stations are facts read once, by hand, from each station's ttc.ca and gotransit.com page and, at Hamilton, West Harbour, Kitchener, Guelph and Barrie, from the agencies' own pages. They are kept as lists in `frontend/src/app/station-connections.ts`; nothing is fetched at runtime. Their logos are copies shown only to identify each agency; the [third-party notices](../THIRD_PARTY_NOTICES.md#transit-agency-logos) give each one's source. They are trademarks, not open data: remove one if its owner objects.

## Repository publication decision

On September 30, 2026, the owner chose to publish the Inkscape-authored TTC and regional schematic maps with explicit reference credits. Keep those drawings, their raster planes, and the README screenshots; preserve the [credits and third-party notices](../THIRD_PARTY_NOTICES.md), visible map attribution, and unofficial-project wording. This records the owner's publication decision, not a claim that a transit agency granted permission or endorsement.

Use synthetic alert/parser examples in the public repository. Exclude captured provider responses and credentials from both the published tree and its reachable history. Sanitize personal workstation paths and addresses while preserving the development commit history.

## Live integration terms

The owner is responsible for confirming the applicable source terms before enabling or changing live integrations, including:

- TTC Live Alerts use and normalized republication;
- TTC website monitoring and republication of station-page notices;
- Metrolinx API source use under the registered agreement.

Store agreements and approval correspondence outside the public repository. Record only the scope, date, expiry or revocation terms, and internal document location in a private operational checklist. Publishing source code and credited authored maps does not establish permission for every deployed integration. Transit names and marks remain with their respective owners and must not suggest affiliation or endorsement.

## Model-assisted notice reading

Optional Metrolinx notice extraction (`LINEWATCH_INGESTION_METROLINX_EXTRACTION_*`, off by default) sends each new GO/UP rail notice's title, body, tagged stops, and line station list to the configured Gemini API model. Before enabling it, the owner confirms that:

- the Metrolinx API agreement permits passing notice text to a third-party processor;
- the provider tier's data terms are acceptable. On Google's free tier, prompts and responses may be used to improve Google's products; the paid tier excludes that.

Only public notice text leaves the backend: never account data, credentials, or the Metrolinx developer key. The Gemini key is backend-only, travels in a request header, and must not appear in frontend variables, checked-in environment files, URLs, or logs. Stored readings hold catalog station IDs and enumerated values, never provider responses; rider-facing text stays the Metrolinx wording.

## Operator Raw Access

Operator raw access is off unless both variables are configured on a trusted backend instance:

```text
LINEWATCH_ADMIN_RAW_LOGS_ENABLED=true
LINEWATCH_ADMIN_RAW_LOGS_TOKEN=<long-random-secret>
```

The endpoint is intended for direct backend access from a trusted administrative path, not through the public LineWatchTO or API hosts. Example paths are `/api/admin/raw-alerts/ttc?limit=50&offset=0` and `/api/admin/raw-alerts/regional?limit=50&offset=0` with an `Authorization: Bearer ...` header.

Never add the operator token to frontend variables, browser code, checked-in environment files, URLs, or logs.

## Development and Staging Viewer

The shared desktop/mobile source-status panel discovers the non-production viewer through `/api/diagnostics/capabilities`. The retained-record tab is absent unless the backend reports `rawAlertsEnabled: true`.

`application-dev-live.yml` enables the viewer for local live and alert-scenario profiles. `docker-compose.staging.yml` enables it for the local staging build, and `docker-compose.staging-vps.yml` turns it off for staging on the VPS. Production must keep `LINEWATCH_DIAGNOSTICS_RAW_ALERTS_ENABLED=false`; the production edge block is an independent safeguard and must not be removed when changing frontend visibility.
