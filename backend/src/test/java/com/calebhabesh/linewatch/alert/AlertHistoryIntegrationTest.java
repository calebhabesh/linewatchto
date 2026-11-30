package com.calebhabesh.linewatch.alert;

import static org.assertj.core.api.Assertions.assertThat;

import com.calebhabesh.linewatch.noticehistory.NoticeHistoryReadRepository;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.function.Consumer;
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
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Plan 18 N4 Alert History reads against the local PostGIS test database (skips when unreachable):
 * the rail contract against the last release's output, GO/UP advisories, and notice modes.
 */
class AlertHistoryIntegrationTest {
    static final Instant NOW = Instant.parse("2031-06-20T16:30:00Z");
    private static final JsonMapper JSON = JsonMapper.builder().findAndAddModules().build();
    /** Fields N4 added; everything else in a rail response must read as the last release wrote it. */
    private static final List<String> ADDED_RESPONSE_FIELDS = List.of("mode", "noticeHistoryStartedAt");
    private static final List<String> ADDED_INCIDENT_FIELDS = List.of(
        "mode", "kind", "routeIds", "stops", "routeType", "category", "timing", "url", "beforeHistory");

    private DataSource dataSource;
    private NamedParameterJdbcTemplate jdbc;
    private AlertHistoryService service;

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
        service = new AlertHistoryService(
            new AlertHistoryRepository(jdbc),
            new NoticeHistoryReadRepository(jdbc, JSON),
            Clock.fixed(NOW, ZoneOffset.UTC)
        );
    }

    @Test
    void aRailResponseReadsAsTheLastReleaseWroteItOnAnUnchangedDataset() {
        // The fixtures are 1.5.0's (HEAD 24beaa5c) responses to this dataset. A request without a
        // mode gets no notice, not even the GO/UP train notice that the rail mode lists.
        inRolledBackTransaction(database -> {
            database.seedRailContract();
            for (String network : List.of("ttc", "regional")) {
                var response = service.history(network, "30d", null, 5_000);
                assertThat(response.mode()).isEqualTo("alerts");
                assertThat(response.noticeHistoryStartedAt()).isEqualTo(OffsetDateTime.parse("2031-06-01T12:00:00Z"));
                assertThat(response.incidents()).isNotEmpty().allSatisfy(incident -> {
                    assertThat(incident.mode()).isEqualTo("rail");
                    assertThat(incident.kind()).isEqualTo("alert");
                });
                assertThat(withoutAddedFields(JSON.readTree(JSON.writeValueAsString(response))))
                    .isEqualTo(fixture("alert-history/rail-contract-" + network + ".json"));
            }
            assertThat(service.history("regional", "30d", "rail", 5_000).incidents())
                .extracting(AlertHistoryResponses.AlertHistoryIncidentDto::kind)
                .containsExactly("alert", "notice", "alert");
        });
    }

    @Test
    void aGoUpAdvisoryOpensWhenFirstSeenAndEndsAsNoLongerListed() {
        inRolledBackTransaction(database -> {
            database.regionalAlert("regional-go-1-lw", "M0000000001", "advisory", false, "2031-06-20T14:00:00Z");
            database.regionalSnapshot(970_001, "regional-go-1-lw", "advisory", "Train trip modified", false, "2031-06-20T13:00:00Z");
            database.regionalAlert("regional-go-2-lw", "M0000000002", "advisory", true, "2031-06-20T16:28:00Z");
            database.regionalSnapshot(970_002, "regional-go-2-lw", "advisory", "Dec. 11-12: Service adjustments", false, "2031-06-20T12:00:00Z");
            // A planned closure read once as an advisory stays one occurrence, and its end is a
            // restoration.
            database.regionalAlert("regional-go-3-ki", "M0000000003", "planned-closure", false, "2031-06-20T15:00:00Z");
            database.regionalSnapshot(970_003, "regional-go-3-ki", "planned-closure", "Weekend closure", true, "2031-06-20T08:00:00Z");
            database.regionalSnapshot(970_004, "regional-go-3-ki", "advisory", "Weekend closure", false, "2031-06-20T09:00:00Z");
            database.regionalSnapshot(970_005, "regional-go-3-ki", "planned-closure", "Weekend closure", true, "2031-06-20T10:00:00Z");
            database.regionalSnapshot(970_006, "regional-go-3-ki", "planned-closure", "Weekend closure", false, "2031-06-20T15:00:00Z");

            var incidents = service.history("regional", "today", "rail", 5_000).incidents();

            assertThat(incidents).extracting(AlertHistoryResponses.AlertHistoryIncidentDto::alertId)
                .containsExactly("regional-go-3-ki", "regional-go-1-lw", "regional-go-2-lw");
            var ended = incidents.get(1);
            assertThat(ended.incidentId()).isEqualTo("regional-go-1-lw:occurrence:970001");
            assertThat(ended.status()).isEqualTo("cleared");
            assertThat(ended.firstSeenAt()).isEqualTo(OffsetDateTime.parse("2031-06-20T13:00:00Z"));
            assertThat(ended.clearedAt()).isEqualTo(OffsetDateTime.parse("2031-06-20T14:00:00Z"));
            assertThat(ended.durationMinutes()).isEqualTo(60L);
            assertThat(ended.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::label)
                .containsExactly("No Longer Listed", "Alert opened");
            assertThat(ended.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::id)
                .containsExactly(-970_001L, 970_001L);

            var listed = incidents.get(2);
            assertThat(listed.status()).isEqualTo("active");
            assertThat(listed.latestState()).isEqualTo("opened");
            assertThat(listed.firstSeenAt()).isEqualTo(OffsetDateTime.parse("2031-06-20T12:00:00Z"));

            var closure = incidents.get(0);
            assertThat(closure.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::state)
                .containsExactly("cleared", "updated", "updated", "opened");
            assertThat(closure.events().getFirst().label()).isEqualTo("Service restored");
            assertThat(closure.durationMinutes()).isEqualTo(420L);
        });
    }

    @Test
    void noticeModesFollowEachOccurrencesLatestEventAndThePeriodRule() {
        inRolledBackTransaction(database -> {
            database.startRecording("regional", "2031-06-20T10:00:00Z");
            // GO Bus, opened in the period.
            database.notice(980_001, 980_001, "regional", "regional-notice-500637", "opened", "2031-06-20T11:00:00Z",
                "metrolinx-go-gtfs-alerts", "500637", "surface", false);
            // A rail notice listed when recording began, cleared later.
            database.notice(980_002, 980_002, "regional", "regional-notice-M0000534406", "opened", "2031-06-20T10:00:00Z",
                "metrolinx-go-service-alerts", "M0000534406", "rail", true);
            database.notice(980_003, 980_002, "regional", "regional-notice-M0000534406", "cleared", "2031-06-20T12:00:00Z",
                "metrolinx-go-service-alerts", "M0000534406", "rail", false);
            // A rail notice whose routes became bus-only belongs to the surface mode now.
            database.notice(980_004, 980_004, "regional", "regional-notice-M0000534500", "opened", "2031-06-20T10:30:00Z",
                "metrolinx-go-information-alerts", "M0000534500", "rail", false);
            database.notice(980_005, 980_004, "regional", "regional-notice-M0000534500", "updated", "2031-06-20T13:00:00Z",
                "metrolinx-go-information-alerts", "M0000534500", "surface", false);
            // Opened yesterday and unchanged: outside today, as for rail alerts.
            database.notice(980_006, 980_006, "regional", "regional-notice-500001", "opened", "2031-06-19T09:00:00Z",
                "metrolinx-go-gtfs-alerts", "500001", "surface", false);

            assertThat(keys(service.history("regional", "today", "surface", 5_000)))
                .containsExactly("regional-notice-M0000534500", "regional-notice-500637");
            assertThat(keys(service.history("regional", "today", "rail", 5_000)))
                .containsExactly("regional-notice-M0000534406");
            assertThat(keys(service.history("regional", "today", "all", 5_000)))
                .containsExactly("regional-notice-M0000534500", "regional-notice-M0000534406", "regional-notice-500637");
            assertThat(keys(service.history("regional", "7d", "surface", 5_000)))
                .containsExactly("regional-notice-M0000534500", "regional-notice-500637", "regional-notice-500001");
            assertThat(keys(service.history("regional", "today", "all", 2)))
                .containsExactly("regional-notice-M0000534500", "regional-notice-M0000534406");

            var beforeHistory = service.history("regional", "today", "rail", 5_000).incidents().getFirst();
            assertThat(beforeHistory.beforeHistory()).isTrue();
            assertThat(beforeHistory.firstSeenAt()).isNull();
            assertThat(beforeHistory.durationMinutes()).isNull();
            assertThat(beforeHistory.status()).isEqualTo("cleared");
            assertThat(beforeHistory.events()).extracting(AlertHistoryResponses.AlertHistoryEventDto::label)
                .containsExactly("No Longer Listed", "Listed Before History Began");
            assertThat(beforeHistory.stops()).containsExactly(new AlertHistoryResponses.AlertHistoryStopDto("1", "Union"));
            assertThat(beforeHistory.routeIds()).containsExactly("LW");
            assertThat(service.history("ttc", "today", "all", 5_000).noticeHistoryStartedAt()).isNull();
        });
    }

    @Test
    void aGoUpNoticeFromARailAlertsMetrolinxNoticeIsFoldedWhereBothAreListed() {
        inRolledBackTransaction(database -> {
            database.regionalAlert("regional-go-534503-lw", "M0000534503", "delay", true, "2031-06-20T16:28:00Z");
            database.regionalSnapshot(970_010, "regional-go-534503-lw", "delay", "Delays", true, "2031-06-20T12:05:00Z");
            // Its GTFS-RT post, listed as a notice until the reading made it a rail alert.
            database.notice(980_010, 980_010, "regional", "regional-notice-534503", "opened", "2031-06-20T11:00:00Z",
                "metrolinx-go-gtfs-alerts", "534503", "rail", false);
            database.notice(980_011, 980_010, "regional", "regional-notice-534503", "cleared", "2031-06-20T11:58:00Z",
                "metrolinx-go-gtfs-alerts", "534503", "rail", false);

            assertThat(service.history("regional", "today", "rail", 5_000).incidents())
                .extracting(AlertHistoryResponses.AlertHistoryIncidentDto::kind)
                .containsExactly("alert");
        });
    }

    private static List<String> keys(AlertHistoryResponses.AlertHistoryResponse response) {
        return response.incidents().stream().map(AlertHistoryResponses.AlertHistoryIncidentDto::alertId).toList();
    }

    static JsonNode withoutAddedFields(JsonNode response) {
        ObjectNode copy = (ObjectNode) response.deepCopy();
        ADDED_RESPONSE_FIELDS.forEach(copy::remove);
        copy.get("incidents").forEach(incident -> ADDED_INCIDENT_FIELDS.forEach(((ObjectNode) incident)::remove));
        return copy;
    }

    private JsonNode fixture(String path) {
        try (InputStream input = getClass().getClassLoader().getResourceAsStream(path)) {
            return JSON.readTree(input);
        } catch (java.io.IOException exception) {
            throw new IllegalStateException(exception);
        }
    }

    private void inRolledBackTransaction(Consumer<Database> work) {
        new TransactionTemplate(new DataSourceTransactionManager(dataSource)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            jdbc.getJdbcTemplate().execute("""
                delete from notice_history_events; delete from notice_history_open; delete from notice_history_networks;
                delete from snapshots; delete from regional_alert_snapshots;
                """);
            work.accept(new Database(jdbc));
        });
    }

    /** Seeds rows with fixed IDs, so responses (incident and event IDs) are reproducible. */
    record Database(NamedParameterJdbcTemplate jdbc) {
        /** TTC and GO/UP rail alerts, plus surface notices the rail mode must leave out. */
        void seedRailContract() {
            ttcAlert("ttc-contract-1", "line-2");
            ttcSnapshot(960_001, "ttc-contract-1", "line-2", true, "delay", "kipling", "kipling", "westbound", "2031-06-18T08:00:00Z");
            ttcSnapshot(960_002, "ttc-contract-1", "line-2", true, "suspension", "kipling", "st-george", "eastbound", "2031-06-18T08:20:00Z");
            ttcSnapshot(960_003, "ttc-contract-1", "line-2", false, "suspension", "kipling", "st-george", "eastbound", "2031-06-18T09:05:00Z");
            ttcSnapshot(960_004, "ttc-contract-1", "line-2", true, "delay", "kipling", "kipling", "bidirectional", "2031-06-20T15:00:00Z");
            ttcAlert("ttc-contract-2", "line-1");
            ttcSnapshot(960_005, "ttc-contract-2", "line-1", true, "reduced-speed-zone", "union", "st-george", null, "2031-06-10T10:00:00Z");
            ttcSnapshot(960_006, "ttc-contract-2", "line-1", true, "reduced-speed-zone", "union", "st-george", null, "2031-06-19T10:00:00Z");

            regionalAlert("regional-go-100-le", "M0000000100", "delay", false, "2031-06-19T13:00:00Z");
            regionalSnapshot(970_101, "regional-go-100-le", "delay", "Lakeshore East delays", true, "2031-06-19T12:00:00Z");
            regionalSnapshot(970_102, "regional-go-100-le", "delay", "Lakeshore East delays", false, "2031-06-19T13:00:00Z");
            regionalAlert("regional-up-200-up-main", "200", "suspension", true, "2031-06-20T16:28:00Z");
            regionalSnapshot(970_103, "regional-up-200-up-main", "suspension", "UP Express suspended", true, "2031-06-20T16:00:00Z");

            startRecording("ttc", "2031-06-01T12:00:00Z");
            startRecording("regional", "2031-06-01T12:00:00Z");
            notice(980_101, 980_101, "ttc", "ttc-surface-gtfsrt-1", "opened", "2031-06-20T09:00:00Z",
                "ttc-gtfs-rt", "gtfsrt-1", "surface", false);
            notice(980_102, 980_102, "regional", "regional-notice-500637", "opened", "2031-06-20T09:00:00Z",
                "metrolinx-go-gtfs-alerts", "500637", "surface", false);
            notice(980_103, 980_103, "regional", "regional-notice-M0000000300", "opened", "2031-06-20T09:00:00Z",
                "metrolinx-go-information-alerts", "M0000000300", "rail", false);
        }

        void ttcAlert(String id, String lineId) {
            jdbc.update("""
                insert into alerts (id, source_id, type, severity, title, description, impact_kind, line_id, active)
                values (:id, :id, 'active-alert', 'delay', 'Contract alert', 'Contract alert', 'delay', :lineId, false)
                """, new MapSqlParameterSource().addValue("id", id).addValue("lineId", lineId));
        }

        void ttcSnapshot(long id, String alertId, String lineId, boolean active, String eventType, String start,
                         String end, String direction, String at) {
            jdbc.update("""
                insert into snapshots (id, alert_id, severity, description, snapshot_time, active, source_updated_at,
                    source_id, line_id, title, event_type, source_alert_type, impact_kind, start_station_id,
                    end_station_id, direction, cause, cause_description)
                values (:id, :alertId, 'delay', :description, :at, :active, :at, :alertId, :lineId, :title,
                    :eventType, 'Live', :eventType, :start, :end, :direction, 'MECHANICAL_PROBLEM', 'mechanical problem')
                """, new MapSqlParameterSource()
                    .addValue("id", id).addValue("alertId", alertId).addValue("lineId", lineId)
                    .addValue("active", active).addValue("eventType", eventType).addValue("start", start)
                    .addValue("end", end).addValue("direction", direction)
                    .addValue("at", OffsetDateTime.parse(at))
                    .addValue("title", "Snapshot " + id)
                    .addValue("description", "Description " + id));
        }

        void regionalAlert(String id, String sourceId, String impactKind, boolean active, String updatedAt) {
            String sourceSystem = id.startsWith("regional-up-") ? "metrolinx-up-gtfs-alerts" : "metrolinx-go-service-alerts";
            jdbc.update("""
                insert into regional_alerts (id, source_system, source_id, line_id, impact_kind, title, description,
                    cause, station_ids, active, created_at, updated_at)
                values (:id, :sourceSystem, :sourceId, :lineId, :impactKind, :id, 'Regional description', 'Signal issue',
                    '["union","pickering"]'::jsonb, :active, :updatedAt, :updatedAt)
                """, new MapSqlParameterSource()
                    .addValue("id", id).addValue("sourceSystem", sourceSystem).addValue("sourceId", sourceId)
                    .addValue("lineId", lineId(id)).addValue("impactKind", impactKind).addValue("active", active)
                    .addValue("updatedAt", OffsetDateTime.parse(updatedAt)));
        }

        void regionalSnapshot(long id, String alertId, String impactKind, String title, boolean active, String at) {
            jdbc.update("""
                insert into regional_alert_snapshots (id, alert_id, line_id, impact_kind, title, station_ids, active, snapshot_time)
                values (:id, :alertId, :lineId, :impactKind, :title, '["union","pickering"]'::jsonb, :active, :at)
                """, new MapSqlParameterSource()
                    .addValue("id", id).addValue("alertId", alertId).addValue("lineId", lineId(alertId))
                    .addValue("impactKind", impactKind).addValue("title", title).addValue("active", active)
                    .addValue("at", OffsetDateTime.parse(at)));
        }

        void startRecording(String network, String at) {
            jdbc.update("insert into notice_history_networks (network, recording_started_at) values (:network, :at)",
                new MapSqlParameterSource().addValue("network", network).addValue("at", OffsetDateTime.parse(at)));
        }

        void notice(long id, long occurrenceId, String network, String key, String state, String at,
                    String sourceSystem, String sourceId, String mode, boolean beforeHistory) {
            jdbc.update("""
                insert into notice_history_events (id, network, notice_key, occurrence_id, state, happened_at,
                    source_system, source_id, mode, route_type, category, timing, title, description, location,
                    route_ids, stops, fingerprint, before_history)
                values (:id, :network, :key, :occurrenceId, :state, :at, :sourceSystem, :sourceId, :mode,
                    :routeType, 'detour', null, 'Notice ' || :key, 'Body', '', cast(:routeIds as jsonb),
                    '[{"stopId":"1","stopName":"Union"}]'::jsonb, 'f', :beforeHistory)
                """, new MapSqlParameterSource()
                    .addValue("id", id).addValue("occurrenceId", occurrenceId).addValue("network", network)
                    .addValue("key", key).addValue("state", state).addValue("at", OffsetDateTime.parse(at))
                    .addValue("sourceSystem", sourceSystem).addValue("sourceId", sourceId).addValue("mode", mode)
                    .addValue("routeType", "surface".equals(mode) ? "GO Bus" : "GO / UP")
                    .addValue("routeIds", "surface".equals(mode) ? "[\"88\"]" : "[\"LW\"]")
                    .addValue("beforeHistory", beforeHistory));
        }

        private static String lineId(String alertId) {
            if (alertId.startsWith("regional-up-")) return "regional-up";
            String[] parts = alertId.split("-");
            return "regional-" + parts[parts.length - 1];
        }
    }
}
