package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.OffsetDateTime;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

/** Reads against the local PostGIS test database (skips when unreachable). */
class RegionalIngestionRunStoreIntegrationTest {
    @Test
    void trackingStartsAtTheOldestRunThatCheckedARequiredSource() {
        String url = System.getProperty("spring.datasource.url", System.getenv().getOrDefault(
            "SPRING_DATASOURCE_URL", "jdbc:postgresql://127.0.0.1:5434/linewatch_test"));
        var address = java.net.URI.create(url.substring("jdbc:".length()));
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(address.getHost(), address.getPort()), 1000);
        } catch (Exception exception) {
            Assumptions.abort("PostgreSQL test database is unavailable");
        }
        var dataSource = new DriverManagerDataSource(
            url,
            System.getProperty("spring.datasource.username", System.getenv().getOrDefault("SPRING_DATASOURCE_USERNAME", "linewatch")),
            System.getProperty("spring.datasource.password", System.getenv().getOrDefault("SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password"))
        );
        Flyway.configure().dataSource(dataSource).load().migrate();
        var jdbc = new NamedParameterJdbcTemplate(dataSource);
        var store = new RegionalIngestionRunStore(jdbc);
        new TransactionTemplate(new DataSourceTransactionManager(dataSource)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            jdbc.update("delete from ingestion_runs", Map.of());
            assertThat(store.findFirstRequiredSourceFetchAt()).isEmpty();

            // Newest first, so insertion order cannot give the answer.
            source(jdbc, store.createRunning(OffsetDateTime.parse("2031-06-04T12:00:00Z")), true);
            source(jdbc, store.createRunning(OffsetDateTime.parse("2031-06-03T12:00:00Z")), true);
            source(jdbc, store.createRunning(OffsetDateTime.parse("2031-06-02T12:00:00Z")), false);
            store.createRunning(OffsetDateTime.parse("2031-06-01T12:00:00Z"));

            assertThat(store.findFirstRequiredSourceFetchAt()).hasValueSatisfying(first ->
                assertThat(first).isEqualTo(OffsetDateTime.parse("2031-06-03T12:00:00Z")));
        });
    }

    private static void source(NamedParameterJdbcTemplate jdbc, long runId, boolean required) {
        jdbc.update("""
            insert into metrolinx_ingestion_source_runs (run_id, source_system, required, complete, records_fetched)
            values (:runId, 'test-source', :required, true, 0)
            """, new MapSqlParameterSource().addValue("runId", runId).addValue("required", required));
    }
}
