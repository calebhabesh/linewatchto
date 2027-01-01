package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.calebhabesh.linewatch.reliability.ReliabilityScheduleCapture;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.EnableTransactionManagement;

@SpringJUnitConfig(classes = RegionalGtfsScheduleImportIntegrationTest.TestConfig.class)
class RegionalGtfsScheduleImportIntegrationTest {
    private static final String DEFAULT_URL = "jdbc:postgresql://127.0.0.1:5434/linewatch_test";
    private static final String DEFAULT_USER = "linewatch";
    private static final String DEFAULT_PASSWORD = "linewatch_dev_password";

    @Autowired
    private RegionalGtfsScheduleImportService service;

    @Autowired
    private RegionalGtfsScheduleRepository repository;

    @Autowired
    private NamedParameterJdbcTemplate jdbc;

    @TempDir
    Path tempDir;

    @BeforeAll
    static void setUpDatabase() {
        Assumptions.assumeTrue(isDatabaseAvailable(), "PostgreSQL database must be reachable on port 5434");
        Flyway flyway = Flyway.configure()
            .dataSource(createDataSource())
            .load();
        flyway.migrate();
    }

    @BeforeEach
    void cleanTables() {
        jdbc.getJdbcTemplate().execute("""
            DELETE FROM regional_gtfs_schedule_imports;
            DELETE FROM reliability_service_spans WHERE network_id = 'regional';
            DELETE FROM reliability_schedule_days WHERE network_id = 'regional';
            """);
    }

    @Test
    void findActiveTripsMatchesTripIdShortNameAndTripNumberInOneQuery() {
        LocalDate serviceDate = LocalDate.parse("2026-10-06");
        RegionalGtfsScheduleImport.Departure first = new RegionalGtfsScheduleImport.Departure(
            "union", "regional-milton", "S1", "20261006-MI-2723", "", "Milton", 60_000, "4", 1
        );
        RegionalGtfsScheduleImport.Departure second = new RegionalGtfsScheduleImport.Departure(
            "union", "regional-lakeshore-east", "S1", "20261006-LE-9120", "E1006", "Oshawa", 61_000, "5", 1
        );
        RegionalGtfsScheduleImport.Departure otherDay = new RegionalGtfsScheduleImport.Departure(
            "union", "regional-milton", "S2", "20261007-MI-2723", "", "Milton", 60_000, "4", 1
        );
        RegionalGtfsScheduleImport.Departure lookalike = new RegionalGtfsScheduleImport.Departure(
            "union", "regional-milton", "S1", "20261006-MI-X2723", "", "Milton", 62_000, "4", 1
        );
        repository.replace(new RegionalGtfsScheduleImport(
            "go", "https://example.test/go.zip", serviceDate, serviceDate.plusDays(1),
            List.of(),
            List.of(
                new RegionalGtfsScheduleImport.ServiceException("S1", serviceDate, 1),
                new RegionalGtfsScheduleImport.ServiceException("S2", serviceDate.plusDays(1), 1)
            ),
            List.of(first, second, otherDay, lookalike)
        ), java.time.OffsetDateTime.parse("2026-10-06T12:00:00Z"));

        Map<String, List<RegionalGtfsScheduleRepository.MatchedDeparture>> matches = repository.findActiveTrips(
            List.of("2723", "E1006", "20261006-LE-9120", "missing"), serviceDate
        );

        assertThat(matches.keySet()).containsExactlyInAnyOrder("2723", "E1006", "20261006-LE-9120");
        assertThat(matches.get("2723")).extracting(RegionalGtfsScheduleRepository.MatchedDeparture::tripId)
            .containsExactly("20261006-MI-2723");
        assertThat(matches.get("E1006")).extracting(RegionalGtfsScheduleRepository.MatchedDeparture::tripId)
            .containsExactly("20261006-LE-9120");
        assertThat(repository.findActiveTrip("20261006-LE-9120", serviceDate))
            .extracting(RegionalGtfsScheduleRepository.MatchedDeparture::tripId)
            .containsExactly("20261006-LE-9120");
        assertThat(jdbc.queryForObject("""
            select count(*) from pg_indexes
            where tablename = 'regional_gtfs_departures' and indexname = 'idx_regional_gtfs_trip_number'
            """, Map.of(), Integer.class)).isEqualTo(1);
    }

    @Test
    void scheduleHealthCountsAgainAsSoonAsAnImportReplacesTheActiveOne() {
        LocalDate serviceDate = LocalDate.parse("2026-12-04");
        var health = new com.calebhabesh.linewatch.health.RegionalScheduleHealthController(
            repository, new RegionalArrivalProperties(), Clock.fixed(Instant.parse("2026-12-04T12:00:00Z"), ZoneOffset.UTC));
        assertThat(health.health().mappedStationLines()).isZero();

        var union = new RegionalGtfsScheduleImport.Departure(
            "union", "regional-ki", "S1", "T1", "", "Union Station", 27_600, "12", 9);
        var bramalea = new RegionalGtfsScheduleImport.Departure(
            "bramalea", "regional-ki", "S1", "T1", "", "Union Station", 24_960, "3", 1);
        var importedAt = java.time.OffsetDateTime.parse("2026-12-04T12:00:00Z");
        repository.replace(new RegionalGtfsScheduleImport("go", "https://example.test/go.zip",
            serviceDate, serviceDate, List.of(), List.of(), List.of(union, bramalea)), importedAt);
        assertThat(health.health().mappedStationLines()).isEqualTo(2);
        assertThat(health.health().missingStationLines()).doesNotContain("regional-ki:bramalea");

        // Same second, one station fewer: only the import's id tells them apart.
        repository.replace(new RegionalGtfsScheduleImport("go", "https://example.test/go.zip",
            serviceDate, serviceDate, List.of(), List.of(), List.of(union)), importedAt);
        assertThat(health.health().mappedStationLines()).isEqualTo(1);
        assertThat(health.health().missingStationLines()).contains("regional-ki:bramalea");
    }

    @Test
    void findActiveTripsRunningMatchesALegByItsEndsTimesLineAndServiceDay() {
        LocalDate serviceDate = LocalDate.parse("2026-12-04");
        List<RegionalGtfsScheduleImport.Departure> departures = new java.util.ArrayList<>();
        departures.addAll(bramaleaToUnion("20261204-GT-3206", "S1", 0));
        departures.addAll(bramaleaToUnion("20261204-GT-3208", "S1", 1_800));
        departures.addAll(bramaleaToUnion("20261205-GT-3206", "S2", 0));
        // Same departure, but its Union time is not the leg's: another train.
        departures.add(new RegionalGtfsScheduleImport.Departure(
            "bramalea", "regional-ki", "S1", "20261204-GT-3290", "", "Union Station", 24_960, "3", 1));
        departures.add(new RegionalGtfsScheduleImport.Departure(
            "union", "regional-ki", "S1", "20261204-GT-3290", "", "Union Station", 27_600, "12", 9));
        repository.replace(new RegionalGtfsScheduleImport(
            "go", "https://example.test/go.zip", serviceDate, serviceDate.plusDays(1),
            List.of(),
            List.of(
                new RegionalGtfsScheduleImport.ServiceException("S1", serviceDate, 1),
                new RegionalGtfsScheduleImport.ServiceException("S2", serviceDate.plusDays(1), 1)
            ),
            departures
        ), java.time.OffsetDateTime.parse("2026-12-04T12:00:00Z"));
        RegionalGtfsScheduleRepository.TimedLeg bramaleaToUnion =
            new RegionalGtfsScheduleRepository.TimedLeg("regional-ki", "bramalea", 24_960, "union", 27_300);
        RegionalGtfsScheduleRepository.TimedLeg maltonToUnion =
            new RegionalGtfsScheduleRepository.TimedLeg("regional-ki", "malton", 27_240, "union", 29_100);
        RegionalGtfsScheduleRepository.TimedLeg wrongLine =
            new RegionalGtfsScheduleRepository.TimedLeg("regional-lw", "bramalea", 24_960, "union", 27_300);

        Map<RegionalGtfsScheduleRepository.TimedLeg, List<RegionalGtfsScheduleRepository.MatchedDeparture>> running =
            repository.findActiveTripsRunning(List.of(bramaleaToUnion, maltonToUnion, wrongLine), serviceDate);

        assertThat(running.keySet()).containsExactlyInAnyOrder(bramaleaToUnion, maltonToUnion);
        assertThat(running.get(bramaleaToUnion)).extracting(
                RegionalGtfsScheduleRepository.MatchedDeparture::tripId, RegionalGtfsScheduleRepository.MatchedDeparture::stationId)
            .containsExactly(
                org.assertj.core.groups.Tuple.tuple("20261204-GT-3206", "bramalea"),
                org.assertj.core.groups.Tuple.tuple("20261204-GT-3206", "malton"),
                org.assertj.core.groups.Tuple.tuple("20261204-GT-3206", "union"));
        assertThat(running.get(bramaleaToUnion)).allSatisfy(row -> assertThat(row.serviceDate()).isEqualTo(serviceDate));
        assertThat(running.get(maltonToUnion)).extracting(RegionalGtfsScheduleRepository.MatchedDeparture::tripId)
            .containsOnly("20261204-GT-3208");
    }

    /** A Kitchener line train leaving Bramalea at 06:56 plus the offset, stopping at Malton and ending at Union. */
    private static List<RegionalGtfsScheduleImport.Departure> bramaleaToUnion(String tripId, String serviceId, int offset) {
        return List.of(
            new RegionalGtfsScheduleImport.Departure("bramalea", "regional-ki", serviceId, tripId, "", "Union Station", 24_960 + offset, "2", 1),
            new RegionalGtfsScheduleImport.Departure("malton", "regional-ki", serviceId, tripId, "", "Union Station", 25_440 + offset, "2", 4),
            new RegionalGtfsScheduleImport.Departure("union", "regional-ki", serviceId, tripId, "", "Union Station", 27_300 + offset, "11", 18));
    }

    @Test
    void scheduledLinkTimesTakeTheMedianGapBetweenConsecutiveStopsOfActiveImports() {
        LocalDate serviceDate = LocalDate.parse("2026-10-06");
        java.util.function.BiFunction<String, int[], List<RegionalGtfsScheduleImport.Departure>> trip =
            (tripId, seconds) -> List.of(
                new RegionalGtfsScheduleImport.Departure(
                    "pearson-airport", "regional-up", "S1", tripId, "", "Union", seconds[0], "", 1),
                new RegionalGtfsScheduleImport.Departure(
                    "weston", "regional-up", "S1", tripId, "", "Union", seconds[1], "", 2),
                new RegionalGtfsScheduleImport.Departure(
                    "mount-dennis", "regional-up", "S1", tripId, "", "Union", seconds[2], "", 3)
            );
        List<RegionalGtfsScheduleImport.Departure> departures = new java.util.ArrayList<>();
        departures.addAll(trip.apply("T1", new int[] {60_000, 60_720, 60_900}));
        departures.addAll(trip.apply("T2", new int[] {61_000, 61_660, 61_840}));
        departures.addAll(trip.apply("T3", new int[] {62_000, 62_720, 62_960}));
        repository.replace(new RegionalGtfsScheduleImport(
            "up", "https://example.test/up.zip", serviceDate, serviceDate.plusDays(1),
            List.of(), List.of(new RegionalGtfsScheduleImport.ServiceException("S1", serviceDate, 1)),
            departures
        ), java.time.OffsetDateTime.parse("2026-10-06T12:00:00Z"));

        assertThat(repository.scheduledLinkTimes()).containsExactlyInAnyOrder(
            new RegionalGtfsScheduleRepository.LinkTime("regional-up", "pearson-airport", "weston", 720),
            new RegionalGtfsScheduleRepository.LinkTime("regional-up", "weston", "mount-dennis", 180)
        );
    }

    @Test
    void stationPairTimesTimeEveryOrderedPairFromTripsThatStopAtBoth() {
        LocalDate serviceDate = LocalDate.parse("2026-10-06");
        assertThat(repository.activeImportSignature()).isEmpty();
        List<RegionalGtfsScheduleImport.Departure> departures = List.of(
            // Two all-stops trips and one express that skips Exhibition.
            new RegionalGtfsScheduleImport.Departure("union", "regional-lw", "S1", "L1", "", "West", 60_000, "", 1),
            new RegionalGtfsScheduleImport.Departure("exhibition", "regional-lw", "S1", "L1", "", "West", 60_480, "", 2),
            new RegionalGtfsScheduleImport.Departure("mimico", "regional-lw", "S1", "L1", "", "West", 60_960, "", 3),
            new RegionalGtfsScheduleImport.Departure("union", "regional-lw", "S1", "L2", "", "West", 63_600, "", 1),
            new RegionalGtfsScheduleImport.Departure("exhibition", "regional-lw", "S1", "L2", "", "West", 64_140, "", 2),
            new RegionalGtfsScheduleImport.Departure("mimico", "regional-lw", "S1", "L2", "", "West", 64_620, "", 3),
            new RegionalGtfsScheduleImport.Departure("union", "regional-lw", "S1", "E1", "", "West", 62_000, "", 1),
            new RegionalGtfsScheduleImport.Departure("mimico", "regional-lw", "S1", "E1", "", "West", 62_600, "", 4)
        );
        repository.replace(new RegionalGtfsScheduleImport(
            "go", "https://example.test/go.zip", serviceDate, serviceDate.plusDays(1),
            List.of(), List.of(new RegionalGtfsScheduleImport.ServiceException("S1", serviceDate, 1)),
            departures
        ), java.time.OffsetDateTime.parse("2026-10-06T12:00:00Z"));

        assertThat(repository.loadActiveSchedule().stationPairTimes()).containsExactlyInAnyOrder(
            new RegionalGtfsScheduleRepository.StationPairTime("regional-lw", "union", "exhibition", 480, 2),
            new RegionalGtfsScheduleRepository.StationPairTime("regional-lw", "exhibition", "mimico", 480, 2),
            // Lower median of 600 (express), 960 and 1020 (all stops).
            new RegionalGtfsScheduleRepository.StationPairTime("regional-lw", "union", "mimico", 960, 3)
        );
        assertThat(repository.activeImportSignature()).startsWith("go:").doesNotContain("up:");
    }

    @Test
    void serviceDaysReadWhichDaysALineAndStationHaveTrainsFromTheActiveImport() {
        LocalDate sunday = LocalDate.parse("2026-12-27");
        LocalDate tuesday = LocalDate.parse("2026-12-29");
        repository.replace(new RegionalGtfsScheduleImport(
            "go", "https://example.test/go.zip", sunday, tuesday, List.of(),
            List.of(
                new RegionalGtfsScheduleImport.ServiceException("HOL", sunday, 1),
                new RegionalGtfsScheduleImport.ServiceException("WK", tuesday, 1)
            ),
            List.of(
                new RegionalGtfsScheduleImport.Departure("milton", "regional-mi", "WK", "M1", "", "MI - Union Station GO", 21_600, "", 1),
                new RegionalGtfsScheduleImport.Departure("union", "regional-mi", "WK", "M1", "", "MI - Union Station GO", 25_200, "", 2),
                new RegionalGtfsScheduleImport.Departure("union", "regional-mi", "WK", "M2", "", "MI - Milton GO", 56_400, "", 1),
                new RegionalGtfsScheduleImport.Departure("milton", "regional-mi", "WK", "M2", "", "MI - Milton GO", 60_000, "", 2),
                new RegionalGtfsScheduleImport.Departure("oakville", "regional-lw", "HOL", "L1", "", "LW - Union Station GO", 43_200, "", 1),
                new RegionalGtfsScheduleImport.Departure("union", "regional-lw", "HOL", "L1", "", "LW - Union Station GO", 45_000, "", 2)
            )
        ), java.time.OffsetDateTime.parse("2026-12-23T12:00:00Z"));

        assertThat(repository.loadActiveSchedule().stationServices())
            .filteredOn(row -> row.stationId().equals("union"))
            .extracting(RegionalGtfsScheduleRepository.StationService::lineId,
                RegionalGtfsScheduleRepository.StationService::towardUnion,
                RegionalGtfsScheduleRepository.StationService::midday,
                RegionalGtfsScheduleRepository.StationService::trains)
            .containsExactlyInAnyOrder(
                org.assertj.core.groups.Tuple.tuple("regional-mi", true, false, 1),
                org.assertj.core.groups.Tuple.tuple("regional-mi", false, false, 1),
                org.assertj.core.groups.Tuple.tuple("regional-lw", true, true, 1));

        var onSunday = serviceDays(java.time.Instant.parse("2026-12-27T17:00:00Z")).today();
        assertThat(onSunday.get("regional-mi").runsToday()).isFalse();
        assertThat(onSunday.get("regional-mi").nextServiceDate()).isEqualTo(tuesday);
        var onTuesday = serviceDays(java.time.Instant.parse("2026-12-29T17:00:00Z")).today();
        assertThat(onTuesday.get("regional-mi").rushHourOnly()).isTrue();
    }

    @Test
    void activeTimetableKeepsDatedTripsInStopOrderAcrossBothImports() {
        LocalDate monday = LocalDate.parse("2026-11-30");
        LocalDate saturday = LocalDate.parse("2026-12-05");
        repository.replace(new RegionalGtfsScheduleImport(
            "go", "https://example.test/go.zip", monday, saturday,
            List.of(),
            List.of(
                new RegionalGtfsScheduleImport.ServiceException("WK", monday, 1),
                new RegionalGtfsScheduleImport.ServiceException("SA", saturday, 1)
            ),
            List.of(
                // Inserted out of order: the loader orders stops by stop_sequence.
                new RegionalGtfsScheduleImport.Departure("union", "regional-lw", "WK", "LW1", "", "West", 29_400, "", 3),
                new RegionalGtfsScheduleImport.Departure("oakville", "regional-lw", "WK", "LW1", "", "East", 27_000, "", 1),
                new RegionalGtfsScheduleImport.Departure("exhibition", "regional-lw", "WK", "LW1", "", "East", 28_800, "", 2),
                new RegionalGtfsScheduleImport.Departure("oakville", "regional-lw", "SA", "LW2", "", "East", 36_000, "", 1),
                new RegionalGtfsScheduleImport.Departure("union", "regional-lw", "SA", "LW2", "", "East", 38_400, "", 2),
                // A departure without a stop sequence cannot be ordered and stays out.
                new RegionalGtfsScheduleImport.Departure("oakville", "regional-lw", "WK", "LW3", "", "East", 38_000, "", null),
                new RegionalGtfsScheduleImport.Departure("union", "regional-lw", "WK", "LW3", "", "East", 40_000, "", null)
            )
        ), java.time.OffsetDateTime.parse("2026-11-29T12:00:00Z"));
        repository.replace(new RegionalGtfsScheduleImport(
            "up", "https://example.test/up.zip", monday, saturday,
            List.of(new RegionalGtfsScheduleImport.Service(
                "UPS", true, true, true, true, true, true, true, monday, saturday)),
            List.of(new RegionalGtfsScheduleImport.ServiceException("UPS", LocalDate.parse("2026-12-01"), 2)),
            List.of(
                new RegionalGtfsScheduleImport.Departure("union", "regional-up", "UPS", "UP1", "", "Pearson", 30_000, "", 1),
                new RegionalGtfsScheduleImport.Departure("pearson-airport", "regional-up", "UPS", "UP1", "", "Pearson", 31_500, "", 2)
            )
        ), java.time.OffsetDateTime.parse("2026-11-29T12:00:00Z"));

        RegionalSchedule schedule = repository.loadActiveSchedule();
        RegionalTimetable timetable = schedule.timetable();
        assertThat(schedule.signature()).isEqualTo(repository.activeImportSignature()).contains("go:").contains(",up:");
        // Counted at its station all the same: LW1 and LW3 run on weekdays, LW2 on Saturday.
        assertThat(schedule.stationServices())
            .filteredOn(row -> row.stationId().equals("oakville")).extracting(RegionalGtfsScheduleRepository.StationService::trains)
            .containsExactlyInAnyOrder(2, 1);

        assertThat(timetable.isEmpty()).isFalse();
        assertThat(timetable.firstDate()).contains(monday);
        assertThat(timetable.lastDate()).contains(saturday);
        assertThat(timetable.tripsOn(monday)).extracting(RegionalTimetable.Trip::lineId)
            .containsExactlyInAnyOrder("regional-lw", "regional-up");
        RegionalTimetable.Trip weekday = timetable.tripsOn(monday).stream()
            .filter(trip -> trip.lineId().equals("regional-lw")).findFirst().orElseThrow();
        assertThat(weekday.stationIds()).containsExactly("oakville", "exhibition", "union");
        assertThat(weekday.times()).containsExactly(27_000, 28_800, 29_400);
        // The UP service is removed on Tuesday by exception; GO has only calendar_dates service.
        assertThat(timetable.tripsOn(LocalDate.parse("2026-12-01"))).isEmpty();
        assertThat(timetable.tripsOn(saturday)).extracting(RegionalTimetable.Trip::stationIds)
            .containsExactlyInAnyOrder(List.of("oakville", "union"), List.of("union", "pearson-airport"));
        assertThat(timetable.stationIds()).doesNotContainNull()
            .contains("oakville", "exhibition", "union", "pearson-airport");
    }

    @Test
    void successfulImportStreamsDeparturesInBatchesAndActivatesAtomically() throws Exception {
        // Step 1: establish initial active import for "go" with 2 departures
        Path initialZip = tempDir.resolve("go_initial.zip");
        createZip(initialZip, "MI", "MI1", "ML", 2);
        RegionalGtfsScheduleImportService.ImportSummary initialSummary =
            service.importZip(initialZip, "go", "https://example.test/go_initial.zip");

        assertThat(initialSummary.departures()).isEqualTo(2);
        assertThat(repository.activeImport("go")).isPresent().hasValueSatisfying(active -> {
            assertThat(active.id()).isEqualTo(initialSummary.importId());
        });

        // Step 2: import a large replacement feed with 2,500 departures
        Path largeZip = tempDir.resolve("go_large.zip");
        createZip(largeZip, "MI", "MI2", "ML", 2500);
        RegionalGtfsScheduleImportService.ImportSummary largeSummary =
            service.importZip(largeZip, "go", "https://example.test/go_large.zip");

        assertThat(largeSummary.departures()).isEqualTo(2500);

        // Step 3: verify atomic activation in PostgreSQL
        var activeImportOpt = repository.activeImport("go");
        assertThat(activeImportOpt).isPresent();
        RegionalGtfsScheduleRepository.ActiveImport activeImport = activeImportOpt.get();
        assertThat(activeImport.id()).isEqualTo(largeSummary.importId());
        assertThat(activeImport.sourceUrl()).isEqualTo("https://example.test/go_large.zip");

        // Old import must be inactive
        Integer oldActiveCount = jdbc.queryForObject(
            "SELECT count(*) FROM regional_gtfs_schedule_imports WHERE id = :id AND active = true",
            Map.of("id", initialSummary.importId()), Integer.class
        );
        assertThat(oldActiveCount).isEqualTo(0);

        // Exactly one active import in the entire table for 'go'
        Integer totalActiveGo = jdbc.queryForObject(
            "SELECT count(*) FROM regional_gtfs_schedule_imports WHERE source_system = 'go' AND active = true",
            Map.of(), Integer.class
        );
        assertThat(totalActiveGo).isEqualTo(1);

        // Verify total departures persisted for the active import
        Integer activeDeparturesCount = jdbc.queryForObject(
            "SELECT count(*) FROM regional_gtfs_departures WHERE import_id = :id",
            Map.of("id", activeImport.id()), Integer.class
        );
        assertThat(activeDeparturesCount).isEqualTo(2500);

        // Verify read query returns coverage from the new import
        List<RegionalGtfsScheduleRepository.Coverage> coverage = repository.activeCoverage();
        assertThat(coverage).isNotEmpty().anySatisfy(c -> {
            assertThat(c.lineId()).isEqualTo("regional-mi");
            assertThat(c.stationId()).isEqualTo("milton");
            assertThat(c.departureCount()).isEqualTo(2500);
        });

        // Step 4: test retention pruning on a 3rd import
        Path thirdZip = tempDir.resolve("go_third.zip");
        createZip(thirdZip, "MI", "MI3", "ML", 5);
        RegionalGtfsScheduleImportService.ImportSummary thirdSummary =
            service.importZip(thirdZip, "go", "https://example.test/go_third.zip");

        // Out of imports 1, 2, 3: import 3 is active; import 2 is retained inactive; import 1 is pruned
        Integer retainedCount = jdbc.queryForObject(
            "SELECT count(*) FROM regional_gtfs_schedule_imports WHERE source_system = 'go'",
            Map.of(), Integer.class
        );
        assertThat(retainedCount).isEqualTo(2); // 1 active + 1 inactive retained

        List<Long> remainingIds = jdbc.queryForList(
            "SELECT id FROM regional_gtfs_schedule_imports WHERE source_system = 'go' ORDER BY id ASC",
            Map.of(), Long.class
        );
        assertThat(remainingIds).containsExactly(largeSummary.importId(), thirdSummary.importId());

        // Each import captured its reliability schedule days before pruning. The clock's
        // yesterday is 2026-07-28: earlier dates keep the first import, later ones the newest.
        Map<LocalDate, Long> capturedImports = new java.util.LinkedHashMap<>();
        jdbc.query("""
            SELECT service_date, import_id FROM reliability_schedule_days
            WHERE network_id = 'regional' AND source_system = 'go' ORDER BY service_date
            """, Map.of(), rs -> {
                capturedImports.put(rs.getObject("service_date", LocalDate.class), rs.getLong("import_id"));
            });
        assertThat(capturedImports).hasSize(63)
            .containsEntry(LocalDate.parse("2026-07-01"), initialSummary.importId())
            .containsEntry(LocalDate.parse("2026-07-27"), initialSummary.importId())
            .containsEntry(LocalDate.parse("2026-07-28"), thirdSummary.importId())
            .containsEntry(LocalDate.parse("2026-09-01"), thirdSummary.importId());
        // 2026-08-03 is removed by calendar_dates: a schedule day with no span.
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM reliability_service_spans
            WHERE network_id = 'regional' AND service_date IN ('2026-08-03', '2026-08-04') AND station_id = ''
            """, Map.of(), Integer.class)).isEqualTo(1);
    }

    @Test
    void lateParsingFailureDuringStreamingRollsBackEntireTransaction() throws Exception {
        // Step 1: establish initial active import for "go" with 5 departures
        Path goInitialZip = tempDir.resolve("go_active.zip");
        createZip(goInitialZip, "MI", "MI_INIT", "ML", 5);
        RegionalGtfsScheduleImportService.ImportSummary goInitial =
            service.importZip(goInitialZip, "go", "https://example.test/go_active.zip");

        // Step 2: establish initial active import for "up" with 4 departures
        Path upInitialZip = tempDir.resolve("up_active.zip");
        createUpZip(upInitialZip, 4);
        RegionalGtfsScheduleImportService.ImportSummary upInitial =
            service.importZip(upInitialZip, "up", "https://example.test/up_active.zip");

        assertThat(repository.activeImport("go")).isPresent().hasValueSatisfying(a -> assertThat(a.id()).isEqualTo(goInitial.importId()));
        assertThat(repository.activeImport("up")).isPresent().hasValueSatisfying(a -> assertThat(a.id()).isEqualTo(upInitial.importId()));

        // Step 3: create a zip with 1,500 valid departures followed by a malformed time at departure 1,501.
        // This ensures the first batch (1,000 rows) is flushed to Postgres before the failure occurs!
        Path corruptedZip = tempDir.resolve("go_corrupted.zip");
        createCorruptedZip(corruptedZip, 1500);

        // Step 4: execute import expecting late parsing failure
        assertThatThrownBy(() -> service.importZip(corruptedZip, "go", "https://example.test/go_corrupted.zip"))
            .isInstanceOf(IllegalArgumentException.class)
            .hasMessageContaining("Invalid GTFS time");

        // Step 5: prove PostgreSQL transaction rolled back
        // 5a. Original 'go' import is STILL active and intact
        var goActiveAfter = repository.activeImport("go");
        assertThat(goActiveAfter).isPresent().hasValueSatisfying(a -> {
            assertThat(a.id()).isEqualTo(goInitial.importId());
        });
        Integer goDepartures = jdbc.queryForObject(
            "SELECT count(*) FROM regional_gtfs_departures WHERE import_id = :id",
            Map.of("id", goInitial.importId()), Integer.class
        );
        assertThat(goDepartures).isEqualTo(5);

        // 5b. No uncommitted/partial imports exist in regional_gtfs_schedule_imports
        Integer totalGoImports = jdbc.queryForObject(
            "SELECT count(*) FROM regional_gtfs_schedule_imports WHERE source_system = 'go'",
            Map.of(), Integer.class
        );
        assertThat(totalGoImports).isEqualTo(1);

        // 5c. The other source ("up") is completely untouched and active
        var upActiveAfter = repository.activeImport("up");
        assertThat(upActiveAfter).isPresent().hasValueSatisfying(a -> {
            assertThat(a.id()).isEqualTo(upInitial.importId());
        });
        Integer upDepartures = jdbc.queryForObject(
            "SELECT count(*) FROM regional_gtfs_departures WHERE import_id = :id",
            Map.of("id", upInitial.importId()), Integer.class
        );
        assertThat(upDepartures).isEqualTo(4);
    }

    @Test
    void databaseFailureDuringStreamingRollsBackEntireTransaction() throws Exception {
        // Step 1: establish initial active import for "go" with 3 departures
        Path goInitialZip = tempDir.resolve("go_db_active.zip");
        createZip(goInitialZip, "MI", "MI_DB_INIT", "ML", 3);
        RegionalGtfsScheduleImportService.ImportSummary goInitial =
            service.importZip(goInitialZip, "go", "https://example.test/go_db_active.zip");

        // Step 2: create a zip with 1,000 valid departures, then row 1,001 with trip_id > 200 chars
        // which violates PostgreSQL VARCHAR(200) column constraint during batch 2 flush.
        Path dbFailZip = tempDir.resolve("go_db_fail.zip");
        createOversizedTripZip(dbFailZip, 1000);

        assertThatThrownBy(() -> service.importZip(dbFailZip, "go", "https://example.test/go_db_fail.zip"))
            .isInstanceOf(org.springframework.dao.DataAccessException.class);

        // Step 3: verify rollback in PostgreSQL
        // 3a. Initial active import is still active and unchanged
        var goActiveAfter = repository.activeImport("go");
        assertThat(goActiveAfter).isPresent().hasValueSatisfying(a -> {
            assertThat(a.id()).isEqualTo(goInitial.importId());
        });
        Integer goDepartures = jdbc.queryForObject(
            "SELECT count(*) FROM regional_gtfs_departures WHERE import_id = :id",
            Map.of("id", goInitial.importId()), Integer.class
        );
        assertThat(goDepartures).isEqualTo(3);

        // 3b. Batch 1 (1,000 rows) was NOT committed
        Integer totalGoImports = jdbc.queryForObject(
            "SELECT count(*) FROM regional_gtfs_schedule_imports WHERE source_system = 'go'",
            Map.of(), Integer.class
        );
        assertThat(totalGoImports).isEqualTo(1);
    }

    @Test
    void competingImportsForDifferentSourcesDoNotInterfere() throws Exception {
        Path goZip = tempDir.resolve("go_multi.zip");
        createZip(goZip, "MI", "MI_M", "ML", 10);
        RegionalGtfsScheduleImportService.ImportSummary goSummary =
            service.importZip(goZip, "go", "https://example.test/go.zip");

        Path upZip = tempDir.resolve("up_multi.zip");
        createUpZip(upZip, 10);
        RegionalGtfsScheduleImportService.ImportSummary upSummary =
            service.importZip(upZip, "up", "https://example.test/up.zip");

        // Both sources must have an active import simultaneously
        assertThat(repository.activeImport("go")).isPresent().hasValueSatisfying(a -> assertThat(a.id()).isEqualTo(goSummary.importId()));
        assertThat(repository.activeImport("up")).isPresent().hasValueSatisfying(a -> assertThat(a.id()).isEqualTo(upSummary.importId()));

        Integer activeTotal = jdbc.queryForObject(
            "SELECT count(*) FROM regional_gtfs_schedule_imports WHERE active = true",
            Map.of(), Integer.class
        );
        assertThat(activeTotal).isEqualTo(2);
    }

    @Test
    void competingConcurrentImportsForSameSourceActivateAtomically() throws Exception {
        Path zip1 = tempDir.resolve("go_concurrent_1.zip");
        createZip(zip1, "MI", "MI_C1", "ML", 50);

        Path zip2 = tempDir.resolve("go_concurrent_2.zip");
        createZip(zip2, "MI", "MI_C2", "ML", 50);

        var executor = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            var future1 = java.util.concurrent.CompletableFuture.supplyAsync(
                () -> {
                    try {
                        return service.importZip(zip1, "go", "https://example.test/go_1.zip");
                    } catch (Exception e) {
                        throw new RuntimeException(e);
                    }
                },
                executor
            );
            var future2 = java.util.concurrent.CompletableFuture.supplyAsync(
                () -> {
                    try {
                        return service.importZip(zip2, "go", "https://example.test/go_2.zip");
                    } catch (Exception e) {
                        throw new RuntimeException(e);
                    }
                },
                executor
            );

            var summary1 = future1.get();
            var summary2 = future2.get();

            assertThat(summary1).isNotNull();
            assertThat(summary2).isNotNull();

            // After both concurrent imports complete:
            // Exactly one import must be active for 'go' (partial unique index constraint satisfied)
            Integer activeGoCount = jdbc.queryForObject(
                "SELECT count(*) FROM regional_gtfs_schedule_imports WHERE source_system = 'go' AND active = true",
                Map.of(), Integer.class
            );
            assertThat(activeGoCount).isEqualTo(1);

            // Active import must be either summary1 or summary2
            var activeImport = repository.activeImport("go");
            assertThat(activeImport).isPresent();
            assertThat(activeImport.get().id()).isIn(summary1.importId(), summary2.importId());
        } finally {
            executor.shutdown();
        }
    }

    private void createZip(Path zip, String routeId, String tripId, String stopId, int departuresCount) throws IOException {
        try (ZipOutputStream output = new ZipOutputStream(Files.newOutputStream(zip))) {
            entry(output, "routes.txt", String.format("""
                route_id,route_short_name,route_long_name,route_type
                %s,%s,Milton,2
                BUS,21,Milton Bus,3
                """, routeId, routeId));
            entry(output, "trips.txt", String.format("""
                route_id,service_id,trip_id,trip_headsign,trip_short_name
                %s,WKD,%s,Union Station,681
                BUS,WKD,BUS100,Union Station,21B
                """, routeId, tripId));
            entry(output, "stops.txt", String.format("""
                stop_id,stop_code,stop_name,parent_station,platform_code
                %s,ML,Milton GO,,1
                """, stopId));
            entry(output, "calendar.txt", """
                service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
                WKD,1,1,1,1,1,0,0,20260701,20260901
                """);
            entry(output, "calendar_dates.txt", "service_id,date,exception_type\nWKD,20260803,2\n");

            output.putNextEntry(new ZipEntry("stop_times.txt"));
            StringBuilder sb = new StringBuilder();
            sb.append("trip_id,arrival_time,departure_time,stop_id,stop_sequence\n");
            for (int i = 0; i < departuresCount; i++) {
                int hour = (i / 3600) % 24;
                int min = (i / 60) % 60;
                int sec = i % 60;
                String time = String.format("%02d:%02d:%02d", hour, min, sec);
                sb.append(String.format("%s,%s,%s,%s,%d\n", tripId, time, time, stopId, i + 1));
            }
            output.write(sb.toString().getBytes(StandardCharsets.UTF_8));
            output.closeEntry();
        }
    }

    private void createUpZip(Path zip, int departuresCount) throws IOException {
        try (ZipOutputStream output = new ZipOutputStream(Files.newOutputStream(zip))) {
            entry(output, "routes.txt", """
                route_id,route_short_name,route_long_name,route_type
                UP,UP,Union Pearson Express,2
                """);
            entry(output, "trips.txt", """
                route_id,service_id,trip_id,trip_headsign,direction_id,trip_short_name
                UP,DAILY,UP_TRIP,Union Pearson Express,0,100
                """);
            entry(output, "stops.txt", """
                stop_id,stop_code,stop_name,parent_station,platform_code
                UNI,UN,Union Station,,1
                """);
            entry(output, "calendar.txt", """
                service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
                DAILY,1,1,1,1,1,1,1,20260701,20260901
                """);

            output.putNextEntry(new ZipEntry("stop_times.txt"));
            StringBuilder sb = new StringBuilder();
            sb.append("trip_id,arrival_time,departure_time,stop_id,stop_sequence\n");
            for (int i = 0; i < departuresCount; i++) {
                int hour = (i / 3600) % 24;
                int min = (i / 60) % 60;
                int sec = i % 60;
                String time = String.format("%02d:%02d:%02d", hour, min, sec);
                sb.append(String.format("UP_TRIP,%s,%s,UNI,%d\n", time, time, i + 1));
            }
            output.write(sb.toString().getBytes(StandardCharsets.UTF_8));
            output.closeEntry();
        }
    }

    private void createCorruptedZip(Path zip, int validCountBeforeCorruption) throws IOException {
        try (ZipOutputStream output = new ZipOutputStream(Files.newOutputStream(zip))) {
            entry(output, "routes.txt", """
                route_id,route_short_name,route_long_name,route_type
                MI,MI,Milton,2
                """);
            entry(output, "trips.txt", """
                route_id,service_id,trip_id,trip_headsign,trip_short_name
                MI,WKD,MI_FAIL,Union Station,681
                """);
            entry(output, "stops.txt", """
                stop_id,stop_code,stop_name,parent_station,platform_code
                ML,ML,Milton GO,,1
                """);
            entry(output, "calendar.txt", """
                service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
                WKD,1,1,1,1,1,0,0,20260701,20260901
                """);

            output.putNextEntry(new ZipEntry("stop_times.txt"));
            StringBuilder sb = new StringBuilder();
            sb.append("trip_id,arrival_time,departure_time,stop_id,stop_sequence\n");
            for (int i = 0; i < validCountBeforeCorruption; i++) {
                int hour = (i / 3600) % 24;
                int min = (i / 60) % 60;
                int sec = i % 60;
                String time = String.format("%02d:%02d:%02d", hour, min, sec);
                sb.append(String.format("MI_FAIL,%s,%s,ML,%d\n", time, time, i + 1));
            }
            // Add a malformed row at position validCountBeforeCorruption + 1
            sb.append("MI_FAIL,invalid_time,invalid_time,ML,9999\n");

            output.write(sb.toString().getBytes(StandardCharsets.UTF_8));
            output.closeEntry();
        }
    }

    private void createOversizedTripZip(Path zip, int validCountBeforeCorruption) throws IOException {
        String longTripId = "TRIP_" + "A".repeat(250);
        try (ZipOutputStream output = new ZipOutputStream(Files.newOutputStream(zip))) {
            entry(output, "routes.txt", """
                route_id,route_short_name,route_long_name,route_type
                MI,MI,Milton,2
                """);
            entry(output, "trips.txt", String.format("""
                route_id,service_id,trip_id,trip_headsign,trip_short_name
                MI,WKD,MI_OK,Union Station,681
                MI,WKD,%s,Union Station,681
                """, longTripId));
            entry(output, "stops.txt", """
                stop_id,stop_code,stop_name,parent_station,platform_code
                ML,ML,Milton GO,,1
                """);
            entry(output, "calendar.txt", """
                service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
                WKD,1,1,1,1,1,0,0,20260701,20260901
                """);

            output.putNextEntry(new ZipEntry("stop_times.txt"));
            StringBuilder sb = new StringBuilder();
            sb.append("trip_id,arrival_time,departure_time,stop_id,stop_sequence\n");
            for (int i = 0; i < validCountBeforeCorruption; i++) {
                int hour = (i / 3600) % 24;
                int min = (i / 60) % 60;
                int sec = i % 60;
                String time = String.format("%02d:%02d:%02d", hour, min, sec);
                sb.append(String.format("MI_OK,%s,%s,ML,%d\n", time, time, i + 1));
            }
            // Add a row with the oversized trip id (length > 200)
            sb.append(String.format("%s,12:00:00,12:00:00,ML,9999\n", longTripId));

            output.write(sb.toString().getBytes(StandardCharsets.UTF_8));
            output.closeEntry();
        }
    }

    private void entry(ZipOutputStream output, String name, String body) throws IOException {
        output.putNextEntry(new ZipEntry(name));
        output.write(body.getBytes(StandardCharsets.UTF_8));
        output.closeEntry();
    }

    private static boolean isDatabaseAvailable() {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress("127.0.0.1", 5434), 1000);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static DataSource createDataSource() {
        String url = System.getProperty("spring.datasource.url",
            System.getenv().getOrDefault("SPRING_DATASOURCE_URL", DEFAULT_URL));
        String username = System.getProperty("spring.datasource.username",
            System.getenv().getOrDefault("SPRING_DATASOURCE_USERNAME", DEFAULT_USER));
        String password = System.getProperty("spring.datasource.password",
            System.getenv().getOrDefault("SPRING_DATASOURCE_PASSWORD", DEFAULT_PASSWORD));

        DriverManagerDataSource ds = new DriverManagerDataSource();
        ds.setDriverClassName("org.postgresql.Driver");
        ds.setUrl(url);
        ds.setUsername(username);
        ds.setPassword(password);
        return ds;
    }

    @Configuration
    @EnableTransactionManagement
    static class TestConfig {
        @Bean
        DataSource dataSource() {
            return createDataSource();
        }

        @Bean
        PlatformTransactionManager transactionManager(DataSource ds) {
            return new DataSourceTransactionManager(ds);
        }

        @Bean
        NamedParameterJdbcTemplate namedParameterJdbcTemplate(DataSource ds) {
            return new NamedParameterJdbcTemplate(ds);
        }

        @Bean
        ReliabilityScheduleCapture scheduleCapture(NamedParameterJdbcTemplate jdbc, Clock clock) {
            return new ReliabilityScheduleCapture(jdbc, clock);
        }

        @Bean
        RegionalGtfsScheduleRepository repository(
            NamedParameterJdbcTemplate jdbc,
            ReliabilityScheduleCapture scheduleCapture
        ) {
            return new RegionalGtfsScheduleRepository(jdbc, scheduleCapture);
        }

        @Bean
        RegionalGtfsScheduleImportWriter writer(RegionalGtfsScheduleRepository repository, Clock clock) {
            return new RegionalGtfsScheduleImportWriter(repository, clock);
        }

        @Bean
        RegionalGtfsScheduleImportService service(RegionalGtfsScheduleImportWriter writer) {
            return new RegionalGtfsScheduleImportService(writer);
        }

        @Bean
        Clock clock() {
            return Clock.fixed(Instant.parse("2026-07-29T12:00:00Z"), ZoneOffset.UTC);
        }
    }

    private RegionalServiceDays serviceDays(java.time.Instant now) {
        java.time.Clock fixed = java.time.Clock.fixed(now, java.time.ZoneOffset.UTC);
        return new RegionalServiceDays(new RegionalActiveSchedule(repository, fixed, Runnable::run), fixed);
    }
}
