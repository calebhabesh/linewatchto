package com.calebhabesh.linewatch.noticehistory;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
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
import tools.jackson.databind.json.JsonMapper;

/** Which occurrences a period lists, and in what order, against the local PostGIS test database. */
class NoticeHistoryReadRepositoryIntegrationTest {
    private static final OffsetDateTime T0 = OffsetDateTime.parse("2031-06-20T12:00:00Z");
    private static final Set<String> BOTH = Set.of("rail", "surface");

    private DataSource dataSource;
    private NamedParameterJdbcTemplate jdbc;
    private NoticeHistoryReadRepository repository;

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
        repository = new NoticeHistoryReadRepository(jdbc, JsonMapper.builder().findAndAddModules().build());
    }

    @Test
    void aListedOccurrenceBringsItsEarlierEventsButNeverLaterOnes() {
        inRolledBackTransaction(() -> {
            event(1, 1, -60, "surface");
            event(2, 1, 5, "surface");
            event(3, 1, 30, "rail");
            // Only before the period, and only after it.
            event(4, 4, -1, "surface");
            event(5, 5, 10, "surface");
            // The period's start is in it and its end is not.
            event(6, 6, 0, "surface");

            assertThat(ids(BOTH, 10)).containsExactly(2L, 1L, 6L);
            // The rail event is after the period, so the occurrence still counts as surface.
            assertThat(ids(Set.of("rail"), 10)).isEmpty();
        });
    }

    @Test
    void theLatestEventIsByTimeThenIdWhateverOrderTheIdsCameIn() {
        inRolledBackTransaction(() -> {
            // The later event has the lower ID.
            event(20, 10, 1, "rail");
            event(10, 10, 6, "surface");
            // Two events at one time: the higher ID is the latest.
            event(30, 30, 4, "surface");
            event(31, 30, 4, "rail");

            assertThat(ids(Set.of("surface"), 10)).containsExactly(10L, 20L);
            assertThat(ids(Set.of("rail"), 10)).containsExactly(31L, 30L);
        });
    }

    @Test
    void theLimitKeepsTheNewestOccurrencesAndBreaksTiesByTheirHighestIdInThePeriod() {
        inRolledBackTransaction(() -> {
            event(1, 1, 5, "surface");
            event(9, 1, 2, "surface");
            event(5, 5, 5, "surface");
            event(7, 7, 4, "surface");
            // A higher ID from before the period does not win the tie.
            event(40, 5, -5, "surface");

            assertThat(ids(BOTH, 1)).containsExactly(1L, 9L);
            assertThat(ids(BOTH, 2)).containsExactly(1L, 9L, 5L, 40L);
        });
    }

    private List<Long> ids(Set<String> modes, int limit) {
        return repository.findOccurrenceRows("ttc", modes, T0, T0.plusMinutes(10), limit).stream()
            .map(NoticeHistoryReadRepository.NoticeHistoryRow::id).toList();
    }

    private void event(long id, long occurrenceId, int minute, String mode) {
        jdbc.update("""
            insert into notice_history_events (id, network, notice_key, occurrence_id, state, happened_at,
                source_system, source_id, mode, title, fingerprint)
            values (:id, 'ttc', 'ttc-surface-1', :occurrenceId, 'updated', :at, 'ttc-live-alerts', '1', :mode, 'Detour', 'f')
            """, new MapSqlParameterSource().addValue("id", id).addValue("occurrenceId", occurrenceId)
                .addValue("at", T0.plusMinutes(minute)).addValue("mode", mode));
    }

    private void inRolledBackTransaction(Runnable work) {
        new TransactionTemplate(new DataSourceTransactionManager(dataSource)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            jdbc.getJdbcTemplate().execute("delete from notice_history_events");
            work.run();
        });
    }
}
