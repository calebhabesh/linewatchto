# Arrivals and train markers

For surface vehicles: [surface and wayfinding](surface-and-wayfinding.md).

Code: `ArrivalService`, `GtfsRtSubwayTrainMarkerService`, `subway-hours.ts`, `RegionalArrivalService`, `RegionalTrainMarkerService`, `train-markers.ts`, `RegionalTripChangeService`
Tests: `ArrivalServiceTest`, `RegionalArrivalServiceTest`, `RegionalTrainMarkerServiceTest`, `train-markers.test.mjs`, `regional-train-markers.test.mjs`, `RegionalTripChangeServiceTest`

## Arrivals

- TTC live arrivals require the live provider, fresh Subway Trip Updates, and stop mapping through the active static GTFS import. Missing or stale directions and lines fall back to source-labelled schedules; with no active schedule they are unavailable, never invented.
- GO/UP live arrivals require enabled regional arrivals, a backend-only key, and fresh mapped provider rows. Schedules are published times, not guaranteed departures. No scheduled service and unavailable data stay distinct.
- GO/UP "No Scheduled/Weekend Service", "Rush Hour Only", "Fewer Trains" (not "Limited Service", for alerts) come from the timetable (`RegionalServiceDays`): no status, count, or push; disruptions win; no timetable: no claim.
- GO coach counts require exact trip-number matches to fresh in-service train records. UP gets no invented coach counts.

## Estimated train markers

- Markers are conservative schematic placements on reviewed adjacent links, never physical train positions, as their cards say: on authored SVG corridors in Diagram mode, and at the same segment progress along the link's published track in Map View.
- TTC markers are hidden during closed subway hours despite fresh Trip Updates. Regional markers need their own enabled, fresh keyed provider; UP also needs a matching direction-consistent TripUpdates trip. Ambiguous or contradictory records are omitted.
- A regional marker's progress comes from its next stop's predicted arrival in the same TripUpdates snapshot station arrivals read, so both say due together. Clients advance timed markers by the clock between snapshots, never backward and never past the station before the feed reports the train there. Markers without a prediction keep a coarse placement and are not advanced.

## GO trip changes and cancellations

- A trip change is public when exactly one active static-GTFS trip matches, with mapped stops: GO exceptions and TripUpdates by trip (unmatched, they stay internal), rider-alert cancellations by number, else by the title's ends and times, on each day the notice states. A notice naming no line takes its trip's. A fresh unmatched rider alert shows source-labelled, never with an invented time, line, or coverage. Duplicates merge.
- A rider alert's next train is listed however far ahead; its later ones, feed changes, and pushes wait until 48 hours before, since push schedules match weekdays.
- Only schedule-backed changes annotate arrivals, and only schedule-backed cancellations match My Commutes. Claim no UP trip-change coverage and no reproduction of website notice prose.
- Cancellations stay out of status, overlays, delay counts, reliability incidents and durations, and commute travel times. Coverage-labelled cancellation analytics and filtered pushes are separate. Expiry never means service restored.
