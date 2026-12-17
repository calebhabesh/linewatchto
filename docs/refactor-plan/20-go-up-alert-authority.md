# G — GO/UP alert authority: provenance, presence, placement

Owner request, 2026-12-16: on Dec 15 the UP Express stopped running to Union
(unplanned track work east of Bloor GO) while Kitchener trains ran late. The
live card and push were right (an unplanned Suspension), but three design gaps
showed. The owner asked for durable, architectural fixes rather than patches,
and left the choices to Claude.

Each fix follows the Dec 14 effect-authority approach (`RegionalRailImpact.Stated`):
one place decides a fact, it is stored, every feature reads it, and a test plus
a history replay keep it that way.

Read first: [backend/AGENTS.md](../../backend/AGENTS.md), the
[domain invariants](../domain-invariants.md) index, then
[GO/UP notices](../domain/go-up-notices.md),
[GO/UP model readings](../domain/go-up-model-readings.md) and
[reliability](../domain/reliability.md). Before any deploy, read
[staging](../staging.md#approval-for-risky-releases).

## Status

| Phase | Owns | State |
| --- | --- | --- |
| G0 | History replay harness and Dec 15 graded cases | Done 2026-12-16 (PR #55) |
| G1 | Stored kind tells planned from unplanned; reliability counts what was shown | Live 2026-12-16 (PR #55) |
| G2 | Production repair: history rows, snapshots, reliability rebuild | Done 2026-12-16 (owner approved) |
| G3 | Presence: an event lasts while any copy is listed, with a short hold | Live 2026-12-16 (PR #55) |
| G4 | Placement: a reading never narrows a place the words do not bound | Live 2026-12-16 (PR #55) |
| G5 | Docs, health, close | Docs and health done 2026-12-16 (PR #55); the production check is due 2026-12-23 |

Order: build G0, G1, G3, G4, then G5's docs, one phase per session, each a
commit on its own branch stacked on the last (owner, 2026-12-16: build the
whole plan before anything goes live; the bugs meanwhile are acceptable).
Staging runs only images CI published from `main`, so the stack merges first, as
one PR, and production waits. G1, G3 and G4 each change what push sends, but not
under the paths `prod-release-risks.sh` watches, so a plain merge would deploy
without asking: set `PRODUCTION_DEPLOY_PAUSED=true`, merge, run Deploy Production
by hand with `require_approval`, get the owner's approval on staging, then delete
the variable. Staging has model readings off, so it does not show G4's reading
rule; the replay and graded cases cover that. Then run G2, which writes to production and
needs the owner's approval first, then close with G5. Keep each phase's
replay output: a staging problem is traced phase by phase from those diffs.
If you stop partway, leave this table accurate.

## Decisions

Left to Claude by the owner, decided 2026-12-16:

1. **Make the stored kind truthful. Add no new column.** An unplanned
   no-service notice is stored as `suspension` from the first time it is seen.
   `planned-closure` is stored only when `RegionalPlannedWork.planned()` says
   the work is planned. TTC already uses `planned-closure` to mean planned, so
   one vocabulary then means the same on both networks, and the 34 checks in
   20 files that compare against `"planned-closure"` become correct without
   being edited. The rejected alternative was a separate provenance column
   read by every feature. It would change the API contract and every one of
   those files, and give riders nothing more.
2. **A reading may narrow a place only where the words bound it.** A reading
   may replace the classifier's place with a smaller one (listed stations, or
   a section) only when the notice says where trains run (a running section),
   names a "between X and Y" closure, or says trains pass or do not serve
   those stations. Otherwise the classifier's place stands. On Dec 15 that
   means the whole UP line. Health lists the reading. This completes the
   existing rule: readings already may not widen to a whole line unless a
   sentence says so, or lower an effect. Shrinking the area lowers the effect
   for everyone outside it.
   Rejected: drawing the certain part as closed and the rest as a Possible
   Impact. That adds a new mixed shape to the map, commutes and push, and on
   Dec 15 it would have under-warned Bloor, Weston and Pearson riders, who had
   no UP service.
3. **A no-service station at a line's terminal is at least its end section.**
   Trains cannot pass their terminus, so "no service at Union" means the line
   ends short of Union. This applies to classifier and reading results alike.
4. **Presence comes from all copies, with a 5-minute hold.** An event stays
   while any of its copies (records sharing `canonical_event_id`) is listed.
   A missing copy's last payload stands in for it, so the event keeps its
   window. When every copy is missing, the event is held for 5 minutes, then
   clears. That covers two missed 2-minute polls and matches reliability's
   5-minute stitch. An explicit resolution notice (`Final`, `Resolved`,
   `Service resumes`, as the Endings rules define it) clears at once. TTC's
   tuned partial-response hold is not changed.
5. **Reliability counts a closure over its stated window only.** That applies
   only when the window comes from stated dates (`text-date-range`).
   Otherwise a closure counts for as long as it was listed. The domain rules
   already say the posted period claims nothing. This is a methodology change,
   so it is built as a new `methodology_version`.
6. **An unplanned closure announced before it starts shows as an advisory
   until it starts.** Today such a closure shows as an upcoming "Planned
   Closure". Under decision 1, a future-start `suspension` would be hidden
   until it starts, so it is projected as an advisory instead. Production has
   had no real case of this (the one candidate, up-536659, had its window
   moved by a republication).

## Evidence (production, Dec 15–16)

- **Notices:** up-536651, posted 1:42 PM, read as the whole line, listed 1:45–2:48 PM.
  up-536659, posted 3:06 PM and republished 3:33 PM, read by Gemini as
  `listed-stations [union]` (high confidence) while the classifier said
  `corridor`, listed 3:06–9:03 PM. Kitchener: go-536646 → 536649 → 536662 →
  536669 → 536702 ("Unplanned track repairs", delays up to 30 min).
- **Gap 1:** both UP rows are stored as `planned-closure`. Alert History gives
  them `plannedAdvisory: true` and a blue icon (`AlertHistoryService`
  `withRegionalPlannedSchedules`: the stored kind short-circuits
  `RegionalPlannedWork`). Reliability gives them `planned = true`
  (`ReliabilityEpisodeSource.isPlanned`) and counts 702 and 600 minutes, when
  they were listed for about 63 and 357.
  Across all GO/UP history, 10 incident-worded episodes since Oct 16 are filed
  as planned, at about 600–1,200 counted minutes each. Examples: Dec 1
  Lakeshore East track repairs (5 updates), Dec 4 Kitchener police
  investigation, Nov 19 Lakeshore West fire investigation.
  The 29 planned episodes timed by the posted period average 1,775 counted
  minutes against 1,095 listed.
- **Gap 3:** `regional-go-536649-ki` went inactive on exactly the polls where
  `metrolinx-go-gtfs-alerts` fetched 61 records instead of 64 (14:14, 14:18,
  14:24, and 14:56–15:00). `go-536662` did the same at 16:09–16:15 (61
  against 67). With only the service-alerts copy left, the event has no window
  (`MetrolinxAlertNormalizer`, "timing-unknown" impact), so the card switched
  between Delay and an advisory. `RegionalFeedApplicationService` deactivates
  any alert missing from one complete poll. Elsewhere this is rare: outside
  Dec 15, only Oct 23–26 had more than 3 reappearances in a day.
- **Gap 2:** `RegionalAlertExtractionPolicy.decide`, `case "listed-stations"`,
  takes the reading's stations whatever the classifier's scope. Only widening
  to a whole line has a guard (`WHOLE_LINE_UNSTATED`).

## G0 — Replay harness and graded cases

1. Add an opt-in `RegionalHistoryReplayTest`, enabled by a system property
   that points at an export outside the repo. Copy `NoticeReadingReplayTest`'s
   pattern. Raw provider payloads never enter Git.
   - It loads exported `metrolinx_alert_source_records` (payload, first and
     last seen) and stored `regional_alert_extractions`.
   - It runs classification, normalization and projection every 30 minutes
     with a fixed clock, in three modes: both feeds, GTFS alerts missing, and
     service alerts missing.
   - It writes a JSONL file of drawn events: id, kind, place, window, and
     which rule decided each. Diffing two runs, HEAD against a change, is the
     acceptance gate for G1, G3 and G4.
2. Document the export queries in the test's Javadoc, using the read-only
   psql access from [production VPS](../production-vps.md). Exports go to a
   scratch directory.
3. Add the Dec 15 texts (up-536651, up-536659, go-536649, go-536662) as graded
   cases: UP no service across the whole line, unplanned; Kitchener delay,
   unplanned. Use notice text only, as existing graded cases do.

Acceptance: the replay runs at HEAD and reproduces the Dec 15 UP rows as
`planned-closure`, with up-536659 drawn at Union only.

Result (2026-12-16): `RegionalHistoryReplayTest` and the four graded cases
(`up-536651-19e06b13`, `up-536659-9f6494c0`, `go-536649-85d7e15c`,
`go-536662-d05f0323`). How to run and compare: [testing](../testing.md#goup-history-replay).
A full run (Jul 31 to Dec 17, 4,477 records, 655 readings) takes about 8.5
minutes. At HEAD:
- Both UP rows are stored `planned-closure` (shown as suspensions while live)
  with `plannedWork` false; up-536659 is `listed-stations [union]` from the
  reading. Without readings it is the whole UP line.
- Since Oct 16, 12 events are stored `planned-closure` while `RegionalPlannedWork`
  calls them unplanned (Dec 1 Lakeshore East ×5 updates, Dec 4 Kitchener,
  Nov 20 West Harbour, Nov 16 St. Catharines, Dec 11 Langstaff, Oct 29 and Dec 15
  UP). G2 starts its list from these.
- With the GTFS-RT copy missing, every timed delay and closure becomes a
  `-timing-unknown` advisory under another alert ID: the Gap 3 flap. G3 must
  remove these from the `gtfs-missing` diff.
- For G4: the older graded case `up-526015-2ab31ca6` (the same "not running to or
  from Union" wording) still accepts `listed [union]` and Union-end sections.
  Decision 2 and the new Dec 15 cases grade that wording as the whole line;
  regrade it when G4 lands.

## G1 — Truthful kind and reliability counting

1. Decide provenance once, at normalization. In `MetrolinxAlertNormalizer` or
   the step that produces `RegionalNormalizedAlert`, a no-service impact
   becomes `planned-closure` when `RegionalPlannedWork.planned()` is true and
   `suspension` otherwise. `RegionalNormalizedAlert.planned()` becomes a read
   of the kind.
2. `RegionalAlertProjection.at`: before its window starts, a `suspension`
   projects as an advisory (decision 6). `planned-closure` is unchanged
   (upcoming, then a suspension with severity `planned` once in effect).
3. `AlertHistoryService.withRegionalPlannedSchedules`: drop the second
   decider and trust the stored kind.
4. Reliability:
   - `planned-closure` counts over its applicable window only when
     `active_period_basis = 'text-date-range'`. Otherwise it counts like any
     episode, for as long as it was listed (`fetchRegionalApplicablePeriods`
     and the candidate query).
   - Bump `methodology_version` so the new rule rebuilds beside the current
     one.
5. Guard tests:
   - A source test allows `RegionalPlannedWork.planned(` to be called only
     from the normalization step.
   - A normalizer test checks that every graded incident notice (Dec 15,
     Dec 1 Lakeshore East, Dec 4 Kitchener police, Nov 19 Lakeshore West fire)
     stores `suspension`, and every graded planned-work notice stores
     `planned-closure`.
6. Check the other users of `planned-closure` against the replay diff:
   `RegionalPlannedWorkLinks`, `RegionalCommuteImpactService`, the push
   planners, `StationService` and `RegionalDashboardService`. A day-of copy
   that links to its ahead-announced closure must still link.

Acceptance: the replay diff changes only provenance on incident-worded
events, and the advisory before start where one applies. Unit tests and
`RegionalEffectAuthorityTest` pass. Rehearse on staging, then get owner
approval.

Result (2026-12-16, built, not yet on staging):
- `MetrolinxAlertNormalizer` stores no-service as `suspension`, or as `planned-closure`
  when `RegionalPlannedWork` says the work is planned. `RegionalNormalizedAlert.plannedWork`
  is now a record field: it follows the stored kind, and the projection carries it onto the
  suspension that planned work in effect is shown as. `RegionalStoredKindTest` checks that
  only the normalizer calls `RegionalPlannedWork.planned(`. It also checks each of the 68
  graded closure notices, now graded `"work": "planned"` (46) or `"incident"` (22), under
  every filing.
- Projection: an unplanned closure that has not started yet is shown as an advisory.
  Regional history snapshots now follow the projection, so they record an incident's closure
  or delay only once it is in effect (`RegionalAlertSnapshotIntegrationTest`).
- Alert History trusts the stored kind. The day-of-copy check that decides "service
  resumes" never matched before, because it looked for a stored `suspension`; it now
  matches `planned-closure`.
- Reliability methodology v3 (`METHODOLOGY_V3`, the latest version). A planned closure
  counts over its window only with `text-date-range`. Any other GO/UP episode counts while
  listed, from its window's start. A closure with no start never counts. v2 counts as
  before, so production keeps serving v2 until G2 step 4. The rebuild runner now defaults
  to target 3.
- Replay against G0 (`both` mode): 17 events change, all incidents, and only their kind
  changes, from `planned-closure` to `suspension`. They are the 12 listed under G0 plus
  Sept 25 Lakeshore West ×2, Sept 29 Langstaff ×2 and Oct 5 Guildwood. What riders were
  shown is unchanged everywhere. No unplanned closure was announced before it started, so
  the new advisory rule never applies in the history.
- With only the GTFS-RT copy (`service-missing` mode), the Stouffville day-of copies
  go-534032 and go-534033 store `suspension`. That copy has no posting time and no planned
  wording; the service-alerts copy is planned because it was posted ahead. Riders see the
  same, but Alert History would show them as incidents. G3 fixes this: a missing copy's
  last payload stands in.

## G2 — Production repair (owner approval)

Run after G1 is live, the way the Dec 14 false-closure cleanup ran: back up,
review the list with the owner, change in one transaction, rebuild, verify.

1. Back up the affected `regional_alerts` and `regional_alert_snapshots` rows
   with `to_jsonb` to `~/backups/` on the VPS.
2. List the rows to change by running G1's decider (scratch-only) over the
   exported rows: kind `planned-closure` that `RegionalPlannedWork` calls
   unplanned. Review the list (the 10 known ones plus any whose wording the
   regex missed) with the owner.
3. Set `impact_kind = 'suspension'` on those rows and their snapshots, in one
   transaction.
4. Rebuild reliability as methodology v3 (G1), which also applies the
   stated-windows rule to all history: run `ReliabilityRebuildRunner` once
   with `LINEWATCH_RELIABILITY_REBUILD_ENABLED=true` and target version 3
   ([production VPS](../production-vps.md)), check `/api/health/reliability`
   reports `methodologyVersion: 3`, then unset the flag. Until then production
   keeps serving and deriving v2.
5. Verify: Alert History shows the Dec 15 UP outages as red suspensions.
   Reliability shows them unplanned, at about 63 and 357 minutes, and the Dec
   1, Dec 4 and Nov 19 incidents likewise.

Result (2026-12-16, 10:55 PM Toronto):
- Comparing every stored closure with what today's code draws, not only the planned ones the decider rejects,
  found more to repair than the plan expected. The owner approved 27 rows; a rolled-back trial matched. Backup:
  VPS `~/backups/plan20-g2-2026-12-16.jsonl`.
  - 11 incidents became `suspension`, with their snapshots.
  - 14 closures that never happened there or then were deleted: 3 single trains ending early, 4 on lines the
    notice was not about, and 7 that counted "this weekend" on a weekday.
  - 2 Dec. 12-13 closures got their stated dates back. A final GTFS-RT-only copy had left them a posted period
    (Gap 3), which counted the Kitchener one for about 10 days.
- Reliability serves v3. Dec. 15 UP: both outages unplanned, 63 and 336 minutes (from the republished 3:28 PM
  start). TTC totals are unchanged.
- A closure whose trains Metrolinx removed from the timetable (Lakeshore East, Nov. 28-29) still counts almost
  nothing, as under v2: only scheduled service is counted.
- Not repaired: places stored before G4. up-536659 is still Union only in history.

## G3 — Presence from every copy

1. When a poll is applied (`RegionalFeedApplicationService` and the feed
   assembly before normalization), treat a source record as present when
   either is true:
   - (a) it was listed in this poll;
   - (b) it is missing, but another record with the same `canonical_event_id`
     was listed, so its last payload stands in.
2. When every copy is missing, hold the event (its last payloads) until the
   newest copy's `last_seen_at` is 5 minutes old, then clear it. A copy whose
   text reports resolution (Endings rules) clears the event without a hold.
3. Keep `metrolinx_alert_source_records.active` meaning "listed in the last
   complete poll". Held records are a read-time decision from `last_seen_at`
   and siblings, so no migration is needed. If one turns out to be needed,
   it moves this phase under migration approval.
4. Health: report held records and events (`heldRecords`) in
   `/api/health/regional-ingestion`.
5. Tests: an integration test runs poll sequences:
   - the GTFS copy drops for 3 polls while the service-alerts copy is listed:
     no snapshot change;
   - both drop for 1 poll: no change;
   - both drop for more than 5 minutes: cleared;
   - a `Final` notice: cleared at once.
   Replay G0's GTFS-missing mode: the Dec 15 Kitchener flaps are gone.

Acceptance: the replay diff shows only fewer flaps and endings at most 5
minutes later. Rehearse on staging, then get owner approval.

Result (2026-12-16, built, not yet on staging):
- `RegionalSourcePresence` runs before classification (`MetrolinxIngestionService`). A record one feed
  drops stands in with its last payload while another feed lists the same notice number (`copy-listed`).
  An event with none of its records listed is held until its newest record was seen 5 minutes ago
  (`hold`), unless it or a listed notice on its lines classifies as a resolution. A stand-in that
  classification puts outside an event with a listed record is dropped and the feed is classified again.
  Health lists each stand-in in `heldRecords`.
- Copies are narrower than decision 4's "records sharing `canonical_event_id`". The stored column holds
  the consolidated event, so it also joins republications and folded notices. The first replay used it
  and kept withdrawn notices standing in for weeks beside the later notice folded with them. On Sept. 26
  that drew a withdrawn Stouffville line notice's 5 sections for two days beside the station list that
  Metrolinx still listed. So only the same notice in another feed stands in; the hold still covers the
  whole event.
- No migration. `active` still means listed in the last complete poll. When the poll is applied,
  unlisted records that are not standing in lose their `canonical_event_id`
  (`RegionalAlertStore.releaseAbsentCopies`), and readers count a record present when it is active or
  its event has a record active or seen within the hold (`RegionalAlertStore.PRESENT`: trip-cancellation
  notices and replacement-skipped stations). `findActiveAlerts` no longer drops a stand-in's
  classification fields.
- Tests: `RegionalSourcePresenceIntegrationTest` covers the four poll sequences against the test
  database, and `RegionalSourcePresenceTest` checks that a withdrawn republication never stands in.
- Replay against G1 (outputs `g3.jsonl` and `g3.md`, kept beside G1's for G4):
  - In `both` mode, 50 alerts end one 30-minute tick later (the hold). 17 single-tick flaps are gone,
    such as a GTFS-RT copy's posted period drawing a suspension after the stated window ended (Dec. 14
    Kitchener) and `-timing-unknown` advisories on an incident's last tick. 2 ID switches between
    republications come one tick later. No kind, place or window changes.
  - Tick states that differ from `both` fall from 19,344 to 17 in `gtfs-missing` and from 28,537 to 27
    in `service-missing`. The rest are ticks where only the dropped feed had the notice yet.
  - The Dec. 15 Kitchener `-timing-unknown` flaps are gone. The Stouffville day-of copies go-534032 and
    go-534033 now fold into the announced closure go-533127 in `service-missing`, as with both feeds.
- Not covered: Service Notices, Accessibility Outages and Alert History's notice records still read
  `active`, so a notice whose every copy drops for one poll leaves those lists for that poll.

## G4 — Placement the words bound

1. In `RegionalAlertExtractionPolicy.decide`, a reading's `listed-stations`
   or `segment-span` replaces a broader classifier place only when one of
   these holds:
   - the classifier found a running section;
   - the reading's quote is a "between X and Y" closure;
   - the words state the skip or not-served class (`RegionalRailImpact`
     SKIPPED, `notServed`).
   Otherwise the classifier's place stands, with a new
   `Overruled.PLACE_UNBOUNDED` listed in health. Phrase lists belong in
   `RegionalRailImpact` and `RegionalReadingEvidence` only.
2. Terminal rule (decision 3): a no-service listed station that is an end of
   its line's segments becomes that line's end section. It applies whether
   the classifier or a reading placed it.
3. Extend `RegionalEffectAuthorityTest` so every graded notice draws the same
   place under every reading (as well as the same effect). Add up-536659,
   which must draw the whole UP line, unplanned.
4. Run `NoticeReadingReplayTest` against a stored eval run. Grades must not
   drop on cases with a stated running section or between-clause.

Acceptance: the replay diff widens only unbounded narrowings and terminal
station rings. Review every changed event. Rehearse on staging, then get
owner approval.

Result (2026-12-16, built, not yet on staging):
- `RegionalAlertExtractionPolicy.decide` keeps the classifier's place when a reading would leave out a
  station or section of it, unless the words bound the smaller place: the reading's running sections, a
  "between X and Y" whose own ends are the section's (`RegionalReadingEvidence.boundsSections`; stations
  named elsewhere in the sentence do not count), or the stations trains pass. Health lists the reading
  under `place-unbounded` in `overruledReadings`. Stored readings keep no quotes, so the notice's words are
  checked, not the reading's quote.
- Two limits the plan did not state. The rule applies only when the reading and classifier agree on the
  effect: the classifier's place for a delay can be where trains still run (go-524996, Bloomington to
  Langstaff), so a closure must not fall back to it. It does not apply to one late train: the first replay
  spread go-532043, one train, over all of Lakeshore East.
- Terminal rule: applied once, where the normalizer draws an impact, so it covers classifier and reading.
  The closed stations up to a line's end also close the track to the first station still served
  (`RegionalSpans.endSections`). The alert's stations stay the closed ones, so commutes and station
  reliability do not count the station still served. Day-of copies that list such stations link by
  stations, not by track. If other stations on the line are listed too, the notice keeps its station
  rings; history has no such case.
- Tests: `RegionalEffectAuthorityTest` checks that no reading with the classifier's effect moves an accepted
  place to a smaller one the graders do not accept, and that up-536659 is an unplanned suspension of the
  whole UP line under every filing and reading. `up-526015-2ab31ca6` is regraded to the whole line.
- Graded readings: a new closure-only run (68 cases, `gemini-3.5-flash-lite`, prompt `2026-11-29.2`), replayed
  under G3 and G4, gives the same grades. Wrong readings shown to riders fall from 2 (go-524717 and
  go-524718, Union only) to 0.
- Replay against G3 (outputs `g4.jsonl` and `g4.md`, kept beside G3's): the same 3 events change in each mode,
  in place only. up-536659 goes from Union only to the whole UP line. The station lists go-526597
  (Unionville to Old Elm, Sept. 26-27) and go-527182 (Rutherford to Allandale Waterfront, Oct. 3-4) keep
  their stations and now also close the track, to Milliken and Downsview Park.
- Not covered: the classifier still places up-526015 at Union to Weston, from the stations its text names.
  That is wider than the reading's Union only, but short of the graded whole line.

## G5 — Docs and close

- Edit the rules in place:
  - [GO/UP notices](../domain/go-up-notices.md): stored kind and provenance,
    presence and hold, the terminal rule.
  - [GO/UP model readings](../domain/go-up-model-readings.md): the reading
    may not narrow a place the words don't bound.
  - [reliability](../domain/reliability.md): stated windows only.
  - Keep within the doc budgets (`node --test scripts/tests/agent-docs.test.mjs`).
- Update the Status table above and the memory note.
- Re-check production a week after G2 (below).

Result (2026-12-16, docs and health):
- G1, G3 and G4 had already edited their domain rules in place. Each was checked against the code here and
  none needed a change. G1 dropped "push and commute matching ignore provenance", which is no longer true:
  an incident announced before it starts is an advisory, so it is not pushed.
- The public methodology page stays as it is: "planned closures during their applicable active windows" is
  true of v2, which production serves until G2, and of v3.
- `heldRecords` covers only the latest poll and nothing recorded past ones, so the check below would have had
  nothing to read. `RegionalSourcePresence` now logs each stand-in once when it starts, as set-aside readings
  already were.
- [Production VPS](../production-vps.md) explains `heldRecords` and `overruledReadings`. It also said a fresh
  database starts on methodology v2; it starts on v3. The feature reference covers presence and placement.

Production check, a week after G2:
1. Backend log since the last deploy (it rotates at 30 MB): `is unlisted and stands in for event` and
   `was set aside (place-unbounded)`. Read each `place-unbounded` notice: the kept place should be the right one.
2. Alerts that cleared and came back within 15 minutes. None should come from one feed dropping a copy:

   ```sql
   with s as (
     select alert_id, title, active, snapshot_time,
            lag(active) over w as was, lag(snapshot_time) over w as cleared_at
     from regional_alert_snapshots window w as (partition by alert_id order by snapshot_time, id)
   )
   select alert_id, title, cleared_at, snapshot_time - cleared_at as gap from s
   where active and not was and snapshot_time - cleared_at < interval '15 minutes'
     and snapshot_time > now() - interval '7 days' order by cleared_at;
   ```

3. Closures stored as planned work that were not posted ahead. None should describe an incident:

   ```sql
   select a.id, a.title, a.description, a.cause from regional_alerts a
   left join metrolinx_alert_source_records s on s.source_system = a.source_system and s.source_id = a.source_id
   where a.impact_kind = 'planned-closure' and a.source_updated_at > now() - interval '7 days'
     and a.active_period_start < coalesce(
       (s.deterministic_classification ->> 'publishedAt')::timestamptz + interval '1 hour', 'infinity');
   ```
