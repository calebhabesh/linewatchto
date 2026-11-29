package com.calebhabesh.linewatch.commute;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class TtcTimetableTest {
    private static final int FRIDAY = 32;
    private static final int SATURDAY = 64;

    @Test
    void aLateWindowCountsTrainsPastMidnightOfTheServiceDay() {
        // Friday's service runs to 25:30 (1:30 a.m. Saturday) every 10 minutes.
        List<TtcTimetable.Trip> trips = CommutePathServiceTest.trips("line-1", FRIDAY, 22 * 3600, 25 * 3600 + 1800, 600, "a", 120, "b");
        TtcTimetable timetable = TtcTimetable.of(trips, List.of());

        TtcTimetable.Stretch fridayNight = timetable.stretch("line-1", "a", "b",
            new CommuteTripWindow(FRIDAY, 23 * 60, 60)).orElseThrow();
        TtcTimetable.Stretch earlySaturday = timetable.stretch("line-1", "a", "b",
            new CommuteTripWindow(SATURDAY, 30, 90)).orElseThrow();

        assertThat(fridayNight.ride().inWindow()).isTrue();
        assertThat(fridayNight.ride().samples()).isEqualTo(12);
        assertThat(fridayNight.waitSeconds().orElseThrow()).isEqualTo(300);
        // 00:30-01:30 Saturday is Friday's service at 24:30-25:30.
        assertThat(earlySaturday.ride().inWindow()).isTrue();
        assertThat(earlySaturday.ride().samples()).isEqualTo(6);
    }

    @Test
    void walksTheShortestPathwayBetweenTheArrivalAndDeparturePlatforms() {
        List<TtcTimetable.Trip> trips = new ArrayList<>();
        trips.addAll(CommutePathServiceTest.trips("line-1", 127, 6 * 3600, 7 * 3600, 300, "a", 100, "x"));
        trips.addAll(CommutePathServiceTest.trips("line-2", 127, 6 * 3600, 7 * 3600, 300, "x", 100, "b"));
        TtcTimetable timetable = TtcTimetable.of(trips, List.of(
            new TtcTimetable.PathwayLink("line-1:x", "stairs", 15, true),
            new TtcTimetable.PathwayLink("stairs", "line-2:x", 10, true),
            new TtcTimetable.PathwayLink("line-1:x", "elevator", 5, false),
            new TtcTimetable.PathwayLink("elevator", "line-2:x", 60, false)
        ));

        assertThat(timetable.walkSeconds("line-1", "a", "x", "line-2", "b")).hasValue(25);
        // The reverse direction would need a platform the feed never serves that way.
        assertThat(timetable.walkSeconds("line-2", "b", "x", "line-1", "a")).isEmpty();
    }

    @Test
    void noPathwaysMeansNoFeedWalkUnlessBothLinesShareAPlatform() {
        List<TtcTimetable.Trip> trips = new ArrayList<>();
        trips.addAll(CommutePathServiceTest.trips("line-1", 127, 6 * 3600, 7 * 3600, 300, "a", 100, "x"));
        trips.addAll(CommutePathServiceTest.trips("line-2", 127, 6 * 3600, 7 * 3600, 300, "x", 100, "b"));
        TtcTimetable timetable = TtcTimetable.of(trips, List.of());

        assertThat(timetable.hasPathways()).isFalse();
        assertThat(timetable.walkSeconds("line-1", "a", "x", "line-2", "b")).isEmpty();
    }

    @Test
    void aFullMemoDropsTheLeastRecentlyUsedTripWindowRatherThanRefusingNewOnes() {
        List<TtcTimetable.Trip> trips = CommutePathServiceTest.trips("line-1", 127, 5 * 3600, 25 * 3600, 300, "a", 120, "b");
        TtcTimetable timetable = TtcTimetable.of(trips, List.of(), 2);
        CommuteTripWindow morning = new CommuteTripWindow(127, 7 * 60, 9 * 60);
        CommuteTripWindow midday = new CommuteTripWindow(127, 11 * 60, 13 * 60);
        CommuteTripWindow evening = new CommuteTripWindow(127, 17 * 60, 19 * 60);

        TtcTimetable.Stretch morningRide = timetable.stretch("line-1", "a", "b", morning).orElseThrow();
        TtcTimetable.Stretch middayRide = timetable.stretch("line-1", "a", "b", midday).orElseThrow();
        // Routing the morning window again leaves midday least recently used.
        assertThat(timetable.stretch("line-1", "a", "b", morning)).contains(morningRide);
        timetable.stretch("line-1", "a", "b", evening);

        assertThat(timetable.memoizedWindows()).containsExactly(morning.key(), evening.key());
        assertThat(timetable.memoizedEntries()).isEqualTo(2);
        // A dropped window is timed again, to the same result.
        assertThat(timetable.stretch("line-1", "a", "b", midday)).contains(middayRide);
        assertThat(timetable.memoizedWindows()).containsExactly(evening.key(), midday.key());
    }

    @Test
    void theWindowBeingRoutedIsNeverDroppedAndWalksStayOutsideTheWindowMemo() {
        List<TtcTimetable.Trip> trips = new ArrayList<>();
        trips.addAll(CommutePathServiceTest.trips("line-1", 127, 6 * 3600, 7 * 3600, 300, "a", 100, "x"));
        trips.addAll(CommutePathServiceTest.trips("line-2", 127, 6 * 3600, 7 * 3600, 300, "x", 100, "b"));
        TtcTimetable timetable = TtcTimetable.of(trips, List.of(
            new TtcTimetable.PathwayLink("line-1:x", "line-2:x", 20, true)
        ), 1);
        CommuteTripWindow window = new CommuteTripWindow(127, 6 * 60, 7 * 60);

        timetable.hopSeconds("line-1", "a", "x", window);
        timetable.boardingWait("line-2", "x", "b", window);
        assertThat(timetable.walkSeconds("line-1", "a", "x", "line-2", "b")).hasValue(20);

        // One window's own entries may pass the cap while it is the window being routed.
        assertThat(timetable.memoizedWindows()).containsExactly(window.key());
        assertThat(timetable.memoizedEntries()).isEqualTo(2);
    }
}
