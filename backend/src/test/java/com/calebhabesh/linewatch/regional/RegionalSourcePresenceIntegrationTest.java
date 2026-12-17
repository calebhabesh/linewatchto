package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.cache.DashboardCacheService;
import com.calebhabesh.linewatch.ingestion.IngestionSavepoints;
import com.calebhabesh.linewatch.noticehistory.RegionalNoticeHistory;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Poll sequences through ingestion and storage (plan 20, G3): an event lasts while any copy is listed, an
 * event whose every copy is missing is held for 5 minutes, and a resolution notice ends it at once. Shaped
 * on Dec. 15, when the GO GTFS-RT feed dropped the Kitchener delay's copy and the event lost its window.
 */
class RegionalSourcePresenceIntegrationTest {
    private static final ObjectMapper MAPPER = JsonMapper.builder().findAndAddModules().build();
    private static final OffsetDateTime START = OffsetDateTime.parse("2026-12-15T18:30:00Z");
    private static final Duration POLL = Duration.ofMinutes(2);
    private static final String ALERT = "regional-go-536649-ki";
    private static final MetrolinxFetchedRecord SERVICE_COPY = new MetrolinxFetchedRecord(
        MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000536649", """
            {"Code":"M0000536649","Status":"UPD","PostedDateTime":"2026-12-15 13:22:42",
             "SubjectEnglish":"Update 1 - Kitchener - Unplanned track repairs",
             "BodyEnglish":"There is unplanned track work east of Bloor GO. Repair personnel are working on the problem, but there will be delays of up to 15 minutes across the entire corridor until the situation is resolved.",
             "Category":"Service Disruption","SubCategory":"Train Delay",
             "Lines":[{"Code":"GT"}],"Stops":[],"Trips":[]}
            """);
    private static final MetrolinxFetchedRecord GTFS_COPY = new MetrolinxFetchedRecord(
        MetrolinxSourceSystem.GO_GTFS_ALERTS, "536649", """
            {"id":"536649","is_deleted":false,"alert":{
              "active_period":[{"start":1797358320,"end":1797434194}],
              "cause":"UNKNOWN_CAUSE","effect":"SIGNIFICANT_DELAYS",
              "header_text":{"translation":[{"text":"Update 1 - Kitchener - Unplanned track repairs","language":"en"}]},
              "description_text":{"translation":[{"text":"There is unplanned track work east of Bloor GO. Repair personnel are working on the problem, but there will be delays of up to 15 minutes across the entire corridor until the situation is resolved.","language":"en"}]},
              "informed_entity":[{"route_id":"11260127-GT","agency_id":"GO","route_type":2}]}}
            """);
    private static final MetrolinxFetchedRecord FINAL = new MetrolinxFetchedRecord(
        MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000536702", """
            {"Code":"M0000536702","Status":"UPD","PostedDateTime":"2026-12-15 14:10:00",
             "SubjectEnglish":"Final - Kitchener - Unplanned track repairs",
             "BodyEnglish":"The unplanned track repairs east of Bloor GO are now completed. Trains are running as scheduled.",
             "Category":"Service Disruption","SubCategory":"Train Delay",
             "Lines":[{"Code":"GT"}],"Stops":[],"Trips":[]}
            """);

    @Test
    void theGtfsCopyMissingForThreePollsChangesNothingWhileTheServiceCopyIsListed() {
        run(polls -> {
            polls.poll(SERVICE_COPY, GTFS_COPY);
            assertThat(polls.shown()).isEqualTo("delay");
            for (int missed = 0; missed < 3; missed++) {
                polls.poll(SERVICE_COPY);
                assertThat(polls.shown()).isEqualTo("delay");
                assertThat(polls.presence().heldRecords()).extracting(RegionalSourcePresence.HeldRecord::reason)
                    .containsExactly(RegionalSourcePresence.COPY_LISTED);
            }
            polls.poll(SERVICE_COPY, GTFS_COPY);

            assertThat(polls.snapshots()).containsExactly("delay:true");
            assertThat(polls.activeAlertIds()).containsExactly(ALERT);
        });
    }

    @Test
    void everyCopyMissingForOnePollChangesNothing() {
        run(polls -> {
            polls.poll(SERVICE_COPY, GTFS_COPY);
            polls.poll();
            assertThat(polls.shown()).isEqualTo("delay");
            assertThat(polls.presence().heldRecords()).extracting(RegionalSourcePresence.HeldRecord::reason)
                .containsOnly(RegionalSourcePresence.HELD).hasSize(2);
            // Readers of the stored rows count the held copies present too.
            assertThat(polls.store().findActiveClassifications("delay", polls.now().minusMinutes(10))).hasSize(1);
            polls.poll(SERVICE_COPY, GTFS_COPY);

            assertThat(polls.snapshots()).containsExactly("delay:true");
        });
    }

    @Test
    void everyCopyMissingForMoreThanFiveMinutesClearsTheEvent() {
        run(polls -> {
            polls.poll(SERVICE_COPY, GTFS_COPY);
            polls.poll();
            polls.poll();
            assertThat(polls.shown()).isEqualTo("delay");
            polls.poll();

            assertThat(polls.shown()).isNull();
            assertThat(polls.snapshots()).containsExactly("delay:true", "delay:false");
            assertThat(polls.presence().heldRecords()).isEmpty();
            assertThat(polls.store().findActiveClassifications("delay", polls.now().minusMinutes(10))).isEmpty();
        });
    }

    @Test
    void aFinalNoticeClearsTheEventAtOnce() {
        run(polls -> {
            polls.poll(SERVICE_COPY, GTFS_COPY);
            polls.poll(FINAL);

            assertThat(polls.shown()).isNull();
            assertThat(polls.snapshots()).containsExactly("delay:true", "delay:false");
            assertThat(polls.presence().heldRecords()).isEmpty();
        });
    }

    private interface Sequence {
        void run(Polls polls);
    }

    /** Runs real ingestion against the test database, every 2 minutes, with Metrolinx stubbed. */
    private record Polls(
        NamedParameterJdbcTemplate jdbc, MutableClock clock, MetrolinxApiClient client,
        MetrolinxIngestionService ingestion, RegionalAlertStore store, RegionalSourcePresence presence, int[] count
    ) {
        void poll(MetrolinxFetchedRecord... listed) {
            if (count[0]++ > 0) clock.advance(POLL);
            OffsetDateTime now = now();
            when(client.fetchAlerts()).thenReturn(new MetrolinxFeed(now, List.of(listed), Map.of(
                MetrolinxSourceSystem.GO_SERVICE_ALERTS, true, MetrolinxSourceSystem.GO_GTFS_ALERTS, true,
                MetrolinxSourceSystem.UP_GTFS_ALERTS, true)));
            ingestion.ingestNow();
        }

        OffsetDateTime now() {
            return OffsetDateTime.now(clock);
        }

        /** What riders are shown for the Kitchener delay, or null when nothing. */
        String shown() {
            return store.findActiveAlerts().stream().filter(alert -> ALERT.equals(alert.id()))
                .map(RegionalNormalizedAlert::impactKind).findFirst().orElse(null);
        }

        List<String> activeAlertIds() {
            return jdbc.queryForList("select id from regional_alerts where active order by id", Map.of(), String.class);
        }

        List<String> snapshots() {
            return jdbc.query("""
                select impact_kind, active from regional_alert_snapshots
                where alert_id like 'regional-go-536649%' order by snapshot_time, id
                """, Map.of(), (rs, row) -> rs.getString("impact_kind") + ":" + rs.getBoolean("active"));
        }
    }

    private static void run(Sequence sequence) {
        boolean available;
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress("127.0.0.1", 5434), 1000);
            available = true;
        } catch (Exception exception) {
            available = false;
        }
        Assumptions.assumeTrue(available, "PostgreSQL test database is unavailable");
        DriverManagerDataSource ds = new DriverManagerDataSource(
            System.getProperty("spring.datasource.url", System.getenv().getOrDefault("SPRING_DATASOURCE_URL", "jdbc:postgresql://127.0.0.1:5434/linewatch_test")),
            System.getProperty("spring.datasource.username", System.getenv().getOrDefault("SPRING_DATASOURCE_USERNAME", "linewatch")),
            System.getProperty("spring.datasource.password", System.getenv().getOrDefault("SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password"))
        );
        Flyway.configure().dataSource(ds).load().migrate();
        var jdbc = new NamedParameterJdbcTemplate(ds);
        MutableClock clock = new MutableClock(START.toInstant());
        RegionalAlertStore store = new RegionalAlertStore(jdbc, MAPPER, clock, new MetrolinxProperties());
        RegionalSourcePresence presence = new RegionalSourcePresence(store, clock);
        MetrolinxApiClient client = mock(MetrolinxApiClient.class);
        RegionalAlertExtractionService extraction = mock(RegionalAlertExtractionService.class);
        when(extraction.refine(any())).thenAnswer(invocation -> invocation.getArgument(0));
        MetrolinxIngestionService ingestion = new MetrolinxIngestionService(client,
            new MetrolinxAlertNormalizer(MAPPER, clock),
            new RegionalFeedApplicationService(store, mock(RegionalOperationalSourceStore.class), clock,
                IngestionSavepoints.NONE, mock(RegionalNoticeHistory.class)),
            mock(RegionalIngestionRunService.class), mock(RegionalTripChangeService.class),
            mock(DashboardCacheService.class), extraction, presence);
        new TransactionTemplate(new DataSourceTransactionManager(ds)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            // Other tests' rows would be copies of other events; this sequence sees only its own.
            jdbc.update("delete from metrolinx_alert_source_records", new MapSqlParameterSource());
            jdbc.update("update regional_alerts set active = false where active", new MapSqlParameterSource());
            sequence.run(new Polls(jdbc, clock, client, ingestion, store, presence, new int[1]));
        });
    }

    private static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
