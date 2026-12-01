# N — Alert History for every mode

Owner request, 2026-11-30: Alert History covers TTC subway and LRT alerts and
GO/UP rail alerts only. It should also cover streetcar and bus alerts on the
TTC, and GO bus and service notices on GO/UP, kept on a 30-day rolling basis.
A selector divides the history into All, trains and surface, and remembers
the rider's choice.

Read first: the alerts, surface and push lines of
[domain invariants](../domain-invariants.md), the Alert History and push-tap
entries of the [feature reference](../feature-reference.md),
[source launch gates](../source-licensing-launch-gates.md) before N1,
[plan 15](15-map-view-layers-and-notice-view.md) L4 before N6 (notice View),
and [testing](../testing.md) before Playwright work.

## Status

| Phase | Owns | State |
| --- | --- | --- |
| N1 | Keep notices through a GTFS-RT supplement outage; invariant and source-gate amendments | Done 2026-11-30 (`d6af1ae0`) |
| N2 | Notice history store, TTC recorder, retention | Done 2026-11-30 (`5e9d1607`; dev rows checked at N7) |
| N3 | GO/UP notice recording | Done 2026-11-30 (`24beaa5c`). Dev check at N4 found a GO GTFS-RT update on every poll; fixed in `329f952c` (see N4 results) |
| N4 | History API: modes, notice incidents, GO/UP advisory fix | Done 2026-11-30 (`5434bc73`) |
| N5 | Mode selector, remembered preference, mode-aware filters, notice cards | Done 2026-11-30 (`3ec8b835`) |
| N6 | View for notice records, notification taps, browser coverage | Done 2026-11-30 (`2f27ebc8`) |
| N7 | Close: measurements, docs, claims, release | Done 2026-12-01; deployed as 1.6.0. Events per day still to check after a few days (see N7 results) |

Order: N1 → N2 → N3 → N4 → N5 → N6 → N7, one phase per session. N1 comes
first because history would otherwise record every supplement outage as a
burst of cleared notices. N2 and N3 only record. Nothing reads the new table
until N4, so they can merge (and deploy) early and history fills up before
the selector ships. Recommended: merge N1–N3 as soon as they pass, after the
owner's go-ahead. Merging to `main` deploys.

## Findings

Measured on the dev database and dev backend, 2026-11-30, at `fc49b7a9`.
Dev polls only while the dev backend runs, so its volumes are a lower bound.

### Storage today

- **Rail history is not on a rolling basis.** `snapshots` (TTC) and
  `regional_alert_snapshots` (GO/UP) are never pruned:
  `MaintenanceCleanupService` deletes ingestion runs, source records and
  extractions, not snapshots. Reliability Analytics derives its episodes from
  these tables, so they must keep their current retention.
- **TTC surface notices keep only their current state.**
  `SurfaceServiceNoticeStore.upsertNotice` overwrites one row per `source_id`
  on every poll. `deactivateMissingNotices` flips `active`. No opened,
  updated or cleared events are kept, and a reused source ID overwrites the
  earlier incident.
- **`surface_service_notices` is unbounded.** Inactive rows are never
  deleted: 6,090 rows since 2026-07-15 on dev, 12 MB plus 8.6 MB of stop rows
  and 1 MB of route rows, mostly `raw_payload`.
- **GO/UP notices aren't stored in display form.**
  `RegionalSurfaceServiceNoticeService` builds the Service Notices list on
  every request from active `metrolinx_alert_source_records` and their
  classifications. It keeps one notice per ID, drops a notice whose record
  became a rail alert, and adds timetable and unverified-scope notices. The
  list mixes GO Bus notices (`routeType` "GO Bus") with rail notices.
- **TTC's display list is also built at read time.**
  `SurfaceServiceNoticeService` merges stop-ID and stop-name variants
  (`synthesizeDisplayNotices`) and narrows route IDs (`withPreciseRouteIds`)
  on each read. History should record that display list, not the raw rows.

### Clearing is noisier than for rail alerts

- **A notice clears after one missed poll.** `deactivateMissingNotices`
  deactivates immediately. TTC rail alerts wait for two consecutive misses
  (`REQUIRED_CONSECUTIVE_MISSING_POLLS = 2` in `TtcAlertStore`). Metrolinx
  source records also deactivate on one miss, but only for sources that came
  back complete (`feed.completeSources()`).
- **A GTFS-RT supplement outage clears every GTFS-RT notice.**
  `TtcAlertClient.fetchGtfsRtServiceAlertRecords` logs and returns an empty
  list on any failure, so the run applies as if those notices had ended. On
  dev, 455 of the 815 TTC surface notices created in the last 30 days came
  from GTFS-RT (`gtfsrt-` IDs). A live record merged with its GTFS-RT twin
  (`SurfaceServiceNoticeMerger`) would also come back under its own ID during
  the outage, so the panel can list it twice.

### Existing GO/UP history mislabels advisories

`RegionalAlertStore.snapshotIfChanged` records `advisory` rows with
`active = false`. The history query then reads each one as "cleared" with no
opening. On dev, all 65 GO/UP advisory incidents in the 30-day history are
"cleared", labelled "Service restored", with no first-seen time. They include
still-posted notices such as "Train trip modified". The Service Notices panel
already lists these as notices.

### Volume and payload

- 813 TTC surface notices were first seen on dev in the last 30 days.
  Title plus description averages 105 characters. A history row without the
  raw payload costs well under 1 KB, so 30 days of notices is a few MB at most.
- The real cost is the response. `/api/alert-history?network=ttc&period=30d`
  returns 299 incidents and 673 events as 520 KB of uncompressed JSON. The
  panel filters, sorts and searches all of it in the browser, with a cap of
  5,000 incidents. Adding notices to that one response would multiply it
  several times.
- Both endpoints answered in under 35 ms on dev. The rail queries run window
  functions over the whole snapshot tables with no time bound (fine at dev's
  4,287 and 2,084 rows; out of scope here).

### Window semantics

`AlertHistoryRepository` lists an occurrence when any of its events falls in
the period. An occurrence that opened before the period and hasn't changed is
not listed, even while still active (a long slow zone, a months-long detour).
This plan keeps that rule for both kinds so the modes stay consistent.

### UI pieces to reuse

- `PanelHeader` has an `actions` slot, where the owner's sketch places the
  selector.
- The sliding segmented control `account-network-filter` (glider) supports
  three options (`data-options-count="3"` in
  `src/styles/account/my-stations.css`) and is already used for Service
  Notices / Trip Changes.
- App vocabulary: "Subway & LRT", "Streetcar & Bus" (TTC), "GO/UP Rail",
  "GO Bus" (GO/UP).
- `SurfaceNoticesPanel` takes `initialNoticeId` (open the list at a notice).
  `surfaceNoticeMapTarget` (plan 15 L4) frames a notice's stops or routes on
  the Map View without service colour.
- Per-device preferences use versioned localStorage keys such as
  `linewatch-impact-list-view-v1` (`useImpactListView`).
- `DashboardCacheService.evictDashboard` deletes every key under its prefix,
  so new cache keys are evicted with the rest. The Caddy rule for
  `/api/alert-history` sets `s-maxage=30`. The `period` and `network` query
  parameters already vary the cached response, so a `mode` parameter will too.

### Rechecked at N1 (2026-11-30)

The findings above held at HEAD (`fc49b7a9`, with unrelated uncommitted commute
work in the tree). Dev now shows 453 of 812 TTC surface notices created in the
last 30 days from GTFS-RT. Corrections and additions:

- **Source gates:** OGL–Toronto covers the TTC GTFS Realtime dataset only.
  The gates page says it must not be presented as licensing TTC Live Alerts.
  So the N1 entry names Live Alerts under the owner-confirmed republication
  terms, not "OGL–Toronto for TTC".
- **A failed supplement feed can't be traced to its notices.** Each
  `gtfsrt-` ID carries no feed (bus or streetcar). While the supplement is
  incomplete, every active GTFS-RT notice whose record the poll did not read is
  kept, even one that a feed that did answer has dropped. It ends at the first
  complete poll. Records that were read apply as usual.
- **An answer that is not a feed message counts as a failure.** A 200 response
  without `gtfs_realtime_version` (an HTML error page, an empty body) marks the
  supplement incomplete. Both live TTC feeds begin with that header, checked
  2026-11-30. A real feed with no alerts is complete.
- **Staging rows still deactivate during an outage.**
  `ttc_alert_source_records` rows for `gtfsrt-` records go inactive and come
  back with the feed. Only the 90-day cleanup reads that flag, so this was left
  alone.
- **No GTFS-RT rail alerts exist to protect.** `TtcAlertClient` drops
  rapid-transit records from the supplement, and dev has no `alerts` or
  `snapshots` rows with source type GTFS-RT.

N1 handoff (for N2): `TtcAlertFeed.gtfsRtSupplementComplete()` reports
completeness. `TtcAlertFeedApplicationService` keeps the last-good GTFS-RT
notices (`SurfaceServiceNoticeStore.findActiveNoticeRouteIds("gtfsrt-")`) and
drops their merged Live twins
(`SurfaceServiceNoticeMerger.withoutLiveTwinsOf`). N2's recorder should treat
`ttc-gtfs-rt` as complete exactly when this flag is true. Checks: targeted
`TtcAlertClientTest`, `TtcAlertFeedApplicationServiceTest`,
`SurfaceServiceNoticeMergerTest`, `TtcGtfsRtSupplementOutageIntegrationTest`
(new, PostGIS test database), `SurfaceServiceNoticeStoreTest` and
`TtcProviderRecordContractIntegrationTest` all pass. The new outage tests fail
with the keep-last-good branch disabled. Full backend suite: 1,755 tests, 0
failures, 3 skipped (pre-existing skips).

### N2 results (2026-11-30)

- **Panel IDs do change for one notice.** `mergeStopIdAndNameVariants` keeps
  the stop-name variant's ID. When the stop-ID variant arrives or leaves, the
  panel's ID for the notice switches. A merged Live/GTFS-RT pair is listed under
  `ttc-surface-gtfsrt-<id>` and switches to `ttc-surface-<id>` when the GTFS-RT
  copy goes. So keys are not assumed stable. Each recorded notice carries
  *member* IDs: the IDs its merged variants were listed under
  (`SurfaceServiceNoticeService.DisplayNotice.absorbedIds`) plus its GTFS-RT or
  Live twin ID. An occurrence is matched first by the panel ID, then by any
  shared member. It continues under the new ID, with no event unless the
  fingerprint changed (`notice_history_open.notice_key` holds the current panel
  ID; each event keeps the ID it was recorded under). A notice merged into
  another one is no longer listed on its own and clears after two polls.
- **Fingerprint** leaves out the key, source system and source update time, so
  a switch to a twin's ID or a provider re-stamp isn't an update.
- **Schema** `V101__notice_history.sql`: events carry `location` (the panel's
  location line) in addition to the planned display fields. Event IDs come
  from a sequence, so an opening's `occurrence_id` equals its own `id`.
- **Failure containment:** `NoticeHistoryRecorder.recordWithinRun` reads the
  display list and writes inside one savepoint. A failure is undone, logged
  with the network, and counted in
  `linewatch_notice_history_recorder_failures_total` (documented in
  [observability](../observability.md)).
- **Retention:** `LINEWATCH_MAINTENANCE_NOTICE_HISTORY_RETENTION` (default and
  floor `P31D`; a smaller value is raised to 31 days). Inactive
  `surface_service_notices` rows go after the alert-source-record retention.
  Only `SurfaceServiceNoticeStore` and `SurfaceServiceNoticeReadRepository`
  touch that table, and the read repository reads active rows only. Both counts
  are in `CleanupResult` and the cleanup log line. The operations guide entry
  for the variable is left to N7, as planned.
- **Dev, read-only** (the dev backend still runs pre-N2 code; V101 not applied
  to `linewatch`): the TTC pipeline lists 23 notices now, all GTFS-RT, none
  with merged variants, averaging 1.07 KB of display JSON each.
  Still to do: rows after a few real polls and table sizes, once the dev
  backend restarts on this code.

N2 handoff (for N3): call
`NoticeHistoryRecorder.recordWithinRun("regional", supplier, completeSourceSystems, now)`
at the end of the regional apply. `NoticeHistorySnapshot.memberKeys` is where a
GO/UP notice's stable source-record identity can go if its panel ID can change.
Checks: `NoticeHistoryRecorderIntegrationTest` (9 cases),
`TtcNoticeHistoryIntegrationTest` (4, through the real apply and panel
pipeline), `MaintenanceCleanupStoreIntegrationTest` (retention, surface
notices), `MaintenanceCleanupServiceTest`, `SurfaceServiceNoticeServiceTest`.
Full backend suite: 1,773 tests, 0 failures, 3 skipped (pre-existing opt-in
skips).

### N3 results (2026-11-30)

Rechecked at HEAD `5e9d1607` (unrelated uncommitted commute work in the tree).
The GO/UP findings above held. Corrections and additions:

- **Extraction:** `RegionalSurfaceServiceNoticeService.currentDisplayNotices(now)`
  returns the panel's list without the freshness gate. Each entry is a
  `DisplayNotice`: the notice and the source record that won its panel ID. The
  panel and the recorder both use it, and `now` is passed in, so a GO GTFS-RT
  notice's end time is checked against the apply time.
- **Dashboard age:** the recorder reads the same list as the panel, including
  the `maxDashboardAge` cut. A source that stops answering keeps its records
  active but unseen. Once they are older than 10 minutes they leave the list.
  The recorder skips occurrences whose source is incomplete, so that is not a
  miss. When the source comes back with the notice, nothing is recorded. When it
  comes back without it, the notice clears after two complete polls. One case
  is accepted: a record quarantined by `IngestionRecordIsolation` while its
  source is complete leaves the panel after 10 minutes and clears as No Longer
  Listed, which is what the panel showed.
- **Keys:** an ordinary notice's members are both panel IDs its record can
  take, `regional-notice-M0000534406` and `regional-notice-534406`
  (`recordNoticeIds`). The panel switches to the bare number when an edit makes
  the text a timetable announcement. Timetable and unverified-scope notices are
  keyed by the reading's clause (`…-timetable-1`, `…-unresolved-0`), so a new
  reading that renumbers them closes one and opens another. The ordinary notice
  doesn't depend on the classification, except that a reading which yields a
  rail alert drops it from the panel. It then ends as No Longer Listed.
- **Cross-posts:** a notice that several records give the same panel ID (JSON
  `M0000525000` and GTFS-RT `525000`) is recorded once, under the record the
  panel prefers (JSON before GTFS-RT). The panel still lists one Metrolinx notice
  twice when its records get different IDs. On dev, GTFS-RT `535063` ("GO Bus")
  and information alert `M0000535063` are both listed. History records both, as
  the panel lists them. Folding them is a panel change, out of scope here.
- **Mode, amended:** `surface` for route type "GO Bus", **and** for a notice
  whose route IDs are all GO bus route numbers (`\d{1,3}[A-Z]?`). The panel types
  every JSON-feed notice "GO / UP". On dev, 3 of the 60 listed notices name only
  bus routes ("Highway 407 Bus Terminal - Water shut off", route 56). The plain
  rule would have put them under GO/UP Rail. Everything else is `rail`.
- **Other fields:** `timing` is null for GO/UP, since Metrolinx doesn't class
  notices as live or planned, and deriving it from the poll time would change
  the fingerprint. `source_updated_at` is null when the panel's update time is
  the record's last poll (GTFS-RT and clause notices). It is set only for JSON
  `PostedDateTime`. `effect` is null.
- **GO/UP advisories mostly have no notice.** The source records behind all 65
  GO/UP advisory alerts in dev's 30-day history went through the extracted
  pipeline (read-only; current payloads and stored classifications). 51 yield no
  panel notice: 46 from GO service alerts, 5 from GO GTFS-RT. These are
  real-time messages the classifier couldn't place ("Train trip modified",
  "Signal issue", "Equipment issue", "Longer wait time between trains"). The
  panel lists a service alert only when it is a timetable announcement or has an
  unverified clause, and it never reads UP GTFS-RT. The 14 others yield a clause
  or timetable notice. The one advisory active now (`regional-go-534503-lw`,
  "Dec. 11-12: Service adjustments", unknown scope) has none. **So N4 keeps
  GO/UP advisories in the rail query** and fixes how they read (no "Service
  restored", a real first-seen time). Where both kinds are shown, the fold rule
  below removes the 14 that also have a notice, since it matches on source record.

N3 handoff (for N4): GO/UP notice events carry `source_system` and `source_id`
of the record that won the panel ID. A clause notice's ID embeds the Metrolinx
number, not the full source ID. Fold against `regional_alerts.source_id` through
the record, or through the event's canonical event. Wiring:
`RegionalNoticeHistory.record(feed.completeSources(), now)` at the end of
`RegionalFeedApplicationService.apply`, after the deactivations. Checks:
`RegionalNoticeHistoryIntegrationTest` (4, through the real apply, stores,
panel pipeline and recorder: modes and a cross-post recorded once; an
incomplete source past the dashboard age; a later reading changing clauses, then
making it a rail alert; recorder failure), `RegionalNoticeHistoryTest` (3),
`RegionalFeedApplicationServiceTest` (records after deactivation),
`RegionalSurfaceServiceNoticeServiceTest` (unchanged, passes). The outage test
fails when every source is treated as complete. Full backend suite: 1,781 tests,
0 failures, 3 skipped (pre-existing opt-in skips). Dev still runs pre-N2 code
(V101 not applied to `linewatch`), so rows after real polls are still to be
checked for both networks.

### N4 results (2026-11-30)

Rechecked at HEAD `24beaa5c` (unrelated uncommitted commute work in the tree).
The dev backend now runs N3's code: V101 is applied to `linewatch`, and
recording began at 21:04:59 (TTC) and 21:05:04 (GO/UP) UTC. Findings above held
except as noted here.

- **N3 defect, fixed here: GO GTFS-RT notices updated on every poll.** Metrolinx
  ends every GO GTFS-RT alert a fixed time after the fetch: 19 hours after the
  record's last poll (20 on records last read before the clock change), on all
  1,835 records on dev. The fingerprint includes the end, so each 2-minute poll
  appended an `updated` event for all 23 listed GO Bus notices (207 in the first
  16 minutes, about 16,500 a day). `RegionalNoticeHistory.recordedEnd` now
  records no end for `metrolinx-go-gtfs-alerts`; the JSON feeds' ends are kept.
  Tests: `RegionalNoticeHistoryTest.onlyTheJsonFeedsEndsAreRecorded`,
  `RegionalNoticeHistoryIntegrationTest.aGoGtfsRtEndThatMovesWithEveryFetchIsNotAnUpdate`
  (fails without the fix). It has to ship with N1–N3, or before them. Dev
  keeps adding these rows until its backend restarts on this code. They are
  dev-only and were left alone. Retention removes them 31 days after their
  notices end.
- **Advisories.** `regional_alert_snapshots` stores every advisory inactive and
  never records its end: `snapshotDeactivations` skips an alert whose latest
  snapshot is already inactive. The GO/UP rail query now reads an advisory
  snapshot as listed (`listed = active or impact_kind = 'advisory'`). It adds a
  synthetic end row at `regional_alerts.updated_at` when the alert is inactive
  and its latest snapshot is an advisory. That row's id is the negated id of the
  snapshot it follows. The incident ID keeps its opening's id. Labels: "Alert
  opened" and "No Longer Listed", never "Service restored". A closure read once
  as an advisory (`529156`, `530816` on dev) is now one occurrence with
  updates, not a restoration and a reopening. Limitation: an advisory that ends
  and returns under the same alert ID reads as one occurrence, because nothing
  records the gap. Snapshots and reliability are unchanged. On dev, all 67
  advisories in the 30-day GO/UP history now have a first-seen time: 66 ended,
  1 listed.
- **API.** `mode=rail|surface|all`; missing or unknown is `alerts` (rail alerts
  only, today's response; see Decisions → API). The cache key is
  `alert-history:<network>:<period>:<mode>:<limit>`. Responses add `mode` and
  `noticeHistoryStartedAt`. Incidents add `mode`, `kind` (`alert`/`notice`) and,
  on notices only, `routeIds`, `stops` (`stopId`, `stopName`), `routeType`,
  `category`, `timing`, `url` and `beforeHistory` (null on alerts).
- **Notice incidents.** `incidentId` is `notice:<network>:<occurrenceId>`.
  `alertId` is the panel's current notice ID, which N6's View opens. `lineId`
  is null; routes are in `routeIds`. `stationIds` is empty. `eventType` is
  `notice-<category>`, or `notice` for the plain category, so it never matches
  a rail kind. Labels are Notice Posted, Notice Updated and No Longer Listed,
  plus Listed Before History Began on a before-history opening. The frontend
  title-cases every label (`formatHistoryStatusLabel`), so these show as
  written. `status` and `latestState` keep the rail values (`active`/`cleared`,
  `opened`/`updated`/`cleared`), so today's status filter and tones work
  unchanged. `firstSeenAt` and `durationMinutes` are null for a before-history
  occurrence. An occurrence's mode is that of its latest event before `until`.
- **Merge.** `all` (and GO/UP `rail`) reads both kinds with the limit each,
  folds, sorts by latest event (stably, so equal times keep alerts first), then
  applies the limit. With no notices, a `rail` response keeps today's order.
- **Dev measurements** (new code, read-only against `linewatch`, best of 5,
  uncompressed JSON). Notice history was 16 minutes old.

  | Network | Mode | Incidents (notices) | Events | Size | Time |
  | --- | --- | --- | --- | --- | --- |
  | TTC | rail | 299 (0) | 673 | 562 KB | 20 ms |
  | TTC | surface | 23 (23) | 23 | 35 KB | 1 ms |
  | TTC | all | 322 (23) | 696 | 596 KB | 17 ms |
  | GO/UP | rail | 175 (34) | 317 | 332 KB | 12 ms |
  | GO/UP | surface | 26 (26) | 233 | 181 KB | 2 ms |
  | GO/UP | all | 201 (60) | 550 | 513 KB | 13 ms |

  GO/UP surface events are inflated by the GTFS-RT defect above. A TTC notice
  incident averages 1.5 KB with one event, and each further event adds about
  0.7 KB. **Projection, to check before N5:** 806 TTC surface notices were
  created on dev in the last 30 days. With an opening and a clear each, a full
  30 days of TTC notices is about 1.8 MB, and TTC `all` about 2.3 MB
  uncompressed (rail 0.56 MB). Merged variants and twins make the real count
  somewhat lower. That is near the 2 MB line, not much over it, so `all` stays
  one response (Decisions → API). GO/UP: about 260
  notice occurrences a month (434 GO GTFS-RT, 389 service and 56 information
  records first seen in 30 days, at the share that become notices today), so
  `all` is about 0.9 MB.
- **Fold on dev:** the first version folded every notice from the same
  Metrolinx notice. It hid the two timetable notices above. After the
  amendment (Decisions → API), nothing folds on dev now: the one listed
  advisory (`534503`) has no recorded notice.

N4 handoff (for N5): call `getAlertHistory(period, network, mode)` and always
send the mode: without one the API answers `alerts`. Notice
cards read `kind === "notice"`. Group the type filter on the `notice` prefix of
`eventType`. Show "Listed before history began" from `beforeHistory`, and the
history start from `noticeHistoryStartedAt`. Checks: `AlertHistoryServiceTest`
(17), `AlertHistoryControllerTest` (3: mode in the cache key, default and
unknown mode), `AlertHistoryIntegrationTest` (4, PostGIS: a no-mode response
equals 1.5.0's JSON on the same dataset, with surface and GO/UP train notices
present, while `rail` adds the train notice; advisory lifecycle;
notice modes, period and limit; fold), `RegionalNoticeHistory*Test`. The
contract fixtures (`src/test/resources/alert-history/rail-contract-*.json`)
were written by HEAD `24beaa5c`'s service on that dataset. The advisory test
fails on the old query, and the fold tests fail with the fold off. Full backend
suite (working tree, including the unrelated commute changes): 1,795 tests, 0
failures, 3 skipped (pre-existing opt-in skips).

### N5 results (2026-11-30)

Rechecked at HEAD `5434bc73` (N4 committed; clean tree). The N4 results,
handoff and amended Decisions held: a request without a mode gets `alerts`, so
`getAlertHistory(period, network, mode)` always sends one (default `rail`). The
dev backend still runs pre-N4 code and ignores `mode`, so browser checks stubbed
`/api/alert-history` per mode with dev's real rail incidents plus notice
incidents in N4's shape. Decisions taken here, within the plan's delegation:

- **Preference:** `src/app/alert-history-mode.ts` owns the key, the per-network
  read and save (each in try/catch; unknown, malformed or non-object values
  read as unset) and the precedence (`initialAlertHistoryMode`). The panel is
  client-only (`ssr: false`), so it reads the saved mode on first render with
  no flash. `AlertHistoryPanel` owns the mode; switching network while open
  shows that network's saved mode. A tap opens `destination.mode` (rail when
  unset) without saving; choosing a mode always saves.
- **Selector:** All | trains | surface on the glider control, 32px fixed
  columns (stable across selection), `TrainFront` and `Bus` icons with the full
  names as accessible names. Names show from a 720px panel (container query),
  which today means phone sheets of 720–767px; the 552–560px desktop panel and
  phones below 720px show icons. Reduced motion and `.motion-paused` stop the
  glider; high contrast inverts the pressed segment; focus ring is explicit.
- **Title never truncates:** at 360px the header was 73px short. On phones the
  title uses the existing compact size (`mobile-sheets.css`), and below a 408px
  panel the decorative History icon hides and header gaps tighten. Measured
  untruncated at 360, 390, 412 and 767px, 1440px and 1680×905@1.333. The phone
  rule sizing every header button 44×44 now skips segmented-control options
  (`:where(:not(.account-network-filter button))`, specificity unchanged).
- **Notices in GO/UP `rail`:** GO/UP `rail` lists train notices, so its summary
  reads "GO/UP Rail alerts and notices", the notice-history start note shows
  there too (the plan named surface and `all`), and the Type menu heads Alerts
  and Notices whenever both kinds are offered, not only in `all`.
- **Line / Route filter:** Line (Corr on GO/UP), Route, or Line / Route (Corr /
  Route) by mode; in `all` the trigger's all-option reads "All", since the
  longer prefix leaves room for little more. Notice routes are canonical
  (`canonicalNoticeRoute`), one option each with the Service Notices badge; a
  GO/UP train notice's line code joins its corridor's option, so a corridor
  filter shows both its alerts and its train notices. Notices naming no route
  are No Route Specified. Selections the new mode doesn't offer reset to All
  after it loads (`availableAlertHistorySelection`); period, status and search
  carry over.
- **Shared helpers:** `noticeRouteLabel` and `regionalNoticeLine`
  (`notice-filters.ts`) and `NoticeRouteIdentity` (`SurfaceNoticeMapStrip.tsx`)
  replace the Service Notices panel's private copies; the panel uses them.
- **Notice cards:** route badges (24px, three then +N) in the line slot; a
  stops summary ("A, B and 3 more") in the location slot, since a notice's
  location line just joins its stops (checked on dev's panel data); category
  as the type badge (`notice-<category>` reads Detour, No Service…); Timing
  when the source gives it; First Seen "Listed before history began" and no
  duration. The status pill reads Posted (Listed before history), Updated or
  No Longer Listed; lifecycle labels come from the API. Search adds route
  codes and names, stop numbers and names, category and route type. Notice
  cards have no View button until N6 (`mapAction` is null for notices).
- **Copy:** summaries and empty states name the mode ("Showing 3 of 3 matching
  Streetcar & Bus notices", "No GO Bus notices in the last 7 days."). The start
  note shows only for backend responses, never the offline fallback, which
  stays empty as before.

Checks: `test:fast` 2,657 tests, 0 failures; `typecheck` clean; `lint` 0
errors (15 warnings, all in untouched files). New or extended:
`alert-history-mode.test.mjs` (precedence, per network, storage throwing,
unknown and malformed values, a tap not saving, copy, start note),
`alert-history-filters.test.mjs` (mode type options and grouping, resets,
route options, corridor join with GT → KI, route filtering, search),
`alert-history-details.test.mjs` (status labels, routes, stops summary,
place, facts), `alert-history-data.test.mjs` (mode always sent, fallback). A
headless matrix on the dev server (360, 767, 1440, 1680×905@1.333; both
networks; both themes; each mode) found no title truncation, stable segment
widths and no page overflow, and saved `{ "ttc": … }` / `{ "regional": … }`
independently. Keyboard Enter switched and saved; high contrast checked at
1440. Not checked: the real N4 API end to end (dev backend not restarted).

N5 handoff (for N6): `AlertHistoryFocus.mode` is where a notice tap names its
mode; the panel opens it without saving. `savedHistoryView` stores the mode,
and `restoredAlertHistoryMode(network)` feeds the panel's precedence on Back.
Notice cards pass `mapAction={null}` in `AlertHistoryTimeline` (comment
"Notices get their View in N6"); `resolveAlertHistoryMapTarget` returns null for
notices today. `HistoryIncident` takes a `regional` prop for route identity.

### N6 results (2026-11-30)

Rechecked at HEAD `3ec8b835` (N5 committed; clean tree). The N5 handoff held:
`AlertHistoryFocus.mode` was set by nothing yet (taps fell back to `rail` in
`AlertHistoryPanel`), `restoredAlertHistoryMode` fed Back, and notice cards
passed `mapAction={null}`. One gap: Back from the phone's map drilldown
(`restoreMapDrilldownOrigin`) never set `navDirection` to `back`, so Alert
History would reopen at the top after a phone View. It now takes `{ back: true }`
for this path only; other callers are unchanged. Decisions taken here, within the
plan's delegation:

- **Targets** (`alert-history-map-target.ts`): `AlertHistoryMapTarget` adds
  `live-notice`, `past-notice` and `none` (a disabled button with its copy).
  `alertHistoryNoticeMapTarget` offers a notice as listed when its history status
  is `active` (listed at the last recorded poll). `alertHistoryNoticeDetail` rebuilds the panel's notice shape from
  the recorded routes and stops, so `surfaceNoticeMapTarget` (plan 15) resolves it.
- **Live notices** open their Service Notices card (`initialNoticeId`, narrowed to
  the first route, as search does; shared as `openSurfaceNoticeAt`). This includes
  GO/UP train notices, whose card is useful even though it has no map location.
  Its Back returns to Alert History restored.
- **Listed is checked when pressed** (`listedNoticeViewTarget`): history can be
  minutes old, or hours if the list sits open. View on a listed notice first
  fetches Service Notices. If the notice is there, its card opens as listed now.
  If a fresh list lacks it, it shows as a past notice. The card still offers it
  as listed (Back from the map leaves its button reading View) until history
  next loads. History is trusted when the list isn't fresh or didn't load, or the
  ended notice has nothing to frame (GO/UP train notices); then Service Notices
  opens on its route. A later press, a view change or a network switch while
  checking cancels it.
- **Past notices** frame their stops or routes through plan 15's notice View
  (`showSurfaceNoticeOnMap`), switching a System Map to the Map View and back.
  Two differences from the list's View: one stop is framed, not opened, since a
  stop panel shows today's departures and impacts, not the past notice; and the
  phone strip is replaced by the cleared-alert banner, captioned "Viewing Past
  Notice" (`PastNoticeChip`, two lines at most), with "Back to Alert History", on
  phone and desktop alike. Past GO/UP train notices get No Map Location; undrawn
  or unscheduled routes get Not on Map with the reason, as in Service Notices. The
  disabled button takes its words' width.
- **Stop index:** the timeline loads it (`useSurfaceSearchIndex`) only when a shown
  card is a past surface notice, and passes it to `resolveMapTarget`; the button
  waits disabled until it loads.
- **Switching Views:** View on another card ends a shown past notice first; showing
  a second notice keeps the System Map the first one left (this also fixes the same
  case in the Service Notices list, where Back after View on two notices used to
  leave the rider on the Map View).
- **Taps:** `NotificationDestination` `alert-history` carries `mode: "rail"` (taps
  are only for rail alerts) and the shell passes it into `AlertHistoryFocus`.
- **Stub:** `/api/alert-history` answers by mode and network: no mode or `rail`
  returns the two rail incidents as before (GO/UP `rail` adds a past train
  notice); `surface` returns TTC notices (one listed, one past naming two Keele St
  poles, 55 older fillers so it lands on page two) or one past GO Bus notice;
  `all` returns both. TTC Service Notices for the live card are routed in the
  spec, so other specs see no new notices.

Checks: `test:fast` (exit 0), `typecheck` clean, `lint` 0 errors (15 warnings, as
at N5), `build` (test-harness build in an isolated copy). New or extended:
`alert-history-map-target.test.mjs` (live, past stops and routes, Not on Map,
index pending and failed, GO/UP train and GO Bus, partial stops, and the check
when pressed: still listed, gone from a fresh list, stale or failed list, nothing
to frame),
`notification-target.test.mjs` (tap mode), `alert-history-ui.test.mjs` (key
guard follows the new loop). `alert-history-modes.spec.ts`, added to `test:e2e`:
default mode; saving and restoring after reload per network; a tap overriding a
saved `surface` without saving; live notice View and Back with search kept; a
notice history lists but Service Notices no longer does, shown as past; past
notice View from a System Map with the chip, page two and the card's position
restored, and the System Map restored; browser Back leaving no entry; GO/UP No
Map Location; no page overflow and an untruncated title at 360 and 1440 px in
every mode. On desktop-chrome and mobile-chromium, in an isolated copy on port
4191: `alert-history-modes.spec.ts` and plan 15's `surface-notice-view.spec.ts`
39 passed, 1 skipped (phone only), after the check when pressed was added. The
fast checks above were rerun then in the same copy (HEAD plus N6 only), since
another session's My Stations edits in the shared tree fail test:fast there. `dashboard.spec.ts` (the pattern
also matches `offline-dashboard.spec.ts`): 182 passed, 56 skipped, 18 failed. Its
Alert History cases all pass. The same 18 fail on a build of HEAD `3ec8b835`
without N6, so N6 didn't cause them. On both projects they are: 7 `dashboard.spec`
cases (card edge colours at 2466 and 3733 ×2, the overlap map hint at 3782, the
search result border width at 4443, and saved commute clicks timing out at 5122
and 5226), plus 4 `offline-dashboard` cases on desktop-chrome. Inspected by screenshot: the chip at phone and
1440 px dark, the No Map Location button on a phone card. Not checked: high
contrast and light theme of the chip (it reuses the cleared-alert banner's
styles), a real device, the real N4 API end to end (dev backend still on pre-N4
code), a past GO Bus notice in the browser (unit only).

The scroll restore is asserted by the viewed card's offset in the list, not
`scrollTop`: off-screen cards render at a placeholder height
(`content-visibility`), so the restored list is shorter and its `scrollTop`
differs (by 1,616 px on mobile-chromium) while the cards sit where they were.

N6 handoff (for N7): measure with `all` on 30 days as planned; the stop index
now also loads in Alert History when a past surface notice is on the page, so
include one View in the measurement. Docs to update: the feature reference
(notice View, Past Notice chip), testing (the new spec in `test:e2e`).

### N7 results (2026-12-01)

Rechecked at HEAD `c5d004d9` (N6 is `2f27ebc8`, plan 19 on top; clean tree).
The N6 results and handoff held. N1–N6 are not on `main`, so production has
none of this yet.

**Dev, now.** The dev backend runs N4+ code (it answers `mode` and
`noticeHistoryStartedAt`: TTC 2026-11-30 21:04:59 UTC, GO/UP 21:05:04). Dev
notice history is about 9 hours old, with a gap while the dev backend was down
(22:xx–06:xx UTC). The GO GTFS-RT churn N4 found stopped once the backend ran
`329f952c`: one last `updated` per GO Bus notice (20 at 06:xx, the end time
dropping out of the fingerprint), then none. Rows: TTC 23 opened, 12 updated,
8 cleared; GO/UP 64 opened, 1,283 updated (all but 20 from the pre-fix churn,
removed by retention 31 days after their notices end), 8 cleared.
`notice_history_events` 1.4 MB, `notice_history_open` 104 kB. Responses, 30
days, uncompressed (gzip level 6):

| Network | Mode | Incidents (notices) | Events | Size |
| --- | --- | --- | --- | --- |
| TTC | rail | 286 (0) | 643 | 540 KB (42 KB) |
| TTC | surface | 23 (23) | 43 | 47 KB (5 KB) |
| TTC | all | 309 (23) | 686 | 587 KB (47 KB) |
| GO/UP | rail | 177 (36) | 322 | 337 KB (29 KB) |
| GO/UP | surface | 28 (28) | 1,316 | 946 KB (34 KB) |
| GO/UP | all | 205 (64) | 1,638 | 1.28 MB (64 KB) |

**Projected 30 days.** Dev can't show a month of notices yet, so the browser
measurement used built payloads at N4's projection: dev's real rail incidents,
plus dev's real notices cloned into 806 TTC and 260 GO/UP occurrences spread
over 30 days, each opened and 95% cleared. TTC `all` came to 1,092 incidents,
2.31 MB (N4 projected about 2.3 MB). TTC `surface` 1.77 MB, TTC `rail` 541 KB,
GO/UP `all` 845 KB, `rail` 613 KB, `surface` 232 KB. Clones compress better
than real text, so the 165 KB gzip of TTC `all` is low; at dev's real ratio
(12×) expect about 190 KB on the wire.

**Method.** The production test build in an isolated copy (port 4191),
`mobile-chromium` (Pixel 5, 393×851), CDP `Emulation.setCPUThrottlingRate` 4,
service workers blocked, `/api/alert-history` routed to the payloads. Each step
was traced (`devtools.timeline`); "longest task" is the longest main-thread
`RunTask`, "slowest event" the longest Event Timing entry (16 ms threshold).
Opening = Alert History open on Today, then the 30 days chip (fetch, parse,
filter, render). An empty-payload control isolates the panel's own cost. The
smoke harness's `MockDate` (`installDismissedTransientUi`) was left out: it
didn't change totals, but CPU profiles credited the app's date parsing to it.

| Step (4× CPU, phone) | Longest task | Tasks > 50 ms (total) | Slowest event |
| --- | --- | --- | --- |
| TTC open 30d, `rail` (1.5.0's volume) | 588 ms | 4 (811 ms) | 56 ms |
| TTC open 30d, `surface` | 505 ms | 4 (915 ms) | 88 ms |
| TTC open 30d, `all` | 459 ms | 4 (1,045 ms) | 72 ms |
| GO/UP open 30d, `rail` / `surface` / `all` | 526 / 628 / 534 ms | 10 (1.15–1.32 s) | 88–104 ms |
| Empty control, any mode | 25–46 ms | 0 | 48–64 ms |
| Switch mode (TTC, GO/UP) | 272–573 ms | 4–15 (0.77–1.49 s) | 72–88 ms |
| Type "detour", TTC `rail` | 536 ms | 7 (876 ms) | 88 ms |
| Type "detour", TTC `surface` | 543 ms | 16 (3.13 s) | 352 ms |
| Type "detour", TTC `all` | 575 ms | 16 (4.23 s) | **592 ms** |
| Type "station", GO/UP `rail` / `surface` / `all` | 478 / 639 / 513 ms | 12–24 (1.28–2.93 s) | 80 / 432 / 192 ms |
| View on a past TTC surface notice (System Map to Map View) | 543 ms | 10 (1.50 s) | 552 ms |

(Typing rows ran with the CPU profiler on, which adds a little; an earlier run
without it gave TTC `all` 488–592 ms for the slowest event.)

Readings:

- **Opening and switching don't grow with the payload.** The longest task is
  rendering the first page of 50 cards (about 200 ms each of style and layout
  inside it), the same at 541 KB (`rail`, as 1.5.0) and 2.3 MB (`all`). `all`
  adds about 230 ms of long-task time over `rail` on TTC. The click's own event
  stays under 105 ms because the render waits for the fetch.
- **Search is the cost, and it is client-side filtering, not the payload.** A
  CPU profile of TTC `all` typing puts it in `filterAndSortAlertHistory`
  (`src/components/alert-history-filters.ts`): every pass re-parses each event's
  ISO time to find the latest (`selectLatestEvent`, `eventTimestamp`), the
  period's `since` and `until` once per event (`eventFallsWithinWindow`), and
  both items' times in the sort comparator (`getEventTimestamp`). `AlertHistoryTimeline` runs that pass, with its sort, for the list,
  the three status counts, the two trigger counts, and twice for every Line /
  Route and Type option (`countHistoryOption`; the menus' children are built
  on every render, open or not). On the projected TTC `all` that is about 95
  full passes over 1,092 incidents per deferred keystroke. The option count
  grows with routes, and the clones name only 31 TTC routes, so a real month
  (more distinct routes) will be slower than measured. `rail` stays at
  88 ms because it has 6 lines and 286 incidents.
- **View** on a past notice: the 520 ms React commit is the System Map
  switching to the Map View (plan 15's path). Not compared with Service
  Notices' own View.

**Decision: `all` stays one unpaginated response.** Pagination wouldn't fix
search: search, counts and filters run over the whole period in the browser,
so a paginated `all` would need server-side search and counts. Opening `all`
costs what opening `rail` costs today. **Follow-up, done 2026-12-01 (`262e1211`):**
`countAlertHistoryOptions` computes every status, Line / Route and Type count
in one pass (memoized in the timeline); each incident's event times are parsed
once per response (a `WeakMap`), the window bounds once per pass, and the sort
reads the cached times. `filterAndSortAlertHistory` keeps its results; a fast
test checks every count against the list each option would show. Same harness
and payloads, after:

| Step (4× CPU, phone) | Tasks > 50 ms, before → after | Slowest event, before → after |
| --- | --- | --- |
| Type "detour", TTC `all` | 3.43–4.23 s → 333 ms | 488–592 → 304 ms |
| Type "detour", TTC `surface` | 2.12–3.13 s → 362 ms | 320–352 → 48 ms |
| Type "detour", TTC `rail` | 876 ms → 0 | 88 → 48 ms |
| Type "station", GO/UP `all` / `surface` | 2.93 / 1.66 s → 659 / 565 ms | 192 / 432 → 224 / 272 ms |
| Open 30d, TTC `all` | 1,045 → 606 ms | 72 → 72 ms |
| Switch TTC `surface` → `all` | 1,251 → 543 ms | 72 → 80 ms |

("Before" typing ranges span the profiled run and an unprofiled `MockDate`
run.) What remains while typing is rendering the cards a new query lists.

**Production** (read-only; deployed 2026-12-01 as 1.6.0, `4c58f4cc`, Deploy
Production run 46600050357). V101 applied at 07:40:13 UTC.
`noticeHistoryStartedAt`: TTC 07:40:23.70 UTC, GO/UP 07:40:27.76 UTC. First
polls opened 15 TTC and 56 GO/UP notices as before history (TTC 16 by 07:41).
Twelve minutes in, no `updated` or `cleared` rows on either network, so N4's GO
GTFS-RT churn is absent. Sizes: `notice_history_events` 144 kB,
`notice_history_open` 80 kB, `notice_history_networks` 24 kB,
`surface_service_notices` 16 MB before cleanup. First cleanup (07:50:24):
`alertSourceRecords=1789 surfaceNotices=3343 noticeHistoryEvents=0` (nothing
old enough yet). `linewatch_notice_history_recorder_failures_total` 0.
**Still to check after a few days:** events per day for each network, and the
`surface_service_notices` size after its first cleanup.

**Docs:** feature reference (Alert History modes and remembered choice, notice
cards, View for listed and past notices, the Viewing Past Notice banner, taps
opening the train mode, a backend note on recording and retention), README
(Alert History claims and the No Longer Listed boundary), operations guide
(daily cleanup and its retention variables, including
`LINEWATCH_MAINTENANCE_NOTICE_HISTORY_RETENTION`, default and minimum `P31D`),
testing (`alert-history-modes.spec.ts` in `test:e2e`).

**Release 1.6.0** (owner's choice, 2026-12-01), "Streetcar, bus and GO Bus
notices in Alert History". It also covers what else ships with this branch:
plan 19's My Stations boards and `1995dc40`'s My Commutes direction status.
1.5.0's note stops announcing on launch.

## Decisions

Owner, 2026-11-30: the first-visit default is the train mode, remembered once
the rider changes it. The owner delegated the rest to this plan.

### Modes

| Mode | TTC (label) | GO/UP (label) |
| --- | --- | --- |
| `rail` (default) | Subway & LRT alerts, as today | GO/UP rail alerts, plus GO/UP service notices for trains ("GO/UP Rail") |
| `surface` | Streetcar and bus notices ("Streetcar & Bus") | GO Bus notices ("GO Bus") |
| `all` | Both, merged by latest event ("All") | Both, merged ("All") |

- **History records what the Service Notices list showed.** The recorder
  diffs the same display list the panel builds (after merging, narrowing and
  de-duplication). History therefore agrees with the panel, and history IDs
  equal panel notice IDs, which N6's View needs.
- **Notices stay notices.** Their lifecycle reads Notice Posted, Notice
  Updated and No Longer Listed, never "Service restored". They don't drive
  status, overlays, commute matching, reliability or push, as the
  invariants already require. They live in their own tables, so rail-only
  readers (reliability derivation, push catch-up, `findLatestClearedSnapshotTime`)
  can't pick them up.
- **Included:** live and planned TTC surface notices (`service-alert` and
  `service-advisory`), all GO/UP Service Notices (GO Bus, rail timetable and
  unverified-scope notices, and ordinary notices).
- **Not included:** elevator and escalator outages (a category, not a mode,
  with their own panel, and no reliable restoration signal on GO/UP),
  GO trip changes (their own history and coverage), station-page notices
  (station-detail only), and site-wide announcements. Add any of them later
  as a separate decision.

### Recording and clearing

- **Clears need confirmation and a complete source.** A recorded notice clears
  only after two consecutive successful polls in which its source was complete
  and the notice was absent. The clear is dated to the first of those polls.
  An incomplete source (Metrolinx `completeSources` false; TTC GTFS-RT
  supplement failed) never counts as a miss. A failed or stale run records
  nothing. Because the recorder diffs state, a missed run only delays events.
  It never loses them.
- **Start clean, no backfill.** Old `surface_service_notices` rows can't
  separate reopened incidents (TTC reuses source IDs) and have no update
  history. Notices already listed when recording starts are recorded as
  "Listed before history began" with no opening time or duration. The API
  reports when each network's notice history started, and the UI says so until
  30 days have passed.
- **Recorder failures never fail ingestion.** The recorder runs inside the
  ingestion transaction under its own savepoint, after the notices are
  applied. A failure is logged and counted, and the dashboard stays fresh.

### Retention

- **Notice history: whole occurrences older than 31 days.** The daily cleanup
  deletes an occurrence once it has ended and its last event is more than 31
  days old (`LINEWATCH_MAINTENANCE_NOTICE_HISTORY_RETENTION`, code default and
  minimum `P31D`, one day of margin over the 30-day period for the daily
  cadence). Open occurrences are never deleted, so a detour that opened 45
  days ago and ended yesterday keeps its opening and duration.
- **Rail history: unchanged.** Reliability Analytics needs it.
- **`surface_service_notices`:** inactive rows older than the existing
  alert-source-record retention (`P90D`) are deleted with their route and stop
  rows.

### API

- `GET /api/alert-history` gains `mode=rail|surface|all`. Missing or unknown
  values mean `rail`, so installed clients see what they see today (minus the
  advisory fix). The cache key includes the mode. Amended at N4 (owner
  delegated): missing or unknown values get `alerts`, rail alerts only, exactly
  today's response. GO/UP `rail` lists train notices, and a client that sends no
  mode would show them as alerts (a "Cleared Alert" View). N5 always sends a
  mode.
- Incidents gain `mode`, `kind` (`alert` or `notice`) and, for notices, route
  IDs, stops (ID and name), route type, category, timing (live or planned),
  source URL and `beforeHistory`. Existing fields keep their meaning; additions
  only.
- ~~GO/UP `advisory` rows leave the rail query.~~ Amended at N3: most GO/UP
  advisories have no panel notice (see N3 results), so they stay in the rail
  query, with their lifecycle fixed. The fold below removes those that also have
  a notice.
- In any response that includes both kinds, a GO/UP notice occurrence from the
  same Metrolinx source record as a rail incident it overlaps (or that opened
  within 10 minutes of the notice's last event) is folded away. This covers a
  model reading that arrives late and turns a notice into a rail alert.
  Amended at N4: "same record" is the same Metrolinx notice number (JSON
  `M0000534503` and GTFS-RT `534503` are one notice). The record's own notice
  folds into any such rail incident. A timetable or unverified-scope clause
  notice folds only into an advisory: beside a closure or delay the panel lists
  it as separate news, and dev had two ("Timetable adjustment — Dec. 5-6" beside
  the Lakeshore West planned closure).
- GO/UP `rail` includes GO/UP rail-mode notices, per the modes table (N4 bullet
  "`rail` reads today's queries" was shorthand). TTC `rail` lists the same as
  `alerts`, since every TTC notice is `surface`.
- `all` stays one response, unpaginated (N4, owner delegated). The projected
  2.3 MB for 30 days of TTC is about 13 times smaller compressed (Caddy
  `encode gzip zstd`; dev's 562 KB rail response is 44 KB gzipped). It loads
  only when a rider picks All. N7's production-build measurement of parse and
  render cost decides whether that changes.
- Period semantics stay as they are for both kinds.

### Selector, preference and View

- **Placement:** the `PanelHeader` `actions` slot, as in the owner's sketch:
  a three-option segmented control on the existing glider pattern. "All" is
  text. The two mode options use a train and a bus icon with their full names
  (above) as accessible names. They show the names as text when the panel has
  room, and icons only on narrow panels. The panel title must not truncate, and
  segments keep stable widths across selection. The current mode's full name
  always appears as text in the list summary or empty state, since icons
  alone don't explain themselves on touch screens.
- **Preference:** per network and per device, localStorage key
  `linewatch-alert-history-mode-v1` holding `{ "ttc": mode, "regional": mode }`,
  every read and write in try/catch, `rail` when unset or unreadable.
  Precedence: a notification-tap destination (opens the mode holding its
  record, without saving it), then the restored view when navigating back, then
  the saved preference, then `rail`. Choosing a mode saves it.
- **View:** a notice still listed opens its live card in Service Notices
  (`initialNoticeId`). Back returns to Alert History as it left it, like rail
  live cards. A notice no longer listed frames its recorded stops or routes on
  the Map View through `surfaceNoticeMapTarget`, never in service colours, with
  a "Past Notice" chip instead of "Cleared Alert". GO/UP rail notices get
  No Map Location, as in the Service Notices panel.

## Phases

### N1 — Keep notices through a GTFS-RT supplement outage; amend invariants

Backend and docs.

- Make the TTC feed say whether the GTFS-RT supplement was complete:
  - incomplete when the supplement is enabled and any configured URL failed;
  - complete when every URL was read, or when the supplement is disabled
    (its notices should then end).
- When it is incomplete, `TtcAlertFeedApplicationService` keeps every
  `gtfsrt-` notice as last-good (treat as seen, like `keepLastGood`).
- When it is incomplete, a live record whose GTFS-RT twin is being kept is not
  upserted as a separate notice. The display list during the outage must match
  the one before it.
- Docs:
  - Domain invariants, the surface notices line: Alert History records surface
    and service notices as notices. A notice no longer listed is not service
    restored. Their history never drives status, overlays, commute matching,
    reliability or push.
  - Source gates: a dated entry. No new upstream calls. Normalized notice text
    (never raw payloads) is kept for 31 days and served in Alert History under
    the same sources and terms already recorded (OGL–Toronto for TTC, the
    registered Metrolinx agreement, which already covers rail history text).

Acceptance:

- `TtcAlertFeedApplicationServiceTest` (or the owning test): with the
  supplement failing, a poll leaves GTFS-RT notices active and lists no
  duplicate of a merged live record. With it disabled, GTFS-RT notices end.
  With it back, nothing reopens.
- The client test proves a failed URL marks the supplement incomplete rather
  than empty.
- Targeted tests, then `mvn -f backend/pom.xml test` once.

### N2 — Notice history store, TTC recorder, retention

Backend. Next free Flyway version (V101 at `fc49b7a9`; re-check).

Schema (names express ownership, not a required spelling):

- `notice_history_events`, append-only:
  - identity and state: `network` (`ttc` or `regional`), `notice_key` (the
    panel's notice ID), `occurrence_id` (the opening row's ID), `state`
    (`opened`, `updated`, `cleared`), `happened_at`;
  - source: `source_system` (`ttc-live-alerts`, `ttc-gtfs-rt`, or the
    Metrolinx source system), `source_id`;
  - display fields: `mode` (`rail` or `surface`), `route_type`, `category`,
    `timing`, `title`, `description`, `effect`, `cause`, `direction`,
    `route_ids` jsonb, `stops` jsonb (`[{stopId, stopName}]`), active-period
    start and end, `source_updated_at`, `url`;
  - `fingerprint`, and `before_history` boolean.
  - Indexes on (`network`, `happened_at` desc, `id` desc) and on
    `occurrence_id`.
- `notice_history_open`: one row per open occurrence (`network`,
  `notice_key`, `occurrence_id`, `fingerprint`, `source_system`,
  `first_missed_at`, `missed_polls`). It keeps the recorder off "latest row per
  key" queries.
- `notice_history_networks`: `network`, `recording_started_at`.

Recorder (`NoticeHistoryRecorder`, network-agnostic). Input: the network, the
current display notices (key, source system, display fields), the set of
complete source systems, and `now`.

- **Not open:** append `opened` and add an open row. On a network's first run
  (no `notice_history_networks` row), set `before_history` on every opening and
  record `recording_started_at`.
- **Open, fingerprint changed:** append `updated`. Also reset the miss count.
- **Open, unchanged:** reset the miss count if it is set.
- **Open, absent, source complete:** count a miss (`first_missed_at` on the
  first). On the second, append `cleared` dated `first_missed_at`, copying the
  last event's display fields, and delete the open row.
- **Open, absent, source incomplete:** change nothing.
- **Fingerprint:** SHA-256 over the normalized display fields. Never include
  fetch times or anything derived from `now`.

TTC wiring:

- Extract the panel's display pipeline from `SurfaceServiceNoticeService`
  (active rows, stop-name enrichment, `synthesizeDisplayNotices`, precise route
  IDs, `toNoticeDetail`) into a method both the panel and the recorder call,
  without the freshness gate. The recorder runs only after a successful apply,
  which is its freshness evidence.
- Call it at the end of `TtcAlertFeedApplicationService.apply` in a savepoint.
- Source system comes from the ID prefix. Live Alerts are complete whenever
  the run applies. GTFS-RT completeness comes from N1.
- Mode is `surface` for every TTC notice.
- Check which ID survives a variant merge in `mergeStopIdAndNameVariants`. A
  variant appearing or disappearing must not change the key, or history records
  a false clear and reopening. If the surviving ID can flip, key on a stable
  member and test it.

Retention, in `MaintenanceCleanupService` and its store:

- Delete events of occurrences that are not open and whose last event is older
  than the notice-history retention (minimum `P31D`).
- Delete inactive `surface_service_notices` rows older than the
  alert-source-record retention. Confirm first that nothing reads inactive rows
  (`rg surface_service_notices`). Re-insertion on a reused source ID is a fresh
  insert.
- Add both counts to the cleanup log line and `CleanupResult`.

Observability: a recorder failure counter and a log line with the network and
cause, following [observability](../observability.md).

Acceptance (integration tests on the PostGIS test database):

- Recorder:
  - open, update and confirmed clear;
  - a single miss followed by a return records nothing;
  - an incomplete source never clears;
  - the clear is dated to the first miss;
  - a reused key after a clear opens a new occurrence;
  - the first run marks `before_history`;
  - an unchanged poll writes nothing;
  - a recorder exception leaves the ingestion committed.
- Retention: an occurrence ended 40 days ago that opened 45 days ago goes. An
  occurrence opened 60 days ago that ended 10 days ago stays whole. An open one
  stays.
- The panel response is unchanged by the extraction (existing
  `SurfaceServiceNoticeServiceTest` passes).
- On dev, after a few polls: rows appear, an unchanged poll adds none, and the
  table size is reported.

### N3 — GO/UP notice recording

Backend.

- Extract from `RegionalSurfaceServiceNoticeService` a method returning
  every display notice with its source system, without the freshness gate.
  Also decide (and test) what happens to records from an incomplete source
  that pass the dashboard age (`maxDashboardAge`): they drop out of the
  display list, and the recorder must not read that as a miss.
- Call the recorder after `RegionalFeedApplicationService.apply` applies the
  feed, in the same transaction under a savepoint. Complete sources come from
  `feed.completeSources()`.
- Mode: `surface` for route type "GO Bus", `rail` for every other notice
  (amended at N3: also `surface` when every route ID is a GO bus route number).
- The key of an ordinary notice derives from its source record, so it stays
  stable across classification changes. Test that a later model reading
  changes the record's timetable or unverified clauses without clearing the
  ordinary notice, unless the panel would really drop it.
- Check on dev that every current GO/UP `advisory` alert's source record
  yields a notice in the panel list. N4 drops advisories from the rail query
  on that basis. If any doesn't, record why and keep that case in the rail
  query.

Acceptance: recorder cases specific to GO/UP (incomplete source; dashboard-age
drop-out; cross-posted notices recorded once; a notice that becomes a rail
alert ends as No Longer Listed). Full backend suite once.

### N4 — History API

Backend.

- `AlertHistoryController`: `mode` parameter, normalized like `period`, in the
  cache key.
- `AlertHistoryService`:
  - `rail` reads today's queries. GO/UP `advisory` rows stay (amended at N3),
    read as advisories: no "Service restored", and a real first-seen time.
  - `surface` reads notice occurrences.
  - `all` merges both by latest event, then applies the limit.
- Notice incidents use the decisions above:
  - lifecycle labels Notice Posted, Notice Updated, No Longer Listed. Check how
    the frontend displays the existing labels and keep new ones in Title Case;
  - duration only when both ends are known and `beforeHistory` is false;
  - `eventType` values that can't collide with rail kinds in the type filter.
- Response gains `mode` and `noticeHistoryStartedAt` (null before recording).
- GO/UP fold rule from the decisions, with source system and source ID
  carried on rail rows (from `regional_alerts`) and notice rows.
- Measure on dev: 30-day `all` for each network (size, incidents, time).
  Report the figures in this plan. If `all` is much over 2 MB uncompressed at dev
  volumes, raise it before N5 rather than paginating speculatively.

Acceptance: controller and service tests for each mode, default and unknown
mode, cache key, fold, advisory lifecycle, `beforeHistory` and duration
rules, and `all` ordering and limit. JSON of a `rail` response for an
unchanged dataset matches today's apart from the advisory lifecycle fix (a
contract test).

### N5 — Selector, preference, filters and notice cards

Frontend: `AlertHistoryPanel`, `AlertHistoryTimeline`, `alert-history-data.ts`,
`alert-history-filters.ts`, `src/styles/panels/alert-history.css`, and a small
pure module for the preference and its precedence (for example
`src/app/alert-history-mode.ts`).

- **Selector:**
  - In the header `actions`, per the decisions.
  - Keyboard operable, with `aria-pressed`, visible focus and high contrast.
  - The glider honours reduced motion.
  - Checked at 360 and 767 px, 1440 px, the laptop viewport (1680×905 at
    1.333), both networks, both themes.
- **Data:**
  - `getAlertHistory(period, network, mode)`. The request key includes the
    mode. Switching mode refetches.
  - The saved history view (`savedHistoryView`) stores the mode.
  - A fallback response stays empty and labelled as today.
- **Filters:**
  - Switching mode keeps period, status and search.
  - It resets the line or type filter when the selection doesn't exist in the
    new mode.
  - Status counts follow the mode.
  - The Line filter becomes Line, Route or Line / Route by mode. Routes use the
    Service Notices panel's badges and canonical route IDs; extract a shared
    helper rather than copying.
  - Type options are grouped into alerts and notices in `all`.
- **Notice cards:**
  - Route badges, a stops summary, category and timing.
  - The notice lifecycle labels.
  - "Listed before history began" with no duration.
  - Search covers route IDs and stop names.
- **Copy:**
  - Empty states name the mode ("No Streetcar & Bus notices today").
  - While a selected period starts before `noticeHistoryStartedAt`, surface and
    `all` say when notice history starts.

Acceptance: unit tests for the preference (precedence, per network, storage
throwing, unknown stored values), mode-aware filter options and resets, and
notice-card formatting. `test:fast`, `typecheck` and `lint`.

### N6 — View, notification taps and browser coverage

Frontend.

- **View:**
  - Extend `AlertHistoryMapTarget` with a live notice (open Service Notices at
    `initialNoticeId`) and a past notice (`surfaceNoticeMapTarget` from the
    recorded routes and stops, chip "Past Notice").
  - Back from either returns to Alert History with filters, page and scroll
    restored.
  - From a System Map, View switches to the Map View and Back restores it (plan
    15 behaviour).
  - GO/UP rail notices show No Map Location.
- **Notification taps** (`notification-target.ts`, `AlertHistoryFocus`): a
  tap opens the mode holding its record even when `surface` is saved, without
  changing the saved preference.
- **Smoke:**
  - `tests/smoke/api-stub.mjs` serves each mode.
  - A new `alert-history-modes.spec.ts`, added to `test:e2e` so CI runs it,
    covers:
    - the default mode;
    - saving and restoring after reload, independently per network;
    - a tap overriding a saved `surface`;
    - live and past notice View and Back;
    - no page overflow at 360 and 1440 px.
  - The existing Alert History cases in `dashboard.spec.ts` still pass.

Acceptance: `test:fast`, typecheck, lint, `build`, the new spec and
`dashboard.spec.ts` on `desktop-chrome` and `mobile-chromium`, run in an
isolated copy on another port, per [testing](../testing.md).

### N7 — Close

- **Measure on the production build** (CDP, Pixel-class viewport, 4× CPU):
  opening Alert History in each mode for 30 days, switching mode, typing in
  search. Report the payload, longest task and slowest event.
- **Production, read-only, after the owner deploys:** events per day for each
  network, table sizes, one cleanup run's deletions, recorder failure count,
  and `noticeHistoryStartedAt`.
- **Docs:**
  - the feature reference (Alert History entry);
  - README claims for Alert History;
  - the operations guide (the retention variable);
  - testing (the new spec);
  - this plan's status and findings.
- **Release:** a release note through the usual release process. The owner
  picks the version (1.5.0 is the latest; 1.2.x is never reused).

## Verification for this plan

- **Backend:** targeted `mvn -f backend/pom.xml -Dtest=ClassName test` while
  editing. Integration tests need the local PostGIS test database on 5434. Run
  `mvn -f backend/pom.xml test` once per phase when stable.
- **Frontend:** `test:fast`, `typecheck` and `lint` per phase, plus `build`
  and the browser specs in N6.
- **Production:** read-only queries and public endpoints only. Every deploy or
  environment change needs the owner's go-ahead.

## Risks

- **Clears after a long outage are late.** When a feed comes back after hours
  down, notices that ended meanwhile clear at the first polls after recovery.
  The time says when LineWatchTO noticed, not when the notice ended. Rail
  history has the same property.
- **Notice IDs can churn.** If TTC or Metrolinx re-issue a notice under a new
  ID, history shows one ending and another starting. N2 and N3 keep keys
  stable where the panel's own IDs allow, and no further.
- **`all` grows with surface volume.** N4 measures before the UI depends on
  it; per-mode requests keep the default `rail` view as light as today.
- **The rail queries scan whole tables.** They are unchanged here, and they
  grow with rail history. Bounding them is a separate change if N4's
  measurements show cost.
