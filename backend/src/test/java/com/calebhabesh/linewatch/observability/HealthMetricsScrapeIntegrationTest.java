package com.calebhabesh.linewatch.observability;

import static org.assertj.core.api.Assertions.assertThat;

import com.calebhabesh.linewatch.arrival.ArrivalProperties;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleRefreshRunService;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleRefreshRunStore;
import com.calebhabesh.linewatch.health.ReliabilityHealthController;
import com.calebhabesh.linewatch.ingestion.AlertIngestionProperties;
import com.calebhabesh.linewatch.ingestion.IngestionFreshness;
import com.calebhabesh.linewatch.ingestion.IngestionRunStore;
import com.calebhabesh.linewatch.regional.MetrolinxProperties;
import com.calebhabesh.linewatch.regional.RegionalIngestionFreshness;
import com.calebhabesh.linewatch.regional.RegionalIngestionRunStore;
import com.calebhabesh.linewatch.reliability.ReliabilityDerivationService;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.prometheusmetrics.PrometheusConfig;
import io.micrometer.prometheusmetrics.PrometheusMeterRegistry;
import java.lang.reflect.Proxy;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import org.springframework.jdbc.datasource.TransactionAwareDataSourceProxy;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Verifies against PostgreSQL that a full Prometheus scrape across all three health MeterBinders
 * runs 8 SQL queries (5 + 2 + 1) instead of 30 (20 + 8 + 2), returns accurate gauge values, and
 * refreshes after the 5-second snapshot TTL expires.
 */
class HealthMetricsScrapeIntegrationTest {
    private static final Instant BASE_NOW = Instant.parse("2031-06-20T19:00:00Z");

    @Test
    void fullPrometheusScrapeUsesDeduplicatedSnapshotsAndRefreshesAfterTtl() {
        String url = System.getProperty("spring.datasource.url", System.getenv().getOrDefault(
            "SPRING_DATASOURCE_URL", "jdbc:postgresql://127.0.0.1:5434/linewatch_test"));
        URI address = URI.create(url.substring("jdbc:".length()));
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(address.getHost(), address.getPort()), 1000);
        } catch (Exception exception) {
            Assumptions.abort("PostgreSQL test database is unavailable");
        }

        HikariConfig config = new HikariConfig();
        config.setJdbcUrl(url);
        config.setUsername(System.getProperty("spring.datasource.username",
            System.getenv().getOrDefault("SPRING_DATASOURCE_USERNAME", "linewatch")));
        config.setPassword(System.getProperty("spring.datasource.password",
            System.getenv().getOrDefault("SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password")));
        config.setMaximumPoolSize(2);

        try (HikariDataSource hikari = new HikariDataSource(config)) {
            Flyway.configure().dataSource(hikari).load().migrate();

            DataSourceTransactionManager txManager = new DataSourceTransactionManager(hikari);
            TransactionTemplate tx = new TransactionTemplate(txManager);
            TransactionAwareDataSourceProxy txAware = new TransactionAwareDataSourceProxy(hikari);
            AtomicInteger queryCount = new AtomicInteger();
            NamedParameterJdbcTemplate jdbc = new NamedParameterJdbcTemplate(countingDataSource(txAware, queryCount));
            NamedParameterJdbcTemplate setupJdbc = new NamedParameterJdbcTemplate(txAware);

            tx.executeWithoutResult(status -> {
                status.setRollbackOnly();
                seedState(setupJdbc);

                MutableTestClock clock = new MutableTestClock(BASE_NOW);

                IngestionRunStore ingestionRunStore = new IngestionRunStore(jdbc);
                AlertIngestionProperties alertProperties = new AlertIngestionProperties();
                alertProperties.setMaxDashboardAge(Duration.ofMinutes(10));
                IngestionFreshness ingestionFreshness = new IngestionFreshness(ingestionRunStore, alertProperties, clock);
                GtfsScheduleReadRepository scheduleReadRepository = new GtfsScheduleReadRepository(jdbc);
                GtfsScheduleRefreshRunService scheduleRefreshRunService = new GtfsScheduleRefreshRunService(
                    new GtfsScheduleRefreshRunStore(jdbc), clock);
                ArrivalProperties arrivalProperties = new ArrivalProperties();

                ReliabilityDerivationService derivationService = new ReliabilityDerivationService(
                    jdbc, null, null, null, txManager, clock);
                ReliabilityHealthController reliabilityController = new ReliabilityHealthController(
                    derivationService, true, clock);

                RegionalIngestionRunStore regionalRunStore = new RegionalIngestionRunStore(jdbc);
                MetrolinxProperties metrolinxProperties = new MetrolinxProperties();
                metrolinxProperties.setEnabled(true);
                metrolinxProperties.setApiKey("integration-test-key");
                metrolinxProperties.setMaxDashboardAge(Duration.ofMinutes(10));
                RegionalIngestionFreshness regionalFreshness = new RegionalIngestionFreshness(
                    regionalRunStore, metrolinxProperties, clock);

                // Verify per-binder SQL counts individually
                PrometheusMeterRegistry linewatchOnly = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
                new LinewatchHealthMetrics(
                    ingestionRunStore, ingestionFreshness, scheduleReadRepository,
                    scheduleRefreshRunService, arrivalProperties, clock
                ).bindTo(linewatchOnly);
                queryCount.set(0);
                linewatchOnly.scrape();
                assertThat(queryCount.get()).isEqualTo(5);

                PrometheusMeterRegistry reliabilityOnly = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
                new ReliabilityHealthMetrics(reliabilityController, clock).bindTo(reliabilityOnly);
                queryCount.set(0);
                reliabilityOnly.scrape();
                assertThat(queryCount.get()).isEqualTo(2);

                PrometheusMeterRegistry regionalOnly = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
                new RegionalIngestionHealthMetrics(regionalRunStore, regionalFreshness, metrolinxProperties, clock)
                    .bindTo(regionalOnly);
                queryCount.set(0);
                regionalOnly.scrape();
                assertThat(queryCount.get()).isEqualTo(1);

                // Combined full scrape across all 26 gauges uses exactly 8 SQL queries
                PrometheusMeterRegistry combined = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
                new LinewatchHealthMetrics(
                    ingestionRunStore, ingestionFreshness, scheduleReadRepository,
                    scheduleRefreshRunService, arrivalProperties, clock
                ).bindTo(combined);
                new ReliabilityHealthMetrics(reliabilityController, clock).bindTo(combined);
                new RegionalIngestionHealthMetrics(regionalRunStore, regionalFreshness, metrolinxProperties, clock)
                    .bindTo(combined);

                long gaugeCount = combined.getMeters().stream().filter(Gauge.class::isInstance).count();
                assertThat(gaugeCount).isEqualTo(26);

                queryCount.set(0);
                String payload = combined.scrape();
                assertThat(queryCount.get()).isEqualTo(8);
                assertThat(payload)
                    .contains("linewatch_ingestion_dashboard_live 1.0")
                    .contains("linewatch_ingestion_records_fetched 120.0")
                    .contains("linewatch_ingestion_records_quarantined 2.0")
                    .contains("linewatch_ingestion_latest_status{status=\"success\"} 1.0")
                    .contains("linewatch_schedule_active 1.0")
                    .contains("linewatch_schedule_service_days_remaining 30.0")
                    .contains("linewatch_schedule_refresh_records_processed 54321.0")
                    .contains("linewatch_reliability_methodology_version 3.0")
                    .contains("linewatch_reliability_derivation_last_duration_seconds 1.34")
                    .contains("linewatch_regional_ingestion_live 1.0")
                    .contains("linewatch_regional_ingestion_records_quarantined 1.0");

                // Re-scraping within 5s TTL issues 0 SQL queries
                clock.set(BASE_NOW.plusSeconds(4));
                queryCount.set(0);
                combined.scrape();
                assertThat(queryCount.get()).isEqualTo(0);

                // Insert a newer failed TTC alert run; after 5s TTL expiry, scrape refreshes with 8 queries
                OffsetDateTime failedAt = OffsetDateTime.ofInstant(BASE_NOW.plusSeconds(2), ZoneOffset.UTC);
                setupJdbc.update("""
                    insert into ingestion_runs (
                        run_type, status, started_at, completed_at, source_fetch_status, error_message
                    ) values (
                        'alerts', 'failed', :startedAt, :completedAt, 'success', 'normalize failed'
                    )
                    """, new MapSqlParameterSource()
                        .addValue("startedAt", failedAt)
                        .addValue("completedAt", failedAt.plusSeconds(1)));

                clock.set(BASE_NOW.plusSeconds(5));
                queryCount.set(0);
                String refreshedPayload = combined.scrape();
                assertThat(queryCount.get()).isEqualTo(8);
                assertThat(refreshedPayload)
                    .contains("linewatch_ingestion_dashboard_live 0.0")
                    .contains("linewatch_ingestion_latest_status{status=\"failed\"} 1.0")
                    .contains("linewatch_ingestion_latest_status{status=\"success\"} 0.0")
                    .contains("linewatch_ingestion_processing_failures_since_success 1.0");
            });
        }
    }

    private static void seedState(NamedParameterJdbcTemplate jdbc) {
        OffsetDateTime now = OffsetDateTime.ofInstant(BASE_NOW, ZoneOffset.UTC);

        jdbc.update("delete from metrolinx_ingestion_source_runs", Map.of());
        jdbc.update("delete from ingestion_runs", Map.of());
        jdbc.update("update gtfs_schedule_imports set active = false where active = true", Map.of());
        jdbc.update("delete from reliability_derivations", Map.of());

        jdbc.update("""
            insert into ingestion_runs (
                run_type, status, started_at, completed_at,
                records_processed, records_fetched, records_staged,
                records_normalized, records_unmatched, source_feed_updated_at,
                source_fetch_status, source_http_status, source_response_ms,
                records_quarantined
            ) values (
                'alerts', 'success', :startedAt, :completedAt,
                90, 120, 95, 90, 5, :feedUpdatedAt,
                'success', 200, 145, 2
            )
            """, new MapSqlParameterSource()
                .addValue("startedAt", now.minusMinutes(3))
                .addValue("completedAt", now.minusMinutes(2))
                .addValue("feedUpdatedAt", now.minusMinutes(3)));

        jdbc.update("""
            insert into gtfs_schedule_imports (
                source_name, source_url, imported_at, service_start, service_end, active
            ) values (
                'TTC GTFS test', 'https://example.test/gtfs.zip',
                :importedAt, :serviceStart, :serviceEnd, true
            )
            """, new MapSqlParameterSource()
                .addValue("importedAt", now.minusDays(2))
                .addValue("serviceStart", LocalDate.of(2031, 6, 15))
                .addValue("serviceEnd", LocalDate.of(2031, 7, 20)));

        jdbc.update("""
            insert into ingestion_runs (
                run_type, status, started_at, completed_at, records_processed
            ) values (
                'gtfs-schedule', 'success', :startedAt, :completedAt, 54321
            )
            """, new MapSqlParameterSource()
                .addValue("startedAt", now.minusMinutes(10))
                .addValue("completedAt", now.minusMinutes(8)));

        jdbc.update("""
            insert into ingestion_runs (
                run_type, status, started_at, completed_at,
                records_processed, records_fetched, records_staged,
                records_normalized, records_unmatched, source_feed_updated_at,
                records_quarantined
            ) values (
                'metrolinx-alerts', 'success', :startedAt, :completedAt,
                40, 45, 42, 40, 2, :feedUpdatedAt, 1
            )
            """, new MapSqlParameterSource()
                .addValue("startedAt", now.minusMinutes(4))
                .addValue("completedAt", now.minusMinutes(3))
                .addValue("feedUpdatedAt", now.minusMinutes(4)));

        jdbc.update("""
            insert into reliability_methodology (id, current_version, switched_at)
            values (1, 3, :switchedAt)
            on conflict (id) do update set current_version = excluded.current_version, switched_at = excluded.switched_at
            """, new MapSqlParameterSource("switchedAt", now.minusDays(10)));

        jdbc.update("""
            insert into reliability_derivations (
                methodology_version, network_id, derived_through, status,
                last_started_at, last_succeeded_at, last_duration_ms, consecutive_failures
            ) values
                (3, 'ttc', :derivedThrough, 'success', :startedAt, :succeededAt, 820, 0),
                (3, 'regional', :derivedThrough, 'success', :startedAt, :succeededAt, 1340, 0)
            """, new MapSqlParameterSource()
                .addValue("derivedThrough", LocalDate.of(2031, 6, 19))
                .addValue("startedAt", now.minusHours(5))
                .addValue("succeededAt", now.minusHours(5).plusSeconds(2)));
    }

    private static DataSource countingDataSource(DataSource delegate, AtomicInteger queryCount) {
        return new DelegatingDataSource(delegate) {
            @Override
            public Connection getConnection() throws java.sql.SQLException {
                return wrapConnection(super.getConnection(), queryCount);
            }

            @Override
            public Connection getConnection(String username, String password) throws java.sql.SQLException {
                return wrapConnection(super.getConnection(username, password), queryCount);
            }
        };
    }

    private static Connection wrapConnection(Connection connection, AtomicInteger queryCount) {
        return (Connection) Proxy.newProxyInstance(
            Connection.class.getClassLoader(),
            new Class<?>[] { Connection.class },
            (proxy, method, args) -> {
                Object result = method.invoke(connection, args);
                if (result instanceof PreparedStatement ps) {
                    return wrapStatement(ps, PreparedStatement.class, queryCount);
                }
                if (result instanceof Statement st) {
                    return wrapStatement(st, Statement.class, queryCount);
                }
                return result;
            }
        );
    }

    private static <T extends Statement> T wrapStatement(T statement, Class<T> type, AtomicInteger queryCount) {
        return type.cast(Proxy.newProxyInstance(
            type.getClassLoader(),
            new Class<?>[] { type },
            (proxy, method, args) -> {
                if (method.getName().startsWith("execute")) {
                    queryCount.incrementAndGet();
                }
                return method.invoke(statement, args);
            }
        ));
    }
}
