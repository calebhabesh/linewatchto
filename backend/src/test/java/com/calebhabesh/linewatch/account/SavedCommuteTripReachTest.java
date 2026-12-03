package com.calebhabesh.linewatch.account;

import static org.assertj.core.api.Assertions.assertThat;

import com.calebhabesh.linewatch.commute.CommuteResponses;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Wednesday, Nov. 18, 2026: weekday trips 6:30 to 9:30 AM out and 3:00 to 7:00 PM back, 37 minutes long. */
class SavedCommuteTripReachTest {
    private static final SavedCommuteNotificationSchedule.Window OUT = new SavedCommuteNotificationSchedule.Window(62, 390, 570);
    private static final SavedCommuteNotificationSchedule.Window BACK = new SavedCommuteNotificationSchedule.Window(62, 900, 1140);
    private static final int TRAVEL = 37 * 60;

    @Test
    void anIncidentReachesTheTripUnderWayAndNotTomorrowsTrip() {
        CommuteResponses.MatchedImpactResponse suspension = incident("suspension", "16:40");
        assertThat(reach(suspension, BACK, "16:52")).isEqualTo("trip");
        CommuteResponses.MatchedImpactResponse tomorrow = judge(suspension, OUT, false, "16:52");
        assertThat(tomorrow.tripReach()).isEqualTo("now");
        // Nobody knows when it ends, so tomorrow's trip is not called clear of it either.
        assertThat(tomorrow.outsideTripTimes()).isFalse();
        assertThat(tomorrow.reachesTripNow()).isFalse();
    }

    @Test
    void aTripStaysUnderWayForARiderWhoSetOffAtTheEndOfItsTimes() {
        CommuteResponses.MatchedImpactResponse suspension = incident("suspension", "19:04");
        assertThat(reach(suspension, BACK, "19:12")).isEqualTo("trip");
        assertThat(reach(suspension, BACK, "19:36")).isEqualTo("trip");
        assertThat(reach(suspension, BACK, "19:37")).isEqualTo("now");
    }

    @Test
    void anIncidentMayReachATripThatStartsBeforeSuchAlertsUsuallyClear() {
        CommuteResponses.MatchedImpactResponse delay = incident("delay", "12:20");
        assertThat(reach(delay, BACK, "12:59")).isEqualTo("now");
        assertThat(reach(delay, BACK, "13:00")).isEqualTo("soon");
        // GO/UP notices stay up longer: four hours rather than two.
        assertThat(judge(delay, BACK, true, "12:30").tripReach()).isEqualTo("soon");
        assertThat(judge(incident("delay", "10:50"), BACK, true, "10:59").tripReach()).isEqualTo("now");
    }

    @Test
    void anIncidentThatHasOutlastedMostMayReachTheNextTripWheneverItIs() {
        CommuteResponses.MatchedImpactResponse suspension = incident("suspension", "09:10");
        assertThat(reach(suspension, BACK, "11:09")).isEqualTo("now");
        assertThat(reach(suspension, BACK, "11:10")).isEqualTo("lasting");
        assertThat(reach(suspension, OUT, "11:10")).isEqualTo("lasting");
        assertThat(judge(incident("delay", "06:00"), OUT, true, "09:59").tripReach()).isNotEqualTo("lasting");
        assertThat(judge(incident("delay", "06:00"), OUT, true, "10:08").tripReach()).isEqualTo("lasting");
        // A station closure's card carries no start of its own; its alert does.
        CommuteResponses.MatchedImpactResponse atStation = incident("suspension", null)
            .withLiveTiming(new CommuteResponses.LiveTiming(at("09:10"), null));
        assertThat(reach(atStation, BACK, "11:10")).isEqualTo("lasting");
        assertThat(reach(incident("suspension", null), BACK, "11:10")).isEqualTo("now");
    }

    @Test
    void reducedSpeedZonesAlwaysCount() {
        assertThat(reach(incident("reduced-speed-zone", "06:00"), OUT, "22:00")).isEqualTo("trip");
    }

    @Test
    void aNightlyClosureInEffectIsOutsideTheMorningTripItEndsBefore() {
        CommuteResponses.MatchedImpactResponse nightly = closure(true,
            window("2026-11-18T23:00", "2026-11-19T03:30"), window("2026-11-19T23:00", "2026-11-20T03:30"));
        CommuteResponses.MatchedImpactResponse judged = judge(nightly, OUT, false, "23:20");
        assertThat(judged.tripReach()).isEqualTo("now");
        assertThat(judged.outsideTripTimes()).isTrue();
        // A list that may go on is not known to miss every trip.
        assertThat(judge(closure(false, window("2026-11-18T23:00", "2026-11-19T03:30")), OUT, false, "23:20").outsideTripTimes()).isFalse();
    }

    @Test
    void aClosureInEffectCountsForTheTripItsWindowRunsInto() {
        assertThat(reach(closure(true, window("2026-11-18T23:00", "2026-11-19T07:00")), OUT, "23:20")).isEqualTo("trip");
        // No stated end runs on.
        assertThat(reach(closure(true, new CommuteResponses.ServiceWindow(at("06:00"), null, false)), OUT, "23:20")).isEqualTo("trip");
    }

    @Test
    void aClosureOverBeforeTheNextTripButBackForALaterOneIsUpcomingWorkForThatTrip() {
        CommuteResponses.MatchedImpactResponse series = judge(closure(true,
            window("2026-11-18T23:00", "2026-11-19T05:30"), window("2026-11-19T23:00", "2026-11-20T08:00")), OUT, false, "23:20");
        assertThat(series.tripReach()).isEqualTo("later");
        assertThat(SavedCommuteTripTimes.firstMeetingTrip(OUT, OUT, series, at("23:20").toInstant()))
            .hasValueSatisfying(trip -> assertThat(trip.startsAt()).isEqualTo(Instant.parse("2026-11-20T11:30:00Z")));
        // Its window this afternoon met today's trip, which is over: that is no later trip.
        assertThat(reach(closure(true, window("2026-11-18T18:00", "2026-11-19T03:30")), BACK, "20:00")).isEqualTo("now");
    }

    @Test
    void aClosureRunningPastItsListedWindowIsJudgedAsAnIncident() {
        CommuteResponses.MatchedImpactResponse late = closure(true, window("2026-11-18T22:00", "2026-11-19T03:30"));
        assertThat(reach(late, BACK, "14:00")).isEqualTo("soon");
        assertThat(reach(late, BACK, "15:30")).isEqualTo("trip");
    }

    @Test
    void oneLateTrainThatIsInBeforeTheTripStartsIsOutsideIt() {
        CommuteResponses.MatchedImpactResponse train = incident("delay", "12:10")
            .withLiveTiming(new CommuteResponses.LiveTiming(null, at("14:50")));
        CommuteResponses.MatchedImpactResponse judged = judge(train, BACK, true, "12:30");
        assertThat(judged.tripReach()).isEqualTo("now");
        assertThat(judged.outsideTripTimes()).isTrue();
        // Still running when the trip starts, it may reach it.
        assertThat(judge(train.withLiveTiming(new CommuteResponses.LiveTiming(null, at("15:40"))), BACK, true, "12:30").tripReach())
            .isEqualTo("soon");
    }

    @Test
    void wholeDayTripTimesCountWhatIsInEffectOnTheirDays() {
        SavedCommuteNotificationSchedule.Window weekdays = new SavedCommuteNotificationSchedule.Window(62, null, null);
        assertThat(reach(incident("suspension", "22:00"), weekdays, "22:10")).isEqualTo("trip");
        SavedCommuteNotificationSchedule.Window noDays = new SavedCommuteNotificationSchedule.Window(0, 390, 570);
        assertThat(reach(incident("suspension", "22:00"), noDays, "22:10")).isEqualTo("trip");
    }

    @Test
    void upcomingWorkKeepsItsTripTimesRuleAndHasNoReach() {
        CommuteResponses.MatchedImpactResponse upcoming = new CommuteResponses.MatchedImpactResponse(
            "p", "planned-closure", "planned", "planned", "Planned Closure", "line-1", "1", null, null, null, "TTC",
            List.of(), List.of(), null, null, null, "upcoming", null, false)
            .withServiceWindows(new CommuteResponses.ServiceWindows(List.of(window("2026-11-18T23:00", "2026-11-19T03:30")), true));
        CommuteResponses.MatchedImpactResponse judged = judge(upcoming, OUT, false, "16:00");
        assertThat(judged.tripReach()).isNull();
        assertThat(judged.outsideTripTimes()).isTrue();
    }

    private static String reach(
        CommuteResponses.MatchedImpactResponse match, SavedCommuteNotificationSchedule.Window tripTimes, String time
    ) {
        return judge(match, tripTimes, false, time).tripReach();
    }

    private static CommuteResponses.MatchedImpactResponse judge(
        CommuteResponses.MatchedImpactResponse match, SavedCommuteNotificationSchedule.Window tripTimes, boolean regional, String time
    ) {
        return SavedCommuteTripReach.judge(match, tripTimes, TRAVEL, regional, at(time).toInstant());
    }

    private static OffsetDateTime at(String time) {
        return OffsetDateTime.parse("2026-11-18T" + time + ":00-05:00");
    }

    private static CommuteResponses.ServiceWindow window(String start, String end) {
        return new CommuteResponses.ServiceWindow(
            OffsetDateTime.parse(start + ":00-05:00"), OffsetDateTime.parse(end + ":00-05:00"), false);
    }

    private static CommuteResponses.MatchedImpactResponse incident(String kind, String startedAt) {
        return new CommuteResponses.MatchedImpactResponse(
            "i", kind, "current", "minor", "Incident", "line-1", "1", null, null, null, "TTC", List.of(), List.of(),
            startedAt == null ? null : at(startedAt), null, null, "active-now", null, false);
    }

    private static CommuteResponses.MatchedImpactResponse closure(boolean complete, CommuteResponses.ServiceWindow... windows) {
        return new CommuteResponses.MatchedImpactResponse(
            "c", "planned-closure", "current", "major", "Planned Closure", "line-1", "1", null, null, null, "TTC",
            List.of(), List.of(), null, null, null, "active-now", null, false)
            .withServiceWindows(new CommuteResponses.ServiceWindows(List.of(windows), complete));
    }
}
