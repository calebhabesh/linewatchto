# GO/UP notices

How Metrolinx rail notices become events. Metrolinx tags, notice IDs, categories,
and windows mislead in recurring ways, so these rules read the notice text. How
events are drawn and named: [alerts and maps](alerts-and-maps.md).

Code: `RegionalRailImpact`, `MetrolinxAlertNormalizer`, `RegionalLineAttribution`, `MetrolinxNoticeConsolidator`, `RegionalAlertClassification`, `RegionalRunningSections`, `RegionalPlannedWork`, `RegionalPlannedWorkLinks`, `RegionalStationFacility`, `RegionalAlertTextDateParser`, `RegionalSurfaceServiceNoticeService`
Tests: `RegionalEffectAuthorityTest`, `MetrolinxAlertNormalizerTest`, `RegionalLineAttributionTest`, `MetrolinxCrossLineNoticeTest`, `MetrolinxDuplicateAuditTest`, `RegionalRunningSectionsTest`, `RegionalPlannedWorkTest`, `RegionalPlannedWorkLinksTest`, `MetrolinxTimetableAnnouncementTest`, `MetrolinxStationFacilityNoticeTest`, `MetrolinxSameTextNoticeTest`, `RegionalSurfaceServiceNoticeServiceTest`
Inspect: `/api/health/regional-ingestion` (`unconfirmedEffects`, `lineAttribution`, `possibleDuplicates`, `plannedWork`), `scripts/audit-metrolinx-duplicates.sh`

## Effect

- Words decide the effect, whatever the category (`Train Cancellation` too, unless it lists or names a trip not reinstated) or a reading: no service or buses replacing trains is a closure; trains passing stations close them (one way only, a delay); late or held trains and longer waits are a delay; only named trips changed is a Service Notice.
- Words only hinting at an impact, or a category claiming one they do not state, make a Possible Impact until a confident reading names a stated effect (`unconfirmedEffects`).

## Lines

- A notice is on the lines it describes; Metrolinx tags name whose riders should see it. When the title names lines, a tagged line stays only if the notice also names it, or a station it serves and none of the title's lines do (Union confirms no line).
- A title naming no line keeps its tags, unless the body addresses riders of other lines and names only untagged lines.
- A notice left with no tagged line is a cross-post. Each named line's own overlapping notice is the authority there: covered on every line, the cross-post folds (`CROSS_POSTED`); covered on some, it stays on the rest, so a line that published nothing still shows it.
- Backstop at projection: a closure or delay draws on a line only when its notice names that line or a station of it other than Union, or names no GO/UP line; elsewhere it is an advisory naming the lines it describes.

## Places and spans

- Each "no service between X and Y" clause is a closed section. A notice saying only where trains run closes the rest of the line from each end of each running section when its trains stop short of Union, it mentions buses, or it says "only". Running alone may be a timetable; extra trains and buses are not running sections.
- A running clause claims a section only when its ends are exactly two clear station groups on the notice's one line; otherwise the [model reading](go-up-model-readings.md) decides. An end naming alternatives ("Old Elm/Mount Joy") reaches the farther stop.
- One event projects one impact covering every section, following segment connectivity so a branch is never inside a section that passes it. Its location names every section in cards, push, and commute notices.
- "No train service on <route name>" closes the whole route.
- A delay of one train (one listed trip number, or a timed trip in the title) is never a station list or a whole-line impact. Its remaining listed stops and where the notice says it is late or holding bound one span (without listed stops, that place and the trip's destination), labelled one way in the trip's direction. Its terminals alone never bound it, and naming no place makes it an advisory.
- `wholeLine` marks notices naming no stations or every stop, not one train's unless it states a service gap. A whole-line notice is one way only when it says that direction is disrupted, names no trip, and mentions no other.

## Planned work and windows

- Planned work stays a planned advisory once its window starts, as TTC's does. Metrolinx gives no parent/child link, so provenance is read from the notice: announced an hour or more ahead or, unless the text describes an incident, a construction or maintenance cause, "planned", "this weekend", or dates in the title. Push and commute matching ignore provenance.
- Planned work in effect is a current closure with severity `planned` sharing its advisory's id (`activeNow`); an incident is a suspension only. A day-of copy links to the one ahead-announced closure on its line that overlaps it and contains its places (`relatedPlannedClosureId`), is not an advisory of its own, and hides or merges nothing; among several candidates it stays unlinked.
- Stated dates are service days (`windowPrecision: service-days`), never midnight bounds. A stated return time ends the window that last day, commute matching counts the day, and cards say service resumes then, not regular service, since such notices go on to adjust service. Regular service resuming is claimed only when no other closure or delay on the line is under way at that end or starts that day, its own day-of copies aside. The posted period (`source-period`) claims nothing.
- An undated notice saying "this weekend" covers that publication week's Saturday and Sunday. Stated dates win, but weekdays the body dates after the titled weekend are separate clauses.

## Copies and restatements

- An exact republication under a new notice ID merges into one event referencing every source record: same lines, trips, effect, scope, title, body, period, span, and impacts, with listed stops equal or absent on one side. The event keeps the lowest notice ID, so a copy is never a new event for push or history. Differing wording or listed stops stay separate.
- One title and body on the same lines and trips is one event whatever its category (`SAME_TEXT`). The most severe copy leads. Windows known to be apart, or different listed stops, stay separate.
- A later line notice restating an earlier one folds into the earliest, which keeps its ID and content. Both need the same lines, trips, effect, scope, span, and period, and compatible stops; the later one may add no window, station, replacement service, or delay. Titles must match, unless both windows come from stated dates and neither title marks `Update`, `Final`, or `Resolved`.
- A station-list copy folds into the line notice with the same line, effect, title, and period when its stops lie within one of that notice's sections.
- A `Top Red Banner` folds into a notice with the same line, effect, scope, and span and an overlapping window when it states no trip, station, replacement service, or delay that notice does not; one on several lines folds line by line. A station list or banner matching several notices, or a banner with no known window, stays separate.
- Remaining closures or delays on a shared line with the same trips and overlapping windows and places are logged as possible duplicates, never merged.

## Endings

- A resolution title (`Final`, `Resolved`, `Service resumes`) under a new notice ID completes the incident only when the body reports resolution and states no closure; it then leaves impacts, overlays, commutes, and push, staying in Service Notices. Stated delays make it an advisory. Wording alone, an expired window, or leaving the feed never restores service.
- An undated delay or closure of one timed trip named in its title ends at the latest with that trip: Metrolinx leaves a rolling end.

## Categories and timetables

- A station facility notice (elevator, parking) is never a closure, delay, advisory, or model reading unless its words state an effect on trains. `RegionalStationFacility` decides, for alerts and Accessibility Outages.
- Timetable announcements are corridor-tagged, deduplicated Service Notices with no span, delay, overlay, commute impact, reliability incident, or push. A notice announces one when its title does, or when it retimes trips and states no disruption, whatever its category ("Train Delay" included). A closure that also retimes stays a closure.
- A notice's unplaced or undated clauses are one advisory per line, with one ID as its dates pass.
- Service Notices never repeats a closure, suspension, or delay: its card shows the whole text, clauses too. On its lines the record lists nothing, and a notice with its title and text under another number is a copy. A GO Bus copy leaves the list and search; GO bus route and stop panels keep it and open the alert. Alert History folds both, except in GO Bus mode.
- Otherwise a text is listed once, on lines no alert tells: the record's own notice, else a card each for its live timetable and unclear clauses, else the whole live notice. Copies under other numbers fold into the lowest with every copy's lines; different listed stations stay apart, as do train and GO Bus copies, bar a train timetable posted for bus routes.
