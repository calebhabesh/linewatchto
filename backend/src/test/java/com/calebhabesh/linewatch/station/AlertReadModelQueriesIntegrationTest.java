package com.calebhabesh.linewatch.station;

import static org.assertj.core.api.Assertions.assertThat;

import com.calebhabesh.linewatch.LinewatchApplication;
import com.calebhabesh.linewatch.alert.AlertDashboardService;
import com.calebhabesh.linewatch.alert.AlertEntity;
import com.calebhabesh.linewatch.alert.TtcDashboardReadModel;
import java.sql.DriverManager;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.jdbc.core.JdbcTemplate;

/** What the TTC alert read model asks PostgreSQL, and that it keeps the rows' order and lines. */
class AlertReadModelQueriesIntegrationTest {
    private static final String NOW = "timestamptz '2026-07-22T14:00:00Z'";

    @Test
    void readModelLoadsEachAlertSetAndItsLinesOnce() throws Exception {
        String url = setting("spring.datasource.url", "SPRING_DATASOURCE_URL",
            "jdbc:postgresql://127.0.0.1:5434/linewatch_test");
        String username = setting("spring.datasource.username", "SPRING_DATASOURCE_USERNAME", "linewatch");
        String password = setting("spring.datasource.password", "SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password");
        try (var connection = DriverManager.getConnection(url, username, password)) {
            assertThat(connection.isValid(1)).isTrue();
        } catch (java.sql.SQLException exception) {
            Assumptions.abort("PostgreSQL test database is unavailable");
        }

        String schema = "alert_read_model_" + UUID.randomUUID().toString().replace("-", "");
        try (var connection = DriverManager.getConnection(url, username, password);
             var statement = connection.createStatement()) {
            statement.execute("CREATE SCHEMA " + schema);
            try (var context = new SpringApplicationBuilder(
                LinewatchApplication.class, StationDetailImpactCachingIntegrationTest.TestConfig.class).run(
                "--server.port=0", "--management.server.port=0",
                "--spring.datasource.url=" + url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema + ",public",
                "--spring.datasource.username=" + username, "--spring.datasource.password=" + password,
                "--spring.flyway.default-schema=" + schema,
                "--spring.jpa.properties.hibernate.default_schema=" + schema,
                "--linewatch.ingestion.alerts.enabled=false", "--linewatch.ingestion.metrolinx.enabled=false",
                "--linewatch.arrivals.enabled=false", "--linewatch.arrivals.gtfs-import-enabled=false",
                "--linewatch.arrivals.gtfs-refresh-enabled=false", "--linewatch.regional.arrivals.enabled=false",
                "--linewatch.regional.arrivals.schedule-enabled=false", "--linewatch.regional.train-markers.enabled=false",
                "--linewatch.surface-arrivals.ttc-enabled=false", "--linewatch.surface-arrivals.regional-enabled=false",
                "--linewatch.station-notices.monitor.enabled=false", "--linewatch.performance.ttc.enabled=false",
                "--linewatch.push.enabled=false", "--linewatch.maintenance.cleanup.enabled=false"
            )) {
                var jdbc = context.getBean(JdbcTemplate.class);
                var recorder = context.getBean(StationDetailImpactCachingIntegrationTest.SqlRecorder.class);
                var service = context.getBean(AlertDashboardService.class);
                seed(jdbc);

                recorder.clear();
                TtcDashboardReadModel model = service.createReadModel();
                List<String> sql = recorder.snapshot();

                // Active alerts, planned closures and retained ended-early children: one query each,
                // with one more each for their lines and stations.
                assertThat(reads(sql, "alerts")).isEqualTo(3);
                assertThat(reads(sql, "transit_lines")).isEqualTo(3);
                assertThat(reads(sql, "alert_stations")).isEqualTo(3);
                assertThat(reads(sql, "alert_active_periods")).isEqualTo(1);
                assertThat(reads(sql, "line_segments")).isEqualTo(1);

                recorder.clear();
                assertThat(service.activeSegmentImpacts()).isEqualTo(model.segmentImpacts());
                assertThat(reads(recorder.snapshot(), "alerts")).isEqualTo(3);
                recorder.clear();
                assertThat(service.activeStationNodeImpacts()).isEqualTo(model.stationNodeImpacts());
                assertThat(reads(recorder.snapshot(), "alerts")).isEqualTo(3);

                // Same rows in the order PostgreSQL gives for the alerts alone, each with its own line.
                assertThat(model.activeAlertEntities()).extracting(AlertEntity::getId)
                    .containsExactlyElementsOf(ids(jdbc, "active-alert").stream()
                        .filter(id -> !id.equals("live-ended")).toList());
                assertThat(model.plannedClosureEntities()).extracting(AlertEntity::getId)
                    .containsExactlyElementsOf(ids(jdbc, "planned-closure"));
                assertThat(Stream.concat(model.activeAlertEntities().stream(), model.plannedClosureEntities().stream())
                    .map(alert -> alert.getId() + " " + alert.getLine().getId() + " " + alert.getLine().getNumber()
                        + " " + alert.getLine().getName() + " " + alert.getLine().getColor()))
                    .containsExactlyInAnyOrderElementsOf(jdbc.queryForList("""
                        select a.id || ' ' || l.id || ' ' || l.number || ' ' || l.name || ' ' || l.color
                        from alerts a join transit_lines l on l.id = a.line_id
                        where a.active and a.id <> 'live-ended'
                        """, String.class));

                // Each closure below has one window; its child ended early while still active, or after
                // it was retained as an inactive alert or closure. Only the untouched one is left.
                assertThat(model.plannedClosures()).extracting(AlertDashboardService.PlannedClosureDto::id)
                    .containsExactly("plan-open");
            } finally {
                statement.execute("DROP SCHEMA " + schema + " CASCADE");
            }
        }
    }

    private static void seed(JdbcTemplate jdbc) {
        jdbc.execute("""
            insert into ingestion_runs (run_type, status, started_at, completed_at, records_processed, records_fetched,
                records_staged, records_normalized, records_unmatched, source_feed_updated_at)
            values ('alerts', 'success', %1$s - interval '2 minutes', %1$s - interval '1 minute', 1, 1, 1, 1, 0,
                %1$s - interval '1 minute')
            """.formatted(NOW));
        insert(jdbc, "live-d", "line-6", "active-alert", "delay", "Delays", true);
        insert(jdbc, "live-a", "line-1", "active-alert", "suspension", "No service", true);
        insert(jdbc, "live-ended", "line-2", "active-alert", "suspension", "ENDED EARLY - No service", true);
        insert(jdbc, "live-c", "line-5", "active-alert", "delay", "Delays", true);
        insert(jdbc, "live-b", "line-1", "active-alert", "delay", "Delays", true);
        insert(jdbc, "old-alert", "line-4", "active-alert", "suspension", "ENDED EARLY - No service", false);
        insert(jdbc, "old-closure", "line-5", "planned-closure", "planned-closure", "ENDED EARLY - Closure", false);
        insert(jdbc, "plan-retained-closure", "line-5", "planned-closure", "planned-closure", "Closure", true);
        insert(jdbc, "plan-active", "line-2", "planned-closure", "planned-closure", "Closure", true);
        insert(jdbc, "plan-open", "line-1", "planned-closure", "planned-closure", "Closure", true);
        insert(jdbc, "plan-retained-alert", "line-4", "planned-closure", "planned-closure", "Closure", true);
        window(jdbc, "plan-active", "src-live-ended");
        window(jdbc, "plan-retained-alert", "src-old-alert");
        window(jdbc, "plan-retained-closure", "src-old-closure");
        window(jdbc, "plan-open", "src-unlisted");
    }

    private static void insert(
        JdbcTemplate jdbc, String id, String lineId, String type, String kind, String title, boolean active
    ) {
        jdbc.update("""
            insert into alerts (id, source_id, line_id, type, severity, title, full_title, description, active,
                source_alert_type, effect, direction, impact_kind, start_station_id, end_station_id,
                active_period_start, source_updated_at, raw_payload, normalized_fingerprint, updated_at)
            select ?, 'src-' || ?, line_id, ?, 'delay', ?, ?, 'Details', ?, 'Live Alerts', 'NO_SERVICE', 'Both Ways', ?,
                station_a_id, station_b_id, %1$s - interval '1 hour', %1$s, '{}', ?, %1$s
            from line_segments where line_id = ? order by sort_order limit 1
            """.formatted(NOW), id, id, type, title, title, active, kind, id, lineId);
        jdbc.update("insert into alert_stations (alert_id, station_id, sort_order) select id, start_station_id, 0 from alerts where id = ?", id);
    }

    private static void window(JdbcTemplate jdbc, String alertId, String childSourceId) {
        jdbc.update("""
            insert into alert_active_periods (alert_id, source_period_id, starts_at, ends_at, sort_order, source_current_continuous)
            values (?, ?, %1$s - interval '1 hour', %1$s + interval '4 hours', 0, false)
            """.formatted(NOW), alertId, childSourceId);
    }

    private static List<String> ids(JdbcTemplate jdbc, String type) {
        return jdbc.queryForList("select id from alerts where active and type = ?", String.class, type);
    }

    private static long reads(List<String> statements, String table) {
        return statements.stream().filter(sql -> sql.matches("(?is).*\\bfrom\\s+(?:\\w+\\.)?" + table + "\\b.*")).count();
    }

    private static String setting(String property, String environment, String fallback) {
        return System.getProperty(property, System.getenv().getOrDefault(environment, fallback));
    }
}
