package com.calebhabesh.linewatch.ingestion;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import com.calebhabesh.linewatch.announcement.TtcAnnouncementNormalizer;
import com.calebhabesh.linewatch.announcement.TtcAnnouncementStore;
import com.calebhabesh.linewatch.station.StationRepository;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeNormalizer;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeStore;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * A failed GTFS-RT supplement is not the end of its alerts. Before plan 18 N1, any supplement
 * failure returned an empty list and the run deactivated every GTFS-RT notice (455 of 815 TTC
 * surface notices on dev over 30 days), and a Live record merged with its GTFS-RT twin came back
 * as a second notice. Each case runs real polls through the real normalizers and stores.
 */
class TtcGtfsRtSupplementOutageIntegrationTest {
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

    private static final Map<String, Boolean> BEFORE_OUTAGE = Map.of(
        "ttc-surface-gtfsrt-81431", true,
        "ttc-surface-gtfsrt-200", true,
        "ttc-surface-90001", true
    );

    private DataSource dataSource;
    private NamedParameterJdbcTemplate jdbc;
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
        service = new TtcAlertFeedApplicationService(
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
            mock(com.calebhabesh.linewatch.noticehistory.TtcNoticeHistory.class)
        );
    }

    @Test
    void aFailedSupplementKeepsGtfsRtNoticesAndListsNoDuplicateOfAMergedLiveRecord() {
        inRolledBackTransaction(() -> {
            service.apply(poll(true, LIVE_TWIN, GTFS_RT_TWIN, GTFS_RT_ONLY, LIVE_ONLY));
            assertThat(noticeStates()).isEqualTo(BEFORE_OUTAGE);

            // Two polls, so a one-miss grace period could not pass this test.
            service.apply(poll(false, LIVE_TWIN, LIVE_ONLY));
            service.apply(poll(false, LIVE_TWIN, LIVE_ONLY));

            assertThat(noticeStates()).isEqualTo(BEFORE_OUTAGE);
        });
    }

    @Test
    void aPartlyReadSupplementAppliesWhatItReadAndKeepsTheRest() {
        inRolledBackTransaction(() -> {
            service.apply(poll(true, LIVE_TWIN, GTFS_RT_TWIN, GTFS_RT_ONLY, LIVE_ONLY));

            // One feed answered with 200, now updated; another failed. A notice cannot be traced
            // to its feed, so 81431's GTFS-RT copy is kept until the supplement is complete.
            TtcFetchedRecord updated = fetched("gtfsrt-200", "GTFS-RT", "31", "Bus", List.of(),
                "31 Greenwood - Route change extended, due to construction");
            service.apply(poll(false, LIVE_TWIN, updated, LIVE_ONLY));

            assertThat(noticeStates()).isEqualTo(BEFORE_OUTAGE);
            assertThat(jdbc.queryForObject("select title from surface_service_notices where id = :id",
                Map.of("id", "ttc-surface-gtfsrt-200"), String.class))
                .isEqualTo("31 Greenwood - Route change extended, due to construction");
        });
    }

    @Test
    void nothingReopensWhenTheSupplementComesBack() {
        inRolledBackTransaction(() -> {
            service.apply(poll(true, LIVE_TWIN, GTFS_RT_TWIN, GTFS_RT_ONLY, LIVE_ONLY));
            Map<String, OffsetDateTime> createdBefore = createdAt();
            service.apply(poll(false, LIVE_TWIN, LIVE_ONLY));

            service.apply(poll(true, LIVE_TWIN, GTFS_RT_TWIN, GTFS_RT_ONLY, LIVE_ONLY));

            assertThat(noticeStates()).isEqualTo(BEFORE_OUTAGE);
            assertThat(createdAt()).isEqualTo(createdBefore);
        });
    }

    @Test
    void turningTheSupplementOffEndsItsNotices() {
        inRolledBackTransaction(() -> {
            service.apply(poll(true, LIVE_TWIN, GTFS_RT_TWIN, GTFS_RT_ONLY, LIVE_ONLY));

            // A disabled supplement reads as complete with no records.
            service.apply(poll(true, LIVE_TWIN, LIVE_ONLY));

            assertThat(noticeStates()).isEqualTo(Map.of(
                "ttc-surface-gtfsrt-81431", false,
                "ttc-surface-gtfsrt-200", false,
                "ttc-surface-90001", true,
                "ttc-surface-81431", true
            ));
        });
    }

    private static TtcAlertFeed poll(boolean supplementComplete, TtcFetchedRecord... routes) {
        return new TtcAlertFeed(UPDATED, List.of(routes), List.of(), List.of(), List.of(), List.of(),
            supplementComplete);
    }

    private Map<String, Boolean> noticeStates() {
        Map<String, Boolean> states = new TreeMap<>();
        jdbc.query("select id, active from surface_service_notices where id in (:ids)",
            new MapSqlParameterSource("ids", noticeIds()),
            resultSet -> {
                states.put(resultSet.getString("id"), resultSet.getBoolean("active"));
            });
        return states;
    }

    private Map<String, OffsetDateTime> createdAt() {
        Map<String, OffsetDateTime> created = new TreeMap<>();
        jdbc.query("select id, created_at from surface_service_notices where id in (:ids)",
            new MapSqlParameterSource("ids", noticeIds()),
            resultSet -> {
                created.put(resultSet.getString("id"), resultSet.getObject("created_at", OffsetDateTime.class));
            });
        return created;
    }

    private static List<String> noticeIds() {
        return List.of("ttc-surface-81431", "ttc-surface-gtfsrt-81431", "ttc-surface-gtfsrt-200",
            "ttc-surface-90001");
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
            work.run();
        });
    }
}
