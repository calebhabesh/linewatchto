package com.calebhabesh.linewatch.ingestion;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.announcement.TtcAnnouncementNormalizer;
import com.calebhabesh.linewatch.announcement.TtcAnnouncementStore;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryRecorder;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryStore;
import com.calebhabesh.linewatch.noticehistory.TtcNoticeHistory;
import com.calebhabesh.linewatch.station.StationRepository;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeNormalizer;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeReadRepository;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeService;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeStore;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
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
 * Plan 18 N2: each successful TTC apply records the notices the Service Notices panel lists,
 * through the real normalizers, stores, panel pipeline and recorder.
 */
class TtcNoticeHistoryIntegrationTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-11-30T15:00:00Z"), ZoneOffset.UTC);
    private static final OffsetDateTime UPDATED = OffsetDateTime.parse("2026-11-30T14:50:00Z");

    // 81431 is published in both feeds on route 29 (merged into one notice); 200 only in GTFS-RT;
    // 90001 only in Live Alerts.
    private static final TtcFetchedRecord LIVE_TWIN = fetched("81431", "Live", "29", "Bus", List.of("14363"),
        "29 Dufferin: Detour northbound via Lansdowne Ave");
    private static final TtcFetchedRecord GTFS_RT_TWIN = fetched("gtfsrt-81431", "GTFS-RT", "29", "Bus",
        List.of("14363"), "29 Dufferin - Detour northbound via Lansdowne Ave");
    private static final TtcFetchedRecord GTFS_RT_ONLY = fetched("gtfsrt-200", "GTFS-RT", "31", "Bus",
        List.of(), "31 Greenwood - Route change, due to construction");
    private static final TtcFetchedRecord LIVE_ONLY = fetched("90001", "Live", "504", "Streetcar",
        List.of("5678"), "504 King: Bypassing Dufferin Gate Loop");

    private DataSource dataSource;
    private NamedParameterJdbcTemplate jdbc;
    private NoticeHistoryRecorder recorder;
    private SurfaceServiceNoticeService panel;
    private TtcAlertFeedApplicationService service;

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
        recorder = new NoticeHistoryRecorder(
            new NoticeHistoryStore(jdbc, JsonMapper.builder().findAndAddModules().build()),
            new JdbcIngestionSavepoints(dataSource)
        );
        panel = new SurfaceServiceNoticeService(
            new SurfaceServiceNoticeReadRepository(jdbc),
            mock(GtfsScheduleReadRepository.class),
            mock(IngestionFreshness.class),
            CLOCK
        );
        service = service(new TtcNoticeHistory(panel, recorder));
    }

    private TtcAlertFeedApplicationService service(TtcNoticeHistory noticeHistory) {
        return new TtcAlertFeedApplicationService(
            new TtcAlertStore(jdbc),
            new TtcAlertNormalizer(
                new StationAliasResolver(mock(StationRepository.class)),
                new AlertDirectionParser(),
                mock(GtfsRtRapidTransitStationResolver.class)
            ),
            new RapidTransitAlertDuplicateMatcher(),
            new SurfaceServiceNoticeNormalizer(),
            new SurfaceServiceNoticeStore(jdbc),
            new TtcAnnouncementNormalizer(),
            new TtcAnnouncementStore(jdbc),
            CLOCK,
            new JdbcIngestionSavepoints(dataSource),
            noticeHistory
        );
    }

    @Test
    void recordsThePanelsNoticesUnderThePanelsIds() {
        inRolledBackTransaction(() -> {
            service.apply(poll(true, LIVE_TWIN, GTFS_RT_TWIN, GTFS_RT_ONLY, LIVE_ONLY));

            // The merged pair is one notice under the GTFS-RT copy's ID, as the panel lists it.
            assertThat(events()).containsExactly(
                "opened ttc-surface-90001 ttc-live-alerts true",
                "opened ttc-surface-gtfsrt-200 ttc-gtfs-rt true",
                "opened ttc-surface-gtfsrt-81431 ttc-gtfs-rt true"
            );
        });
    }

    @Test
    void aGtfsRtOutageRecordsNothingAndAReturnRecordsNothing() {
        inRolledBackTransaction(() -> {
            service.apply(poll(true, LIVE_TWIN, GTFS_RT_TWIN, GTFS_RT_ONLY, LIVE_ONLY));
            for (int poll = 0; poll < 3; poll++) {
                service.apply(poll(false, LIVE_TWIN, LIVE_ONLY));
            }
            service.apply(poll(true, LIVE_TWIN, GTFS_RT_TWIN, GTFS_RT_ONLY, LIVE_ONLY));

            assertThat(events()).hasSize(3).allMatch(event -> event.startsWith("opened "));
        });
    }

    @Test
    void aNoticeThatLeavesBothFeedsClearsAfterTwoPolls() {
        inRolledBackTransaction(() -> {
            service.apply(poll(true, LIVE_TWIN, GTFS_RT_TWIN, GTFS_RT_ONLY, LIVE_ONLY));
            service.apply(poll(true, LIVE_TWIN, GTFS_RT_TWIN, LIVE_ONLY));
            service.apply(poll(true, LIVE_TWIN, GTFS_RT_TWIN, LIVE_ONLY));

            assertThat(events()).filteredOn(event -> event.startsWith("cleared "))
                .containsExactly("cleared ttc-surface-gtfsrt-200 ttc-gtfs-rt false");
        });
    }

    @Test
    void activeNoticesKeepTheirRoutesAndStopsInOrderAfterOthersEnd() {
        inRolledBackTransaction(() -> {
            jdbc.getJdbcTemplate().execute("delete from surface_service_notices");
            SurfaceServiceNoticeReadRepository repository = new SurfaceServiceNoticeReadRepository(jdbc);
            for (String id : List.of("ended", "running")) {
                jdbc.update("""
                    insert into surface_service_notices (
                        id, source_id, category, route_type, title, description, active, raw_payload, created_at, updated_at
                    ) values (:id, :id, 'detour', 'Bus', :id, :id, :active, '{}', now(), now())
                    """, Map.of("id", id, "active", id.equals("running")));
                jdbc.update("""
                    insert into surface_service_notice_routes (notice_id, route_id, sort_order)
                    values (:id, '29', 1), (:id, '7', 0)
                    """, Map.of("id", id));
                jdbc.update("""
                    insert into surface_service_notice_stops (notice_id, stop_id, stop_name, sort_order)
                    values (:id, '200', 'Second', 1), (:id, '100', 'First', 0)
                    """, Map.of("id", id));
            }

            assertThat(repository.findActiveNotices()).singleElement().satisfies(notice -> {
                assertThat(notice.id()).isEqualTo("running");
                assertThat(notice.routeIds()).containsExactly("7", "29");
                assertThat(notice.stops()).extracting(stop -> stop.stopId()).containsExactly("100", "200");
            });
        });
    }

    @Test
    void aRecorderFailureLeavesTheIngestionApplied() {
        inRolledBackTransaction(() -> {
            SurfaceServiceNoticeService failingPanel = mock(SurfaceServiceNoticeService.class);
            when(failingPanel.currentDisplayNotices()).thenAnswer(call ->
                jdbc.queryForObject("select 1 / 0", Map.of(), Integer.class));
            NoticeHistoryRecorder failing = new NoticeHistoryRecorder(
                new NoticeHistoryStore(jdbc, JsonMapper.builder().findAndAddModules().build()),
                new JdbcIngestionSavepoints(dataSource)
            );

            service(new TtcNoticeHistory(failingPanel, failing)).apply(poll(true, LIVE_TWIN, LIVE_ONLY));

            assertThat(failing.failureCount()).isEqualTo(1);
            // PostgreSQL aborts a transaction on any error unless it is rolled back to a savepoint;
            // these reads prove the run's transaction is still usable and its notices applied.
            assertThat(jdbc.queryForList(
                "select id from surface_service_notices where active and id in ('ttc-surface-81431', 'ttc-surface-90001') order by id",
                Map.of(), String.class)).containsExactly("ttc-surface-81431", "ttc-surface-90001");
            assertThat(events()).isEmpty();
        });
    }

    private List<String> events() {
        return jdbc.query("""
            select state, notice_key, source_system, before_history from notice_history_events
            where network = 'ttc' order by happened_at, notice_key, id
            """, Map.of(), (resultSet, rowNumber) -> resultSet.getString("state") + " "
                + resultSet.getString("notice_key") + " " + resultSet.getString("source_system") + " "
                + resultSet.getBoolean("before_history"));
    }

    private static TtcAlertFeed poll(boolean supplementComplete, TtcFetchedRecord... routes) {
        return new TtcAlertFeed(UPDATED, List.of(routes), List.of(), List.of(), List.of(), List.of(),
            supplementComplete);
    }

    private static TtcFetchedRecord fetched(
        String id, String alertType, String route, String routeType, List<String> stops, String title
    ) {
        return new TtcFetchedRecord(new TtcAlertRecord(
            id, alertType, UPDATED, new TtcAlertActivePeriod(UPDATED, null), List.of("Current"), route, routeType,
            null, null, stops, title, "Customers should allow extra travel time.", title, null, "DETOUR",
            "Detour", null, null, null, null, null, null, null, null, null, null, null, null, null, null,
            List.of()
        ), "{\"id\":\"" + id + "\"}");
    }

    private void inRolledBackTransaction(Runnable work) {
        new TransactionTemplate(new DataSourceTransactionManager(dataSource)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            jdbc.getJdbcTemplate().execute(
                "delete from notice_history_events; delete from notice_history_open; delete from notice_history_networks;");
            work.run();
        });
    }
}
