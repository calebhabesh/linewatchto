package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.commute.CommuteRouteRequest;
import com.calebhabesh.linewatch.commute.CommuteTransferRules;
import com.calebhabesh.linewatch.commute.CommuteTripWindow;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import org.junit.jupiter.api.Test;

class RegionalTimetableRoutingTest {
    private static final Clock MONDAY_NOON = Clock.fixed(Instant.parse("2026-11-30T17:00:00Z"), ZoneOffset.UTC);
    private static final CommuteTripWindow WEEKDAY_MORNING = new CommuteTripWindow(62, 6 * 60 + 30, 9 * 60 + 30);
    private static final List<String> LAKESHORE_WEST_INBOUND = List.of(
        "oakville", "clarkson", "port-credit", "long-branch", "mimico", "exhibition", "union");

    @Test
    void timesThePeakFromTheExpressTrainsThatRunThen() {
        List<RegionalTimetable.Trip> trips = new ArrayList<>();
        // Peak: express trains every 15 minutes, 34 minutes Oakville to Union.
        for (int departure = 6 * 3600; departure <= 10 * 3600; departure += 900) {
            trips.add(trip("lw-express-" + departure, "regional-lw", List.of("oakville", "port-credit", "union"),
                departure, departure + 900, departure + 2040));
        }
        // Midday: all-stop trains every 30 minutes, 44 minutes.
        for (int departure = 11 * 3600; departure <= 15 * 3600; departure += 1800) {
            trips.add(allStops("lw-local-" + departure, departure, 2640));
        }
        RegionalCommutePathService service = service(trips);

        var peak = service.path(new CommuteRouteRequest("oakville", "union", null, WEEKDAY_MORNING));
        var midday = service.path(new CommuteRouteRequest("oakville", "union", null, new CommuteTripWindow(62, 11 * 60, 14 * 60)));

        assertThat(peak.weightSource()).isEqualTo(RegionalCommutePathService.TIMETABLE_SOURCE);
        assertThat(peak.estimatedTravelSeconds()).isEqualTo(2040);
        assertThat(peak.timing().basis()).isEqualTo("timetable");
        assertThat(peak.timing().serviceIntervalSeconds()).isEqualTo(900);
        // The express skips stations but rides every segment between them.
        assertThat(peak.stationIds()).containsExactlyElementsOf(LAKESHORE_WEST_INBOUND);
        assertThat(peak.summary()).isEqualTo(
            "Scheduled regional route for your trip times: 7 stations on LW, about 34 min, trains about every 15 min");
        assertThat(midday.estimatedTravelSeconds()).isEqualTo(2640);
        assertThat(midday.timing().serviceIntervalSeconds()).isEqualTo(1800);
    }

    @Test
    void connectsAtUnionWithTheFirstTrainItsMinimumConnectionAllows() {
        List<RegionalTimetable.Trip> trips = new ArrayList<>();
        for (int departure = 7 * 3600; departure <= 9 * 3600; departure += 1800) {
            trips.add(allStops("lw-" + departure, departure, 2640));
            int unionArrival = departure + 2640;
            // A Lakeshore East train 4 minutes after arrival is too soon (300 s at Union); the next is 10.
            trips.add(trip("le-a-" + departure, "regional-le", List.of("union", "danforth", "scarborough"),
                unionArrival + 240, unionArrival + 840, unionArrival + 1140));
            trips.add(trip("le-b-" + departure, "regional-le", List.of("union", "danforth", "scarborough"),
                unionArrival + 600, unionArrival + 1200, unionArrival + 1500));
        }
        RegionalCommutePathService service = service(trips);

        var path = service.path(new CommuteRouteRequest("oakville", "scarborough", null, WEEKDAY_MORNING));

        assertThat(path.lineIds()).containsExactly("regional-lw", "regional-le");
        assertThat(path.transferStationIds()).containsExactly("union");
        assertThat(path.transfers()).singleElement().satisfies(transfer -> {
            assertThat(transfer.walkSeconds()).isEqualTo(300);
            assertThat(transfer.waitSeconds()).isEqualTo(300);
            assertThat(transfer.walkSource()).isEqualTo("metrolinx-gtfs-transfers");
        });
        assertThat(path.estimatedTravelSeconds()).isEqualTo(2640 + 600 + 900);
        assertThat(path.timing().rideSeconds()).isEqualTo(2640 + 900);
        assertThat(path.stationIds()).containsSubsequence("exhibition", "union", "danforth", "scarborough");
    }

    @Test
    void saysWhenNoTrainsRunOnTheLegsDays() {
        List<RegionalTimetable.Trip> trips = new ArrayList<>();
        for (int departure = 7 * 3600; departure <= 9 * 3600; departure += 2700) {
            trips.add(trip("rh-" + departure, "regional-rh", List.of("union", "oriole", "langstaff", "richmond-hill"),
                departure, departure + 1500, departure + 2100, departure + 2820));
        }
        RegionalCommutePathService service = service(trips);

        var saturday = service.path(new CommuteRouteRequest("union", "richmond-hill", null, new CommuteTripWindow(64, 600, 780)));
        var weekdayEvening = service.path(new CommuteRouteRequest("union", "richmond-hill", null, new CommuteTripWindow(62, 19 * 60, 21 * 60)));
        var weekdayAnyHour = service.path(new CommuteRouteRequest("union", "richmond-hill", null, new CommuteTripWindow(62, null, null)));

        assertThat(saturday.timing().basis()).isEqualTo("any-day");
        assertThat(saturday.estimatedTravelSeconds()).isEqualTo(2820);
        assertThat(weekdayEvening.timing().basis()).isEqualTo("all-day");
        // Whole-day trip times are the leg's own window, as on the TTC.
        assertThat(weekdayAnyHour.timing().basis()).isEqualTo("timetable");
        assertThat(saturday.summary()).startsWith("Scheduled regional route: ");
    }

    @Test
    void countsTheTrainsOfTheRideWithTheFewest() {
        LocalDate monday = LocalDate.of(2026, 11, 30);
        List<RegionalTimetable.Trip> trips = new ArrayList<>();
        for (int departure = 5 * 3600; departure <= 20 * 3600; departure += 1800) {
            trips.add(trip("le-" + departure, "regional-le", List.of("union", "danforth", "scarborough"),
                departure, departure + 600, departure + 900));
        }
        trips.add(allStops("lw-1", 7 * 3600, 2640));
        trips.add(allStops("lw-2", 8 * 3600, 2640));
        // Leaves Oakville but turns back before Union; and one the other way.
        trips.add(trip("lw-short", "regional-lw", List.of("oakville", "clarkson"), 9 * 3600, 9 * 3600 + 300));
        trips.add(trip("lw-out", "regional-lw", List.of("union", "oakville"), 9 * 3600, 9 * 3600 + 2000));
        RegionalCommutePathService service = service(trips);

        var toScarborough = service.path(new CommuteRouteRequest("oakville", "scarborough", null, WEEKDAY_MORNING));
        assertThat(service.fewTrains(toScarborough, monday)).contains(
            new com.calebhabesh.linewatch.commute.CommuteResponses.FewTrainsResponse(monday, 2, "oakville", "union"));
        assertThat(service.fewTrains(service.path("union", "scarborough"), monday)).isEmpty();
        // No train of its own (a change on the way), or no timetable: no count to give.
        assertThat(service.fewTrains(service.path("union", "clarkson"), monday)).isEmpty();
        assertThat(new RegionalCommutePathService().fewTrains(toScarborough, monday)).isEmpty();
    }

    @Test
    void keepsTheStaticModelWhenNoTimetableIsLoaded() {
        RegionalGtfsScheduleRepository repository = mock(RegionalGtfsScheduleRepository.class);
        when(repository.activeImportSignature()).thenReturn("go:1:100");
        when(repository.loadActiveSchedule()).thenReturn(new RegionalSchedule(
            "go:1:100", RegionalTimetable.of(List.of(), List.of(), List.of()), List.of(), List.of()));
        RegionalCommutePathService service = service(repository);

        var path = service.path(new CommuteRouteRequest("oakville", "union", null, WEEKDAY_MORNING));

        assertThat(path.weightSource()).isEqualTo(RegionalCommutePathService.TOPOLOGY_SOURCE);
        assertThat(path.timing()).isNull();
    }

    @Test
    void countsTheFirstTrainsWaitForARiderArrivingFromTheTtc() {
        List<RegionalTimetable.Trip> trips = new ArrayList<>();
        // Half-hourly trains: a rider dropped at Oakville at a random moment waits 15 minutes on average.
        for (int departure = 7 * 3600; departure <= 9 * 3600; departure += 1800) {
            trips.add(allStops("lw-" + departure, departure, 2640));
        }
        RegionalCommutePathService service = service(trips);
        CommuteTripWindow window = new CommuteTripWindow(62, 7 * 60, 9 * 60);

        var planned = service.path(new CommuteRouteRequest("oakville", "union", null, window));
        var arriving = service.path(new CommuteRouteRequest("oakville", "union", null, window, true));

        assertThat(planned.estimatedTravelSeconds()).isEqualTo(2640);
        assertThat(planned.timing().waitSeconds()).isZero();
        assertThat(arriving.estimatedTravelSeconds()).isEqualTo(2640 + 900);
        assertThat(arriving.timing().waitSeconds()).isEqualTo(900);
        assertThat(arriving.timing().rideSeconds()).isEqualTo(2640);
        assertThat(arriving.summary()).endsWith("trains about every 30 min, including about 15 min for the first train");
    }

    private static RegionalCommutePathService service(List<RegionalTimetable.Trip> trips) {
        RegionalGtfsScheduleRepository repository = mock(RegionalGtfsScheduleRepository.class);
        when(repository.activeImportSignature()).thenReturn("go:1:100");
        when(repository.loadActiveSchedule()).thenReturn(new RegionalSchedule("go:1:100", RegionalTimetable.of(
            trips,
            List.of(new RegionalTimetable.ServiceCalendar("1:weekday",
                EnumSet.range(DayOfWeek.MONDAY, DayOfWeek.FRIDAY),
                LocalDate.parse("2026-11-01"), LocalDate.parse("2026-12-31"))),
            List.of()), List.of(), List.of()));
        return service(repository);
    }

    private static RegionalCommutePathService service(RegionalGtfsScheduleRepository repository) {
        return new RegionalCommutePathService(
            new RegionalActiveSchedule(repository, MONDAY_NOON, Runnable::run), new CommuteTransferRules(), MONDAY_NOON);
    }

    private static RegionalTimetable.Trip allStops(String tripId, int departure, int rideSeconds) {
        int[] times = new int[LAKESHORE_WEST_INBOUND.size()];
        for (int stop = 0; stop < times.length; stop++) {
            times[stop] = departure + rideSeconds * stop / (times.length - 1);
        }
        return new RegionalTimetable.Trip(tripId, "regional-lw", "1:weekday", LAKESHORE_WEST_INBOUND, times);
    }

    private static RegionalTimetable.Trip trip(String tripId, String lineId, List<String> stations, int... times) {
        return new RegionalTimetable.Trip(tripId, lineId, "1:weekday", stations, times);
    }
}
