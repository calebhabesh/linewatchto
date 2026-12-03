package com.calebhabesh.linewatch.account;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;

class SavedCommuteNotificationScheduleTest {
    @Test
    void usesStartInclusiveAndEndExclusiveTorontoLocalTime() {
        int weekdays = 62;

        assertThat(SavedCommuteNotificationSchedule.matches(
            weekdays, 7 * 60, 9 * 60, Instant.parse("2026-06-05T11:00:00Z")
        )).isTrue();
        assertThat(SavedCommuteNotificationSchedule.matches(
            weekdays, 7 * 60, 9 * 60, Instant.parse("2026-06-05T12:59:59Z")
        )).isTrue();
        assertThat(SavedCommuteNotificationSchedule.matches(
            weekdays, 7 * 60, 9 * 60, Instant.parse("2026-06-05T13:00:00Z")
        )).isFalse();
    }

    @Test
    void overnightWindowUsesTheDayOnWhichTheWindowStarts() {
        int mondayOnly = 2;

        assertThat(SavedCommuteNotificationSchedule.matches(
            mondayOnly, 22 * 60, 2 * 60, Instant.parse("2026-06-09T03:30:00Z")
        )).isTrue();
        assertThat(SavedCommuteNotificationSchedule.matches(
            mondayOnly, 22 * 60, 2 * 60, Instant.parse("2026-06-09T06:00:00Z")
        )).isFalse();
    }

    @Test
    void resolvesBothRepeatedFallBackHoursInToronto() {
        int sundayOnly = 1;

        assertThat(SavedCommuteNotificationSchedule.matches(
            sundayOnly, 60, 2 * 60, Instant.parse("2026-11-01T05:30:00Z")
        )).isTrue();
        assertThat(SavedCommuteNotificationSchedule.matches(
            sundayOnly, 60, 2 * 60, Instant.parse("2026-11-01T06:30:00Z")
        )).isTrue();
    }

    @Test
    void closureWindowOverlapsTripTimesOnlyWhenTheyShareAMoment() {
        int weekdays = 62;
        // Mon Nov 16, 11:00 PM to Tue 5:30 AM: over before a 6:30 to 9:30 trip starts.
        assertThat(SavedCommuteNotificationSchedule.overlaps(weekdays, 390, 570,
            Instant.parse("2026-11-17T04:00:00Z"), Instant.parse("2026-11-17T10:30:00Z"))).isFalse();
        // The same closure running to 7:00 AM meets Tuesday's trip.
        assertThat(SavedCommuteNotificationSchedule.overlaps(weekdays, 390, 570,
            Instant.parse("2026-11-17T04:00:00Z"), Instant.parse("2026-11-17T12:00:00Z"))).isTrue();
        // A 9:30 AM end is exclusive: a closure starting then misses the trip.
        assertThat(SavedCommuteNotificationSchedule.overlaps(weekdays, 390, 570,
            Instant.parse("2026-11-17T14:30:00Z"), Instant.parse("2026-11-17T16:00:00Z"))).isFalse();
    }

    @Test
    void weekendClosureMissesWeekdayTripsButMeetsAFridayNightTripRunningPastMidnight() {
        Instant saturdayStart = Instant.parse("2026-11-21T05:00:00Z");
        Instant mondayEarly = Instant.parse("2026-11-23T10:00:00Z");
        assertThat(SavedCommuteNotificationSchedule.overlaps(62, 390, 570, saturdayStart, mondayEarly)).isFalse();
        assertThat(SavedCommuteNotificationSchedule.overlaps(62, 900, 1140, saturdayStart, mondayEarly)).isFalse();
        int fridayOnly = 32;
        assertThat(SavedCommuteNotificationSchedule.overlaps(fridayOnly, 22 * 60, 2 * 60, saturdayStart, mondayEarly)).isTrue();
    }

    @Test
    void unsetTripTimesCoverTheWholeSelectedDay() {
        Instant start = Instant.parse("2026-11-21T15:00:00Z");
        Instant end = Instant.parse("2026-11-21T16:00:00Z");
        assertThat(SavedCommuteNotificationSchedule.overlaps(64, null, null, start, end)).isTrue();
        assertThat(SavedCommuteNotificationSchedule.overlaps(62, null, null, start, end)).isFalse();
    }

    @Test
    void tripTimesStayOnTheWallClockOnAClockChangeDay() {
        // Sun Nov 1 2026 falls back at 2 AM: a 7:00 to 8:00 AM trip is 12:00 to 13:00 UTC.
        assertThat(SavedCommuteNotificationSchedule.overlaps(1, 7 * 60, 8 * 60,
            Instant.parse("2026-11-01T12:15:00Z"), Instant.parse("2026-11-01T12:45:00Z"))).isTrue();
        assertThat(SavedCommuteNotificationSchedule.overlaps(1, 7 * 60, 8 * 60,
            Instant.parse("2026-11-01T11:00:00Z"), Instant.parse("2026-11-01T11:59:00Z"))).isFalse();
    }

    @Test
    void windowLongerThanTheScanMeetsAnySelectedDay() {
        assertThat(SavedCommuteNotificationSchedule.overlaps(2, 390, 570,
            Instant.parse("2026-01-01T00:00:00Z"), Instant.parse("2028-01-01T00:00:00Z"))).isTrue();
        assertThat(SavedCommuteNotificationSchedule.overlaps(0, 390, 570,
            Instant.parse("2026-01-01T00:00:00Z"), Instant.parse("2028-01-01T00:00:00Z"))).isFalse();
    }

    @Test
    void aLaterPartsTripTimesRunOnPastTheLegsWindow() {
        SavedCommuteNotificationSchedule.Window morning = new SavedCommuteNotificationSchedule.Window(62, 6 * 60 + 30, 9 * 60 + 30);

        assertThat(morning.extendedBy(3601)).isEqualTo(new SavedCommuteNotificationSchedule.Window(62, 6 * 60 + 30, 10 * 60 + 31));
        assertThat(morning.extendedBy(0)).isSameAs(morning);
        // Past midnight, and to a whole day.
        assertThat(new SavedCommuteNotificationSchedule.Window(32, 23 * 60, 23 * 60 + 30).extendedBy(3600))
            .isEqualTo(new SavedCommuteNotificationSchedule.Window(32, 23 * 60, 30));
        assertThat(new SavedCommuteNotificationSchedule.Window(62, 0, 23 * 60).extendedBy(7200))
            .isEqualTo(new SavedCommuteNotificationSchedule.Window(62, null, null));
        // No days stays no days (unlike a routing window).
        SavedCommuteNotificationSchedule.Window none = new SavedCommuteNotificationSchedule.Window(0, 6 * 60, 7 * 60);
        assertThat(SavedCommuteNotificationSchedule.matches(none.extendedBy(600), java.time.Instant.parse("2026-06-05T10:30:00Z"))).isFalse();
    }

    @Test
    void theNextTripIsTheOneUnderWayElseTheNextToStart() {
        var weekdayMornings = new SavedCommuteNotificationSchedule.Window(62, 390, 570);
        // Fri Jun 5, 7:00 AM in Toronto: Friday's trip is under way.
        assertThat(SavedCommuteNotificationSchedule.currentOrNext(weekdayMornings, Instant.parse("2026-06-05T11:00:00Z")))
            .hasValueSatisfying(trip -> {
                assertThat(trip.date()).isEqualTo(LocalDate.parse("2026-06-05"));
                assertThat(trip.startsAt()).isEqualTo(Instant.parse("2026-06-05T10:30:00Z"));
                assertThat(trip.endsAt()).isEqualTo(Instant.parse("2026-06-05T13:30:00Z"));
            });
        // Its 9:30 AM end is exclusive: then the weekend is skipped for Monday's.
        assertThat(SavedCommuteNotificationSchedule.currentOrNext(weekdayMornings, Instant.parse("2026-06-05T13:30:00Z")))
            .hasValueSatisfying(trip -> assertThat(trip.startsAt()).isEqualTo(Instant.parse("2026-06-08T10:30:00Z")));
        // An overnight trip that started Monday is still under way after midnight.
        var mondayNights = new SavedCommuteNotificationSchedule.Window(2, 22 * 60, 2 * 60);
        assertThat(SavedCommuteNotificationSchedule.currentOrNext(mondayNights, Instant.parse("2026-06-09T05:00:00Z")))
            .hasValueSatisfying(trip -> {
                assertThat(trip.date()).isEqualTo(LocalDate.parse("2026-06-08"));
                assertThat(trip.endsAt()).isEqualTo(Instant.parse("2026-06-09T06:00:00Z"));
            });
        // A whole-day window is the day; no days, no trip.
        assertThat(SavedCommuteNotificationSchedule.currentOrNext(new SavedCommuteNotificationSchedule.Window(127, null, null),
            Instant.parse("2026-06-05T14:30:00Z")))
            .hasValueSatisfying(trip -> assertThat(trip.startsAt()).isEqualTo(Instant.parse("2026-06-05T04:00:00Z")));
        assertThat(SavedCommuteNotificationSchedule.currentOrNext(new SavedCommuteNotificationSchedule.Window(0, 390, 570),
            Instant.parse("2026-06-05T14:30:00Z"))).isEmpty();
    }

    @Test
    void aTripStaysUnderWayForItsTravelTimeUntilTheNextOneStarts() {
        var weekdayMornings = new SavedCommuteNotificationSchedule.Window(62, 390, 570);
        // Thursday's 9:30 AM end, with a 30-minute trip: under way to 10:00, then Friday's.
        assertThat(SavedCommuteNotificationSchedule.currentOrNext(weekdayMornings, Instant.parse("2026-06-04T13:59:00Z"), 1800))
            .hasValueSatisfying(trip -> assertThat(trip.date()).isEqualTo(LocalDate.parse("2026-06-04")));
        assertThat(SavedCommuteNotificationSchedule.currentOrNext(weekdayMornings, Instant.parse("2026-06-04T14:00:00Z"), 1800))
            .hasValueSatisfying(trip -> assertThat(trip.date()).isEqualTo(LocalDate.parse("2026-06-05")));
        // Nearly round-the-clock trip times: a trip that has started outranks one being finished.
        var almostAllDay = new SavedCommuteNotificationSchedule.Window(127, 390, 380);
        assertThat(SavedCommuteNotificationSchedule.currentOrNext(almostAllDay, Instant.parse("2026-06-05T10:25:00Z"), 1800))
            .hasValueSatisfying(trip -> assertThat(trip.date()).isEqualTo(LocalDate.parse("2026-06-04")));
        assertThat(SavedCommuteNotificationSchedule.currentOrNext(almostAllDay, Instant.parse("2026-06-05T10:30:00Z"), 1800))
            .hasValueSatisfying(trip -> assertThat(trip.date()).isEqualTo(LocalDate.parse("2026-06-05")));
    }
}
