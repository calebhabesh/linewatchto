package com.calebhabesh.linewatch.ingestion;

import static org.assertj.core.api.Assertions.assertThat;

import com.calebhabesh.linewatch.alert.AlertHistoryRepository;
import com.calebhabesh.linewatch.reliability.ReliabilityRangeRepository;
import com.calebhabesh.linewatch.station.StationLiveReadRepository;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

// TTC cuts a subway title at its first colon ("..., starting 11"); full_title keeps headerText's
// complete wording beside it. Dec 1, 2026: alert 81224 showed a sentence we rebuilt instead.
class TtcAlertFullTitleIntegrationTest {
    private static final OffsetDateTime NOW = OffsetDateTime.parse("2100-03-01T12:00:00Z");
    private static final String CUT_TITLE =
        "There will be no subway service between Bloor-Yonge and Osgoode stations, starting 11";
    private static final String FULL_TITLE =
        "There will be no subway service between Bloor-Yonge and Osgoode stations, starting 11:59 p.m., "
            + "nightly Monday, November 30 to Thursday, December 3, due to planned track work. "
            + "Shuttle buses will operate.";

    private DataSource ds;
    private NamedParameterJdbcTemplate jdbc;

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
        ds = new DriverManagerDataSource(
            url,
            System.getProperty("spring.datasource.username", System.getenv().getOrDefault("SPRING_DATASOURCE_USERNAME", "linewatch")),
            System.getProperty("spring.datasource.password", System.getenv().getOrDefault("SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password"))
        );
        Flyway.configure().dataSource(ds).load().migrate();
        jdbc = new NamedParameterJdbcTemplate(ds);
    }

    @Test
    void storesTheCompleteWordingAndEveryReadShowsIt() {
        NormalizedRouteAlert alert = withTitles(
            TestAlertRecords.normalizedRoute("full-title-81224"), CUT_TITLE, FULL_TITLE);
        var store = new TtcAlertStore(jdbc);

        inRolledBackTransaction(() -> {
            store.upsertRouteAlert(alert, NOW);

            Map<String, Object> id = Map.of("id", alert.id());
            assertThat(jdbc.queryForObject("select title from alerts where id = :id", id, String.class))
                .isEqualTo(CUT_TITLE);
            assertThat(jdbc.queryForObject("select full_title from alerts where id = :id", id, String.class))
                .isEqualTo(FULL_TITLE);
            assertThat(jdbc.queryForObject("select full_title from snapshots where alert_id = :id", id, String.class))
                .isEqualTo(FULL_TITLE);

            assertThat(new StationLiveReadRepository(jdbc).findActiveAlertsByStationId("eglinton"))
                .filteredOn(linked -> linked.id().equals(alert.id()))
                .singleElement()
                .satisfies(linked -> assertThat(linked.title()).isEqualTo(FULL_TITLE));
            assertThat(new ReliabilityRangeRepository(jdbc).titleSightings("ttc", Set.of(alert.id()))
                .get(alert.id()))
                .extracting(ReliabilityRangeRepository.TitleSighting::title)
                .containsExactly(FULL_TITLE);
            assertThat(store.cutOffTitles().unresolved()).doesNotContain(alert.sourceId());

            for (int poll = 0; poll < 3; poll++) {
                store.deactivateMissingAlerts(Set.of(), NOW.plusMinutes(1 + poll));
            }
            List<AlertHistoryRepository.AlertHistoryRow> history = new AlertHistoryRepository(jdbc)
                .findLifecycleRows(NOW.minusHours(1), NOW.plusHours(1), 500).stream()
                .filter(row -> row.alertId().equals(alert.id()))
                .toList();
            assertThat(history).extracting(AlertHistoryRepository.AlertHistoryRow::lifecycleState)
                .containsExactlyInAnyOrder("opened", "cleared");
            assertThat(history).extracting(AlertHistoryRepository.AlertHistoryRow::title)
                .containsOnly(FULL_TITLE);
        });
    }

    @Test
    void healthListsActiveTitlesThatStillLookCutOff() {
        var store = new TtcAlertStore(jdbc);
        NormalizedRouteAlert completed = withTitles(
            TestAlertRecords.normalizedRoute("full-title-completed"), CUT_TITLE, FULL_TITLE);
        NormalizedRouteAlert stillCut = withTitles(
            TestAlertRecords.normalizedRoute("full-title-still-cut"),
            "Subway service between Kipling and Jane stations will end nightly at 11", null);
        NormalizedRouteAlert complete = withTitles(
            TestAlertRecords.normalizedRoute("full-title-complete"),
            "No service between Finch and Eglinton due to a medical emergency", null);

        inRolledBackTransaction(() -> {
            TtcAlertStore.CutOffTitles before = store.cutOffTitles();
            store.upsertRouteAlert(completed, NOW);
            store.upsertRouteAlert(stillCut, NOW);
            store.upsertRouteAlert(complete, NOW);

            TtcAlertStore.CutOffTitles after = store.cutOffTitles();
            assertThat(after.completed()).isEqualTo(before.completed() + 1);
            assertThat(after.unresolved()).contains("full-title-still-cut")
                .doesNotContain("full-title-completed", "full-title-complete");
        });
    }

    private static NormalizedRouteAlert withTitles(NormalizedRouteAlert base, String title, String fullTitle) {
        return new NormalizedRouteAlert(
            base.id(), base.sourceId(), base.lineId(), base.type(), base.severity(), title, base.description(),
            base.sourceAlertType(), base.effect(), base.effectDescription(), base.direction(), base.cause(),
            base.causeDescription(), base.targetRemoval(), base.impactKind(), base.rszLength(),
            base.stationDistance(), base.trackPercent(), base.reducedSpeed(), base.averageSpeed(),
            base.startStationId(), base.endStationId(), base.activePeriodStart(), base.activePeriodEnd(),
            base.sourceUpdatedAt(), base.shuttleType(), base.shuttleStart(), base.shuttleEnd(), base.rawPayload(),
            base.stationIds(), base.periods(), base.fingerprint() + "-" + base.sourceId(), fullTitle
        );
    }

    private void inRolledBackTransaction(ThrowingRunnable work) {
        new TransactionTemplate(new DataSourceTransactionManager(ds)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            try {
                work.run();
            } catch (Exception exception) {
                throw new IllegalStateException(exception);
            }
        });
    }

    @FunctionalInterface
    private interface ThrowingRunnable {
        void run() throws Exception;
    }
}
