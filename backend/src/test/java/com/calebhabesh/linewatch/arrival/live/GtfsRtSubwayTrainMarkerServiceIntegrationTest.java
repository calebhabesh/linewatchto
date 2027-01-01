package com.calebhabesh.linewatch.arrival.live;

import static org.assertj.core.api.Assertions.assertThat;

import com.calebhabesh.linewatch.arrival.ArrivalProperties;
import com.calebhabesh.linewatch.arrival.schedule.GtfsImportModels;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleImportRepository;
import com.calebhabesh.linewatch.commute.CommuteTravelTimeRepository;
import com.calebhabesh.linewatch.station.LineSegmentEntity;
import com.calebhabesh.linewatch.station.LineSegmentRepository;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.lang.reflect.Proxy;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import org.springframework.jdbc.datasource.TransactionAwareDataSourceProxy;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Verifies against PostgreSQL that repeated 1-second train marker polls reuse cached static
 * line_segments and gate activeScheduleSignature() behind the 60-second recheck interval, while
 * warmSegmentWeights() and 60-second expiry pick up newly activated GTFS schedule imports.
 */
class GtfsRtSubwayTrainMarkerServiceIntegrationTest {
    private static final Instant BASE_NOW = Instant.parse("2026-07-02T14:00:00Z");

    @Test
    void cachesSegmentsAndScheduleSignatureAcrossSixtySecondPollsAndRefreshesOnScheduleChange() {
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
            NamedParameterJdbcTemplate countingJdbc = new NamedParameterJdbcTemplate(countingDataSource(txAware, queryCount));
            NamedParameterJdbcTemplate setupJdbc = new NamedParameterJdbcTemplate(txAware);

            tx.executeWithoutResult(status -> {
                status.setRollbackOnly();
                LineSegmentRepository segmentRepository = jdbcLineSegmentRepository(countingJdbc);
                CommuteTravelTimeRepository travelTimeRepository = new CommuteTravelTimeRepository(countingJdbc);
                GtfsScheduleImportRepository importRepository = new GtfsScheduleImportRepository(setupJdbc);

                List<LineSegmentEntity> subwaySegments = queryLineSegments(setupJdbc).stream()
                    .filter(s -> s.getLineId().equals("line-1") || s.getLineId().equals("line-2") || s.getLineId().equals("line-4"))
                    .limit(10)
                    .toList();
                assertThat(subwaySegments).hasSize(10);

                // Warm up 90s prior to active polling, mimicking GtfsRtSubwayTrainMarkerWarmupJob.
                MutableClock clock = new MutableClock(BASE_NOW.minusSeconds(90), ZoneOffset.UTC);
                ArrivalProperties properties = new ArrivalProperties();
                properties.setProvider(ArrivalProperties.ProviderMode.LIVE);
                GtfsRtSubwayArrivalCache cache = new GtfsRtSubwayArrivalCache(properties, clock);
                GtfsRtSubwayTrainMarkerService service = new GtfsRtSubwayTrainMarkerService(
                    cache, segmentRepository, travelTimeRepository, properties, clock, new SubwayOperatingWindow(clock)
                );
                service.warmSegmentWeights();
                clock.advance(Duration.ofSeconds(90));

                // Minute 1 (60 consecutive 1s polls): tick 0 runs 2 queries (line_segments + activeScheduleSignature);
                // ticks 1..59 execute 0 SQL queries.
                int minute1Total = 0;
                for (int tick = 0; tick < 60; tick++) {
                    if (tick > 0) {
                        clock.advance(Duration.ofSeconds(1));
                    }
                    OffsetDateTime now = OffsetDateTime.now(clock);
                    cache.replace(buildSnapshot(now, subwaySegments, tick));

                    queryCount.set(0);
                    EstimatedTrainMarkerSnapshot snapshot = service.estimatedMarkers();
                    int queries = queryCount.get();
                    minute1Total += queries;

                    assertThat(snapshot.fresh()).isTrue();
                    assertThat(snapshot.markers()).isNotEmpty();
                    assertThat(queries).isEqualTo(tick == 0 ? 2 : 0);
                }
                assertThat(minute1Total).isEqualTo(2);

                // Minute 2 (steady-state 60 consecutive 1s polls): tick 60 rechecks activeScheduleSignature (1 query);
                // line_segments stays cached; ticks 61..119 execute 0 SQL queries.
                int minute2Total = 0;
                for (int tick = 60; tick < 120; tick++) {
                    clock.advance(Duration.ofSeconds(1));
                    OffsetDateTime now = OffsetDateTime.now(clock);
                    cache.replace(buildSnapshot(now, subwaySegments, tick));

                    queryCount.set(0);
                    EstimatedTrainMarkerSnapshot snapshot = service.estimatedMarkers();
                    int queries = queryCount.get();
                    minute2Total += queries;

                    assertThat(snapshot.fresh()).isTrue();
                    assertThat(snapshot.markers()).isNotEmpty();
                    assertThat(queries).isEqualTo(tick == 60 ? 1 : 0);
                }
                assertThat(minute2Total).isEqualTo(1);

                // Activate GTFS import #1 with 95s travel time for line-2-st-george-bay;
                // warmSegmentWeights() picks it up immediately even within the 60s window.
                activateSingleSegmentSchedule(importRepository, OffsetDateTime.now(clock), 95);
                queryCount.set(0);
                service.warmSegmentWeights();
                assertThat(queryCount.get()).isEqualTo(3); // signature + fallback + scheduled weights

                clock.advance(Duration.ofSeconds(2));
                OffsetDateTime afterWarmup = OffsetDateTime.now(clock);
                cache.replace(singleBayTrainSnapshot(afterWarmup));
                queryCount.set(0);
                EstimatedTrainMarkerSnapshot warmedMarkers = service.estimatedMarkers();
                assertThat(queryCount.get()).isZero();
                assertThat(warmedMarkers.markers())
                    .filteredOn(marker -> "veh-bay".equals(marker.vehicleId()))
                    .singleElement()
                    .extracting(EstimatedTrainMarker::segmentTravelSeconds).isEqualTo(95);

                // Activate GTFS import #2 with 140s travel time; within 60s cached weights stay in use
                // (0 queries), and once 60s elapse estimatedMarkers() rechecks and reloads automatically.
                activateSingleSegmentSchedule(importRepository, OffsetDateTime.now(clock).plusSeconds(5), 140);
                clock.advance(Duration.ofSeconds(50));
                OffsetDateTime beforeRecheck = OffsetDateTime.now(clock);
                cache.replace(singleBayTrainSnapshot(beforeRecheck));
                queryCount.set(0);
                EstimatedTrainMarkerSnapshot stillCached = service.estimatedMarkers();
                assertThat(queryCount.get()).isZero();
                assertThat(stillCached.markers()).singleElement()
                    .extracting(EstimatedTrainMarker::segmentTravelSeconds).isEqualTo(95);

                clock.advance(Duration.ofSeconds(10)); // 62s since warmSegmentWeights()
                OffsetDateTime afterRecheck = OffsetDateTime.now(clock);
                cache.replace(singleBayTrainSnapshot(afterRecheck));
                queryCount.set(0);
                EstimatedTrainMarkerSnapshot reloaded = service.estimatedMarkers();
                assertThat(queryCount.get()).isEqualTo(3); // signature + fallback + scheduled weights
                assertThat(reloaded.markers()).singleElement()
                    .extracting(EstimatedTrainMarker::segmentTravelSeconds).isEqualTo(140);
            });
        }
    }

    private static void activateSingleSegmentSchedule(
        GtfsScheduleImportRepository imports,
        OffsetDateTime importedAt,
        int travelSeconds
    ) {
        long importId = imports.beginReplacementImport(
            "test-gtfs",
            "https://ckan.example.test/completegtfs.zip",
            importedAt,
            LocalDate.parse("2026-06-01"),
            LocalDate.parse("2026-08-31")
        );
        imports.insertRoutes(importId, List.of(
            new GtfsImportModels.RouteRow("R2", "line-2", "2", "Line 2")
        ));
        imports.insertStops(importId, List.of(
            new GtfsImportModels.StopRow("SG-2E", "St George Eastbound", ""),
            new GtfsImportModels.StopRow("BAY-2E", "Bay Eastbound", "")
        ));
        imports.insertStationStops(importId, List.of(
            new GtfsImportModels.StationStopRow("st-george", "line-2", "SG-2E"),
            new GtfsImportModels.StationStopRow("bay", "line-2", "BAY-2E")
        ));
        imports.insertServices(importId, List.of(
            new GtfsImportModels.ServiceRow("WK", true, true, true, true, true, false, false,
                LocalDate.parse("2026-06-01"), LocalDate.parse("2026-08-31"))
        ));
        imports.insertTrips(importId, List.of(
            new GtfsImportModels.TripRow("T2-1", "R2", "WK", "Kennedy", 0)
        ));
        imports.insertStopTimes(importId, List.of(
            new GtfsImportModels.StopTimeRow("T2-1", "SG-2E", 36000, 36000, 1),
            new GtfsImportModels.StopTimeRow("T2-1", "BAY-2E", 36000 + travelSeconds, 36000 + travelSeconds, 2)
        ));
        imports.activateImport(importId);
    }

    private static GtfsRtSubwayArrivalSnapshot singleBayTrainSnapshot(OffsetDateTime now) {
        return new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(1), now, List.of(
            new GtfsRtSubwayStationArrival(
                "bay",
                "line-2",
                "Eastbound",
                now.plusSeconds(70),
                null,
                "veh-bay",
                "trip-bay",
                "BAY-2E",
                2,
                16
            )
        ));
    }

    private static GtfsRtSubwayArrivalSnapshot buildSnapshot(
        OffsetDateTime now,
        List<LineSegmentEntity> segments,
        int tick
    ) {
        List<GtfsRtSubwayStationArrival> arrivals = new ArrayList<>(segments.size());
        for (int i = 0; i < segments.size(); i++) {
            LineSegmentEntity seg = segments.get(i);
            String dir = capitalize(seg.getForwardDirection());
            int secondsAhead = Math.max(10, 100 - (tick % 80) + (i % 15));
            arrivals.add(new GtfsRtSubwayStationArrival(
                seg.getStationBId(),
                seg.getLineId(),
                dir,
                now.plusSeconds(secondsAhead),
                null,
                "veh-" + i,
                "trip-" + i,
                "stop-" + i,
                10 + i,
                seg.getSortOrder()
            ));
        }
        return new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(2), now.minusSeconds(1), arrivals);
    }

    private static String capitalize(String value) {
        if (value == null || value.isBlank()) {
            return "Northbound";
        }
        return Character.toUpperCase(value.charAt(0)) + value.substring(1).toLowerCase();
    }

    private static LineSegmentRepository jdbcLineSegmentRepository(NamedParameterJdbcTemplate jdbc) {
        return (LineSegmentRepository) Proxy.newProxyInstance(
            LineSegmentRepository.class.getClassLoader(),
            new Class<?>[] { LineSegmentRepository.class },
            (proxy, method, args) -> {
                if ("findAllByOrderBySortOrderAsc".equals(method.getName())) {
                    return queryLineSegments(jdbc);
                }
                throw new UnsupportedOperationException(method.getName());
            }
        );
    }

    private static List<LineSegmentEntity> queryLineSegments(NamedParameterJdbcTemplate jdbc) {
        return jdbc.query("""
            select id, line_id, station_a_id, station_b_id, svg_path, sort_order,
                   forward_direction, guide_path_id, guide_path_reversed,
                   station_a_anchor_id, station_b_anchor_id
            from line_segments
            order by sort_order asc
            """, Map.of(), (rs, rowNum) -> new LineSegmentEntity(
                rs.getString("id"),
                rs.getString("line_id"),
                rs.getString("station_a_id"),
                rs.getString("station_b_id"),
                null,
                rs.getString("svg_path"),
                rs.getInt("sort_order"),
                rs.getString("forward_direction"),
                rs.getString("guide_path_id"),
                rs.getBoolean("guide_path_reversed"),
                rs.getString("station_a_anchor_id"),
                rs.getString("station_b_anchor_id")
            ));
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

    private static final class MutableClock extends Clock {
        private Instant instant;
        private final ZoneId zone;

        private MutableClock(Instant instant, ZoneId zone) {
            this.instant = instant;
            this.zone = zone;
        }

        private void advance(Duration duration) {
            instant = instant.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return zone;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return new MutableClock(instant, zone);
        }

        @Override
        public Instant instant() {
            return instant;
        }
    }
}
