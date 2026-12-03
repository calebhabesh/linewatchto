# Arrivals and train markers

Rail arrivals, coach counts, estimated train markers, and GO trip changes.
Surface departures and vehicle positions: [surface and wayfinding](surface-and-wayfinding.md).

Code: `ArrivalService`, `GtfsRtSubwayTrainMarkerService`, `subway-hours.ts`, `RegionalArrivalService`, `RegionalTrainMarkerService`, `train-markers.ts`, `RegionalTripChangeService`
Tests: `ArrivalServiceTest`, `RegionalArrivalServiceTest`, `RegionalTrainMarkerServiceTest`, `train-markers.test.mjs`, `regional-train-markers.test.mjs`, `RegionalTripChangeServiceTest`

## Arrivals

- TTC live arrivals require the live provider, fresh Subway Trip Updates, and stop mapping through the active static GTFS import. Missing or stale directions and lines fall back to source-labelled schedules; with no active schedule they are unavailable, never invented.
- GO/UP live arrivals require enabled regional arrivals, a backend-only key, and fresh mapped provider rows. Static schedules are published timetable times, not guaranteed departures. No scheduled service and unavailable data stay distinct.
- GO coach counts require exact trip-number matches to fresh in-service train records. UP gets no invented coach counts.

## Estimated train markers

- Markers are conservative schematic placements on reviewed adjacent links in both map modes: on authored SVG corridors in Diagram mode, and in Map View by the same segment progress projected onto the reviewed link's published track geometry. Neither is a physical train position.
- TTC markers are hidden during closed subway hours despite fresh Trip Updates. Regional markers need their own enabled, fresh keyed provider; UP also needs a matching direction-consistent TripUpdates trip. Ambiguous or contradictory records are omitted.
- A regional marker's progress comes from its next stop's predicted arrival in the same TripUpdates snapshot station arrivals read, so it reaches the station when its arrival tile says due. Clients advance timed markers by the clock between snapshots, never backward and never past the station before the feed reports the train there. Markers without a prediction keep a coarse placement and are not advanced.

## GO trip changes and cancellations

- Operational GO exceptions and TripUpdates become public trip changes only with exactly one matching active static-GTFS trip and mapped stops; unmatched operational rows stay internal.
- Fresh structured rider-alert cancellations may show unmatched with source labels, never with invented times or coverage. Duplicate rider, exception, and TripUpdates signals merge.
- Only schedule-backed supported changes annotate arrivals, and only exact schedule-backed cancellations match My Commutes. Claim no equivalent UP trip-change coverage and no reproduction of website notice prose.
- Cancellations stay out of status, overlays, delay counts, reliability incidents and durations, and commute travel times. Separate coverage-labelled cancellation analytics and filtered cancellation pushes are allowed. Expiry never means service restored.
