package com.calebhabesh.linewatch.surface;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository;
import com.calebhabesh.linewatch.ingestion.IngestionFreshness;
import com.calebhabesh.linewatch.ingestion.IngestionRecordIsolation;
import com.calebhabesh.linewatch.ingestion.JdbcIngestionSavepoints;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryRecorder;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryStore;
import com.calebhabesh.linewatch.noticehistory.TtcNoticeHistory;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

class SurfaceServiceNoticeStoreIntegrationTest {
    private static final OffsetDateTime T0 = OffsetDateTime.parse("2026-11-20T08:00:00Z");
    private static final OffsetDateTime T1 = OffsetDateTime.parse("2026-12-01T12:00:00Z");
    private static final OffsetDateTime T2 = OffsetDateTime.parse("2026-12-01T12:00:30Z");
    private static final OffsetDateTime T3 = OffsetDateTime.parse("2026-12-01T12:01:00Z");

    private DataSource dataSource;
    private QueryCounter counter;
    private NamedParameterJdbcTemplate jdbc;
    private SurfaceServiceNoticeStore store;
    private SurfaceServiceNoticeReadRepository readRepository;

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

        counter = new QueryCounter();
        dataSource = countingProxy(rawDataSource, counter);
        jdbc = new NamedParameterJdbcTemplate(dataSource);
        store = new SurfaceServiceNoticeStore(jdbc);
        readRepository = new SurfaceServiceNoticeReadRepository(jdbc);
    }

    @Test
    void upsertNoticeBatchesRoutesAndStopsPreservingSortOrderAndUpdatesTimestampOnReupsert() {
        inRolledBackTransaction(() -> {
            SurfaceServiceNotice initial = notice(
                "batch-1",
                "Initial Detour",
                true,
                List.of("509", "29", "504"),
                List.of(
                    new SurfaceServiceNotice.StopDetail("13366", "First Stop"),
                    new SurfaceServiceNotice.StopDetail("13367", "Second Stop"),
                    new SurfaceServiceNotice.StopDetail("13368", "Third Stop"),
                    new SurfaceServiceNotice.StopDetail("13366", "First Stop Return"),
                    new SurfaceServiceNotice.StopDetail("13369", "Fifth Stop")
                )
            );

            counter.reset();
            store.upsertNotice(initial, T1);

            // 1 upsert + 1 route delete + 1 route batch + 1 stop delete + 1 stop batch
            assertThat(counter.roundTrips()).isEqualTo(5);
            assertThat(counter.executeBatch.get()).isEqualTo(2);

            assertThat(routeRows("ttc-surface-batch-1")).containsExactly(
                "509:1", "29:2", "504:3"
            );
            assertThat(stopRows("ttc-surface-batch-1")).containsExactly(
                "13366:First Stop:1",
                "13367:Second Stop:2",
                "13368:Third Stop:3",
                "13366:First Stop Return:4",
                "13369:Fifth Stop:5"
            );

            assertThat(readRepository.findActiveNotices()).singleElement().satisfies(loaded -> {
                assertThat(loaded.routeIds()).containsExactly("509", "29", "504");
                assertThat(loaded.stops()).containsExactlyElementsOf(initial.stops());
            });

            // Re-upsert updates title, children, and updated_at while preserving created_at
            SurfaceServiceNotice updated = notice(
                "batch-1",
                "Updated Detour",
                true,
                List.of("31", "7"),
                List.of(new SurfaceServiceNotice.StopDetail("9001", "New Stop"))
            );
            counter.reset();
            store.upsertNotice(updated, T2);
            assertThat(counter.roundTrips()).isEqualTo(5);
            assertThat(counter.executeBatch.get()).isEqualTo(2);

            assertThat(jdbc.queryForObject(
                "select title from surface_service_notices where id = :id",
                Map.of("id", "ttc-surface-batch-1"),
                String.class
            )).isEqualTo("Updated Detour");
            assertThat(jdbc.queryForObject(
                "select created_at from surface_service_notices where id = :id",
                Map.of("id", "ttc-surface-batch-1"),
                OffsetDateTime.class
            )).isEqualTo(T1);
            assertThat(jdbc.queryForObject(
                "select updated_at from surface_service_notices where id = :id",
                Map.of("id", "ttc-surface-batch-1"),
                OffsetDateTime.class
            )).isEqualTo(T2);

            assertThat(routeRows("ttc-surface-batch-1")).containsExactly("31:1", "7:2");
            assertThat(stopRows("ttc-surface-batch-1")).containsExactly("9001:New Stop:1");
        });
    }

    @Test
    void upsertNoticeClearsChildrenAndSkipsBatchWhenRoutesAndStopsAreEmpty() {
        inRolledBackTransaction(() -> {
            store.upsertNotice(notice(
                "empty-test",
                "With Children",
                true,
                List.of("29"),
                List.of(new SurfaceServiceNotice.StopDetail("100", "Stop 100"))
            ), T1);

            counter.reset();
            store.upsertNotice(notice(
                "empty-test",
                "Without Children",
                true,
                List.of(),
                List.of()
            ), T2);

            // 1 upsert + 1 route delete + 1 stop delete; no batch inserts executed
            assertThat(counter.roundTrips()).isEqualTo(3);
            assertThat(counter.executeBatch.get()).isZero();
            assertThat(routeRows("ttc-surface-empty-test")).isEmpty();
            assertThat(stopRows("ttc-surface-empty-test")).isEmpty();
        });
    }

    @Test
    void deactivateMissingNoticesBulkUpdatesOnlyMissingActiveNotices() {
        inRolledBackTransaction(() -> {
            store.upsertNotice(notice("keep", "Keep", true, List.of("29"), List.of()), T1);
            store.upsertNotice(notice("drop-1", "Drop 1", true, List.of("31"), List.of()), T1);
            store.upsertNotice(notice("drop-2", "Drop 2", true, List.of("32"), List.of()), T1);
            store.upsertNotice(notice("old-inactive", "Old", false, List.of("35"), List.of()), T0);

            counter.reset();
            store.deactivateMissingNotices(Set.of("keep"), T2);

            assertThat(counter.roundTrips()).isEqualTo(1);
            assertThat(counter.executeUpdate.get()).isEqualTo(1);
            assertThat(counter.executeQuery.get()).isZero();

            assertThat(noticeState("keep")).isEqualTo(new NoticeState(true, T1));
            assertThat(noticeState("drop-1")).isEqualTo(new NoticeState(false, T2));
            assertThat(noticeState("drop-2")).isEqualTo(new NoticeState(false, T2));
            assertThat(noticeState("old-inactive")).isEqualTo(new NoticeState(false, T0));
        });
    }

    @Test
    void deactivateMissingNoticesHandlesNullElementEmptySetAndNullSet() {
        inRolledBackTransaction(() -> {
            store.upsertNotice(notice("keep", "Keep", true, List.of("29"), List.of()), T1);
            store.upsertNotice(notice("drop-1", "Drop 1", true, List.of("31"), List.of()), T1);
            store.upsertNotice(notice("old-inactive", "Old", false, List.of("35"), List.of()), T0);

            // Set containing a null entry must not defeat NOT IN via SQL three-valued logic
            Set<String> setWithNull = new HashSet<>();
            setWithNull.add("keep");
            setWithNull.add(null);
            counter.reset();
            store.deactivateMissingNotices(setWithNull, T2);
            assertThat(counter.roundTrips()).isEqualTo(1);
            assertThat(noticeState("keep")).isEqualTo(new NoticeState(true, T1));
            assertThat(noticeState("drop-1")).isEqualTo(new NoticeState(false, T2));
            assertThat(noticeState("old-inactive")).isEqualTo(new NoticeState(false, T0));

            // Empty set deactivates remaining active notices without touching inactive timestamps
            counter.reset();
            store.deactivateMissingNotices(Set.of(), T3);
            assertThat(counter.roundTrips()).isEqualTo(1);
            assertThat(noticeState("keep")).isEqualTo(new NoticeState(false, T3));
            assertThat(noticeState("drop-1")).isEqualTo(new NoticeState(false, T2));
            assertThat(noticeState("old-inactive")).isEqualTo(new NoticeState(false, T0));

            // Null set also deactivates all active notices cleanly
            store.upsertNotice(notice("reactivated", "Reactivated", true, List.of("504"), List.of()), T1);
            counter.reset();
            store.deactivateMissingNotices(null, T3);
            assertThat(counter.roundTrips()).isEqualTo(1);
            assertThat(noticeState("reactivated")).isEqualTo(new NoticeState(false, T3));
            assertThat(noticeState("old-inactive")).isEqualTo(new NoticeState(false, T0));
        });
    }

    @Test
    void savepointRollbackOnBatchFailureLeavesOtherNoticesUntouched() {
        inRolledBackTransaction(() -> {
            IngestionRecordIsolation isolation = new IngestionRecordIsolation(
                "TTC",
                new JdbcIngestionSavepoints(dataSource)
            );
            SurfaceServiceNotice goodFirst = notice(
                "good-1", "Good First", true, List.of("29"),
                List.of(new SurfaceServiceNotice.StopDetail("101", "Stop 101"))
            );
            // Duplicate route_id triggers primary key violation (notice_id, route_id) inside batchUpdate
            SurfaceServiceNotice badDuplicateRoute = notice(
                "bad-dup", "Bad Duplicate Route", true, List.of("29", "29"),
                List.of(new SurfaceServiceNotice.StopDetail("202", "Stop 202"))
            );
            SurfaceServiceNotice goodSecond = notice(
                "good-2", "Good Second", true, List.of("504", "509"),
                List.of(
                    new SurfaceServiceNotice.StopDetail("301", "Stop 301"),
                    new SurfaceServiceNotice.StopDetail("302", "Stop 302")
                )
            );

            assertThat(isolation.run("surface notice", goodFirst.sourceId(),
                () -> store.upsertNotice(goodFirst, T1))).isTrue();
            assertThat(isolation.run("surface notice", badDuplicateRoute.sourceId(),
                () -> store.upsertNotice(badDuplicateRoute, T1))).isFalse();
            assertThat(isolation.run("surface notice", goodSecond.sourceId(),
                () -> store.upsertNotice(goodSecond, T1))).isTrue();

            assertThat(isolation.quarantined()).hasSize(1);
            assertThat(isolation.quarantined().getFirst().sourceId()).isEqualTo("bad-dup");

            // Failing notice was completely rolled back to its savepoint
            assertThat(jdbc.queryForObject(
                "select count(*) from surface_service_notices where source_id = 'bad-dup'",
                Map.of(),
                Integer.class
            )).isZero();
            assertThat(routeRows("ttc-surface-bad-dup")).isEmpty();
            assertThat(stopRows("ttc-surface-bad-dup")).isEmpty();

            // Neighboring valid notices in the same transaction stayed intact
            assertThat(readRepository.findActiveNotices())
                .extracting(SurfaceServiceNotice::sourceId)
                .containsExactlyInAnyOrder("good-1", "good-2");
            assertThat(routeRows("ttc-surface-good-1")).containsExactly("29:1");
            assertThat(routeRows("ttc-surface-good-2")).containsExactly("504:1", "509:2");
            assertThat(stopRows("ttc-surface-good-2")).containsExactly("301:Stop 301:1", "302:Stop 302:2");
        });
    }

    @Test
    void findActiveNoticeRouteIdsPreservesBatchedSortOrderAndExcludesDeactivated() {
        inRolledBackTransaction(() -> {
            store.upsertNotice(notice("gtfsrt-1", "Active GTFS-RT", true, List.of("504", "29", "7"), List.of()), T1);
            store.upsertNotice(notice("gtfsrt-2", "Ending GTFS-RT", true, List.of("31"), List.of()), T1);
            store.deactivateMissingNotices(Set.of("gtfsrt-1"), T2);

            Map<String, List<String>> expected = new LinkedHashMap<>();
            expected.put("gtfsrt-1", List.of("504", "29", "7"));
            assertThat(store.findActiveNoticeRouteIds("gtfsrt-")).isEqualTo(expected);
        });
    }

    @Test
    void findActiveNoticesOmitsRawPayloadWhileStorePersistsItAndServiceOutputsMatch() {
        inRolledBackTransaction(() -> {
            jdbc.getJdbcTemplate().execute(
                "delete from notice_history_events; delete from notice_history_open; delete from notice_history_networks;");

            SurfaceServiceNotice stored = notice(
                "raw-check-1",
                "509 Harbourfront: Detour via Queens Quay W",
                true,
                List.of("509"),
                List.of(new SurfaceServiceNotice.StopDetail("13366", "Exhibition Loop"))
            );
            store.upsertNotice(stored, T1);

            // Write path continues to persist raw_payload intact in PostgreSQL
            assertThat(jdbc.queryForObject(
                "select raw_payload from surface_service_notices where id = :id",
                Map.of("id", stored.id()),
                String.class
            )).isEqualTo(stored.rawPayload());

            counter.reset();
            List<SurfaceServiceNotice> loaded = readRepository.findActiveNotices();

            assertThat(counter.executedSql)
                .isNotEmpty()
                .allSatisfy(sql -> assertThat(sql.toLowerCase()).doesNotContain("raw_payload"));
            assertThat(loaded).singleElement().satisfies(item -> {
                assertThat(item.rawPayload()).isNull();
                assertThat(item.id()).isEqualTo(stored.id());
                assertThat(item.title()).isEqualTo(stored.title());
                assertThat(item.routeIds()).containsExactly("509");
                assertThat(item.stops()).containsExactlyElementsOf(stored.stops());
            });

            // Service DTOs and TtcNoticeHistory snapshots match a full-payload source
            Clock fixedClock = Clock.fixed(T1.toInstant(), ZoneOffset.UTC);
            IngestionFreshness freshness = mock(IngestionFreshness.class);
            when(freshness.isDashboardFresh()).thenReturn(true);
            GtfsScheduleReadRepository scheduleRepo = mock(GtfsScheduleReadRepository.class);
            when(scheduleRepo.findActiveStopNames(anyList())).thenReturn(Map.of());

            SurfaceServiceNoticeService dbBackedService =
                new SurfaceServiceNoticeService(readRepository, scheduleRepo, freshness, fixedClock);
            SurfaceServiceNoticeReadRepository fullPayloadRepo = mock(SurfaceServiceNoticeReadRepository.class);
            when(fullPayloadRepo.findActiveNotices()).thenReturn(List.of(stored));
            SurfaceServiceNoticeService fullPayloadService =
                new SurfaceServiceNoticeService(fullPayloadRepo, scheduleRepo, freshness, fixedClock);

            assertThat(dbBackedService.getSurfaceNotices(null, null, null))
                .isEqualTo(fullPayloadService.getSurfaceNotices(null, null, null));

            NoticeHistoryRecorder recorder = new NoticeHistoryRecorder(
                new NoticeHistoryStore(jdbc, JsonMapper.builder().findAndAddModules().build()),
                new JdbcIngestionSavepoints(dataSource)
            );
            new TtcNoticeHistory(dbBackedService, recorder).record(true, T1);
            assertThat(jdbc.queryForList(
                "select notice_key || ':' || title from notice_history_events where network = 'ttc'",
                Map.of(),
                String.class
            )).containsExactly(stored.id() + ":" + stored.title());
        });
    }

    private List<String> routeRows(String noticeId) {
        return jdbc.query(
            "select route_id, sort_order from surface_service_notice_routes where notice_id = :id order by sort_order",
            Map.of("id", noticeId),
            (rs, rowNum) -> rs.getString("route_id") + ":" + rs.getInt("sort_order")
        );
    }

    private List<String> stopRows(String noticeId) {
        return jdbc.query(
            "select stop_id, stop_name, sort_order from surface_service_notice_stops where notice_id = :id order by sort_order",
            Map.of("id", noticeId),
            (rs, rowNum) -> rs.getString("stop_id") + ":" + rs.getString("stop_name") + ":" + rs.getInt("sort_order")
        );
    }

    private NoticeState noticeState(String sourceId) {
        return jdbc.queryForObject(
            "select active, updated_at from surface_service_notices where source_id = :sourceId",
            Map.of("sourceId", sourceId),
            (rs, rowNum) -> new NoticeState(rs.getBoolean("active"), rs.getObject("updated_at", OffsetDateTime.class))
        );
    }

    private static SurfaceServiceNotice notice(
        String sourceId,
        String title,
        boolean active,
        List<String> routeIds,
        List<SurfaceServiceNotice.StopDetail> stops
    ) {
        return new SurfaceServiceNotice(
            "ttc-surface-" + sourceId,
            sourceId,
            "detour",
            "Bus",
            title,
            "Customers should allow extra travel time.",
            title,
            "https://www.ttc.ca/service-advisories",
            "DETOUR",
            "Detour",
            "Both ways",
            "CONSTRUCTION",
            "Construction",
            T1,
            null,
            T1,
            active,
            "{\"id\":\"" + sourceId + "\"}",
            routeIds,
            stops,
            SurfaceServiceNotice.SERVICE_ALERT
        );
    }

    private void inRolledBackTransaction(Runnable work) {
        new TransactionTemplate(new DataSourceTransactionManager(dataSource)).executeWithoutResult(status -> {
            status.setRollbackOnly();
            jdbc.getJdbcTemplate().execute("delete from surface_service_notices");
            work.run();
        });
    }

    private record NoticeState(boolean active, OffsetDateTime updatedAt) {}

    private static final class QueryCounter {
        final AtomicInteger executeQuery = new AtomicInteger();
        final AtomicInteger executeUpdate = new AtomicInteger();
        final AtomicInteger executeBatch = new AtomicInteger();
        final AtomicInteger execute = new AtomicInteger();
        final List<String> executedSql = new CopyOnWriteArrayList<>();

        void reset() {
            executeQuery.set(0);
            executeUpdate.set(0);
            executeBatch.set(0);
            execute.set(0);
            executedSql.clear();
        }

        int roundTrips() {
            return executeQuery.get() + executeUpdate.get() + executeBatch.get() + execute.get();
        }
    }

    private static Object invokeUnwrapping(Object delegate, java.lang.reflect.Method method, Object[] args)
        throws Throwable {
        try {
            return method.invoke(delegate, args);
        } catch (InvocationTargetException exception) {
            throw exception.getTargetException();
        }
    }

    private static DataSource countingProxy(DataSource delegate, QueryCounter counter) {
        return (DataSource) Proxy.newProxyInstance(
            DataSource.class.getClassLoader(),
            new Class<?>[]{DataSource.class},
            (proxy, method, args) -> {
                Object result = invokeUnwrapping(delegate, method, args);
                if (result instanceof Connection conn) {
                    return wrapConnection(conn, counter);
                }
                return result;
            }
        );
    }

    private static Connection wrapConnection(Connection delegate, QueryCounter counter) {
        return (Connection) Proxy.newProxyInstance(
            Connection.class.getClassLoader(),
            new Class<?>[]{Connection.class},
            (proxy, method, args) -> {
                if ("prepareStatement".equals(method.getName()) && args != null && args.length > 0 && args[0] instanceof String sql) {
                    counter.executedSql.add(sql);
                }
                Object result = invokeUnwrapping(delegate, method, args);
                if (result instanceof PreparedStatement ps) {
                    return wrapStatement(ps, PreparedStatement.class, counter);
                }
                if (result instanceof Statement st) {
                    return wrapStatement(st, Statement.class, counter);
                }
                return result;
            }
        );
    }

    private static <T extends Statement> T wrapStatement(T delegate, Class<T> iface, QueryCounter counter) {
        return iface.cast(Proxy.newProxyInstance(
            iface.getClassLoader(),
            new Class<?>[]{iface},
            (proxy, method, args) -> {
                switch (method.getName()) {
                    case "executeQuery" -> {
                        if (args != null && args.length > 0 && args[0] instanceof String sql) {
                            counter.executedSql.add(sql);
                        }
                        counter.executeQuery.incrementAndGet();
                    }
                    case "executeUpdate", "executeLargeUpdate" -> counter.executeUpdate.incrementAndGet();
                    case "executeBatch", "executeLargeBatch" -> counter.executeBatch.incrementAndGet();
                    case "execute" -> {
                        if (args != null && args.length > 0 && args[0] instanceof String sql) {
                            counter.executedSql.add(sql);
                        }
                        counter.execute.incrementAndGet();
                    }
                    default -> { }
                }
                return invokeUnwrapping(delegate, method, args);
            }
        ));
    }
}
