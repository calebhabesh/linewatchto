# Surface and wayfinding

Bus, streetcar, and GO bus layers, stop departures, vehicle positions, search,
Stops Near Me, and station floor plans. These are wayfinding: they never carry
rail service status.

Code: `TtcSurfaceStopArrivalService`, `GoBusStopDepartureService`, `TtcStreetcarPositionService`, `TtcBusPositionService`, `GoBusPositionService`, `RegionalNoticeStart`, `surface-map-selection.ts`, `surface-notice-stretch.ts`, `stops-near-me.ts`, `generate-search-index.mjs`, `geographic-station-plans.ts`
Tests: `TtcSurfaceStopArrivalServiceTest`, `GoBusStopDepartureServiceTest`, `TtcStreetcarPositionServiceTest`, `TtcBusPositionServiceTest`, `GoBusPositionServiceTest`, `RegionalGoBusNoticeTest`, `surface-map-selection.test.mjs`, `surface-notice-stretch.test.mjs`, `stops-near-me.test.mjs`, `search-index.test.mjs`

## Connections and departures

- TTC surface connections join through published static-GTFS `parent_station`, never proximity. Regional surface connections expose GO Bus only. A bay or platform shows only when published.
- TTC stop departures are read by the stop's published `stop_code`; a code missing from the active schedule says so rather than showing an empty stop.
- GO bus stop departures come from Metrolinx GO Next Service only for stop numbers in the generated GO bus stop list, under regional surface enablement, within a per-minute upstream budget. A time is live only when Metrolinx computed one that differs from the schedule; a computed time equal to the schedule is scheduled, and a row without a scheduled time is hidden.
- Every surface departure shows whether it is live (fresh trip-update prediction) or scheduled (static GTFS). A stale or disabled source shows that state, never old times as current.

## GO Bus notices

- GO/UP lists GO Bus notices apart from train and station ones, split as Alert History splits them: a notice naming a rail line too stays with the trains. GO GTFS-RT's start is only the posting time and its end a placeholder that moves with every read, so a notice starts on the day its title or first sentence states, when that is after the posting, and claims no end. When the text is unclear it is in effect, never upcoming.
- Metrolinx files delayed, cancelled, and recovered buses under one effect, so the title decides; a recovery is a plain notice, never a delay.

## Map layers

- Only the Map View draws surface routes and stops, never a System Map, and only from published static GTFS. A drawn route never implies service, and surface reads and notices never colour, badge, or add overlays to routes.
- Streetcars draw from one schedule period's weekday streetcar trips; replacement-bus and short-turn trips are counted, not drawn. TTC bus routes and stops draw only behind the rider's toggle (off by default); night routes only with bus routes on, labelled as the night network. GO bus routes and stops draw only on the GO/UP Map View behind their own toggle (off by default).
- GO bus layers never affect GO/UP rail status, and TTC sources never authorize GO bus claims, or the reverse.
- Neutral selection is the one exception: while a route panel or surface notice is open, its View may select and frame stops or routes in the selection style a rail alert gets. It never uses a service colour, badge, or drawn detour, never draws on a System Map, and implies nothing about service.
- A TTC notice listing a run of stops, or a detour naming where it leaves and rejoins, may hatch the regular route between them in selection blue, traced only on that route's drawn streets, with a caption saying detour streets are not drawn (owner, 2026-11-14). Only while that notice's View is open, never for GO notices, and not at all when any part cannot be traced.

## Vehicle positions

- Streetcar and TTC bus positions are GPS reports from their own enabled, fresh vehicle-position source, never placements inferred from trip updates or schedules; each has its own flag over the shared feed read. A streetcar shows only on a streetcar trip of the active schedule; a bus only on a bus-route trip or a marked replacement-bus trip, and only with the rider's bus routes on. A vehicle without a trip is hidden.
- Each vehicle carries its report age; past its stale limit it shows as stale, never live, and old reports are removed. A vehicle off its route's drawn line shows where it reports, flagged, never snapped to the line.
- GO bus positions come only from the Metrolinx GO VehiclePosition feed under their own flag (independent of GO train markers), only on the GO/UP Map View with GO bus routes on, once the trip's scheduled start has passed; stale after 5 minutes and removed after 15.
- Positions never colour or badge routes or drive status, commutes, reliability, or push; fresh trip updates or alerts never make positions live; no TTC source authorizes GO bus positions.

## Search, location, and floor plans

- Surface search reads an index generated from the catalogs the Map View draws, names the schedule period it describes, and claims no service status. Departures opened from a result keep their live or scheduled label.
- Location (Stops Near Me) is requested only when the rider taps it, never on load. The position stays on the device to pick nearby stops from the local index and is never sent, stored, or logged; departures are requested by stop number only, for up to the nearest three stops and any stop the rider opens. Those numbers are near the rider, so the privacy page says so. Recent stops are per-device storage that may be lost; search works without them.
- Station floor plans draw only on the TTC Map View, from the generated `StationFootprints_View` asset (never fetched at runtime), credited to the TTC. They paint constantly, never coloured or hidden by service data; a drawn elevator, escalator, stair, or entrance never implies it works, and accessibility outages never mark plan icons. Bus bays come from published GTFS station stops, never the plan source, and open that stop's departures.
