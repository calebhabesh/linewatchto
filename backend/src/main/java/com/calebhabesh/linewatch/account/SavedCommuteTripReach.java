package com.calebhabesh.linewatch.account;

import com.calebhabesh.linewatch.commute.CommuteResponses;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;

/**
 * How something in effect now stands against a commute leg's trips. A card's "now" and its "next
 * trip" can be hours or days apart, so only what is known to meet the trip counts for it:
 *
 * <ul>
 *   <li>{@link #TRIP}: reaches the trip under way, or lasts until the next one. An incident does while
 *   a trip is under way (for one typical trip after the trip times end, for a rider who set off at the
 *   end of them); planned work does when a window it lists meets the trip; a Reduced Speed Zone always
 *   does, since they last for weeks.</li>
 *   <li>{@link #SOON}: an incident, and the next trip starts within the time such alerts usually take
 *   to clear, so it may still be on.</li>
 *   <li>{@link #LASTING}: an incident that has already run longer than that, so how long it lasts says
 *   nothing reassuring about the next trip, whenever that is.</li>
 *   <li>{@link #LATER}: planned work that is over before the next trip but lists a window meeting a
 *   later one. It counts as upcoming work (SavedCommuteTripTimes.firstMeetingTrip names the trip).</li>
 *   <li>{@link #NOW}: none of these. Marked outside the trip times only when that is known (planned
 *   work whose complete list meets no trip, or one late train that is in before the trip starts);
 *   otherwise nothing is claimed about the next trip.</li>
 * </ul>
 *
 * <p>Pushes do not use this: they follow the leg's open window.</p>
 */
public final class SavedCommuteTripReach {
    public static final String TRIP = "trip";
    public static final String SOON = "soon";
    public static final String LASTING = "lasting";
    public static final String LATER = "later";
    public static final String NOW = "now";

    /**
     * How long an unplanned alert usually stays up, from this app's own history (Nov. 2 to Dec. 1,
     * 2026). TTC: 1 of 85 suspensions and 1 of 88 delays lasted over two hours. GO/UP: notices stay
     * up after service recovers, so 1 in 3 of 46 delays passed two hours and 1 in 4 passed four,
     * and those still up at four hours mostly stayed for a day or more.
     */
    static final Duration TTC_USUALLY_CLEARS_WITHIN = Duration.ofHours(2);
    static final Duration REGIONAL_USUALLY_CLEARS_WITHIN = Duration.ofHours(4);

    private SavedCommuteTripReach() {}

    /**
     * The match with its reach (in effect now) and whether it is known to miss the trips.
     * {@code tripTimes} and {@code travelSeconds} are those of the part of the leg it lies on.
     */
    static CommuteResponses.MatchedImpactResponse judge(
        CommuteResponses.MatchedImpactResponse match,
        SavedCommuteNotificationSchedule.Window tripTimes,
        int travelSeconds,
        boolean regional,
        Instant now
    ) {
        if (!"current".equals(match.status())) {
            return match.withOutsideTripTimes(SavedCommuteTripTimes.outside(tripTimes, match));
        }
        if ("reduced-speed-zone".equals(match.kind())) {
            return match.withTripReach(TRIP);
        }
        SavedCommuteNotificationSchedule.Occurrence trip =
            SavedCommuteNotificationSchedule.currentOrNext(tripTimes, now, travelSeconds).orElse(null);
        if (trip == null) {
            // No days are set, so there is no trip to judge it against.
            return match.withTripReach(TRIP);
        }

        List<CommuteResponses.ServiceWindow> windows = SavedCommuteTripTimes.windows(match);
        if (windows.stream().anyMatch(window -> SavedCommuteTripTimes.meetsOccurrence(trip, window))) {
            return match.withTripReach(TRIP);
        }
        boolean meetsLaterTrip = SavedCommuteTripTimes.firstTripMeeting(tripTimes, tripTimes, windows, now).isPresent();
        if (windows.stream().anyMatch(window -> underWay(window, now))) {
            return meetsLaterTrip
                ? match.withTripReach(LATER)
                : match.withTripReach(NOW).withOutsideTripTimes(match.serviceWindows().complete());
        }

        // An incident, or planned work running past (or without) the windows it lists: no known end.
        if (!trip.startsAt().isAfter(now)) {
            return match.withTripReach(TRIP);
        }
        OffsetDateTime endsBy = match.liveTiming() == null ? null : match.liveTiming().endsBy();
        if (endsBy != null && !endsBy.toInstant().isAfter(trip.startsAt())) {
            return match.withTripReach(NOW).withOutsideTripTimes(true);
        }
        Duration usuallyClearsWithin = regional ? REGIONAL_USUALLY_CLEARS_WITHIN : TTC_USUALLY_CLEARS_WITHIN;
        if (!trip.startsAt().isAfter(now.plus(usuallyClearsWithin))) {
            return match.withTripReach(SOON);
        }
        OffsetDateTime since = match.liveTiming() != null && match.liveTiming().since() != null
            ? match.liveTiming().since() : match.startedAt();
        if (endsBy == null && since != null && !since.toInstant().plus(usuallyClearsWithin).isAfter(now)) {
            return match.withTripReach(LASTING);
        }
        return match.withTripReach(meetsLaterTrip ? LATER : NOW);
    }

    private static boolean underWay(CommuteResponses.ServiceWindow window, Instant now) {
        return !window.startsAt().toInstant().isAfter(now)
            && (window.endsAt() == null || window.endsAt().toInstant().isAfter(now));
    }
}
