package com.calebhabesh.linewatch.commute;

import static org.assertj.core.api.Assertions.assertThat;

import com.calebhabesh.linewatch.arrival.schedule.GtfsImportModels;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleImportRepository;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

class CommuteTravelTimeRepositoryIntegrationTest {
    private static final int WEEKDAYS = 2 | 4 | 8 | 16 | 32;
    private static final int SUNDAY = 1;

    @Test
    void loadsTheActiveImportsTripsByLineAndItsPathwayWalks() {
        String url = System.getProperty("spring.datasource.url", System.getenv().getOrDefault(
            "SPRING_DATASOURCE_URL", "jdbc:postgresql://127.0.0.1:5434/linewatch_test"));
        var address = java.net.URI.create(url.substring("jdbc:".length()));
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(address.getHost(), address.getPort()), 1000);
        } catch (Exception exception) {
            Assumptions.abort("PostgreSQL test database is unavailable");
        }
        var ds = new DriverManagerDataSource(
            url,
            System.getProperty("spring.datasource.username", System.getenv().getOrDefault("SPRING_DATASOURCE_USERNAME", "linewatch")),
            System.getProperty("spring.datasource.password", System.getenv().getOrDefault("SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password"))
        );
        Flyway.configure().dataSource(ds).load().migrate();
        var jdbc = new NamedParameterJdbcTemplate(ds);
        var imports = new GtfsScheduleImportRepository(jdbc);
        var repository = new CommuteTravelTimeRepository(jdbc);

        new TransactionTemplate(new DataSourceTransactionManager(ds)).executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            long importId = imports.beginReplacementImport("test", "https://ckan.example.test/completegtfs.zip",
                OffsetDateTime.parse("2026-11-29T12:00:00Z"), LocalDate.parse("2026-11-01"), LocalDate.parse("2026-12-21"));
            imports.insertRoutes(importId, List.of(
                new GtfsImportModels.RouteRow("R1", "line-1", "1", "Line 1"),
                new GtfsImportModels.RouteRow("R2", "line-2", "2", "Line 2")));
            imports.insertStops(importId, List.of(
                new GtfsImportModels.StopRow("SPA-1S", "Spadina Southbound", ""),
                new GtfsImportModels.StopRow("SG-1S", "St George Southbound", ""),
                new GtfsImportModels.StopRow("SG-2W", "St George Westbound", ""),
                new GtfsImportModels.StopRow("BAT-2W", "Bathurst Westbound", ""),
                new GtfsImportModels.StopRow("SG-STAIRS", "St George stairs", "")));
            imports.insertStationStops(importId, List.of(
                new GtfsImportModels.StationStopRow("spadina", "line-1", "SPA-1S"),
                new GtfsImportModels.StationStopRow("st-george", "line-1", "SG-1S"),
                new GtfsImportModels.StationStopRow("st-george", "line-2", "SG-2W"),
                new GtfsImportModels.StationStopRow("bathurst", "line-2", "BAT-2W")));
            imports.insertServices(importId, List.of(
                new GtfsImportModels.ServiceRow("WK", true, true, true, true, true, false, false,
                    LocalDate.parse("2026-11-01"), LocalDate.parse("2026-12-21")),
                new GtfsImportModels.ServiceRow("SU", false, false, false, false, false, false, true,
                    LocalDate.parse("2026-11-01"), LocalDate.parse("2026-12-21")),
                // A calendar row with no weekdays carries no typical service.
                new GtfsImportModels.ServiceRow("NONE", false, false, false, false, false, false, false,
                    LocalDate.parse("2026-11-01"), LocalDate.parse("2026-12-21"))));

            List<GtfsImportModels.TripRow> trips = new ArrayList<>();
            List<GtfsImportModels.StopTimeRow> stopTimes = new ArrayList<>();
            // Weekday Line 1 trips every 5 minutes from 08:00, 120 s Spadina -> St George.
            for (int index = 0; index < 4; index++) {
                String tripId = "L1-WK-" + index;
                int depart = 8 * 3600 + index * 300;
                trips.add(new GtfsImportModels.TripRow(tripId, "R1", "WK", "Union", 0));
                stopTimes.add(new GtfsImportModels.StopTimeRow(tripId, "SPA-1S", depart - 20, depart, 1));
                // A stop the trip's line has no station mapping for is skipped, not misplaced.
                stopTimes.add(new GtfsImportModels.StopTimeRow(tripId, "SG-2W", depart + 60, depart + 60, 2));
                stopTimes.add(new GtfsImportModels.StopTimeRow(tripId, "SG-1S", depart + 120, depart + 140, 3));
            }
            // Sunday Line 1 runs slower: 150 s.
            trips.add(new GtfsImportModels.TripRow("L1-SU", "R1", "SU", "Union", 0));
            stopTimes.add(new GtfsImportModels.StopTimeRow("L1-SU", "SPA-1S", 9 * 3600, 9 * 3600, 1));
            stopTimes.add(new GtfsImportModels.StopTimeRow("L1-SU", "SG-1S", 9 * 3600 + 150, 9 * 3600 + 150, 2));
            trips.add(new GtfsImportModels.TripRow("L1-NONE", "R1", "NONE", "Union", 0));
            stopTimes.add(new GtfsImportModels.StopTimeRow("L1-NONE", "SPA-1S", 9 * 3600, 9 * 3600, 1));
            stopTimes.add(new GtfsImportModels.StopTimeRow("L1-NONE", "SG-1S", 9 * 3600 + 999, 9 * 3600 + 999, 2));
            // Weekday Line 2 westbound, 90 s St George -> Bathurst.
            trips.add(new GtfsImportModels.TripRow("L2-WK", "R2", "WK", "Kipling", 1));
            stopTimes.add(new GtfsImportModels.StopTimeRow("L2-WK", "SG-2W", 8 * 3600, 8 * 3600 + 20, 1));
            stopTimes.add(new GtfsImportModels.StopTimeRow("L2-WK", "BAT-2W", 8 * 3600 + 110, 8 * 3600 + 110, 2));
            imports.insertTrips(importId, trips);
            imports.insertStopTimes(importId, stopTimes);
            imports.insertPathways(importId, List.of(
                new GtfsImportModels.PathwayRow("P1", "SG-1S", "SG-STAIRS", 2, true, 18, null),
                // No traversal time: the length is walked at the default pace.
                new GtfsImportModels.PathwayRow("P2", "SG-STAIRS", "SG-2W", 1, false, null, 13.0)));
            imports.markPathwaysAvailable(importId);
            imports.activateImport(importId);

            assertThat(jdbc.queryForObject(
                "select pathways_available from gtfs_schedule_imports where id = :id",
                Map.of("id", importId), Boolean.class)).isTrue();
            assertThat(jdbc.queryForObject(
                "select count(*) from gtfs_pathways where import_id = :id", Map.of("id", importId), Integer.class))
                .isEqualTo(2);

            TtcTimetable timetable = repository.loadActiveTimetable();
            CommuteTripWindow weekdayMorning = new CommuteTripWindow(WEEKDAYS, 8 * 60, 8 * 60 + 20);
            CommuteTripWindow sundayMorning = new CommuteTripWindow(SUNDAY, 9 * 60 - 5, 9 * 60 + 5);

            assertThat(timetable.isEmpty()).isFalse();
            assertThat(timetable.hasPathways()).isTrue();
            assertThat(timetable.hopSeconds("line-1", "spadina", "st-george", weekdayMorning))
                .hasValueSatisfying(hop -> {
                    assertThat(hop.seconds()).isEqualTo(120);
                    assertThat(hop.inWindow()).isTrue();
                    // Four trips on each of five weekdays.
                    assertThat(hop.samples()).isEqualTo(20);
                });
            assertThat(timetable.hopSeconds("line-1", "spadina", "st-george", sundayMorning))
                .hasValueSatisfying(hop -> assertThat(hop.seconds()).isEqualTo(150));
            // Directional: nothing runs St George -> Spadina in this feed.
            assertThat(timetable.hopSeconds("line-1", "st-george", "spadina", weekdayMorning)).isEmpty();
            assertThat(timetable.stretch("line-2", "st-george", "bathurst", weekdayMorning))
                .hasValueSatisfying(stretch -> assertThat(stretch.ride().seconds()).isEqualTo(90));
            // 18 s of stairs plus 13 m at the walking pace.
            int lengthWalk = (int) Math.ceil(13.0 / TtcTimetable.WALKING_METERS_PER_SECOND);
            assertThat(timetable.walkSeconds("line-1", "spadina", "st-george", "line-2", "bathurst"))
                .hasValue(18 + lengthWalk);

            // Estimated trains use one time per segment, from trips in both directions: 150 s one way, 170 s back.
            imports.insertTrips(importId, List.of(new GtfsImportModels.TripRow("L1-BACK", "R1", "SU", "Finch", 1)));
            imports.insertStopTimes(importId, List.of(
                new GtfsImportModels.StopTimeRow("L1-BACK", "SG-1S", 9 * 3600, 9 * 3600, 1),
                new GtfsImportModels.StopTimeRow("L1-BACK", "SPA-1S", 9 * 3600 + 170, 9 * 3600 + 170, 2)));
            assertThat(repository.findActiveScheduledSegmentWeights()).containsExactly(Map.entry(
                "line-1-spadina-st-george",
                new CommuteTravelTimeRepository.SegmentTravelTime(
                    "line-1-spadina-st-george", 160, 2, CommuteTravelTimeRepository.GTFS_SOURCE)));
        });
    }
}
