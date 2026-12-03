# My Commutes

Commute routing and timing, impact matching, how far an alert reaches a trip,
and what a card may claim. Push timing: [push](push.md).

Code: `CommutePathService`, `RegionalCommutePathService`, `CommuteTransferRules`, `CrossNetworkTransfers`, `CommuteImpactService`, `RegionalCommuteImpactService`, `SavedCommuteTripTimes`, `SavedCommuteTripReach`, `commute-leg-status.ts`, `commute-alert-groups.ts`, `useSavedCommutes.ts`
Data: `backend/src/main/resources/commute/transfer-rules.csv`, `backend/src/main/resources/commute/cross-network-transfers.csv`
Tests: `CommutePathServiceTest`, `RegionalTimetableRoutingTest`, `CrossNetworkCommuteServiceTest`, `SavedCommuteTripTimesTest`, `SavedCommuteTripReachTest`, `commute-leg-status.test.mjs`, `commute-alert-groups.test.mjs`, `cross-network-commutes.test.mjs`

## Routes and travel time

- Commutes keep account ownership, full-path direction-aware matching, independent outbound and return legs, and Toronto-time days and windows. Route edits keep notification rules and recalculate paths and impacts.
- Each leg is routed and timed for its own trip times (its notification days and hours; the whole day when unset). The time shown (`estimatedTravelSeconds` = ride + wait + walk) is kept apart from the route-choice cost, whose transfer reluctance and reviewed route penalties are never shown. Transfer walks come from data: GTFS pathways, else the most specific reviewed rule (`replaces_feed` overrides pathways), else the network default.
- Timing states its basis (`timing.basis`): TTC `trip-times` and GO/UP `timetable` from the window's trips, widening to `all-day` or `any-day` when the window has none, and `static` weights without waits when no schedule is active. A link the schedules do not time stays a low-confidence planning estimate. A TTC via station applies to both legs.
- Claim no walks outside stations beyond reviewed cross-network transfer points, and no accessibility-personalized matching, alternate-route advice, email delivery, or movement-based prediction.
- Delay and Reduced Speed Zone extra time is a bounded range on the ride time only, not waits or walks. Suspensions and closures make a trip unreliable, never a fake detour duration. Cancellations never change travel times.

## Cross-network commutes

- A commute between networks changes at one reviewed transfer point. Station ids are never paired across networks by id or name (Eglinton GO is not TTC Eglinton; Bloor GO meets Dundas West). The point is the rider's pick or the fastest for the watched legs' trip times, chosen when the route or its trip times are saved and kept through schedule changes.
- Each part is routed and matched by its own network only. The later part is timed for its window shifted by the earlier part and the walk; a GO/UP part after a TTC part includes the wait for its first train. The walk is a labelled estimate, and street walks say so.
- A part whose source is stale or missing is unknown, never clear: the leg shows a known current impact as affected and is otherwise unavailable.

## What reaches a trip

- A direction's state is exactly what reaches its trips: what is in effect during the trip, and planned work whose windows meet its trip times (`commute-leg-status.ts`). Every status reads it: direction tabs, card edge, Compact pill, toolbar and menu counts, Most Affected sort, and search. Upcoming work outside the trip times and filter-ignored alerts never set a state or colour; a commute with only those is clear for its trips. The backend's leg `status` also counts outside and ignored matches and is never a display status.
- What is in effect now is judged against the leg's trip under way or next trip (`tripReach`), never assumed to last until it. Only `trip` (an incident during the trip, planned work whose listed window meets it, any Reduced Speed Zone) colours, counts, and sets travel time.
- `soon` (the next trip starts within an incident's typical clearing time) and `lasting` (the incident is already on longer than that) read "may be affected" and never count; thresholds and reasons are in `SavedCommuteTripReach`. `later` is planned work over before the next trip but back for a later one; `now` is none of these. None is ever dropped: riders also travel outside their trip times.
- With an incident whose end is unknown, the next trip is neither affected nor clear. A direction stays clear only when an alert is known to miss its trips (`outsideTripTimes`: planned work whose complete window list meets none, or a GO/UP one-timed-train notice whose train is in before the trip starts). A leg whose impacts are unknown is never called clear.
- GO/UP planned work in effect is judged by the days its notice, or the notice that announced it, states; a posted period is never an end. A trip stays under way for one typical trip after its times end. Alert cards and Current Service read the same reach; pushes follow the leg's open window instead.
- Notification settings decide when to push, not what lies on the route: turning notifications, a leg, or days and times off never hides a match. Alert-card commute links (`ignoredByRule`) leave out only alert types the rider turned off, and only while notifications are on.

## Planned work and trip times

- Upcoming planned work meets a leg's trip times by one rule shared with push (`SavedCommuteTripTimes`), on the windows the source lists: TTC listed reliable windows, complete when they reach the last date the card names; GO/UP its one window, date-only by service day, with no end running on.
- The first listed window meeting the trip is the occurrence the push announces and reminds about. A complete list with no meeting window is `outsideTripTimes`: listed and linked but muted, never pushed. A partial list with no meeting window is neither pushed yet nor called outside. Work listing no windows reaches a trip when it starts before the trip ends (GO/UP date-only: its service days include the trip's day), and pushes fall back to its start inside the trip times.
- Each leg names its next trip (under way, else next; none for whole-day trip times) and which matches reach it (`meetsOccurrence`; in-effect matches when their reach is `trip`); for upcoming work, the first trip it reaches (`firstAffectedTrips`, the trip under way included), counted in Toronto calendar days. Work with no listed window and no start names no trip. A cross-network part is judged on its own window that day.

## Cards

- A card groups a direction's matches into one box per standing, in order: affecting this trip (red when service is blocked, else orange), may affect (amber), outside trip times (grey), then one red box per trip planned work first reaches, however far off (`commute-alert-groups.ts`). Every match sits in exactly one place; overflow, outside-trip-time, and filter-ignored matches open from a counted line and are never dropped.
- A direction's tab shows how its next trip stands; planned work reaching a later trip shows as a dated chip, not a state. Where tabs are not shown (Compact row, search), the status names the direction. An alert is never called one-way against a direction whose impacts are unknown or that has no route.
- A card opens on the direction whose trip is under way, else the next to start, until the rider picks one.
- My Commutes re-reads with each dashboard read, both networks at once, so a card gains and clears an alert with the map. A failed read keeps the last list, and a re-read never scrolls it.
