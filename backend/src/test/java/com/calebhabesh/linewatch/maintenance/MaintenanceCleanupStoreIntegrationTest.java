package com.calebhabesh.linewatch.maintenance;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/** Plan 17 A11 retention-guard check against the local PostGIS test database (skips when unreachable). */
class MaintenanceCleanupStoreIntegrationTest {
    private static final String DEFAULT_URL = "jdbc:postgresql://127.0.0.1:5434/linewatch_test";

    private NamedParameterJdbcTemplate jdbc;
    private MaintenanceCleanupStore store;

    @BeforeAll
    static void setUpDatabase() {
        Assumptions.assumeTrue(isDatabaseAvailable(), "PostgreSQL database must be reachable on port 5434");
        Flyway.configure().dataSource(createDataSource()).load().migrate();
    }

    @BeforeEach
    void setUp() {
        jdbc = new NamedParameterJdbcTemplate(createDataSource());
        store = new MaintenanceCleanupStore(jdbc);
        jdbc.getJdbcTemplate().execute("""
            delete from reliability_observation_windows;
            delete from ingestion_runs where run_type in ('alerts', 'metrolinx-alerts', 'gtfs-schedule');
            """);
    }

    @Test
    void preservesSuccessfulAlertRunsUntilTouchedDatesHaveFinalObservationRollups() {
        OffsetDateTime cutoff = OffsetDateTime.parse("2026-10-01T00:00:00Z");

        // Finalize 2026-08-26 for ttc (rolled up after 2026-08-27 00:10 EDT = 04:10 UTC).
        // Leave 2026-08-27 unfinalized (rolled up before 00:10 on 2026-08-28) and 2026-08-28 absent.
        insertRollup("ttc", LocalDate.parse("2026-08-26"), OffsetDateTime.parse("2026-08-27T04:15:00Z"));
        insertRollup("ttc", LocalDate.parse("2026-08-27"), OffsetDateTime.parse("2026-08-28T04:05:00Z"));
        insertRollup("regional", LocalDate.parse("2026-08-26"), OffsetDateTime.parse("2026-08-27T04:15:00Z"));

        long ttcFinalizedMidday = insertRun("alerts", "success", "2026-08-26T16:00:00Z", "2026-08-26T16:00:05Z");
        // 23:50 EDT = 03:50 UTC on Aug 27; window ends at exactly 00:00 EDT Aug 27 -> touches ONLY Aug 26 (final).
        long ttcFinalizedEdge = insertRun("alerts", "success", "2026-08-27T03:50:00Z", "2026-08-27T03:50:00Z");
        // 23:55 EDT = 03:55 UTC on Aug 27; window reaches 00:05 EDT Aug 27 -> touches unfinalized Aug 27 -> MUST STAY.
        long ttcCrossMidnightToUnfinalized = insertRun("alerts", "success", "2026-08-27T03:55:00Z", "2026-08-27T03:55:00Z");
        // Aug 28 has no roll-up row at all -> MUST STAY.
        long ttcNoRollup = insertRun("alerts", "success", "2026-08-28T16:00:00Z", "2026-08-28T16:00:05Z");
        // Failed alert run before cutoff -> DELETED (not used for observation coverage).
        long ttcFailedOld = insertRun("alerts", "failed", "2026-08-28T17:00:00Z", "2026-08-28T17:00:05Z");
        // Latest alert run (after cutoff) -> MUST STAY.
        long ttcLatest = insertRun("alerts", "success", "2026-11-24T12:00:00Z", "2026-11-24T12:00:05Z");

        long regionalFinalized = insertRun("metrolinx-alerts", "success", "2026-08-26T18:00:00Z", "2026-08-26T18:00:05Z");
        long regionalUnrolled = insertRun("metrolinx-alerts", "success", "2026-08-27T18:00:00Z", "2026-08-27T18:00:05Z");
        long regionalLatest = insertRun("metrolinx-alerts", "success", "2026-11-24T12:00:00Z", "2026-11-24T12:00:05Z");

        long scheduleOld = insertRun("gtfs-schedule", "success", "2026-08-26T12:00:00Z", "2026-08-26T12:01:00Z");
        long scheduleLatest = insertRun("gtfs-schedule", "success", "2026-11-24T12:00:00Z", "2026-11-24T12:01:00Z");

        int deleted = store.deleteOldIngestionRuns(cutoff);
        assertThat(deleted).isEqualTo(5);

        List<Long> remaining = jdbc.queryForList("select id from ingestion_runs order by id", Map.of(), Long.class);
        assertThat(remaining)
            .containsExactlyInAnyOrder(
                ttcCrossMidnightToUnfinalized,
                ttcNoRollup,
                ttcLatest,
                regionalUnrolled,
                regionalLatest,
                scheduleLatest
            )
            .doesNotContain(
                ttcFinalizedMidday,
                ttcFinalizedEdge,
                ttcFailedOld,
                regionalFinalized,
                scheduleOld
            );
    }

    // Plan 18 N2: notice history keeps whole occurrences; only ended ones past the cutoff go.
    @Test
    void deletesOnlyEndedNoticeOccurrencesWhoseLastEventIsPastTheCutoff() {
        jdbc.getJdbcTemplate().execute("delete from notice_history_events; delete from notice_history_open;");
        OffsetDateTime now = OffsetDateTime.parse("2026-11-30T12:00:00Z");
        OffsetDateTime cutoff = now.minusDays(31);

        insertNoticeEvent(1, 1, "opened", now.minusDays(45));
        insertNoticeEvent(2, 1, "cleared", now.minusDays(40));
        insertNoticeEvent(3, 3, "opened", now.minusDays(60));
        insertNoticeEvent(4, 3, "updated", now.minusDays(50));
        insertNoticeEvent(5, 3, "cleared", now.minusDays(10));
        insertNoticeEvent(6, 6, "opened", now.minusDays(60));
        jdbc.update("""
            insert into notice_history_open (occurrence_id, network, notice_key, member_keys, fingerprint, source_system)
            values (6, 'ttc', 'notice-6', '["notice-6"]', 'fingerprint', 'ttc-live-alerts')
            """, Map.of());

        int deleted = store.deleteEndedNoticeHistory(cutoff);

        assertThat(deleted).isEqualTo(2);
        assertThat(jdbc.queryForList("select id from notice_history_events order by id", Map.of(), Long.class))
            .containsExactly(3L, 4L, 5L, 6L);
    }

    @Test
    void deletesOldInactiveSurfaceNoticesWithTheirRoutesAndStops() {
        jdbc.getJdbcTemplate().execute("delete from surface_service_notices where id like 'retention-%'");
        OffsetDateTime now = OffsetDateTime.parse("2026-11-30T12:00:00Z");
        insertSurfaceNotice("retention-old-inactive", false, now.minusDays(100));
        insertSurfaceNotice("retention-recent-inactive", false, now.minusDays(10));
        insertSurfaceNotice("retention-old-active", true, now.minusDays(100));

        int deleted = store.deleteOldInactiveSurfaceServiceNotices(now.minusDays(90));

        assertThat(deleted).isEqualTo(1);
        assertThat(jdbc.queryForList(
            "select id from surface_service_notices where id like 'retention-%' order by id", Map.of(), String.class))
            .containsExactly("retention-old-active", "retention-recent-inactive");
        assertThat(jdbc.queryForObject("""
            select (select count(*) from surface_service_notice_routes where notice_id = 'retention-old-inactive')
                 + (select count(*) from surface_service_notice_stops where notice_id = 'retention-old-inactive')
            """, Map.of(), Integer.class)).isZero();
        jdbc.getJdbcTemplate().execute("delete from surface_service_notices where id like 'retention-%'");
    }

    private void insertNoticeEvent(long id, long occurrenceId, String state, OffsetDateTime happenedAt) {
        jdbc.update("""
            insert into notice_history_events (
                id, network, notice_key, occurrence_id, state, happened_at, source_system, source_id, mode,
                title, fingerprint
            ) values (
                :id, 'ttc', :key, :occurrenceId, :state, :happenedAt, 'ttc-live-alerts', :key, 'surface',
                'Detour', 'fingerprint'
            )
            """, new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("key", "notice-" + occurrenceId)
                .addValue("occurrenceId", occurrenceId)
                .addValue("state", state)
                .addValue("happenedAt", happenedAt));
    }

    private void insertSurfaceNotice(String id, boolean active, OffsetDateTime updatedAt) {
        MapSqlParameterSource parameters = new MapSqlParameterSource()
            .addValue("id", id)
            .addValue("active", active)
            .addValue("updatedAt", updatedAt);
        jdbc.update("""
            insert into surface_service_notices (
                id, source_id, category, title, description, raw_payload, active, created_at, updated_at
            ) values (:id, :id, 'detour', 'Detour', '', '{}', :active, :updatedAt, :updatedAt)
            """, parameters);
        jdbc.update("""
            insert into surface_service_notice_routes (notice_id, route_id, sort_order) values (:id, '29', 1)
            """, parameters);
        jdbc.update("""
            insert into surface_service_notice_stops (notice_id, stop_id, stop_name, sort_order)
            values (:id, '1234', 'Dufferin St', 1)
            """, parameters);
    }

    private void insertRollup(String networkId, LocalDate date, OffsetDateTime rolledUpAt) {
        jdbc.update("""
            insert into reliability_observation_windows (network_id, observation_date, covered, observed_minutes, rolled_up_at)
            values (:networkId, :date, '{}'::tstzmultirange, 0, :rolledUpAt)
            """, new MapSqlParameterSource()
                .addValue("networkId", networkId)
                .addValue("date", date)
                .addValue("rolledUpAt", rolledUpAt));
    }

    private long insertRun(String runType, String status, String startedAt, String completedAt) {
        return jdbc.queryForObject("""
            insert into ingestion_runs (run_type, status, started_at, completed_at)
            values (:runType, :status, cast(:startedAt as timestamptz), cast(:completedAt as timestamptz))
            returning id
            """, new MapSqlParameterSource()
                .addValue("runType", runType)
                .addValue("status", status)
                .addValue("startedAt", startedAt)
                .addValue("completedAt", completedAt),
            Long.class);
    }

    private static boolean isDatabaseAvailable() {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress("127.0.0.1", 5434), 1000);
            return true;
        } catch (Exception exception) {
            return false;
        }
    }

    private static DataSource createDataSource() {
        return new DriverManagerDataSource(
            System.getProperty("spring.datasource.url", System.getenv().getOrDefault("SPRING_DATASOURCE_URL", DEFAULT_URL)),
            System.getProperty("spring.datasource.username", System.getenv().getOrDefault("SPRING_DATASOURCE_USERNAME", "linewatch")),
            System.getProperty("spring.datasource.password", System.getenv().getOrDefault("SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password"))
        );
    }
}
