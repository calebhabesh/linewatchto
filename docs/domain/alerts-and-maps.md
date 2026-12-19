# Alerts and maps

How alerts become impacts, map marks, history, and rider-facing text.

Code: `TtcAlertNormalizer`, `TtcClosureProjector`, `TtcAlertTitles`, `AlertSegmentMatcher`, `StationSpanFormatter`, `station-span.ts`, `entire-line.ts`, `station-dots.ts`, `current-service.ts`, `planned-advisory-progress.ts`, `NoticeHistoryRecorder`, `SurfaceRouteCopies`, `TtcAdvisoryIds`
Tests: `TtcClosureProjectorTest`, `AlertSegmentMatcherTest`, `TtcAlertTitlesTest`, `TtcGtfsRtSupplementOutageIntegrationTest`, `RegionalNoticeHistoryTest`, `NoticeHistoryRecorderIntegrationTest`, `SurfaceRouteCopiesTest`, `TtcAdvisoryIdsTest`, `TtcPartialResponseIntegrationTest`, `station-span.test.mjs`, `entire-line.test.mjs`, `overlap-badges.test.mjs`, `current-service.test.mjs`, `planned-advisory-progress.test.mjs`

## Impacts and map marks

- Placements are schematic, never physical tracking: Diagram mode draws reviewed SVG topology; Map View projects onto GTFS tracks and station coordinates.
- Station-only regional impacts never become corridor-wide overlays: each listed stop is a closure ringed and labelled as a station list (push and commutes too), unless two stops bound a "between" span.
- A station alert inside another alert's current, both-direction, at-least-as-severe overlay on its line draws no ring or badge; it stays in lists, station details, and commute matching, and draws when selected.
- Alerts overlap only on one drawn mark (card Overlap lists); multi-dot stations (Spadina, GO/UP Bloor) have a mark per dot, Union one. A station alert takes its line's dot, an unknown line every dot. Nearby overlap badges sharing an alert merge (`mergeTouchingOverlapBadges`), not via one-alert stretches.

## Places, directions, and times

- Span connectors (`displayLocation`) claim a direction only when one is established: `→` with stations in travel order (TTC: every matched segment agrees; GO/UP: a named trip, or a whole-line notice stating one), `⇄` when all directions are affected, otherwise a neutral `–` that screen readers hear as "to".
- An impact on every segment of its line names its terminals by the same rules, and its direction line reads "Entire Line" with both directions, one, or none as established.
- `displayDirection` keeps the source direction, and source `location` text stays as sent: push identity and history compare it.
- Times distinguish Started (`activePeriod.start`) from Updated (TTC `lastUpdated`) where published. "Posted" labels only unplanned incidents without a service window, never a planned start: GO/UP uses its publication time (its `activePeriod.start` is a service-day boundary), and TTC unplanned alerts start when published. Saved snapshots show the time without an elapsed age.

## Status and Current Service

- Display buckets are Suspensions, Delays, Planned Advisories, and Reduced Speed Zones. Effect stays separate from timing: limited service is a delay-bucket restriction with no implied delay minutes, frequency reduction, single tracking, shuttle, or shutdown. Generic source causes are labelled source details, not effect evidence, nor is a GO/UP "Train Delay" category on added trains; contradictory structured effects stay unclassified.
- Current Service lists lines most pressing first (order in `currentServiceLineGroups`). Signed in, lines and cards affecting a saved commute during its trip times, or a saved station, lead their section, severity and date order kept in each tier; work only outside trip times rises only through a saved station.
- A GO/UP closure or delay naming no place, and Residual Delays, set status as "Exact location not given": no overlay or push. An `effectUnstated` notice sets none yet bars an all-clear (yellow Normal Service, Unclear Notice) and leads Service Notices.

## TTC advisories and titles

- TTC scheduled advisories stay canonical planned events and project current impacts only during effective parent/child windows. Exact parent-period IDs link standalone active children into one current map impact that opens the planned advisory. Limited service uses delay styling while active and blue planned previews. A child's more specific evidence affects only its linked occurrence.
- Alert History tells a TTC planned advisory once (`TtcPlannedAdvisoryHistory`), its nights as closures inside it; a night's alert leaves while the subway is shut, so a closure ends, never service restored.
- Planned progress shows inline steps for underway series/GO service days and a bar only for active exact windows (clamped if past end); none for upcoming, ended, `source-period`, unknown, or offline; limited service uses delay tone.
- TTC Live Alerts can drop every subway alert for a minute or two: alerts missing together wait (`SEVERAL_MISSING_GRACE`) before clearing, with no TTC.ca copy newly listed meanwhile.
- An explicit `ENDED EARLY` title status completes its closure or linked occurrence (outliving child removal) while keeping later occurrences and source history. `ENDING EARLY` and "will end early" complete nothing.
- TTC Live Alerts cuts subway `title` at the first colon after its line label. Riders read `full_title` (`headerText`) everywhere but push (which keeps complete clauses), never composed prose. Published `title`, fingerprint, and parsing stay as sent; only a cut title lacking complete wording is finished from its window.

## Notices and accessibility

- Accessibility outages, surface notices, and station-page notices never drive service status, overlays, commute matching, reliability incidents, or push. TTC station-page notices show unreviewed (owner, 2026-12-19) in station details, uncounted on My Stations and commute ends; an unreadable page takes none down. My Stations sends no push; it lists GO/UP access closures uncounted. A GO/UP line's Service Notices pill (`lineServiceNotices`) keeps its check and order.
- Alert History records TTC surface notices, GO/UP Service Notices and GO/UP advisories as posted, updated, and no longer listed, never restored. GO/UP Rail lists them only by Type. An advisory reporting late or stopped trains is a delay here (`RegionalAdvisoryDelay`) only. A line's GO/UP records sharing a notice number or title within 10 minutes are one card, re-posts as updates.
- TTC posts one bus or streetcar incident once per route. Copies with the same category, words after the route name, and direction are one notice naming every route (`SurfaceRouteCopies`), if the words name a place or the copies share a stop or link. Bus and streetcar copies stay apart unless they share a link.
- TTC renumbers planned route changes (1-3 digit GTFS-RT IDs) as others end, so they are identified by their ttc.ca advisory page (`TtcAdvisoryIds`). Alert IDs stay as sent: they pair with Live Alerts.
- In notice history, a route leaving an otherwise unchanged notice is not an update. Text a panel still lists twice is reported in health as `repeatedNotices`, never merged.
- TTC GTFS-RT service alerts supplement buses and streetcars only, never rapid-transit maps, status, commutes, or push. A supplement that failed or was partly read keeps its notices listed as last-good, and a Live Alerts record merged with a kept GTFS-RT copy stays merged; turning the supplement off ends them.
- A GO/UP outage is an Elevator-Escalator record, or one whose title says an elevator or escalator is out, from any later day it states; it leaves Service Notices. Restorations and unmapped or bus-only facilities are omitted: claim no complete coverage, asset identity, platform matching, or restoration.
