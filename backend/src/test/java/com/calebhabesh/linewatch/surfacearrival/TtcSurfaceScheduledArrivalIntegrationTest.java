package com.calebhabesh.linewatch.surfacearrival;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.arrival.schedule.GtfsImportModels;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleImportRepository;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository;
import com.calebhabesh.linewatch.arrival.schedule.GtfsServiceTime;
import com.calebhabesh.linewatch.station.StationEntity;
import com.calebhabesh.linewatch.station.StationRepository;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

class TtcSurfaceScheduledArrivalIntegrationTest {
    private static final String STATION_ID = "york-mills";
    private static final String STOP_ID = "99501";
    private static final String STOP_CODE = "99501";

    @Test
    void singleQueryMatchesReferenceCalendarLogicAcrossWeekdaysExceptionsPostMidnightDstAndOrdering() {
        DataSource rawDs = openTestDataSource();
        Flyway.configure().dataSource(rawDs).load().migrate();

        QueryCounter counter = new QueryCounter();
        DataSource countingDs = counter.wrap(rawDs);
        var jdbc = new NamedParameterJdbcTemplate(countingDs);
        var writes = new GtfsScheduleImportRepository(jdbc);
        var schedules = new GtfsScheduleReadRepository(jdbc);
        var repository = new TtcSurfaceScheduledArrivalRepository(jdbc, schedules);
        var stopRepository = new TtcSurfaceStopRepository(jdbc);

        new TransactionTemplate(new DataSourceTransactionManager(countingDs)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            long importId = seedFixture(jdbc, writes);

            // 1. Exact SQL query counts:
            // - TtcSurfaceStopArrivalService.arrivals(stopCode): 2 queries (stop lookup, single CTE)
            // - TtcSurfaceArrivalService.arrivals(stationId): 2 queries after the station (active import, single CTE)
            // - TtcSurfaceScheduledArrivalRepository.arrivals(stationId, ...): 2 queries (activeImport, single CTE)
            // - TtcSurfaceScheduledArrivalRepository.arrivals(importId, stationId, ...): 1 query
            // - TtcSurfaceScheduledArrivalRepository.stopArrivals(stopId, ...): 2 queries (activeImport, single CTE)
            // - TtcSurfaceScheduledArrivalRepository.stopArrivals(importId, stopId, ...): 1 query
            OffsetDateTime tuesdayMorning = OffsetDateTime.parse("2026-10-27T10:00:00-04:00");
            SurfaceArrivalProperties properties = new SurfaceArrivalProperties();
            properties.setTtcEnabled(true);
            TtcSurfaceStopArrivalService stopService = new TtcSurfaceStopArrivalService(
                stopRepository,
                new TtcSurfaceArrivalCache(),
                repository,
                properties,
                Clock.fixed(tuesdayMorning.toInstant(), ZoneOffset.UTC)
            );

            counter.reset();
            var serviceResponse = stopService.arrivals(STOP_CODE).orElseThrow();
            assertThat(counter.count()).as("TtcSurfaceStopArrivalService.arrivals query count").isEqualTo(2);
            assertThat(serviceResponse.availability()).isEqualTo("available");
            // Blue Night route 395 has nothing in the 2h daytime horizon; 24h lookahead still surfaces it.
            assertThat(serviceResponse.routes())
                .filteredOn(route -> route.route().equals("395"))
                .singleElement()
                .satisfies(route -> assertThat(route.departures()).isNotEmpty());

            StationRepository stations = mock(StationRepository.class);
            when(stations.findById(STATION_ID)).thenReturn(Optional.of(
                new StationEntity(STATION_ID, "Station", 0, 0, false, 1, null)));
            TtcSurfaceScheduleCatalog catalog = new TtcSurfaceScheduleCatalog(jdbc);
            catalog.active();
            TtcSurfaceArrivalService stationService = new TtcSurfaceArrivalService(
                stations, new TtcSurfaceArrivalCache(), catalog, properties,
                Clock.fixed(tuesdayMorning.toInstant(), ZoneOffset.UTC), repository);
            counter.reset();
            assertThat(stationService.arrivals(STATION_ID).arrivals())
                .anySatisfy(arrival -> assertThat(arrival.tripId()).isNotBlank());
            assertThat(counter.count()).as("TtcSurfaceArrivalService.arrivals query count").isEqualTo(2);

            counter.reset();
            var stationRows = repository.arrivals(STATION_ID, tuesdayMorning, Duration.ofHours(2));
            assertThat(counter.count()).as("arrivals(stationId) query count").isEqualTo(2);
            assertThat(stationRows).isNotEmpty();

            counter.reset();
            var stationKnownImportRows = repository.arrivals(importId, STATION_ID, tuesdayMorning, Duration.ofHours(2));
            assertThat(counter.count()).as("arrivals(importId, stationId) query count").isEqualTo(1);
            assertThat(stationKnownImportRows).isEqualTo(stationRows);

            counter.reset();
            var stopRows = repository.stopArrivals(STOP_ID, tuesdayMorning, Duration.ofHours(24));
            assertThat(counter.count()).as("stopArrivals(stopId) query count").isEqualTo(2);
            assertThat(stopRows).isNotEmpty();

            counter.reset();
            var stopKnownImportRows = repository.stopArrivals(importId, STOP_ID, tuesdayMorning, Duration.ofHours(24));
            assertThat(counter.count()).as("stopArrivals(importId, stopId) query count").isEqualTo(1);
            assertThat(stopKnownImportRows).isEqualTo(stopRows);

            // 2. Full parity with GtfsScheduleReadRepository.findActiveServiceIds + per-day queries
            // across all 7 days of the week, start/end boundaries, exception_type=1/2 (including duplicate add),
            // post-midnight (>= 86400s), cross-midnight, tie-break ordering, DST fall-back & spring-forward,
            // and a date outside all active services.
            List<ParityCase> cases = List.of(
                // All 7 weekdays (Mon 2026-10-26 .. Sun 2026-11-01)
                new ParityCase("monday-start-boundary", OffsetDateTime.parse("2026-10-26T09:00:00-04:00"), Duration.ofHours(2)),
                new ParityCase("tuesday-regular", OffsetDateTime.parse("2026-10-27T09:00:00-04:00"), Duration.ofHours(2)),
                new ParityCase("wednesday-duplicate-add-exception", OffsetDateTime.parse("2026-10-28T09:00:00-04:00"), Duration.ofHours(2)),
                new ParityCase("thursday-removed-and-holiday-added", OffsetDateTime.parse("2026-10-29T09:00:00-04:00"), Duration.ofHours(2)),
                new ParityCase("friday-regular", OffsetDateTime.parse("2026-10-30T09:00:00-04:00"), Duration.ofHours(2)),
                new ParityCase("saturday-regular", OffsetDateTime.parse("2026-10-31T09:00:00-04:00"), Duration.ofHours(2)),
                new ParityCase("sunday-dst-fallback-daytime", OffsetDateTime.parse("2026-11-01T19:00:00-05:00"), Duration.ofHours(2)),
                // Post-midnight (>= 86400s) from previous service day + same-instant tie-break (scheduledAt, tripId)
                new ParityCase("post-midnight-tie-break", OffsetDateTime.parse("2026-10-27T00:15:00-04:00"), Duration.ofHours(2)),
                // Cross-midnight 2h horizon (spans today-1, today, today+1)
                new ParityCase("cross-midnight-horizon", OffsetDateTime.parse("2026-10-28T23:15:00-04:00"), Duration.ofHours(2)),
                // 24h lookahead across holiday removal + addition
                new ParityCase("24h-lookahead-across-exceptions", OffsetDateTime.parse("2026-10-28T10:00:00-04:00"), Duration.ofHours(24)),
                // DST fall-back morning before 2026-11-01 GTFS origin (00:15..00:45 EDT; origin is 01:00 EDT)
                new ParityCase("dst-fallback-before-origin", OffsetDateTime.parse("2026-11-01T00:15:00-04:00"), Duration.ofMinutes(30)),
                // DST fall-back straddling 02:00 EDT -> 01:00 EST
                new ParityCase("dst-fallback-straddle", OffsetDateTime.parse("2026-11-01T00:30:00-04:00"), Duration.ofHours(2)),
                // DST spring-forward straddling 02:00 EST -> 03:00 EDT
                new ParityCase("dst-spring-forward-straddle", OffsetDateTime.parse("2027-03-14T00:30:00-05:00"), Duration.ofHours(2)),
                // DST spring-forward morning EDT
                new ParityCase("dst-spring-forward-morning", OffsetDateTime.parse("2027-03-14T07:30:00-04:00"), Duration.ofHours(2)),
                // Date before start_date (no active services)
                new ParityCase("before-start-date-empty", OffsetDateTime.parse("2026-10-24T10:00:00-04:00"), Duration.ofHours(2)),
                // Date after end_date except an explicit exception_type=1 added service
                new ParityCase("after-end-date-added-exception", OffsetDateTime.parse("2027-03-20T09:00:00-04:00"), Duration.ofHours(2)),
                // Date well after end_date with no exceptions (no active services)
                new ParityCase("after-end-date-empty", OffsetDateTime.parse("2027-03-25T10:00:00-04:00"), Duration.ofHours(2))
            );

            for (ParityCase tc : cases) {
                List<SurfaceArrivalRecord> expectedStation = referenceStationArrivals(
                    jdbc, schedules, importId, STATION_ID, tc.now(), tc.horizon());
                List<SurfaceArrivalRecord> actualStation = repository.arrivals(importId, STATION_ID, tc.now(), tc.horizon());
                assertThat(actualStation)
                    .as("station arrivals parity for %s", tc.name())
                    .isEqualTo(expectedStation);

                List<TtcSurfaceStopArrival> expectedStop = referenceStopArrivals(
                    jdbc, schedules, importId, STOP_ID, tc.now(), tc.horizon());
                List<TtcSurfaceStopArrival> actualStop = repository.stopArrivals(importId, STOP_ID, tc.now(), tc.horizon());
                assertThat(actualStop)
                    .as("stop arrivals parity for %s", tc.name())
                    .isEqualTo(expectedStop);
            }

            // Explicit sanity checks on critical scenarios so parity never passes vacuously on empty lists:
            assertThat(repository.stopArrivals(importId, STOP_ID,
                OffsetDateTime.parse("2026-10-28T09:00:00-04:00"), Duration.ofHours(2)))
                .extracting(TtcSurfaceStopArrival::tripId)
                .containsExactly("wed-0930"); // No duplicate when wed service also has exception_type = 1
            assertThat(repository.stopArrivals(importId, STOP_ID,
                OffsetDateTime.parse("2026-10-29T09:00:00-04:00"), Duration.ofHours(2)))
                .extracting(TtcSurfaceStopArrival::tripId)
                .containsExactly("hol-0945"); // thu removed (type 2), hol added (type 1)
            assertThat(repository.stopArrivals(importId, STOP_ID,
                OffsetDateTime.parse("2026-10-27T00:15:00-04:00"), Duration.ofHours(2)))
                .extracting(TtcSurfaceStopArrival::tripId)
                .containsExactly("a-tue-0030", "z-mon-2430", "mon-2515"); // same-instant tie broken by tripId
            assertThat(repository.stopArrivals(importId, STOP_ID,
                OffsetDateTime.parse("2026-11-01T00:15:00-04:00"), Duration.ofMinutes(30)))
                .extracting(TtcSurfaceStopArrival::tripId)
                .containsExactly("sat-2430", "sat-2445");
            assertThat(repository.stopArrivals(importId, STOP_ID,
                OffsetDateTime.parse("2026-11-01T00:30:00-04:00"), Duration.ofHours(2)))
                .extracting(TtcSurfaceStopArrival::tripId)
                .containsExactly("sat-2430", "sat-2445", "sat-2515", "sun-0030");
            assertThat(repository.stopArrivals(importId, STOP_ID,
                OffsetDateTime.parse("2027-03-14T00:30:00-05:00"), Duration.ofHours(2)))
                .extracting(TtcSurfaceStopArrival::tripId)
                .containsExactly("sat-2430", "sat-2445", "sat-2515", "sun-0315");
            assertThat(repository.stopArrivals(importId, STOP_ID,
                OffsetDateTime.parse("2027-03-20T09:00:00-04:00"), Duration.ofHours(2)))
                .extracting(TtcSurfaceStopArrival::tripId)
                .containsExactly("hol-0945");
            assertThat(repository.stopArrivals(importId, STOP_ID,
                OffsetDateTime.parse("2027-03-25T10:00:00-04:00"), Duration.ofHours(2)))
                .isEmpty();

            // 3. Verify EXPLAIN plan uses idx_ttc_surface_departures_stop for both stop and station queries.
            seedNoiseDeparturesForPlanner(writes, importId);
            jdbc.getJdbcTemplate().execute("""
                analyze ttc_surface_stop_times, ttc_surface_trips, ttc_surface_routes,
                        ttc_surface_station_stops, gtfs_services, gtfs_service_exceptions
                """);
            List<String> stopPlan = jdbc.queryForList(
                "explain " + TtcSurfaceScheduledArrivalRepository.stopArrivalsSql(2),
                Map.of(
                    "importId", importId,
                    "stopId", STOP_ID,
                    "date0", LocalDate.parse("2026-10-26"),
                    "from0", 34 * 3600,
                    "until0", 36 * 3600,
                    "date1", LocalDate.parse("2026-10-27"),
                    "from1", 10 * 3600,
                    "until1", 12 * 3600
                ),
                String.class);
            assertThat(String.join("\n", stopPlan)).contains("idx_ttc_surface_departures_stop");

            List<String> stationPlan = jdbc.queryForList(
                "explain " + TtcSurfaceScheduledArrivalRepository.stationArrivalsSql(2),
                Map.of(
                    "importId", importId,
                    "stationId", STATION_ID,
                    "date0", LocalDate.parse("2026-10-26"),
                    "from0", 34 * 3600,
                    "until0", 36 * 3600,
                    "date1", LocalDate.parse("2026-10-27"),
                    "from1", 10 * 3600,
                    "until1", 12 * 3600
                ),
                String.class);
            assertThat(String.join("\n", stationPlan)).contains("idx_ttc_surface_departures_stop");
        });
    }

    private static void seedNoiseDeparturesForPlanner(GtfsScheduleImportRepository writes, long importId) {
        List<GtfsImportModels.SurfaceTripRow> noiseTrips = new ArrayList<>();
        List<GtfsImportModels.StopTimeRow> noiseTimes = new ArrayList<>();
        for (int trip = 0; trip < 300; trip++) {
            String tripId = "noise-trip-" + trip;
            noiseTrips.add(new GtfsImportModels.SurfaceTripRow(tripId, "95", "Noise", "tue", 5));
            for (int seq = 0; seq < 5; seq++) {
                String otherStop = "noise-stop-" + ((trip + seq) % 50);
                int departure = 6 * 3600 + ((trip * 3 + seq) % 60) * 600;
                noiseTimes.add(new GtfsImportModels.StopTimeRow(tripId, otherStop, departure, departure, seq + 1));
            }
        }
        writes.insertSurfaceTrips(importId, noiseTrips);
        writes.insertSurfaceStopTimes(importId, noiseTimes);
    }

    private static long seedFixture(NamedParameterJdbcTemplate jdbc, GtfsScheduleImportRepository writes) {
        jdbc.update("update gtfs_schedule_imports set active = false where active = true", Map.of());
        long importId = jdbc.queryForObject("""
            insert into gtfs_schedule_imports (source_name, source_url, imported_at, service_start, service_end, active)
            values ('surface-single-query-test', 'https://example.test/gtfs.zip', now(), date '2026-10-26', date '2027-03-16', true)
            returning id
            """, Map.of(), Long.class);

        LocalDate start = LocalDate.parse("2026-10-26");
        LocalDate end = LocalDate.parse("2027-03-16");
        writes.insertServices(importId, List.of(
            new GtfsImportModels.ServiceRow("mon", true, false, false, false, false, false, false, start, end),
            new GtfsImportModels.ServiceRow("tue", false, true, false, false, false, false, false, start, end),
            new GtfsImportModels.ServiceRow("wed", false, false, true, false, false, false, false, start, end),
            new GtfsImportModels.ServiceRow("thu", false, false, false, true, false, false, false, start, end),
            new GtfsImportModels.ServiceRow("fri", false, false, false, false, true, false, false, start, end),
            new GtfsImportModels.ServiceRow("sat", false, false, false, false, false, true, false, start, end),
            new GtfsImportModels.ServiceRow("sun", false, false, false, false, false, false, true, start, end),
            new GtfsImportModels.ServiceRow("hol", false, false, false, false, false, false, false, start, end)
        ));
        writes.insertServiceExceptions(importId, List.of(
            // Duplicate add on an already-active Wednesday service (must not duplicate rows).
            new GtfsImportModels.ServiceExceptionRow("wed", LocalDate.parse("2026-10-28"), 1),
            // Remove Thursday regular service and substitute holiday service.
            new GtfsImportModels.ServiceExceptionRow("thu", LocalDate.parse("2026-10-29"), 2),
            new GtfsImportModels.ServiceExceptionRow("hol", LocalDate.parse("2026-10-29"), 1),
            // Add holiday service strictly after end_date.
            new GtfsImportModels.ServiceExceptionRow("hol", LocalDate.parse("2027-03-20"), 1)
        ));
        writes.insertSurfaceRoutes(importId, List.of(
            new GtfsImportModels.SurfaceRouteRow("95", "95", "York Mills", "bus"),
            new GtfsImportModels.SurfaceRouteRow("395", "395", "York Mills Night", "bus")
        ));
        writes.insertSurfaceStationStops(importId, List.of(
            new GtfsImportModels.SurfaceStationStopRow(STOP_ID, STATION_ID, "York Mills Station Bay 1", "parent-ym", "Bay 1")
        ));
        writes.insertSurfaceStops(importId, List.of(
            new GtfsImportModels.SurfaceStopRow(STOP_ID, STOP_CODE, "York Mills Station Bay 1", 43.744, -79.406, STATION_ID, "Bay 1")
        ));
        writes.insertSurfaceStopRoutes(importId, List.of(
            new GtfsImportModels.SurfaceStopRouteRow(STOP_ID, "95", "East - 95 York Mills"),
            new GtfsImportModels.SurfaceStopRouteRow(STOP_ID, "395", "East - 395 York Mills Night")
        ));
        writes.insertSurfaceTrips(importId, List.of(
            new GtfsImportModels.SurfaceTripRow("mon-0930", "95", "East - 95 York Mills", "mon", 2),
            new GtfsImportModels.SurfaceTripRow("z-mon-2430", "395", "East - 395 York Mills Night", "mon", 2),
            new GtfsImportModels.SurfaceTripRow("mon-2515", "395", "East - 395 York Mills Night", "mon", 2),
            new GtfsImportModels.SurfaceTripRow("a-tue-0030", "395", "East - 395 York Mills Night", "tue", 2),
            new GtfsImportModels.SurfaceTripRow("tue-0930", "95", "East - 95 York Mills", "tue", 2),
            new GtfsImportModels.SurfaceTripRow("tue-1015", "95", "East - 95 York Mills", "tue", 2),
            new GtfsImportModels.SurfaceTripRow("tue-2530", "395", "East - 395 York Mills Night", "tue", 2),
            new GtfsImportModels.SurfaceTripRow("wed-0930", "95", "East - 95 York Mills", "wed", 2),
            new GtfsImportModels.SurfaceTripRow("wed-2345", "95", "East - 95 York Mills", "wed", 2),
            new GtfsImportModels.SurfaceTripRow("wed-2430", "395", "East - 395 York Mills Night", "wed", 2),
            new GtfsImportModels.SurfaceTripRow("thu-0930", "95", "East - 95 York Mills", "thu", 2),
            new GtfsImportModels.SurfaceTripRow("hol-0045", "395", "East - 395 York Mills Night", "hol", 2),
            new GtfsImportModels.SurfaceTripRow("hol-0945", "95", "East - 95 York Mills", "hol", 2),
            new GtfsImportModels.SurfaceTripRow("fri-0930", "95", "East - 95 York Mills", "fri", 2),
            new GtfsImportModels.SurfaceTripRow("sat-0930", "95", "East - 95 York Mills", "sat", 2),
            new GtfsImportModels.SurfaceTripRow("sat-2430", "395", "East - 395 York Mills Night", "sat", 2),
            new GtfsImportModels.SurfaceTripRow("sat-2445", "395", "East - 395 York Mills Night", "sat", 2),
            new GtfsImportModels.SurfaceTripRow("sat-2515", "395", "East - 395 York Mills Night", "sat", 2),
            new GtfsImportModels.SurfaceTripRow("sun-0030", "395", "East - 395 York Mills Night", "sun", 2),
            new GtfsImportModels.SurfaceTripRow("sun-0315", "395", "East - 395 York Mills Night", "sun", 2),
            new GtfsImportModels.SurfaceTripRow("sun-0800", "95", "East - 95 York Mills", "sun", 2),
            new GtfsImportModels.SurfaceTripRow("sun-2000", "95", "East - 95 York Mills", "sun", 2)
        ));
        writes.insertSurfaceStopTimes(importId, List.of(
            new GtfsImportModels.StopTimeRow("mon-0930", STOP_ID, 9 * 3600 + 30 * 60, 9 * 3600 + 30 * 60, 1),
            new GtfsImportModels.StopTimeRow("z-mon-2430", STOP_ID, 24 * 3600 + 30 * 60, 24 * 3600 + 30 * 60, 1),
            new GtfsImportModels.StopTimeRow("mon-2515", STOP_ID, 25 * 3600 + 15 * 60, 25 * 3600 + 15 * 60, 1),
            new GtfsImportModels.StopTimeRow("a-tue-0030", STOP_ID, 30 * 60, 30 * 60, 1),
            new GtfsImportModels.StopTimeRow("tue-0930", STOP_ID, 9 * 3600 + 30 * 60, 9 * 3600 + 30 * 60, 1),
            new GtfsImportModels.StopTimeRow("tue-1015", STOP_ID, 10 * 3600 + 15 * 60, 10 * 3600 + 15 * 60, 1),
            new GtfsImportModels.StopTimeRow("tue-2530", STOP_ID, 25 * 3600 + 30 * 60, 25 * 3600 + 30 * 60, 1),
            new GtfsImportModels.StopTimeRow("wed-0930", STOP_ID, 9 * 3600 + 30 * 60, 9 * 3600 + 30 * 60, 1),
            new GtfsImportModels.StopTimeRow("wed-2345", STOP_ID, 23 * 3600 + 45 * 60, 23 * 3600 + 45 * 60, 1),
            new GtfsImportModels.StopTimeRow("wed-2430", STOP_ID, 24 * 3600 + 30 * 60, 24 * 3600 + 30 * 60, 1),
            new GtfsImportModels.StopTimeRow("thu-0930", STOP_ID, 9 * 3600 + 30 * 60, 9 * 3600 + 30 * 60, 1),
            new GtfsImportModels.StopTimeRow("hol-0045", STOP_ID, 45 * 60, 45 * 60, 1),
            new GtfsImportModels.StopTimeRow("hol-0945", STOP_ID, 9 * 3600 + 45 * 60, 9 * 3600 + 45 * 60, 1),
            new GtfsImportModels.StopTimeRow("fri-0930", STOP_ID, 9 * 3600 + 30 * 60, 9 * 3600 + 30 * 60, 1),
            new GtfsImportModels.StopTimeRow("sat-0930", STOP_ID, 9 * 3600 + 30 * 60, 9 * 3600 + 30 * 60, 1),
            new GtfsImportModels.StopTimeRow("sat-2430", STOP_ID, 24 * 3600 + 30 * 60, 24 * 3600 + 30 * 60, 1),
            new GtfsImportModels.StopTimeRow("sat-2445", STOP_ID, 24 * 3600 + 45 * 60, 24 * 3600 + 45 * 60, 1),
            new GtfsImportModels.StopTimeRow("sat-2515", STOP_ID, 25 * 3600 + 15 * 60, 25 * 3600 + 15 * 60, 1),
            new GtfsImportModels.StopTimeRow("sun-0030", STOP_ID, 30 * 60, 30 * 60, 1),
            new GtfsImportModels.StopTimeRow("sun-0315", STOP_ID, 3 * 3600 + 15 * 60, 3 * 3600 + 15 * 60, 1),
            new GtfsImportModels.StopTimeRow("sun-0800", STOP_ID, 8 * 3600, 8 * 3600, 1),
            new GtfsImportModels.StopTimeRow("sun-2000", STOP_ID, 20 * 3600, 20 * 3600, 1)
        ));
        writes.markSurfaceScheduleAvailable(importId);
        writes.markSurfaceStopCatalogAvailable(importId);
        return importId;
    }

    private static List<SurfaceArrivalRecord> referenceStationArrivals(
        NamedParameterJdbcTemplate jdbc,
        GtfsScheduleReadRepository schedules,
        long importId,
        String stationId,
        OffsetDateTime now,
        Duration horizon
    ) {
        List<SurfaceArrivalRecord> result = new ArrayList<>();
        LocalDate today = now.atZoneSameInstant(GtfsServiceTime.TORONTO).toLocalDate();
        LocalDate end = now.plus(horizon).atZoneSameInstant(GtfsServiceTime.TORONTO).toLocalDate();
        for (LocalDate date = today.minusDays(2); !date.isAfter(end); date = date.plusDays(1)) {
            List<String> services = schedules.findActiveServiceIds(importId, date);
            if (services.isEmpty()) continue;
            LocalDate serviceDate = date;
            long from = GtfsServiceTime.secondsAt(serviceDate, now.toInstant());
            long until = GtfsServiceTime.secondsAt(serviceDate, now.plus(horizon).toInstant());
            result.addAll(jdbc.query("""
                select r.mode, r.route_short_name, r.route_long_name, t.trip_headsign,
                       t.trip_id, s.stop_name, s.bay_platform, st.departure_seconds
                from ttc_surface_station_stops s
                join ttc_surface_stop_times st on st.import_id = s.import_id and st.stop_id = s.stop_id
                join ttc_surface_trips t on t.import_id = st.import_id and t.trip_id = st.trip_id
                join ttc_surface_routes r on r.import_id = t.import_id and r.route_id = t.route_id
                where s.import_id = :importId and s.station_id = :stationId
                  and t.service_id in (:services)
                  and st.departure_seconds >= :from and st.departure_seconds <= :until
                order by st.departure_seconds, t.trip_id
                """, Map.of("importId", importId, "stationId", stationId, "services", services,
                    "from", from, "until", until), (rs, row) -> new SurfaceArrivalRecord(
                        stationId, "TTC", rs.getString("mode"), rs.getString("route_short_name"),
                        rs.getString("route_long_name"), rs.getString("trip_headsign"),
                        GtfsServiceTime.at(serviceDate, rs.getInt("departure_seconds")), null,
                        rs.getString("bay_platform"), rs.getString("stop_name"), rs.getString("trip_id"),
                        TtcSurfaceScheduledArrivalRepository.SOURCE, "scheduled")));
        }
        result.sort(Comparator.comparing(SurfaceArrivalRecord::scheduledAt)
            .thenComparing(SurfaceArrivalRecord::tripId, Comparator.nullsLast(Comparator.naturalOrder())));
        return List.copyOf(result);
    }

    private static List<TtcSurfaceStopArrival> referenceStopArrivals(
        NamedParameterJdbcTemplate jdbc,
        GtfsScheduleReadRepository schedules,
        long importId,
        String stopId,
        OffsetDateTime now,
        Duration horizon
    ) {
        List<TtcSurfaceStopArrival> result = new ArrayList<>();
        LocalDate today = now.atZoneSameInstant(GtfsServiceTime.TORONTO).toLocalDate();
        LocalDate end = now.plus(horizon).atZoneSameInstant(GtfsServiceTime.TORONTO).toLocalDate();
        for (LocalDate date = today.minusDays(2); !date.isAfter(end); date = date.plusDays(1)) {
            List<String> services = schedules.findActiveServiceIds(importId, date);
            if (services.isEmpty()) continue;
            LocalDate serviceDate = date;
            long from = GtfsServiceTime.secondsAt(serviceDate, now.toInstant());
            long until = GtfsServiceTime.secondsAt(serviceDate, now.plus(horizon).toInstant());
            result.addAll(jdbc.query("""
                select r.route_id, r.mode, r.route_short_name, r.route_long_name,
                       coalesce(t.trip_headsign, '') as trip_headsign, t.trip_id, st.departure_seconds
                from ttc_surface_stop_times st
                join ttc_surface_trips t on t.import_id = st.import_id and t.trip_id = st.trip_id
                join ttc_surface_routes r on r.import_id = t.import_id and r.route_id = t.route_id
                where st.import_id = :importId and st.stop_id = :stopId
                  and t.service_id in (:services)
                  and st.departure_seconds >= :from and st.departure_seconds <= :until
                order by st.departure_seconds, t.trip_id
                """, Map.of("importId", importId, "stopId", stopId, "services", services,
                    "from", from, "until", until), (rs, row) -> new TtcSurfaceStopArrival(
                        stopId, rs.getString("route_id"), rs.getString("route_short_name"),
                        rs.getString("route_long_name"), rs.getString("mode"), rs.getString("trip_headsign"),
                        GtfsServiceTime.at(serviceDate, rs.getInt("departure_seconds")), null,
                        rs.getString("trip_id"), "scheduled")));
        }
        result.sort(Comparator.comparing(TtcSurfaceStopArrival::scheduledAt)
            .thenComparing(TtcSurfaceStopArrival::tripId, Comparator.nullsLast(Comparator.naturalOrder())));
        return List.copyOf(result);
    }

    private static DataSource openTestDataSource() {
        String url = System.getProperty("spring.datasource.url", System.getenv().getOrDefault(
            "SPRING_DATASOURCE_URL", "jdbc:postgresql://127.0.0.1:5434/linewatch_test"));
        var address = java.net.URI.create(url.substring("jdbc:".length()));
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(address.getHost(), address.getPort()), 1000);
        } catch (Exception exception) {
            Assumptions.abort("PostgreSQL test database is unavailable");
        }
        return new DriverManagerDataSource(
            url,
            System.getProperty("spring.datasource.username", System.getenv().getOrDefault("SPRING_DATASOURCE_USERNAME", "linewatch")),
            System.getProperty("spring.datasource.password", System.getenv().getOrDefault("SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password"))
        );
    }

    private record ParityCase(String name, OffsetDateTime now, Duration horizon) {
    }

    private static final class QueryCounter {
        private int queries;

        void reset() {
            queries = 0;
        }

        int count() {
            return queries;
        }

        DataSource wrap(DataSource delegate) {
            return new DelegatingDataSource(delegate) {
                @Override
                public Connection getConnection() throws java.sql.SQLException {
                    return wrapConnection(super.getConnection());
                }

                @Override
                public Connection getConnection(String username, String password) throws java.sql.SQLException {
                    return wrapConnection(super.getConnection(username, password));
                }
            };
        }

        private Connection wrapConnection(Connection delegate) {
            return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                (proxy, method, args) -> {
                    if (method.getDeclaringClass() == Object.class) {
                        return handleObjectMethod(proxy, method, args);
                    }
                    Object result = invoke(delegate, method, args);
                    if (result instanceof PreparedStatement statement) {
                        return wrapStatement(statement, PreparedStatement.class);
                    }
                    if (result instanceof Statement statement) {
                        return wrapStatement(statement, Statement.class);
                    }
                    return result;
                });
        }

        private Object wrapStatement(Statement delegate, Class<?> iface) {
            return Proxy.newProxyInstance(
                iface.getClassLoader(),
                new Class<?>[]{iface},
                (proxy, method, args) -> {
                    if (method.getDeclaringClass() == Object.class) {
                        return handleObjectMethod(proxy, method, args);
                    }
                    if (method.getName().startsWith("execute")) {
                        queries++;
                    }
                    return invoke(delegate, method, args);
                });
        }

        private static Object handleObjectMethod(Object proxy, java.lang.reflect.Method method, Object[] args) {
            return switch (method.getName()) {
                case "equals" -> proxy == args[0];
                case "hashCode" -> System.identityHashCode(proxy);
                case "toString" -> proxy.getClass().getName() + "@" + Integer.toHexString(System.identityHashCode(proxy));
                default -> throw new UnsupportedOperationException(method.getName());
            };
        }

        private static Object invoke(Object target, java.lang.reflect.Method method, Object[] args) throws Throwable {
            try {
                return method.invoke(target, args);
            } catch (InvocationTargetException exception) {
                throw exception.getTargetException();
            }
        }
    }
}
