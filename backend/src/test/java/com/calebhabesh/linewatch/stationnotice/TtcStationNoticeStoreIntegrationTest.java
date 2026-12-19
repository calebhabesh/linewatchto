package com.calebhabesh.linewatch.stationnotice;

import static org.assertj.core.api.Assertions.assertThat;

import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeMonitorStore.PageNotice;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

/** Publishing station-page notices, against the local PostGIS test database (skips when unreachable). */
class TtcStationNoticeStoreIntegrationTest {
    private static final OffsetDateTime DAY_1 = OffsetDateTime.parse("2026-12-01T08:00:00Z");
    private static final OffsetDateTime DAY_2 = DAY_1.plusDays(1);
    private static final OffsetDateTime DAY_3 = DAY_1.plusDays(2);

    private DataSource dataSource;
    private TtcStationNoticeMonitorStore store;
    private TtcStationNoticeReadRepository notices;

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
        NamedParameterJdbcTemplate jdbc = new NamedParameterJdbcTemplate(dataSource);
        store = new TtcStationNoticeMonitorStore(jdbc);
        notices = new TtcStationNoticeReadRepository(jdbc);
    }

    @Test
    void listsExactlyWhatThePageHasAndKeepsWhenEachWasFirstSeen() {
        inRolledBackTransaction(() -> {
            PageNotice entrance = notice("entrance", "", "The east entrance is closed.");
            PageNotice boarding = notice("boarding", "Boarding", "Follow the signs.");
            store.publish("warden", List.of(entrance, boarding), DAY_1);

            // The seeded, hand-written Warden notice gives way to the page's own.
            assertThat(listed(DAY_1)).containsExactly("entrance", "boarding");
            assertThat(notices.findActiveByStationId("warden", DAY_1)).extracting(TtcStationNotice::title)
                .containsExactly(null, "Boarding");

            store.publish("warden", List.of(boarding), DAY_2);
            assertThat(listed(DAY_2)).containsExactly("boarding");
            assertThat(store.findActiveNotices("warden").get("boarding")).isAtSameInstantAs(DAY_1);

            // One posted again after a break counts as new.
            store.publish("warden", List.of(entrance), DAY_3);
            assertThat(store.findActiveNotices("warden").get("entrance")).isAtSameInstantAs(DAY_3);

            store.publish("warden", List.of(), DAY_3);
            assertThat(listed(DAY_1)).isEmpty();
        });
    }

    @Test
    void omitsANoticeNotCheckedSinceTheGivenTime() {
        inRolledBackTransaction(() -> {
            store.publish("warden", List.of(notice("entrance", "", "The east entrance is closed.")), DAY_1);

            assertThat(listed(DAY_1)).containsExactly("entrance");
            assertThat(listed(DAY_2)).isEmpty();
        });
    }

    private List<String> listed(OffsetDateTime checkedSince) {
        return notices.findActiveByStationId("warden", checkedSince).stream().map(TtcStationNotice::id).toList();
    }

    private PageNotice notice(String id, String heading, String text) {
        return new PageNotice(id, "other", heading, text, "https://www.ttc.ca/subway-stations/warden-station",
            LocalDate.parse("2027-03-31"));
    }

    private void inRolledBackTransaction(Runnable work) {
        new TransactionTemplate(new DataSourceTransactionManager(dataSource)).executeWithoutResult(status -> {
            status.setRollbackOnly();
            work.run();
        });
    }
}
