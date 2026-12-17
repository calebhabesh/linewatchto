package com.calebhabesh.linewatch.regional;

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
import tools.jackson.databind.json.JsonMapper;

/**
 * History snapshots, which Alert History and reliability read, record what riders were shown: planned work
 * from its announcement, an incident's closure only once it is in effect (plan 20, decision 6).
 */
class RegionalAlertSnapshotIntegrationTest {
    private static final OffsetDateTime START = OffsetDateTime.parse("2026-07-28T19:00:00Z");

    @Test
    void anIncidentAnnouncedBeforeItStartsIsRecordedOnlyOnceItIsInEffect() {
        inRolledBackTransaction((jdbc, store) -> {
            store.upsertAlert(closure("regional-g1-snapshot-incident", "suspension"), START.minusMinutes(30));
            store.upsertAlert(closure("regional-g1-snapshot-planned", "planned-closure"), START.minusMinutes(30));
            store.upsertAlert(closure("regional-g1-snapshot-incident", "suspension"), START.plusMinutes(2));
            store.upsertAlert(closure("regional-g1-snapshot-planned", "planned-closure"), START.plusMinutes(2));

            assertThat(snapshots(jdbc, "regional-g1-snapshot-incident"))
                .containsExactly("false@" + START.minusMinutes(30).toInstant(), "true@" + START.plusMinutes(2).toInstant());
            assertThat(snapshots(jdbc, "regional-g1-snapshot-planned"))
                .containsExactly("true@" + START.minusMinutes(30).toInstant());
        });
    }

    private static RegionalNormalizedAlert closure(String id, String kind) {
        return new RegionalNormalizedAlert(id, MetrolinxSourceSystem.GO_SERVICE_ALERTS, id, "regional-ki", kind,
            "Kitchener - Closure", "No train service between Bramalea GO and Kitchener GO.", "Metrolinx service update",
            START, START.plusHours(4), START.minusHours(1), List.of("bramalea", "kitchener"), List.of(),
            "source-active-period", "{}");
    }

    private static List<String> snapshots(NamedParameterJdbcTemplate jdbc, String alertId) {
        return jdbc.query("""
            select active, snapshot_time from regional_alert_snapshots where alert_id = :id order by snapshot_time, id
            """, Map.of("id", alertId), (rs, row) -> rs.getBoolean("active") + "@"
                + rs.getObject("snapshot_time", OffsetDateTime.class).toInstant());
    }

    private interface Work {
        void run(NamedParameterJdbcTemplate jdbc, RegionalAlertStore store);
    }

    private static void inRolledBackTransaction(Work work) {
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
        var store = new RegionalAlertStore(jdbc, JsonMapper.builder().findAndAddModules().build(),
            Clock.fixed(Instant.from(START), ZoneOffset.UTC), new MetrolinxProperties());
        new TransactionTemplate(new DataSourceTransactionManager(ds)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            work.run(jdbc, store);
        });
    }
}
