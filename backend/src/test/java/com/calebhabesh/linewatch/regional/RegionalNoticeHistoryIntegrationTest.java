package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.ingestion.JdbcIngestionSavepoints;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryRecorder;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryStore;
import com.calebhabesh.linewatch.noticehistory.RegionalNoticeHistory;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/**
 * Plan 18 N3: each successful GO/UP apply records the notices the Service Notices panel lists,
 * through the real stores, panel pipeline and recorder.
 */
class RegionalNoticeHistoryIntegrationTest {
    private static final Instant START = Instant.parse("2026-09-18T14:00:00Z");
    private static final JsonMapper MAPPER = JsonMapper.builder().findAndAddModules().build();

    // Route 31 detour, in the GO GTFS-RT alerts only.
    private static final MetrolinxFetchedRecord BUS_DETOUR = new MetrolinxFetchedRecord(
        MetrolinxSourceSystem.GO_GTFS_ALERTS, "GO-BUS-31", """
            {"id":"GO-BUS-31","alert":{"cause":"CONSTRUCTION","effect":"DETOUR",
             "header_text":{"translation":[{"text":"Route 31 buses are detouring","language":"en"}]},
             "description_text":{"translation":[{"text":"Use temporary stops.","language":"en"}]},
             "informed_entity":[{"route_id":"06260926-31"}]}}
            """);
    // A GO information notice that names only a bus route.
    private static final MetrolinxFetchedRecord BUS_TERMINAL = new MetrolinxFetchedRecord(
        MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000535063", """
            {"Code":"M0000535063","PostedDateTime":"2026-09-18 09:00:00",
             "SubjectEnglish":"Highway 407 Bus Terminal - Water shut off",
             "BodyEnglish":"Washrooms are closed.","Category":"General Information",
             "Lines":[{"Code":"56"}],"Stops":[]}
            """);
    private static final MetrolinxFetchedRecord PLATFORM = new MetrolinxFetchedRecord(
        MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000508515", """
            {"Code":"M0000508515","PostedDateTime":"2026-09-18 09:00:00",
             "SubjectEnglish":"Platform construction underway","BodyEnglish":"Use the temporary platform.",
             "Category":"General Information","Lines":[{"Code":"MI"}],"Stops":[{"Name":"Cooksville GO","Code":"CO"}]}
            """);
    // One timetable announcement, cross-posted in the JSON service alerts and GO GTFS-RT.
    private static final String HOLIDAY_TITLE = "We are running on a Saturday schedule on September 7 for Labour Day";
    private static final MetrolinxFetchedRecord HOLIDAY_JSON = new MetrolinxFetchedRecord(
        MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000525000", """
            {"Code":"M0000525000","SubjectEnglish":"%s",
             "BodyEnglish":"There will be no GO train service on Richmond Hill or Milton lines.",
             "Lines":[{"Code":"LE"}],"Stops":[]}
            """.formatted(HOLIDAY_TITLE));
    private static final MetrolinxFetchedRecord HOLIDAY_GTFS = new MetrolinxFetchedRecord(
        MetrolinxSourceSystem.GO_GTFS_ALERTS, "525000", """
            {"id":"525000","alert":{"effect":"NO_SERVICE",
             "header_text":{"translation":[{"language":"en","text":"%s"}]},
             "description_text":{"translation":[{"language":"en","text":"There will be no GO train service on Richmond Hill or Milton lines."}]},
             "informed_entity":[{"route_id":"202609-LE"}]}}
            """.formatted(HOLIDAY_TITLE));
    // A closure with a timetable adjustment after it; the deterministic reading is a rail alert.
    private static final MetrolinxFetchedRecord UP_CLOSURE = new MetrolinxFetchedRecord(
        MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M0000528001", """
            {"Code":"M0000528001","PostedDateTime":"2026-09-18 09:00:00",
             "SubjectEnglish":"UP Express closure September 19–20",
             "BodyEnglish":"Starting late-evening tonight, GO buses replace UP Express trains. No train service on the UP Express line September 19–20. On Monday September 21, the timetable will be adjusted.",
             "Lines":[{"Code":"UP"}],"Stops":[]}
            """);

    private DataSource dataSource;
    private NamedParameterJdbcTemplate jdbc;
    private MutableClock clock;
    private RegionalSurfaceServiceNoticeService panel;
    private RegionalFeedApplicationService service;

    @BeforeEach
    void setUp() {
        String url = System.getProperty("spring.datasource.url", System.getenv().getOrDefault(
            "SPRING_DATASOURCE_URL", "jdbc:postgresql://127.0.0.1:5434/linewatch_test"));
        var address = java.net.URI.create(url.substring("jdbc:".length()));
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(address.getHost(), address.getPort()), 1000);
        } catch (Exception exception) {
            Assumptions.abort("PostgreSQL test database is unavailable");
        }
        dataSource = new DriverManagerDataSource(
            url,
            System.getProperty("spring.datasource.username", System.getenv().getOrDefault("SPRING_DATASOURCE_USERNAME", "linewatch")),
            System.getProperty("spring.datasource.password", System.getenv().getOrDefault("SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password"))
        );
        Flyway.configure().dataSource(dataSource).load().migrate();
        jdbc = new NamedParameterJdbcTemplate(dataSource);
        clock = new MutableClock(START);
        panel = new RegionalSurfaceServiceNoticeService(
            new RegionalSurfaceServiceNoticeReadRepository(jdbc), mock(RegionalIngestionFreshness.class),
            MAPPER, clock, new MetrolinxProperties());
        service = service(new RegionalNoticeHistory(panel, recorder()));
    }

    private NoticeHistoryRecorder recorder() {
        return new NoticeHistoryRecorder(new NoticeHistoryStore(jdbc, MAPPER), new JdbcIngestionSavepoints(dataSource));
    }

    private RegionalFeedApplicationService service(RegionalNoticeHistory noticeHistory) {
        return new RegionalFeedApplicationService(
            new RegionalAlertStore(jdbc, MAPPER, clock, new MetrolinxProperties()),
            new RegionalOperationalSourceStore(jdbc),
            clock,
            new JdbcIngestionSavepoints(dataSource),
            noticeHistory
        );
    }

    @Test
    void recordsThePanelsNoticesWithTheirModesAndTheCrossPostOnce() {
        inRolledBackTransaction(() -> {
            apply(complete(), BUS_DETOUR, BUS_TERMINAL, PLATFORM, HOLIDAY_JSON, HOLIDAY_GTFS);

            assertThat(events()).containsExactly(
                "opened regional-notice-525000 metrolinx-go-service-alerts rail true",
                "opened regional-notice-GO-BUS-31 metrolinx-go-gtfs-alerts surface true",
                "opened regional-notice-M0000508515 metrolinx-go-information-alerts rail true",
                "opened regional-notice-M0000535063 metrolinx-go-information-alerts surface true"
            );
            assertThat(jdbc.queryForObject(
                "select recording_started_at from notice_history_networks where network = 'regional'",
                Map.of(), OffsetDateTime.class)).isAtSameInstantAs(clock.now());

            // The GTFS-RT copy of the cross-post leaving changes nothing; the JSON copy still lists it.
            later(Duration.ofMinutes(1));
            apply(complete(), BUS_DETOUR, BUS_TERMINAL, PLATFORM, HOLIDAY_JSON);
            later(Duration.ofMinutes(1));
            apply(complete(), BUS_DETOUR, BUS_TERMINAL, PLATFORM, HOLIDAY_JSON);

            assertThat(events()).hasSize(4);
        });
    }

    @Test
    void aGoGtfsRtEndThatMovesWithEveryFetchIsNotAnUpdate() {
        // Metrolinx ends every GO GTFS-RT alert 19 hours after the fetch (seen on dev, 2026-11-30).
        inRolledBackTransaction(() -> {
            apply(complete(), rollingEndDetour());
            later(Duration.ofMinutes(2));
            apply(complete(), rollingEndDetour());
            later(Duration.ofMinutes(2));
            apply(complete(), rollingEndDetour());

            assertThat(events()).containsExactly("opened regional-notice-GO-BUS-88 metrolinx-go-gtfs-alerts surface true");
            assertThat(jdbc.queryForMap(
                "select active_period_start, active_period_end from notice_history_events", Map.of()))
                .containsEntry("active_period_end", null)
                .doesNotContainEntry("active_period_start", null);
        });
    }

    private MetrolinxFetchedRecord rollingEndDetour() {
        long fetched = clock.now().toEpochSecond();
        return new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_GTFS_ALERTS, "GO-BUS-88", """
            {"id":"GO-BUS-88","alert":{"cause":"CONSTRUCTION","effect":"DETOUR",
             "active_period":[{"start":%d,"end":%d}],
             "header_text":{"translation":[{"text":"Temporary stop relocation - Route 88","language":"en"}]},
             "description_text":{"translation":[{"text":"Use the temporary stop.","language":"en"}]},
             "informed_entity":[{"route_id":"06260926-88"}]}}
            """.formatted(START.getEpochSecond() - 86_400, fetched + 19 * 3_600));
    }

    @Test
    void aSourceThatStopsAnsweringNeverClearsItsNoticesEvenPastTheDashboardAge() {
        inRolledBackTransaction(() -> {
            apply(complete(), BUS_DETOUR, PLATFORM);
            OffsetDateTime firstPoll = clock.now();

            // GO GTFS-RT fails: its record stays active but unseen, and leaves the panel once it is
            // older than the dashboard age (10 minutes). Neither is a miss.
            for (int minutes : List.of(5, 15, 30)) {
                clock.set(firstPoll.plusMinutes(minutes));
                apply(withGoGtfs(false), PLATFORM);
            }
            assertThat(panel.currentDisplayNotices(clock.now())).extracting(notice -> notice.detail().id())
                .containsExactly("regional-notice-M0000508515");
            assertThat(missedPolls("regional-notice-GO-BUS-31")).isZero();

            // Back with the notice: nothing happened.
            clock.set(firstPoll.plusMinutes(35));
            apply(complete(), BUS_DETOUR, PLATFORM);
            assertThat(events()).hasSize(2);

            // Back without it, twice: cleared, dated to the first complete poll that lacked it.
            OffsetDateTime firstMiss = firstPoll.plusMinutes(40);
            clock.set(firstMiss);
            apply(complete(), PLATFORM);
            clock.set(firstPoll.plusMinutes(45));
            apply(complete(), PLATFORM);

            assertThat(clearedAt("regional-notice-GO-BUS-31")).isAtSameInstantAs(firstMiss);
        });
    }

    @Test
    void aCopyLeavingTheFeedContinuesTheNoticeUnderTheRemainingCopy() {
        inRolledBackTransaction(() -> {
            apply(complete(), retiming("M0000534406", "LE"), retiming("M0000534408", "LE"));
            assertThat(listed()).containsExactly("regional-notice-534406");

            for (int poll = 0; poll < 3; poll++) {
                later(Duration.ofMinutes(1));
                apply(complete(), retiming("M0000534408", "LE"));
            }

            assertThat(listed()).containsExactly("regional-notice-534408");
            assertThat(events()).containsExactly(
                "opened regional-notice-534406 metrolinx-go-service-alerts rail true");
        });
    }

    private static MetrolinxFetchedRecord retiming(String id, String line) {
        return new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_SERVICE_ALERTS, id, """
            {"Code":"%s","PostedDateTime":"2026-09-18 09:00:00",
             "SubjectEnglish":"Sept. 20 – 30: Service Adjustment",
             "BodyEnglish":"Trains will arrive and depart up to two minutes earlier or later than regularly scheduled.",
             "Lines":[{"Code":"%s"}],"Stops":[]}
            """.formatted(id, line));
    }

    @Test
    void aLaterReadingLeavesTheOrdinaryNoticeAloneUntilItBecomesARailAlert() {
        inRolledBackTransaction(() -> {
            RegionalAlertClassification railAlert = new MetrolinxAlertNormalizer(clock)
                .classify(feed(complete(), UP_CLOSURE)).getFirst();
            // Unverified readings keep every impact an advisory, so the panel lists the notice itself.
            RegionalAlertClassification unverified = withUncertainty(railAlert, "Start time unverified");
            RegionalAlertClassification reread = withUncertainty(railAlert, "Line unverified");

            apply(List.of(unverified), complete(), UP_CLOSURE);
            // Its clauses would repeat its text, so they aren't listed beside it.
            assertThat(listed()).containsExactly("regional-notice-M0000528001");

            later(Duration.ofMinutes(1));
            apply(List.of(reread), complete(), UP_CLOSURE);
            later(Duration.ofMinutes(1));
            apply(List.of(reread), complete(), UP_CLOSURE);
            assertThat(events())
                .containsExactly("opened regional-notice-M0000528001 metrolinx-go-information-alerts rail true");

            // The reading that makes it a rail alert drops the notice from the panel: No Longer Listed.
            // The closure's card shows its timetable clause too, so no notice stands for that either.
            later(Duration.ofMinutes(1));
            OffsetDateTime becameRailAlert = clock.now();
            apply(List.of(railAlert), complete(), UP_CLOSURE);
            assertThat(listed()).noneMatch(id -> id.contains("528001"));
            later(Duration.ofMinutes(1));
            apply(List.of(railAlert), complete(), UP_CLOSURE);

            assertThat(clearedAt("regional-notice-M0000528001")).isAtSameInstantAs(becameRailAlert);
            assertThat(jdbc.queryForList(
                "select impact_kind from regional_alerts where active and source_id = 'M0000528001'",
                Map.of(), String.class)).contains("planned-closure");
        });
    }

    @Test
    void aRecorderFailureLeavesTheIngestionApplied() {
        inRolledBackTransaction(() -> {
            RegionalSurfaceServiceNoticeService failingPanel = mock(RegionalSurfaceServiceNoticeService.class);
            when(failingPanel.currentDisplayNotices(any())).thenAnswer(call ->
                jdbc.queryForObject("select 1 / 0", Map.of(), Integer.class));
            NoticeHistoryRecorder failing = recorder();

            service(new RegionalNoticeHistory(failingPanel, failing)).apply(feed(complete(), PLATFORM), List.of(), List.of());

            assertThat(failing.failureCount()).isEqualTo(1);
            // The transaction is still usable and the source record applied.
            assertThat(jdbc.queryForList(
                "select source_id from metrolinx_alert_source_records where active and source_id = 'M0000508515'",
                Map.of(), String.class)).containsExactly("M0000508515");
            assertThat(events()).isEmpty();
        });
    }

    private void apply(Map<String, Boolean> completeSources, MetrolinxFetchedRecord... records) {
        apply(List.of(), completeSources, records);
    }

    private void apply(
        List<RegionalAlertClassification> classifications,
        Map<String, Boolean> completeSources,
        MetrolinxFetchedRecord... records
    ) {
        MetrolinxFeed feed = feed(completeSources, records);
        List<RegionalNormalizedAlert> alerts = new MetrolinxAlertNormalizer(clock).normalize(feed, classifications);
        service.apply(feed, alerts, classifications);
    }

    private MetrolinxFeed feed(Map<String, Boolean> completeSources, MetrolinxFetchedRecord... records) {
        return new MetrolinxFeed(clock.now(), List.of(records), completeSources);
    }

    private static Map<String, Boolean> complete() {
        return withGoGtfs(true);
    }

    private static Map<String, Boolean> withGoGtfs(boolean complete) {
        Map<String, Boolean> sources = new LinkedHashMap<>();
        sources.put(MetrolinxSourceSystem.GO_SERVICE_ALERTS, true);
        sources.put(MetrolinxSourceSystem.GO_INFORMATION_ALERTS, true);
        sources.put(MetrolinxSourceSystem.GO_MARKETING_ALERTS, true);
        sources.put(MetrolinxSourceSystem.GO_GTFS_ALERTS, complete);
        sources.put(MetrolinxSourceSystem.UP_GTFS_ALERTS, true);
        return sources;
    }

    private static RegionalAlertClassification withUncertainty(RegionalAlertClassification classification, String reason) {
        var c = classification;
        return new RegionalAlertClassification(c.canonicalEventId(), c.sources(), c.lineIds(), c.tripNumbers(),
            c.timing(), c.serviceEffect(), c.operatingChange(), c.scope(), c.cause(), c.replacementService(),
            c.maximumDelayMinutes(), c.title(), c.description(), c.activePeriodStart(), c.activePeriodEnd(),
            c.activePeriodBasis(), c.sourceActivePeriodStart(), c.sourceActivePeriodEnd(), c.publishedAt(),
            c.stationIds(), c.spanStationIds(), c.stationRoles(), c.fieldSources(), c.primaryRawPayload(),
            c.impacts().stream().map(impact -> impact.withUncertainty(reason)).toList(), c.lineAttribution());
    }

    private void later(Duration duration) {
        clock.set(clock.now().plus(duration));
    }

    private List<String> listed() {
        return panel.currentDisplayNotices(clock.now()).stream().map(notice -> notice.detail().id()).toList();
    }

    private List<String> events() {
        return jdbc.query("""
            select state, notice_key, source_system, mode, before_history from notice_history_events
            where network = 'regional' order by happened_at, notice_key, id
            """, Map.of(), (resultSet, rowNumber) -> resultSet.getString("state") + " "
                + resultSet.getString("notice_key") + " " + resultSet.getString("source_system") + " "
                + resultSet.getString("mode") + " " + resultSet.getBoolean("before_history"));
    }

    private int missedPolls(String key) {
        return jdbc.queryForObject("select missed_polls from notice_history_open where network = 'regional' and notice_key = :key",
            Map.of("key", key), Integer.class);
    }

    private OffsetDateTime clearedAt(String key) {
        return jdbc.queryForObject("""
            select happened_at from notice_history_events
            where network = 'regional' and state = 'cleared' and notice_key = :key
            """, Map.of("key", key), OffsetDateTime.class);
    }

    private void inRolledBackTransaction(Runnable work) {
        new TransactionTemplate(new DataSourceTransactionManager(dataSource)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            jdbc.getJdbcTemplate().execute("""
                delete from notice_history_events; delete from notice_history_open; delete from notice_history_networks;
                delete from metrolinx_alert_source_records; delete from regional_alerts;
                """);
            work.run();
        });
    }

    private static final class MutableClock extends Clock {
        private Instant instant;

        MutableClock(Instant instant) {
            this.instant = instant;
        }

        void set(OffsetDateTime time) {
            instant = time.toInstant();
        }

        OffsetDateTime now() {
            return OffsetDateTime.ofInstant(instant, ZoneOffset.UTC);
        }

        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return instant; }
    }
}
