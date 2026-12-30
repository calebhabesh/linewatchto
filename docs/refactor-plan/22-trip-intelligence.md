# T: Trip intelligence, and what LineWatchTO is for

Status: **proposed, 2026-12-30. Not approved and nothing built.** The owner asked
for this to be written down to return to later. Until a phase is approved, the
[domain invariants](../domain-invariants.md) stand as they are, including the
ones this plan would change.

Baseline: `8be1d125`, migrations through V104. Re-check names and numbers before
starting.

## The direction

**LineWatchTO is the disruption expert for trips riders already make.** It tells
them whether today is different and helps them decide to wait, leave early or
switch. It does not plan trips to new places.

It sits between two kinds of product:

| | Service status page | LineWatchTO | Trip planner (Transit, Google Maps) |
| --- | --- | --- | --- |
| Question | What is wrong on the network? | Is *my* trip OK, and what should I do? | How do I get there? |
| Starts from | A line | A trip the rider saved | Any two addresses |
| Strength | Official wording | Alert interpretation, history, honest uncertainty | Coverage, routing, guidance |

**Test for a new feature:** does it help someone decide what to do about a trip
they already make? If it only helps them reach a new place, hand off to a trip
planner.

### Why not a full trip planner

- Parity alone needs address search, street walking, routing over every
  surface route, and guidance during the trip. None of it uses what
  LineWatchTO is already good at.
- A wrong route costs a rider more than no route. The current rules avoid that by
  claiming no alternate-route advice.
- It would mean handling home and work addresses.

### What "the whole trip" means here

My Commutes should grow from the rail segment to the whole trip, but the rider
**describes** the trip instead of asking the app to find it:

> 29 Dufferin from my stop → Line 2 → Line 1 → 501 Queen to my stop

The true start is the first boarding stop, not a home address.

## What the data says

Read-only queries on the **development** database, 2026-12-30. The development
backend is not always running, so T0 repeats these on production.

### Surface legs are not the reliable part of the trip

They avoid subway suspensions and slow zones, but the TTC's own on-time readings
are lower for them than for the subway:

| Mode | Median reading | Middle 80% of readings | Readings below TTC target |
| --- | --- | --- | --- |
| Streetcar | 66% | 59-72% | 74 of 74 |
| Bus | 72% | 70-75% | 74 of 74 |
| Line 1 | 85% | 80-91% | 59 of 74 |
| Line 2 | 86% | 82-92% | 62 of 74 |

74 readings of each over 22 days since 2026-11-24. The TTC may define "on time"
differently by mode, so this shows direction, not an exact gap. On Dec 27 and 29,
bus and streetcar readings fell to 14-26% while Line 1 stayed near 90%; the cause
was not checked. This is the main argument for including surface legs.

### Most subway incidents clear quickly, but the ones that don't can run long

185 unplanned TTC suspensions and 160 delays completed since 2026-11-01. "Still on
at" counts only incidents that lasted that long; the figures are minutes
**remaining** from that point.

| Suspension still on at | Incidents | Median remaining | 75% cleared within | 90% cleared within |
| --- | --- | --- | --- | --- |
| Start | 185 | 9 | 18 | 34 |
| 10 min | 88 | 8 | 21 | 66 |
| 20 min | 39 | 12 | 53 | 74 |
| 30 min | 24 | 22 | 53 | 121 |

This is the most useful finding: **waiting is usually reasonable at first and
gets riskier after about 20 minutes.** A fixed "usually 5-14 minutes" would hide
that.

Cause matters at the start. Middle half of suspensions: police 5-14 min (87),
medical 6-16 (31), technical 7-30 (29).

### The ranges are honest early and run out later

Backtest: each incident was judged only against incidents that had already ended
when it began, with at least 15 matches required. A well-calibrated 75% limit
should hold 75% of the time.

| Suspensions, elapsed | Same cause: judged | 75% limit held | Any cause: judged | 75% limit held | 90% limit held |
| --- | --- | --- | --- | --- | --- |
| 0 min | 118 of 185 | 73% | 170 of 185 | 76% | 92% |
| 10 min | 28 of 88 | 75% | 73 of 88 | 82% | 89% |
| 20 min | 0 of 39 | - | 24 of 39 | 71% | 83% |
| 30 min | 0 of 24 | - | 9 of 24 | 56% | 78% |

- Use the same cause when there are enough matches, else all causes.
- From about 30 minutes there is too little history for a range. Say "Longer than
  most", with no number.
- Delays behave similarly but have fewer long cases (any cause: 24 judged at 10
  min, 6 at 20 min).

### Route-level bus and streetcar alerts would be noise

In the last 30 days, 148 routes had a detour, no-service or bypass alert. The
median route had 2; 501 Queen had 47, 505 had 24 and 504 had 20. Pushing every
501 alert would send more than one a day.

Most of these alerts list their stops (1,508 of 1,600 since July), and 96% of
those stop numbers exist in the imported schedules. Matching to the rider's own
stretch looks practical.

## Phases

Each phase is useful alone, and stopping after any of them leaves a coherent
product. T1 and T2 are independent; T3 needs T2's data model; T4 needs T1 and T3.

| Phase | Rider gets | Depends on |
| --- | --- | --- |
| T0 | Nothing visible: evidence repeated on production | - |
| T1 | How long incidents like this usually last | T0 |
| T2 | Bus and streetcar legs in My Commutes | - |
| T3 | Their own saved backup route, checked with the usual one | T2 |
| T4 | Wait or switch, side by side | T1, T3 |
| T5 | A handoff to a trip planner | - |

### T0: Prove it on production

- Repeat the tables above on production, using the queries in the
  [appendix](#appendix-queries).
- Check for bias from polling gaps, alerts replaced by a second alert for the same
  event, and incidents cut off by the end of service.
- Compare with the official TTC delay log if its production import has data (it is
  empty in development). It records delay minutes, not how long an alert was up,
  so it is a cross-check and never mixed into the ranges.

**Continue to T1 if**, on production, the 75% limit holds 70-80% of the time and
the 90% limit 85-95%, wherever a range would be shown.

### T1: Typical duration

Scope: active, unplanned TTC suspensions and delays. Excluded: planned work, slow
zones, all GO/UP alerts. GO/UP delays have no stored cause here and their notices
stay up after service recovers.

- Shown on the alert card, then on commute alert boxes. Not in pushes.
- The backend computes it from completed episodes and sends numbers, the group used
  (same cause or all) and the sample size. The frontend never derives it.
- The text changes with elapsed time:

| State | Example |
| --- | --- |
| Early, enough history | "Half of similar suspensions cleared within 9 min, 3 in 4 within 18 min." |
| Running on | "On for 20 min. Of those that lasted this long, half took 12 more min or longer." |
| Beyond the history | "Longer than most similar suspensions." |
| Too few matches, stale data | Nothing |

- Rules: always past tense about similar incidents, never "expected to reopen".
  A time stated by the TTC always wins and hides the estimate. The sample size and
  dates are one tap away. An alert clearing does not mean trains are back to
  normal spacing, and the details say so.
- Afterward, consider replacing the fixed two-hour TTC limit in
  `SavedCommuteTripReach` with the same source. That changes commute status, so
  it needs its own before/after comparison.

**Done when** the live ranges are scored against what happened, using the T0
limits, and a group that falls outside them stops being shown.

### T2: Bus and streetcar legs

First version: a TTC or cross-network commute may have **one TTC surface leg
before** its rail part and **one after**, set separately for outbound and return.
Rail-only commutes do not change.

**Entry.** Pick a route, then the boarding stop, then the stop to get off, using
the existing search and route stop lists. The return trip suggests the opposite
stops, and the rider confirms them because pairs across a street are not
published.

**Connection to rail.** Published station stops connect automatically. For a stop
on the street outside, the rider's own choice is the connection, and they can
enter the walk in minutes. LineWatchTO never pairs stops and stations by distance.

**Matching.** By route, direction and the stretch between the two stops:

| Notice | Result |
| --- | --- |
| Lists a stop on the rider's stretch | Affects this trip |
| Names the route but no usable place | May affect this trip |
| Lists only stops elsewhere on the route | Listed, not counted |
| Notice source stale, or a saved stop no longer in the schedule | Unknown, never clear |

First confirm what a listed stop means for each category (skipped, or only near
the detour), using a sample of real notices.

**Status.** Each part keeps its own source and freshness, as cross-network
commutes do now. Stale bus data must not hide a clear subway result: the card says
which part is clear and which is unknown, and does not call the whole trip clear.

**Times.** Next departures use the existing stop service with its live or scheduled
label. Ride time is the scheduled median for the leg's hours.

**Pushes.** Off for surface legs at first. Count what would have been sent for two
weeks, then decide. Only "affects this trip" would qualify.

**Privacy.** A boarding stop hints at where someone lives. Store it only with the
account, delete it with the commute, keep it out of logs and analytics, and update
the privacy page, which currently says My Commutes does not include buses.

**Done when** the owner has used a full commute for two weeks and every surface
match has been checked against its notice.

### T3: Rider-saved backup

One backup per direction, built with the same editor. It may be surface-only, such
as a streetcar instead of Line 1.

- Quiet while the usual route is clear. When it is affected, the card adds one line:
  "Your backup, 504 King, has no reported disruptions."
- Checked by the same rules, so an unknown backup is called unknown.
- Say when both share the affected stretch.
- "No reported disruptions" is a statement about notices. It never means on time or
  uncrowded.

This gives most of the value of alternate routes without the app inventing any.

### T4: Wait or switch

Show the two options side by side:

> **Wait:** usual trip 34 min, plus the delay. Half of similar suspensions cleared
> within 9 more min, 3 in 4 within 18.
> **Switch:** backup about 51 min, next 504 in 6 min (live).

- Start with the comparison and no verdict.
- A verdict may follow only when the ranges do not overlap. Otherwise: "Too close
  to call."
- The data can check when an alert cleared. It cannot show how long a rider's trip
  actually took, so a verdict would need owner trip logs first.
- Never suggest switching to an unknown backup, or while the rail data is stale.

### T5: Handoff

An "Other routes" link opens the trip in a planner. Google Maps has a documented
directions URL; check Transit's current link format when building. Nothing is sent
until the rider taps, and the link says which stops it shares.

T5 is small and could ship any time, but it adds most after T2, when the real ends
of the trip are known.

## Data model for T2 and T3

Keep the rail part of the usual trip in `saved_commutes`, untouched. Add one table
of ordered parts:

| `saved_commute_parts` | Purpose |
| --- | --- |
| `commute_id`, `leg` | Owner (deleted with it), and outbound or return |
| `option` | Usual or backup |
| `position` | Order; for the usual trip, before or after its rail part |
| `kind`, `network_id` | Rail or surface, and its network |
| `route_number`, `headsign` | Surface parts |
| `from_ref`, `to_ref` | Stop number for surface, station id for rail |
| `via_station_id` | Rail parts |
| `walk_minutes` | Optional, entered by the rider |

- Usual trips store only surface parts here; backups store every part. Existing
  commutes need no migration, and an older release can ignore the table.
- Store **stop numbers and route numbers**, never GTFS stop or trip ids, which can
  change with a schedule import. The surface trips table has no direction field, so
  direction comes from stop order.
- `SavedCommuteRoutes.Leg` already holds a list of parts. Surface is a new kind of
  part there, not a second system. Its `Part` assumes stations and a rail path, so
  that is the main refactor.
- Surface stop times hold about 9 million rows in development. Cache ride times by
  route, stops and hours, and measure memory: the backend heap is capped at 4 GB.

**Alternative rejected:** moving every commute into ordered parts at once. It is
tidier, but it rewrites working routing, push and account data before riders gain
anything.

## Rules that would change

Edit these in place when the phase ships, not before:

| Where | Today | Phase |
| --- | --- | --- |
| [My Commutes](../domain/commutes.md) | No alternate-route advice | T3: rider-saved backups only |
| [Surface](../domain/surface-and-wayfinding.md) | Surface data never carries rail status | T2: still true; add commute surface parts |
| [README](../../README.md) | Surface notices do not become commute impacts | T2 |
| Privacy page | My Commutes excludes buses and alternate routes | T2, T3 |
| [Reliability](../domain/reliability.md) | Rules for analytics pages only | T1: add live alert ranges |

The domain docs have size limits, so new rules must replace or tighten old ones.
T2 and T3 add migrations, so they wait for
[approval on staging](../staging.md#approval-for-risky-releases). No phase needs a
new transit data source; T1's public claim still needs a check against the
[source gates](../source-licensing-launch-gates.md).

## Not included

- Address search, walking directions, turn-by-turn guidance, or background location
- Routes generated by the app. Reconsider only for saved commutes, and only if T3
  shows riders cannot name their own backup
- Predicted reopening times
- GO bus legs, surface-only usual trips, and a bus between two rail parts. These can
  follow T2 if riders need them

## When to stop

- **T0 fails:** drop T1 and T4. T2, T3 and T5 still stand.
- **Surface matching is often wrong or noisy:** keep surface legs for departures,
  without a status.
- **Editing a full trip is too much work:** keep rail-only as the default and stop
  before T3.

## Decisions for the owner

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | Accept the boundary: known trips only, no address-to-address planning? | Yes. Everything else depends on it |
| 2 | Which comes first, T1 or T2? | T0 and T1: smaller, no migration, useful without an account |
| 3 | Show ranges on every TTC alert card, or only in My Commutes? | Every card |
| 4 | One surface leg on each side, or more? | One, until a real commute needs two |
| 5 | Surface pushes? | Off, until two weeks of counts are reviewed |
| 6 | Ever give a wait-or-switch verdict? | Decide after using the T4 comparison |

**To resume:** answer 1 and 2, then run T0.

## Appendix: queries

Read-only. Remaining time by elapsed time:

```sql
with e as (
  select impact_kind k, extract(epoch from closed_at - opened_at) / 60 d
  from reliability_episodes
  where network_id = 'ttc' and methodology_version = 2
    and impact_kind in ('suspension', 'delay')
    and not planned and completed and closed_at > opened_at
)
select k, el, count(*),
       percentile_cont(array[0.25, 0.5, 0.75, 0.9]) within group (order by d - el) remaining
from e cross join (values (0), (5), (10), (15), (20), (30), (60)) v(el)
where d > el
group by 1, 2 order by 1, 2;
```

Backtest. As written it matches the same cause; remove the `h.c = e.c` condition
for any cause:

```sql
with e as (
  select impact_kind k, coalesce(cause, 'NONE') c, opened_at o, closed_at cl,
         extract(epoch from closed_at - opened_at) / 60 d
  from reliability_episodes
  where network_id = 'ttc' and methodology_version = 2
    and impact_kind in ('suspension', 'delay')
    and not planned and completed and closed_at > opened_at
), t as (
  select e.*, el, p.n, p.q
  from e cross join (values (0), (5), (10), (15), (20), (30)) v(el)
  cross join lateral (
    select count(*) n,
           percentile_cont(array[0.75, 0.9]) within group (order by h.d) q
    from e h
    where h.k = e.k and h.c = e.c and h.cl < e.o and h.d > el
  ) p
  where e.d > el
)
select k, el, count(*) cases, count(*) filter (where n >= 15) judged,
       round(100.0 * avg((d <= q[1])::int) filter (where n >= 15)) held_75,
       round(100.0 * avg((d <= q[2])::int) filter (where n >= 15)) held_90
from t group by 1, 2 order by 1, 2;
```

Check `methodology_version` first: a later reliability change raises it.
