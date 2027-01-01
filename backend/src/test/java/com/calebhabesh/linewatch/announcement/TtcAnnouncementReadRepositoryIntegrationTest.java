package com.calebhabesh.linewatch.announcement;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.ingestion.IngestionFreshness;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.sql.Connection;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

class TtcAnnouncementReadRepositoryIntegrationTest {
    private static final OffsetDateTime T1 = OffsetDateTime.parse("2026-12-01T12:00:00Z");
    private static final OffsetDateTime T2 = OffsetDateTime.parse("2026-12-01T12:05:00Z");

    private DataSource dataSource;
    private List<String> preparedSql;
    private NamedParameterJdbcTemplate jdbc;
    private TtcAnnouncementStore store;
    private TtcAnnouncementReadRepository readRepository;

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
        DataSource rawDataSource = new DriverManagerDataSource(
            url,
            System.getProperty("spring.datasource.username", System.getenv().getOrDefault("SPRING_DATASOURCE_USERNAME", "linewatch")),
            System.getProperty("spring.datasource.password", System.getenv().getOrDefault("SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password"))
        );
        Flyway.configure().dataSource(rawDataSource).load().migrate();

        preparedSql = new CopyOnWriteArrayList<>();
        dataSource = sqlCapturingProxy(rawDataSource, preparedSql);
        jdbc = new NamedParameterJdbcTemplate(dataSource);
        store = new TtcAnnouncementStore(jdbc);
        readRepository = new TtcAnnouncementReadRepository(jdbc);
    }

    @Test
    void findActiveOmitsRawPayloadWhileStorePersistsItAndServiceOutputsMatch() {
        new TransactionTemplate(new DataSourceTransactionManager(dataSource)).executeWithoutResult(status -> {
            status.setRollbackOnly();
            jdbc.getJdbcTemplate().execute("delete from ttc_announcements");

            TtcAnnouncement older = new TtcAnnouncement(
                "ttc-ann-older",
                "site-wide:older",
                "site-wide",
                "Station entrance update",
                "Use the main concourse entrance.",
                "https://www.ttc.ca/service-advisories/older",
                T1.minusHours(2),
                T1.plusHours(4),
                T1,
                "{\"id\":\"older\",\"payload\":\"stored-raw-json-older\"}"
            );
            TtcAnnouncement newer = new TtcAnnouncement(
                "ttc-ann-newer",
                "general:newer",
                "general",
                "Fare payment update",
                "Tap on with contactless cards.",
                "https://www.ttc.ca/service-advisories/newer",
                T2.minusHours(1),
                null,
                T2,
                "{\"id\":\"newer\",\"payload\":\"stored-raw-json-newer\"}"
            );
            store.upsert(older, T1);
            store.upsert(newer, T2);

            // Write path continues to persist raw_payload intact in PostgreSQL
            assertThat(jdbc.queryForObject(
                "select raw_payload from ttc_announcements where id = :id",
                Map.of("id", newer.id()),
                String.class
            )).isEqualTo(newer.rawPayload());

            preparedSql.clear();
            List<TtcAnnouncement> loaded = readRepository.findActive();

            assertThat(preparedSql)
                .hasSize(1)
                .allSatisfy(sql -> assertThat(sql.toLowerCase()).doesNotContain("raw_payload"));
            assertThat(loaded).containsExactly(
                new TtcAnnouncement(
                    newer.id(), newer.sourceId(), newer.scope(), newer.title(), newer.description(),
                    newer.url(), newer.activePeriodStart(), newer.activePeriodEnd(), newer.sourceUpdatedAt(), null
                ),
                new TtcAnnouncement(
                    older.id(), older.sourceId(), older.scope(), older.title(), older.description(),
                    older.url(), older.activePeriodStart(), older.activePeriodEnd(), older.sourceUpdatedAt(), null
                )
            );

            // Service DTO response matches a full-payload source
            Clock fixedClock = Clock.fixed(T2.toInstant(), ZoneOffset.UTC);
            IngestionFreshness freshness = mock(IngestionFreshness.class);
            when(freshness.isDashboardFresh()).thenReturn(true);
            TtcUpdatesService updatesService = mock(TtcUpdatesService.class);
            when(updatesService.current()).thenReturn(new TtcUpdatesService.Snapshot(false, T2, List.of()));

            TtcAnnouncementService dbBackedService =
                new TtcAnnouncementService(readRepository, freshness, updatesService, fixedClock);
            TtcAnnouncementReadRepository fullPayloadRepo = mock(TtcAnnouncementReadRepository.class);
            when(fullPayloadRepo.findActive()).thenReturn(List.of(newer, older));
            TtcAnnouncementService fullPayloadService =
                new TtcAnnouncementService(fullPayloadRepo, freshness, updatesService, fixedClock);

            assertThat(dbBackedService.getAnnouncements(null, null))
                .isEqualTo(fullPayloadService.getAnnouncements(null, null));
        });
    }

    private static DataSource sqlCapturingProxy(DataSource delegate, List<String> preparedSql) {
        return (DataSource) Proxy.newProxyInstance(
            DataSource.class.getClassLoader(),
            new Class<?>[]{DataSource.class},
            (proxy, method, args) -> {
                Object result = invokeUnwrapping(delegate, method, args);
                if (result instanceof Connection conn) {
                    return wrapConnection(conn, preparedSql);
                }
                return result;
            }
        );
    }

    private static Connection wrapConnection(Connection delegate, List<String> preparedSql) {
        return (Connection) Proxy.newProxyInstance(
            Connection.class.getClassLoader(),
            new Class<?>[]{Connection.class},
            (proxy, method, args) -> {
                if ("prepareStatement".equals(method.getName()) && args != null && args.length > 0 && args[0] instanceof String sql) {
                    preparedSql.add(sql);
                }
                return invokeUnwrapping(delegate, method, args);
            }
        );
    }

    private static Object invokeUnwrapping(Object delegate, java.lang.reflect.Method method, Object[] args)
        throws Throwable {
        try {
            return method.invoke(delegate, args);
        } catch (InvocationTargetException exception) {
            throw exception.getTargetException();
        }
    }
}
