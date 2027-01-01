package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.commute.CommuteResponses;
import com.calebhabesh.linewatch.regional.RegionalGtfsScheduleRepository.StationService;
import com.calebhabesh.linewatch.status.StatusResponses;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * GO as published over the 2026 holidays: a service per date (calendar_dates.txt only), with Milton off
 * from Fri, Dec 25 to Mon, Dec 28. UP has a weekly calendar.
 */
class RegionalServiceDaysTest {
    private static final LocalDate SUNDAY = LocalDate.of(2026, 12, 27);
    private static final LocalDate MONDAY = LocalDate.of(2026, 12, 28);
    private static final LocalDate TUESDAY = LocalDate.of(2026, 12, 29);
    private static final int H = 3600;

    private final RegionalGtfsScheduleRepository repository = mock(RegionalGtfsScheduleRepository.class);
    private final List<StationService> trains = new ArrayList<>();
    private final List<RegionalTimetable.ServiceException> exceptions = new ArrayList<>();

    @BeforeEach
    void setUp() {
        for (String station : List.of("milton", "cooksville", "union")) {
            train("regional-mi", station, "1:weekday", true, 6 * H, 9 * H);
            train("regional-mi", station, "1:weekday", false, 15 * H + 2400, 20 * H);
        }
        for (String service : List.of("1:weekday", "1:holiday")) {
            for (String station : List.of("union", "exhibition", "oakville")) {
                train("regional-lw", station, service, true, 5 * H, 23 * H);
                train("regional-lw", station, service, false, 7 * H, 25 * H);
            }
        }
        train("regional-lw", "hamilton", "1:weekday", true, 6 * H, 8 * H);
        train("regional-up", "union", "2:daily", false, 5 * H, 25 * H);
        train("regional-up", "bloor", "2:daily", true, 5 * H, 25 * H);
        when(repository.activeImportSignature()).thenReturn("go:1,up:2");
        when(repository.loadActiveSchedule()).thenAnswer(call -> new RegionalSchedule(
            repository.activeImportSignature(),
            RegionalTimetable.of(List.of(), List.of(new RegionalTimetable.ServiceCalendar(
                "2:daily", EnumSet.allOf(DayOfWeek.class), LocalDate.of(2026, 12, 22), LocalDate.of(2027, 6, 20))), exceptions),
            List.of(), List.copyOf(trains)));
        exceptions.addAll(List.of(
            runs("1:weekday", LocalDate.of(2026, 12, 24)), runs("1:holiday", LocalDate.of(2026, 12, 25)),
            runs("1:holiday", LocalDate.of(2026, 12, 26)), runs("1:holiday", SUNDAY), runs("1:holiday", MONDAY),
            runs("1:weekday", TUESDAY)));
    }

    @Test
    void aLineWithNoTrainsTodayNamesItsNextDayAcrossAHolidayMonday() {
        StatusResponses.LineScheduleDto milton = at("2026-12-27T15:00:00Z").today().get("regional-mi");

        assertThat(milton.runsToday()).isFalse();
        assertThat(milton.serviceDate()).isEqualTo(SUNDAY);
        assertThat(milton.nextServiceDate()).isEqualTo(TUESDAY);
        assertThat(milton.rushHourOnly()).isFalse();
        assertThat(at("2026-12-28T15:00:00Z").today().get("regional-mi").runsToday()).isFalse();
    }

    @Test
    void trainsAfterMidnightBelongToTheDayBefore() {
        // 1:30 AM Tuesday in Toronto is still Monday's service; 3 AM starts Tuesday's.
        assertThat(at("2026-12-29T06:30:00Z").today().get("regional-mi").runsToday()).isFalse();
        assertThat(at("2026-12-29T08:00:00Z").today().get("regional-mi").runsToday()).isTrue();
    }

    @Test
    void onlyTrainsIntoUnionInTheMorningAndOutInTheAfternoonAreRushHourOnly() {
        var schedules = at("2026-12-29T17:00:00Z").today();

        assertThat(schedules.get("regional-mi").rushHourOnly()).isTrue();
        assertThat(schedules.get("regional-lw").rushHourOnly()).isFalse();
    }

    @Test
    void aGapInTheMiddleOfATwoWayDayIsNotRushHourOnly() {
        // Stouffville on a holiday Friday: no midday trains, but both ways in the evening.
        train("regional-st", "union", "1:weekday", true, 7 * H, 21 * H);
        train("regional-st", "union", "1:weekday", false, 16 * H, 22 * H);

        assertThat(at("2026-12-29T17:00:00Z").today().get("regional-st").rushHourOnly()).isFalse();
    }

    @Test
    void earlyHolidayTrainsHomeEndRushHourOnly() {
        train("regional-mi", "union", "1:weekday", false, 13 * H, 13 * H);
        trains.set(trains.size() - 1, new StationService("regional-mi", "union", "1:weekday", false, 13 * H, 13 * H, true, 1));

        assertThat(at("2026-12-29T17:00:00Z").today().get("regional-mi").rushHourOnly()).isFalse();
    }

    @Test
    void stationsFarQuieterThanTheirLineAreCountedInItsOrder() {
        trains.removeIf(row -> row.lineId().equals("regional-lw"));
        for (String station : List.of("union", "oakville")) {
            train("regional-lw", station, "1:weekday", true, 5 * H, 23 * H, 46);
            train("regional-lw", station, "1:weekday", false, 7 * H, 25 * H, 46);
        }
        train("regional-lw", "west-harbour", "1:weekday", true, 5 * H, 21 * H, 18);
        train("regional-lw", "west-harbour", "1:weekday", false, 8 * H, 25 * H, 19);
        train("regional-lw", "niagara-falls", "1:weekday", true, 6 * H, 6 * H, 1);
        train("regional-lw", "niagara-falls", "1:weekday", false, 19 * H, 19 * H, 1);
        train("regional-lw", "confederation", "1:weekday", true, 5 * H, 19 * H, 5);
        train("regional-lw", "confederation", "1:weekday", false, 13 * H, 20 * H, 4);
        train("regional-lw", "hamilton", "1:weekday", true, 5 * H, 7 * H, 4);
        train("regional-lw", "hamilton", "1:weekday", false, 17 * H, 19 * H, 4);

        assertThat(at("2026-12-29T17:00:00Z").today().get("regional-lw").stationsWithFewerTrains()).containsExactly(

            fewer("hamilton", 4, 4, true, "2026-12-29T07:00", "2026-12-29T19:00"),
            fewer("confederation", 5, 4, false, "2026-12-29T19:00", "2026-12-29T20:00"),
            fewer("niagara-falls", 1, 1, false, "2026-12-29T06:00", "2026-12-29T19:00"));
    }

    @Test
    void lateTrainsHomeAreFewerTrainsButNotRushHourOnly() {
        // Old Elm on a weekday: nothing at midday, but trains from Union as late as 11 PM.
        train("regional-st", "union", "1:weekday", true, 6 * H, 21 * H, 17);
        train("regional-st", "union", "1:weekday", false, 9 * H, 22 * H, 17);
        train("regional-st", "old-elm", "1:weekday", true, 5 * H, 9 * H, 7);
        train("regional-st", "old-elm", "1:weekday", false, 16 * H, 23 * H, 7);

        assertThat(at("2026-12-29T17:00:00Z").today().get("regional-st").stationsWithFewerTrains())
            .containsExactly(fewer("old-elm", 7, 7, false, "2026-12-29T09:00", "2026-12-29T23:00"));
    }

    @Test
    void aLineQuietFromEndToEndHasNoQuieterStations() {
        var schedules = at("2026-12-29T17:00:00Z").today();
        assertThat(schedules.get("regional-mi").stationsWithFewerTrains()).isEmpty();

        // Barrie on a weekend: four trains a way to Aurora, two past it. Rutherford's three are not far fewer.
        train("regional-br", "aurora", "1:holiday", true, 8 * H, 20 * H, 4);
        train("regional-br", "rutherford", "1:holiday", true, 8 * H, 20 * H, 3);
        train("regional-br", "bradford", "1:holiday", true, 8 * H, 20 * H, 2);
        assertThat(at("2026-12-27T15:00:00Z").today().get("regional-br").stationsWithFewerTrains())
            .containsExactly(fewer("bradford", 2, 0, false, "2026-12-27T20:00", null));
    }

    @Test
    void aStationItsLineSkipsTodayIsNamedAndOneNeverListedIsNot() {
        StatusResponses.LineScheduleDto lakeshore = at("2026-12-27T15:00:00Z").today().get("regional-lw");

        assertThat(lakeshore.runsToday()).isTrue();
        // The other catalog stations have no trains in this timetable at all, which is not a day off.
        assertThat(lakeshore.stationsWithoutTrains())
            .containsExactly(new StatusResponses.StationWithoutTrainsDto("hamilton", TUESDAY, false));
        assertThat(at("2026-12-29T17:00:00Z").today().get("regional-lw").stationsWithoutTrains()).isEmpty();
    }

    @Test
    void aWeekendOffIsTheUsualPatternOnlyWhenTheComingWeekendsAreOffToo() {
        // Two days of timetable left say nothing of the weekends ahead.
        assertThat(at("2026-12-27T15:00:00Z").today().get("regional-mi").noWeekendService()).isFalse();

        List<RegionalTimetable.ServiceException> dates = new ArrayList<>(List.of(
            runs("1:holiday", SUNDAY), runs("1:holiday", MONDAY), runs("1:weekday", TUESDAY)));
        for (LocalDate day : List.of(LocalDate.of(2027, 1, 2), LocalDate.of(2027, 1, 3),
            LocalDate.of(2027, 1, 9), LocalDate.of(2027, 1, 10))) dates.add(runs("1:holiday", day));
        exceptions.clear();
        exceptions.addAll(dates);
        var sunday = at("2026-12-27T15:00:00Z").today();
        assertThat(sunday.get("regional-mi").noWeekendService()).isTrue();
        assertThat(sunday.get("regional-lw").noWeekendService()).isFalse();
        assertThat(sunday.get("regional-lw").stationsWithoutTrains())
            .containsExactly(new StatusResponses.StationWithoutTrainsDto("hamilton", TUESDAY, true));
        // Off on a holiday Monday, which is no weekend.
        assertThat(at("2026-12-28T15:00:00Z").today().get("regional-mi").runsToday()).isFalse();
        assertThat(at("2026-12-28T15:00:00Z").today().get("regional-mi").noWeekendService()).isFalse();

        // Trains the weekend after next: this weekend is a closure, not the pattern.
        exceptions.add(runs("1:weekday", LocalDate.of(2027, 1, 9)));
        assertThat(at("2026-12-27T15:00:00Z").today().get("regional-mi").noWeekendService()).isFalse();
    }

    @Test
    void aTimetableThatRanOutSaysNothingOfItsLines() {
        // GO's import ends Dec 29 here; UP's runs on, and only UP is still known.
        assertThat(at("2027-01-05T15:00:00Z").today()).containsOnlyKeys("regional-up");
    }

    @Test
    void noTimetableOrAFailedReadSaysNothing() {
        when(repository.activeImportSignature()).thenReturn("");
        assertThat(at("2026-12-27T15:00:00Z").today()).isEmpty();
        when(repository.activeImportSignature()).thenThrow(new IllegalStateException("down"));
        assertThat(at("2026-12-27T15:00:00Z").today()).isEmpty();
        assertThat(at("2026-12-27T15:00:00Z").withoutTrains(path("regional-mi", "milton", "union"), SUNDAY)).isEmpty();
    }

    @Test
    void aNewTimetableThatCannotBeReadSaysNothingRatherThanTheOldOne() {
        RegionalServiceDays days = at("2026-12-27T15:00:00Z");
        assertThat(days.today()).isNotEmpty();
        when(repository.activeImportSignature()).thenReturn("go:3,up:2");
        when(repository.loadActiveSchedule()).thenThrow(new IllegalStateException("down"));
        assertThat(days.today()).isEmpty();
    }

    @Test
    void theTimetableIsReadOncePerImport() {
        RegionalServiceDays days = at("2026-12-27T15:00:00Z");
        days.today();
        days.today();
        verify(repository, times(1)).loadActiveSchedule();
        when(repository.activeImportSignature()).thenReturn("go:3,up:2");
        days.today();
        verify(repository, times(2)).loadActiveSchedule();
    }

    @Test
    void aRouteIsJudgedOnTheTripsOwnDay() {
        RegionalServiceDays days = at("2026-12-27T15:00:00Z");

        assertThat(days.withoutTrains(path("regional-mi", "milton", "union"), MONDAY))
            .contains(new CommuteResponses.NoTrainsResponse(MONDAY, TUESDAY));
        assertThat(days.withoutTrains(path("regional-mi", "milton", "union"), TUESDAY)).isEmpty();
        assertThat(days.withoutTrains(path("regional-lw", "oakville", "union"), MONDAY)).isEmpty();
        // The line runs, but not to this station.
        assertThat(days.withoutTrains(path("regional-lw", "hamilton", "union"), MONDAY))
            .contains(new CommuteResponses.NoTrainsResponse(MONDAY, TUESDAY));
        // Past the timetable's end nothing is known.
        assertThat(days.withoutTrains(path("regional-mi", "milton", "union"), LocalDate.of(2027, 1, 5))).isEmpty();
    }

    @Test
    void anotherLineServingBothEndsKeepsTheRouteRunning() {
        train("regional-ki", "union", "1:weekday", true, 6 * H, 9 * H);
        train("regional-ki", "bloor", "1:weekday", true, 6 * H, 9 * H);

        assertThat(at("2026-12-27T15:00:00Z").withoutTrains(path("regional-ki", "union", "bloor"), SUNDAY)).isEmpty();
    }

    private RegionalServiceDays at(String instant) {
        Clock clock = Clock.fixed(Instant.parse(instant), ZoneOffset.UTC);
        return new RegionalServiceDays(new RegionalActiveSchedule(repository, clock, Runnable::run), clock);
    }

    private void train(String line, String station, String service, boolean toUnion, int first, int last) {
        train(line, station, service, toUnion, first, last, 1);
    }

    private void train(String line, String station, String service, boolean toUnion, int first, int last, int count) {
        trains.add(new StationService(line, station, service, toUnion, first, last, false, count));
    }

    private static StatusResponses.StationWithFewerTrainsDto fewer(String station, int toUnion, int from, boolean rush, String lastTo, String lastFrom) {
        return new StatusResponses.StationWithFewerTrainsDto(station, toUnion, from, rush,
            lastTo == null ? null : java.time.OffsetDateTime.parse(lastTo + ":00-05:00"),
            lastFrom == null ? null : java.time.OffsetDateTime.parse(lastFrom + ":00-05:00"));
    }

    private static RegionalTimetable.ServiceException runs(String service, LocalDate date) {
        return new RegionalTimetable.ServiceException(service, date, 1);
    }

    private static CommuteResponses.PathResponse path(String line, String from, String to) {
        return new CommuteResponses.PathResponse("available", List.of(from, "between", to), List.of("s1", "s2"),
            List.of(
                new CommuteResponses.PathSegmentHopResponse("s1", line, from, "between", "Eastbound"),
                new CommuteResponses.PathSegmentHopResponse("s2", line, "between", to, "Eastbound")),
            List.of(line), List.of(), 1800, "test", "");
    }
}
