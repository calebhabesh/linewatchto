# Alerts and maps

How alerts become impacts, map marks, and rider-facing text, and which notices
never become impacts. Reading GO/UP notices: [GO/UP notices](go-up-notices.md).

Code: `TtcAlertNormalizer`, `TtcClosureProjector`, `TtcAlertTitles`, `AlertSegmentMatcher`, `StationSpanFormatter`, `station-span.ts`, `entire-line.ts`, `station-dots.ts`, `current-service.ts`, `NoticeHistoryRecorder`, `SurfaceRouteCopies`, `TtcAdvisoryIds`
Tests: `TtcClosureProjectorTest`, `AlertSegmentMatcherTest`, `TtcAlertTitlesTest`, `TtcGtfsRtSupplementOutageIntegrationTest`, `RegionalNoticeHistoryTest`, `NoticeHistoryRecorderIntegrationTest`, `SurfaceRouteCopiesTest`, `TtcAdvisoryIdsTest`, `station-span.test.mjs`, `entire-line.test.mjs`, `overlap-badges.test.mjs`, `current-service.test.mjs`

## Impacts and map marks

- Ordinary delays and explicit Reduced Speed Zones stay distinct.
- Placements are schematic: Diagram mode uses reviewed topology and authored SVG geometry; Map View projects the same logical topology and impacts onto published GTFS track geometry and station coordinates. Neither is physical tracking.
- Segment matching is direction-aware, and station rings stay.
- Station-only regional impacts never become corridor-wide overlays: each listed stop is a closure at that stop, ringed and labelled as a station list (in push and commute notifications too), unless exactly two stops bound a "between" span.
- A station alert inside another alert's current, both-direction, at-least-as-severe overlay on its own line draws no ring or station badge. It stays in lists, station details, and commute matching, and draws when selected.
- An overlap badge, and an alert card's Overlap list, groups only alerts on the same drawn mark. At a station drawn with a dot per line (Spadina, GO/UP Bloor) alerts on different dots do not overlap; a one-mark station (Union, Bloor-Yonge) keeps one badge. A station alert takes its line's dot; one with an unknown line meets every dot.

## Places, directions, and times

- Span connectors (`displayLocation`) claim a direction only when one is established: `→` with stations in travel order (TTC: every matched segment agrees; GO/UP: a named trip, or a whole-line notice stating one), `⇄` when all directions are affected, otherwise a neutral `–` that screen readers hear as "to".
- An impact on every segment of its line names its terminals by the same rules, and its direction line reads "Entire Line" with both directions, one, or none when no direction is established. TTC derives it from segments; GO/UP sends `wholeLine`.
- `displayDirection` keeps the source direction, and source `location` text stays as sent: push identity and history compare it.
- Times distinguish Started (`activePeriod.start`) from Updated (TTC `lastUpdated`) where published. "Posted" labels only unplanned incidents without a service window, never a planned start: GO/UP uses its publication time (its `activePeriod.start` is a service-day boundary), and TTC unplanned alerts start when published. Saved snapshots show the time without an elapsed age.

## Status and Current Service

- Display buckets are Suspensions, Delays, Planned Advisories, and Reduced Speed Zones. Effect stays separate from timing: limited service is a delay-bucket restriction with no implied delay minutes, frequency reduction, single tracking, shuttle, or shutdown. Generic source causes are labelled source details, not effect evidence, nor is a GO/UP "Train Delay" category on added trains; contradictory structured effects stay unclassified.
- Current Service lists lines most pressing first on both networks (order in `currentServiceLineGroups`). Signed in, lines and cards affecting a saved commute during its trip times, or involving a saved station, rise to the top of their section with severity and date order kept inside each tier; work only outside trip times rises only through a saved station.
- A GO/UP advisory never sets line status: the line lists it (`advisories`) as TTC lists Reduced Speed Zones, as Unverified Notices (pill, panel filter, legend). Never an all-clear; incomplete coverage still shows.

## TTC advisories and titles

- TTC scheduled advisories stay canonical planned events and project current impacts only during effective parent/child windows. Exact parent-period IDs link standalone active children into one current map impact with access to the planned advisory. Limited service uses delay styling while active and blue planned previews. A child's more specific evidence affects only its linked occurrence.
- An explicit `ENDED EARLY` title status completes its closure or exactly linked occurrence: it leaves current impacts and planned listings, later occurrences and source history stay, and the completion evidence outlives the child leaving the feed. `ENDING EARLY` and "will end early" complete nothing.
- TTC Live Alerts cuts a subway `title` at the first colon after its line label. Riders read TTC's complete wording (`full_title`, from `headerText`) on cards, station panels, line status, Alert History, and reliability titles, never a sentence LineWatchTO composes; push keeps the title's complete clauses. The published `title`, fingerprint, and title parsing stay as sent, so completing a title is not a source update. Only a cut title with no complete wording is finished from the closure's own window.

## Notices and accessibility

- Accessibility outages, surface notices, and reviewed station-page notices never drive service status, overlays, commute matching, reliability incidents, or push. Station-page notices show in station details only, and detection only stages review candidates: it never publishes or deactivates a rider notice. My Stations sends no push.
- Alert History records TTC surface notices and GO/UP Service Notices as notices: posted, updated, and no longer listed. No longer listed is never service restored. A GO/UP advisory there is listed from when first seen, its snapshots stay inactive for reliability, and its end is dated from deactivation.
- TTC posts one bus or streetcar incident once per route. Copies with the same category, words after the route name, and direction are one notice naming every route (`SurfaceRouteCopies`), if the words name a place or the copies share a stop or link. Bus and streetcar copies stay apart unless they share a link.
- TTC renumbers planned route changes (1-3 digit GTFS-RT IDs) as others end, so they are identified by their ttc.ca advisory page (`TtcAdvisoryIds`). Alert IDs stay as sent: they pair with Live Alerts.
- In notice history, a route leaving an otherwise unchanged notice is not an update. Text a panel still lists twice is reported as `repeatedNotices` in both ingestion health endpoints and logged once, never merged.
- TTC GTFS-RT service-alert supplementation is bus and streetcar only; it never drives rapid-transit maps, status, commutes, or push. A supplement that failed or was partly read keeps its notices listed as last-good, and a Live Alerts record merged with a kept GTFS-RT copy stays merged; turning the supplement off ends them.
- Regional accessibility records omit restoration notices and unmapped or bus-only facilities: claim no complete facility coverage, stable asset identity, platform matching, or guaranteed restoration.
