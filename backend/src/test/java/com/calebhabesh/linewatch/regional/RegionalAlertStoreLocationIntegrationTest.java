package com.calebhabesh.linewatch.regional;

import tools.jackson.databind.json.JsonMapper;
import static org.assertj.core.api.Assertions.assertThat;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The dashboard and line push read a GO/UP alert's place and residual delays back from its stored row and
 * its source's classification ({@code serviceEffect}, {@code scope}), not from normalization: an unplaced
 * alert keeps no place, leftover delays read as Residual Delays, and a placed delay keeps its stations.
 */
class RegionalAlertStoreLocationIntegrationTest {
    private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-07-28T18:15:00Z");

    @Test
    void unplacedAndResidualAlertsReadBackWithoutAPlace() {
        DriverManagerDataSource ds = testDatabase();
        var jdbc = new NamedParameterJdbcTemplate(ds);
        var store = new RegionalAlertStore(jdbc, JsonMapper.builder().findAndAddModules().build(),
            Clock.fixed(NOW.toInstant(), ZoneOffset.UTC), new MetrolinxProperties());
        new TransactionTemplate(new DataSourceTransactionManager(ds)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            store(jdbc, store, "location-unplaced", "delay", "{\"serviceEffect\":\"delay\",\"scope\":\"unknown\"}");
            store(jdbc, store, "location-residual", "delay",
                "{\"serviceEffect\":\"service-recovering\",\"scope\":\"unknown\"}");
            store(jdbc, store, "location-closure", "suspension", "{\"serviceEffect\":\"no-service\",\"scope\":\"unknown\"}");
            store(jdbc, store, "location-placed", "delay", "{\"serviceEffect\":\"delay\",\"scope\":\"segment-span\"}");

            List<RegionalNormalizedAlert> active = store.findActiveAlerts();
            assertThat(active).filteredOn(alert -> alert.id().equals("location-unplaced")).singleElement()
                .satisfies(alert -> {
                    assertThat(alert.locationUnknown()).isTrue();
                    assertThat(alert.residualDelays()).isFalse();
                    assertThat(alert.stationIds()).isEmpty();
                    assertThat(alert.affectedSegmentIds()).isEmpty();
                });
            assertThat(active).filteredOn(alert -> alert.id().equals("location-residual")).singleElement()
                .satisfies(alert -> {
                    assertThat(alert.locationUnknown()).isTrue();
                    assertThat(alert.residualDelays()).isTrue();
                    assertThat(alert.affectedSegmentIds()).isEmpty();
                });
            assertThat(active).filteredOn(alert -> alert.id().equals("location-closure")).singleElement()
                .satisfies(alert -> {
                    assertThat(alert.impactKind()).isEqualTo("suspension");
                    assertThat(alert.locationUnknown()).isTrue();
                    assertThat(alert.affectedSegmentIds()).isEmpty();
                });
            assertThat(active).filteredOn(alert -> alert.id().equals("location-placed")).singleElement()
                .satisfies(alert -> {
                    assertThat(alert.locationUnknown()).isFalse();
                    assertThat(alert.residualDelays()).isFalse();
                    assertThat(alert.stationIds()).containsExactly("burlington", "appleby");
                    assertThat(alert.affectedSegmentIds()).containsExactly("lw-burlington-appleby");
                });
        });
    }

    /** A source with this classification and an alert stored with a place, as an older build may have left it. */
    private static void store(
        NamedParameterJdbcTemplate jdbc, RegionalAlertStore store, String id, String kind, String classification
    ) {
        store.upsertSource(new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_SERVICE_ALERTS, id, "{}"), NOW);
        jdbc.update("""
            update metrolinx_alert_source_records
            set deterministic_classification = cast(:classification as jsonb)
            where source_system = :source and source_id = :id
            """, Map.of("source", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "id", id, "classification", classification));
        store.upsertAlert(new RegionalNormalizedAlert(
            id, MetrolinxSourceSystem.GO_SERVICE_ALERTS, id, "regional-lw", kind, "Delays", "Trains are delayed",
            "Signal issue", NOW.minusMinutes(20), null, NOW, List.of("burlington", "appleby"),
            List.of("lw-burlington-appleby"), "source-published", "{}"
        ), NOW);
    }

    private static DriverManagerDataSource testDatabase() {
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
        return ds;
    }
}
