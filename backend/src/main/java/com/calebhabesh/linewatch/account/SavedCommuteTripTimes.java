package com.calebhabesh.linewatch.account;

import com.calebhabesh.linewatch.commute.CommuteResponses;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.function.Predicate;

/**
 * Whether upcoming planned work meets a commute leg's trip times: the leg's days and start-to-end
 * minutes (SavedCommuteNotificationSchedule). My Commutes and commute pushes share this rule.
 *
 * <ul>
 *   <li>A listed window that meets the trip times puts the work on the leg. The first such window
 *   is the occurrence pushes announce and remind about.</li>
 *   <li>A complete list with no such window is outside the trip times: shown muted, never pushed.</li>
 *   <li>A partial list with no such window is not pushed yet (a later listed window may meet the
 *   trip), but the dashboard does not call it outside.</li>
 *   <li>With no windows known, pushes fall back to whether the work starts inside the trip times
 *   (for a GO/UP date-only notice, whether its service days include a trip day).</li>
 * </ul>
 *
 * Only upcoming planned work is judged here. My Commutes judges what is in effect now against the
 * trip under way or the next one ({@link SavedCommuteTripReach}); pushes follow the open window.
 */
public final class SavedCommuteTripTimes {
    private SavedCommuteTripTimes() {}

    /** The earliest listed window that meets the leg's trip times. */
    public static Optional<CommuteResponses.ServiceWindow> firstMeetingWindow(
        SavedCommuteEntity commute,
        String legId,
        CommuteResponses.MatchedImpactResponse match
    ) {
        return firstMeetingWindow(SavedCommuteNotificationSchedule.Window.forLeg(commute, legId), match);
    }

    /**
     * The earliest listed window that meets these trip times (a leg's, or the extended window of
     * a cross-network commute's later part).
     */
    public static Optional<CommuteResponses.ServiceWindow> firstMeetingWindow(
        SavedCommuteNotificationSchedule.Window tripTimes,
        CommuteResponses.MatchedImpactResponse match
    ) {
        return listedWindows(match).stream()
            .filter(window -> meets(tripTimes, window))
            .min(Comparator.comparing(CommuteResponses.ServiceWindow::startsAt));
    }

    /** Upcoming work whose complete window list misses every trip occurrence on this leg. */
    public static boolean outside(
        SavedCommuteEntity commute,
        String legId,
        CommuteResponses.MatchedImpactResponse match
    ) {
        return outside(SavedCommuteNotificationSchedule.Window.forLeg(commute, legId), match);
    }

    public static boolean outside(
        SavedCommuteNotificationSchedule.Window tripTimes,
        CommuteResponses.MatchedImpactResponse match
    ) {
        CommuteResponses.ServiceWindows windows = upcomingWindows(match);
        return windows != null
            && windows.complete()
            && !windows.windows().isEmpty()
            && windows.windows().stream().allMatch(window -> window.startsAt() != null)
            && firstMeetingWindow(tripTimes, match).isEmpty();
    }

    /** Whether a push about this upcoming work may go out for this leg. */
    public static boolean pushRelevant(
        SavedCommuteEntity commute,
        String legId,
        CommuteResponses.MatchedImpactResponse match
    ) {
        return pushRelevant(SavedCommuteNotificationSchedule.Window.forLeg(commute, legId), match);
    }

    public static boolean pushRelevant(
        SavedCommuteNotificationSchedule.Window tripTimes,
        CommuteResponses.MatchedImpactResponse match
    ) {
        if (!listedWindows(match).isEmpty()) {
            return firstMeetingWindow(tripTimes, match).isPresent();
        }
        if (match.eventStartAt() == null) {
            return true;
        }
        // A GO/UP date-only window compares service days rather than its midnight start.
        if (match.notificationServiceEndAt() != null) {
            return SavedCommuteNotificationSchedule.overlapsServiceDates(
                tripTimes, match.eventStartAt(), match.notificationServiceEndAt());
        }
        return SavedCommuteNotificationSchedule.matches(tripTimes, match.eventStartAt().toInstant());
    }

    static boolean meets(SavedCommuteEntity commute, String legId, CommuteResponses.ServiceWindow window) {
        return meets(SavedCommuteNotificationSchedule.Window.forLeg(commute, legId), window);
    }

    static boolean meets(SavedCommuteNotificationSchedule.Window tripTimes, CommuteResponses.ServiceWindow window) {
        if (window.datesOnly()) {
            // A date-only window with no end has no stated last day; treat it as running on.
            return SavedCommuteNotificationSchedule.overlapsServiceDates(
                tripTimes, window.startsAt(),
                window.endsAt() == null ? window.startsAt().plusYears(2) : window.endsAt()
            );
        }
        return SavedCommuteNotificationSchedule.overlaps(
            tripTimes, window.startsAt(),
            window.endsAt() == null ? window.startsAt().plusYears(2) : window.endsAt()
        );
    }

    /**
     * Whether a match reaches one trip occurrence (My Commutes' next trip). What is in effect now
     * does when it reaches the leg's trip (SavedCommuteTripReach). Upcoming work does when a window
     * it lists meets the occurrence, or, listing none, when it starts before the trip ends (a GO/UP
     * date-only notice: when its service days include the trip's day). Ignored types and work
     * outside the trip times never do.
     */
    public static boolean meetsOccurrence(
        SavedCommuteNotificationSchedule.Occurrence trip,
        CommuteResponses.MatchedImpactResponse match
    ) {
        if (trip == null || match == null || match.ignoredByRule() || match.outsideTripTimes()) {
            return false;
        }
        if (!"planned".equals(match.status())) {
            return match.reachesTripNow();
        }
        List<CommuteResponses.ServiceWindow> windows = listedWindows(match);
        if (!windows.isEmpty()) {
            return windows.stream().anyMatch(window -> meetsOccurrence(trip, window));
        }
        if (match.eventStartAt() == null) {
            return true;
        }
        if (match.notificationServiceEndAt() != null) {
            return meetsOccurrence(trip,
                new CommuteResponses.ServiceWindow(match.eventStartAt(), match.notificationServiceEndAt(), true));
        }
        return match.eventStartAt().toInstant().isBefore(trip.endsAt());
    }

    static boolean meetsOccurrence(SavedCommuteNotificationSchedule.Occurrence trip, CommuteResponses.ServiceWindow window) {
        if (window.datesOnly()) {
            // Service days, as overlapsServiceDates counts them: a stated end time keeps its last day.
            LocalDate first = window.startsAt().atZoneSameInstant(SavedCommuteNotificationSchedule.TORONTO_ZONE).toLocalDate();
            return !trip.date().isBefore(first) && (window.endsAt() == null || !trip.date().isAfter(
                window.endsAt().minusNanos(1).atZoneSameInstant(SavedCommuteNotificationSchedule.TORONTO_ZONE).toLocalDate()));
        }
        Instant end = window.endsAt() == null ? Instant.MAX : window.endsAt().toInstant();
        return window.startsAt().toInstant().isBefore(trip.endsAt()) && trip.startsAt().isBefore(end);
    }

    /** How far ahead firstMeetingTrip looks for a trip the work reaches. */
    private static final int FIRST_TRIP_SCAN_DAYS = 400;

    /**
     * The first of the rider's trips, under way at {@code now} or later, that upcoming planned work
     * reaches (meetsOccurrence), so My Commutes can say when the work first meets the commute.
     * {@code legTimes} names the trip; {@code partTimes} judges it on that day (a cross-network
     * commute's later part runs on by the time it takes to reach it, as the next trip is judged).
     * Work in effect now is named only when it is over before the next trip and back for a later one
     * (SavedCommuteTripReach.LATER). Empty for filtered types, work outside the trip times, work with
     * no known start, and work that reaches no trip within the scan.
     */
    public static Optional<SavedCommuteNotificationSchedule.Occurrence> firstMeetingTrip(
        SavedCommuteNotificationSchedule.Window legTimes,
        SavedCommuteNotificationSchedule.Window partTimes,
        CommuteResponses.MatchedImpactResponse match,
        Instant now
    ) {
        if (match == null || now == null || legTimes == null || match.ignoredByRule() || match.outsideTripTimes()) {
            return Optional.empty();
        }
        if (SavedCommuteTripReach.LATER.equals(match.tripReach())) {
            return firstTripMeeting(legTimes, partTimes, windows(match), now);
        }
        if (!"planned".equals(match.status())) {
            return Optional.empty();
        }
        return earliestStart(match).flatMap(start ->
            firstTrip(legTimes, partTimes, start, now, trip -> meetsOccurrence(trip, match)));
    }

    /** The first of these trips, under way at {@code now} or later, that one of the windows meets. */
    static Optional<SavedCommuteNotificationSchedule.Occurrence> firstTripMeeting(
        SavedCommuteNotificationSchedule.Window legTimes,
        SavedCommuteNotificationSchedule.Window partTimes,
        List<CommuteResponses.ServiceWindow> windows,
        Instant now
    ) {
        return windows.stream()
            .map(CommuteResponses.ServiceWindow::startsAt)
            .min(Comparator.comparing(OffsetDateTime::toInstant))
            .flatMap(start -> firstTrip(legTimes, partTimes, start, now,
                trip -> windows.stream().anyMatch(window -> meetsOccurrence(trip, window))));
    }

    private static Optional<SavedCommuteNotificationSchedule.Occurrence> firstTrip(
        SavedCommuteNotificationSchedule.Window legTimes,
        SavedCommuteNotificationSchedule.Window partTimes,
        OffsetDateTime start,
        Instant now,
        Predicate<SavedCommuteNotificationSchedule.Occurrence> reached
    ) {
        if (legTimes.dayMask() == 0) {
            return Optional.empty();
        }
        LocalDate today = now.atZone(SavedCommuteNotificationSchedule.TORONTO_ZONE).toLocalDate();
        LocalDate startDay = start.atZoneSameInstant(SavedCommuteNotificationSchedule.TORONTO_ZONE).toLocalDate();
        // From the day before the work starts (or yesterday): an overnight trip from then can reach it.
        LocalDate date = (startDay.isAfter(today) ? startDay : today).minusDays(1);
        SavedCommuteNotificationSchedule.Window judgedTimes = partTimes == null ? legTimes : partTimes;
        for (int days = 0; days < FIRST_TRIP_SCAN_DAYS; days++, date = date.plusDays(1)) {
            Optional<SavedCommuteNotificationSchedule.Occurrence> trip =
                SavedCommuteNotificationSchedule.occurrenceOn(legTimes, date);
            if (trip.isEmpty() || !trip.get().endsAt().isAfter(now)) {
                continue;
            }
            SavedCommuteNotificationSchedule.Occurrence judged =
                SavedCommuteNotificationSchedule.occurrenceOn(judgedTimes, date).orElse(trip.get());
            if (reached.test(judged)) {
                return trip;
            }
        }
        return Optional.empty();
    }

    /** When upcoming work first runs: its earliest listed window, else its start. */
    private static Optional<OffsetDateTime> earliestStart(CommuteResponses.MatchedImpactResponse match) {
        List<CommuteResponses.ServiceWindow> windows = listedWindows(match);
        if (!windows.isEmpty()) {
            return windows.stream()
                .map(CommuteResponses.ServiceWindow::startsAt)
                .min(Comparator.comparing(OffsetDateTime::toInstant));
        }
        return Optional.ofNullable(match.eventStartAt());
    }

    /** The windows upcoming work lists; none for work in effect now, which pushes never judge by them. */
    private static List<CommuteResponses.ServiceWindow> listedWindows(CommuteResponses.MatchedImpactResponse match) {
        return upcomingWindows(match) == null ? List.of() : windows(match);
    }

    /** The windows a match lists, in effect now or upcoming. */
    static List<CommuteResponses.ServiceWindow> windows(CommuteResponses.MatchedImpactResponse match) {
        return match.serviceWindows() == null ? List.of() : match.serviceWindows().windows().stream()
            .filter(window -> window.startsAt() != null)
            .toList();
    }

    private static CommuteResponses.ServiceWindows upcomingWindows(CommuteResponses.MatchedImpactResponse match) {
        return match == null || !"planned".equals(match.status()) ? null : match.serviceWindows();
    }
}
