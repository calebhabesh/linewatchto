package com.calebhabesh.linewatch.regional;

import com.calebhabesh.linewatch.commute.CommuteTripWindow;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Earliest-arrival journeys over scheduled GO/UP trains: RAPTOR (Delling, Pajor and Werneck,
 * "Round-Based Public Transit Routing", 2012), where round k finds the best arrival at every
 * station using k trains. Changing trains at a station needs its minimum connection time.
 *
 * <p>For a commute leg it runs once for every train leaving the origin inside one day's trip
 * window, so each journey is a departure a rider could plan around. A journey with one more
 * transfer is preferred only when it arrives more than {@link #TRANSFER_RELUCTANCE_SECONDS}
 * earlier; that allowance is never part of a time shown.
 */
final class RegionalJourneyPlanner {
    static final int MAX_TRAINS = 4;
    static final int TRANSFER_RELUCTANCE_SECONDS = 300;
    private static final int DAY = 86_400;
    private static final int INF = Integer.MAX_VALUE;

    /** Minimum seconds to change from a train of one line to a train of another at a station. */
    interface ConnectionTimes {
        int seconds(String stationId, String fromLineId, String toLineId);
    }

    record Leg(String lineId, String tripId, String boardStationId, String alightStationId, int departure, int arrival) {}

    record Journey(List<Leg> legs) {
        int departure() {
            return legs.getFirst().departure();
        }

        int arrival() {
            return legs.getLast().arrival();
        }

        int duration() {
            return arrival() - departure();
        }

        /** Lines and stations ridden, without times: journeys with one signature share a route. */
        String signature() {
            StringBuilder builder = new StringBuilder();
            for (Leg leg : legs) {
                builder.append(leg.lineId()).append(':').append(leg.boardStationId()).append('>').append(leg.alightStationId()).append(';');
            }
            return builder.toString();
        }
    }

    private record TripTimes(String tripId, int[] times) {}

    private static final class Pattern {
        final String lineId;
        final int[] stations;
        final List<TripTimes> trips = new ArrayList<>();

        Pattern(String lineId, int[] stations) {
            this.lineId = lineId;
            this.stations = stations;
        }
    }

    /** Trips running on one date, in seconds from that date's midnight, grouped into patterns. */
    private static final class Day {
        final List<Pattern> patterns = new ArrayList<>();
        final Map<Integer, List<int[]>> patternsByStation = new HashMap<>();
    }

    private record Label(int pattern, int trip, int boardStop, int alightStop) {}

    private final RegionalTimetable timetable;
    private final ConnectionTimes connections;
    private final Map<String, Integer> stationIndex;
    private final List<String> stations;
    private final Map<String, Day> days = new ConcurrentHashMap<>();

    RegionalJourneyPlanner(RegionalTimetable timetable, ConnectionTimes connections) {
        this.timetable = timetable;
        this.connections = connections;
        this.stations = timetable.stationIds();
        Map<String, Integer> index = new HashMap<>();
        for (int position = 0; position < stations.size(); position++) index.put(stations.get(position), position);
        this.stationIndex = Map.copyOf(index);
    }

    /**
     * Journeys leaving {@code originStationId} inside one day's window (seconds from that date's
     * midnight), each the earliest arrival for its departure, with dominated ones removed (a later
     * departure arriving no later).
     */
    List<Journey> journeys(LocalDate date, CommuteTripWindow.Instance window, String originStationId, String destinationStationId) {
        Day day = day(date, window.endSecond() > DAY);
        Integer origin = stationIndex.get(originStationId);
        Integer destination = stationIndex.get(destinationStationId);
        if (origin == null || destination == null) return List.of();

        TreeSet<Integer> departures = new TreeSet<>();
        for (int[] stop : day.patternsByStation.getOrDefault(origin, List.of())) {
            Pattern pattern = day.patterns.get(stop[0]);
            for (TripTimes trip : pattern.trips) {
                int time = trip.times()[stop[1]];
                if (time >= window.startSecond() && time < window.endSecond()) departures.add(time);
            }
        }
        Map<String, Journey> unique = new LinkedHashMap<>();
        for (int departure : departures) {
            Journey journey = earliestArrival(day, origin, destination, departure);
            if (journey != null && journey.departure() >= window.startSecond() && journey.departure() < window.endSecond()) {
                unique.putIfAbsent(journey.departure() + "|" + journey.signature() + "|" + journey.arrival(), journey);
            }
        }
        List<Journey> candidates = new ArrayList<>(unique.values());
        candidates.sort(Comparator.comparingInt(Journey::departure).thenComparingInt(Journey::arrival));
        List<Journey> kept = new ArrayList<>();
        for (Journey journey : candidates) {
            boolean dominated = candidates.stream().anyMatch(other -> other != journey
                && other.departure() >= journey.departure()
                && other.arrival() <= journey.arrival()
                && (other.departure() > journey.departure() || other.arrival() < journey.arrival()
                    || other.legs().size() < journey.legs().size()));
            if (!dominated) kept.add(journey);
        }
        return List.copyOf(kept);
    }

    private Journey earliestArrival(Day day, int origin, int destination, int departure) {
        int stationCount = stations.size();
        int[][] arrival = new int[MAX_TRAINS + 1][stationCount];
        Label[][] labels = new Label[MAX_TRAINS + 1][stationCount];
        for (int[] row : arrival) Arrays.fill(row, INF);
        int[] best = new int[stationCount];
        Arrays.fill(best, INF);
        arrival[0][origin] = departure;
        best[origin] = departure;
        boolean[] marked = new boolean[stationCount];
        marked[origin] = true;

        for (int round = 1; round <= MAX_TRAINS; round++) {
            Map<Integer, Integer> queue = new HashMap<>();
            for (int station = 0; station < stationCount; station++) {
                if (!marked[station]) continue;
                for (int[] stop : day.patternsByStation.getOrDefault(station, List.of())) {
                    queue.merge(stop[0], stop[1], Math::min);
                }
            }
            boolean[] nextMarked = new boolean[stationCount];
            for (Map.Entry<Integer, Integer> entry : queue.entrySet()) {
                Pattern pattern = day.patterns.get(entry.getKey());
                int trip = -1;
                int boardStop = -1;
                for (int stop = entry.getValue(); stop < pattern.stations.length; stop++) {
                    int station = pattern.stations[stop];
                    if (trip >= 0) {
                        int time = pattern.trips.get(trip).times()[stop];
                        if (time < best[station] && time < best[destination]) {
                            arrival[round][station] = time;
                            best[station] = time;
                            labels[round][station] = new Label(entry.getKey(), trip, boardStop, stop);
                            nextMarked[station] = true;
                        }
                    }
                    int previous = arrival[round - 1][station];
                    if (previous == INF) continue;
                    int ready = previous;
                    if (round > 1) {
                        Label arrived = labels[round - 1][station];
                        String fromLine = arrived == null ? pattern.lineId : day.patterns.get(arrived.pattern()).lineId;
                        ready += connections.seconds(stations.get(station), fromLine, pattern.lineId);
                    }
                    int candidate = earliestTrip(pattern, stop, ready);
                    if (candidate >= 0 && (trip < 0
                        || pattern.trips.get(candidate).times()[stop] < pattern.trips.get(trip).times()[stop])) {
                        trip = candidate;
                        boardStop = stop;
                    }
                }
            }
            marked = nextMarked;
        }

        int chosenRound = -1;
        long chosenCost = Long.MAX_VALUE;
        for (int round = 1; round <= MAX_TRAINS; round++) {
            if (arrival[round][destination] == INF) continue;
            long cost = (long) arrival[round][destination] + (long) (round - 1) * TRANSFER_RELUCTANCE_SECONDS;
            if (cost < chosenCost) {
                chosenCost = cost;
                chosenRound = round;
            }
        }
        if (chosenRound < 0) return null;

        List<Leg> legs = new ArrayList<>();
        int station = destination;
        for (int round = chosenRound; round >= 1; round--) {
            Label label = labels[round][station];
            if (label == null) return null;
            Pattern pattern = day.patterns.get(label.pattern());
            TripTimes trip = pattern.trips.get(label.trip());
            legs.add(new Leg(
                pattern.lineId, trip.tripId(),
                stations.get(pattern.stations[label.boardStop()]), stations.get(pattern.stations[label.alightStop()]),
                trip.times()[label.boardStop()], trip.times()[label.alightStop()]));
            station = pattern.stations[label.boardStop()];
        }
        if (station != origin) return null;
        java.util.Collections.reverse(legs);
        return new Journey(List.copyOf(legs));
    }

    /** The first trip of the pattern leaving {@code stop} at or after {@code ready} (trips are sorted there). */
    private static int earliestTrip(Pattern pattern, int stop, int ready) {
        int low = 0;
        int high = pattern.trips.size() - 1;
        int found = -1;
        while (low <= high) {
            int middle = (low + high) >>> 1;
            if (pattern.trips.get(middle).times()[stop] >= ready) {
                found = middle;
                high = middle - 1;
            } else {
                low = middle + 1;
            }
        }
        return found;
    }

    /**
     * The trips of {@code date}, plus the previous service day's trips still running after
     * midnight, plus (for a window past midnight) the next day's: all in seconds from {@code date}'s
     * midnight. Trips of one line stopping at the same stations form a pattern; trips that would
     * overtake one another are split so each pattern's trips stay ordered at every stop.
     */
    private Day day(LocalDate date, boolean includeNextDay) {
        return days.computeIfAbsent(date + (includeNextDay ? "+" : ""), ignored -> {
            List<RegionalTimetable.Trip> sources = new ArrayList<>();
            List<Integer> offsets = new ArrayList<>();
            for (RegionalTimetable.Trip trip : timetable.tripsOn(date)) {
                sources.add(trip);
                offsets.add(0);
            }
            for (RegionalTimetable.Trip trip : timetable.tripsOn(date.minusDays(1))) {
                if (trip.times()[trip.times().length - 1] >= DAY) {
                    sources.add(trip);
                    offsets.add(-DAY);
                }
            }
            if (includeNextDay) {
                for (RegionalTimetable.Trip trip : timetable.tripsOn(date.plusDays(1))) {
                    sources.add(trip);
                    offsets.add(DAY);
                }
            }
            Day day = new Day();
            Map<String, List<Pattern>> byKey = new LinkedHashMap<>();
            for (int index = 0; index < sources.size(); index++) {
                RegionalTimetable.Trip trip = sources.get(index);
                int offset = offsets.get(index);
                int[] stationIndexes = new int[trip.stationIds().size()];
                for (int stop = 0; stop < stationIndexes.length; stop++) {
                    stationIndexes[stop] = stationIndex.get(trip.stationIds().get(stop));
                }
                int[] times = Arrays.stream(trip.times()).map(time -> time + offset).toArray();
                String key = trip.lineId() + "|" + Arrays.toString(stationIndexes);
                List<Pattern> patterns = byKey.computeIfAbsent(key, ignoredKey -> new ArrayList<>());
                TripTimes timed = new TripTimes(trip.tripId() + (offset == 0 ? "" : "@" + offset), times);
                Pattern target = null;
                for (Pattern pattern : patterns) {
                    if (fitsInOrder(pattern, timed)) {
                        target = pattern;
                        break;
                    }
                }
                if (target == null) {
                    target = new Pattern(trip.lineId(), stationIndexes);
                    patterns.add(target);
                }
                insertSorted(target, timed);
            }
            for (List<Pattern> patterns : byKey.values()) {
                for (Pattern pattern : patterns) {
                    int patternIndex = day.patterns.size();
                    day.patterns.add(pattern);
                    for (int stop = 0; stop < pattern.stations.length; stop++) {
                        day.patternsByStation.computeIfAbsent(pattern.stations[stop], ignoredStation -> new ArrayList<>())
                            .add(new int[] {patternIndex, stop});
                    }
                }
            }
            return day;
        });
    }

    /** Whether the trip can join the pattern without overtaking or being overtaken by another trip. */
    private static boolean fitsInOrder(Pattern pattern, TripTimes trip) {
        for (TripTimes other : pattern.trips) {
            boolean before = trip.times()[0] < other.times()[0];
            for (int stop = 1; stop < trip.times().length; stop++) {
                if ((trip.times()[stop] < other.times()[stop]) != before && trip.times()[stop] != other.times()[stop]) {
                    return false;
                }
            }
        }
        return true;
    }

    private static void insertSorted(Pattern pattern, TripTimes trip) {
        int index = 0;
        while (index < pattern.trips.size() && pattern.trips.get(index).times()[0] <= trip.times()[0]) index++;
        pattern.trips.add(index, trip);
    }
}
