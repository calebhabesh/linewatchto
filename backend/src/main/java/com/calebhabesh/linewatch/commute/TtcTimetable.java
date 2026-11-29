package com.calebhabesh.linewatch.commute;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalDouble;
import java.util.OptionalInt;
import java.util.PriorityQueue;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

/**
 * The active TTC rapid-transit schedule as trips, read once per import, with the in-station
 * pathways of the same archive.
 *
 * <p>Every time it gives is taken from trips scheduled inside a commute leg's trip window when at
 * least {@link #MIN_WINDOW_SAMPLES} trips run then, else from the same days all day, else from any
 * day, and says which ({@link Timed#inWindow()}).
 */
public final class TtcTimetable {
    static final int MIN_WINDOW_SAMPLES = 3;
    static final double WALKING_METERS_PER_SECOND = 1.37;
    private static final int MIN_RUN_SECONDS = 30;
    private static final int MAX_RUN_SECONDS = 900;
    /**
     * Memoized hop, wait and stretch times kept at once: about 34 MB on the 2026 feed, where a trip
     * window takes roughly 600 entries per 100 routed station pairs (measured 2026-11-29).
     */
    static final int MAX_MEMO_ENTRIES = 200_000;

    public record StopTime(String stationId, String stopId, int arrivalSeconds, int departureSeconds) {}

    /** One trip; {@code serviceDays} uses the commute day bits (Sunday = 1 ... Saturday = 64). */
    public record Trip(String tripId, String lineId, int serviceDays, List<StopTime> stops) {}

    /** A pathways.txt link, with its traversal time in seconds. */
    public record PathwayLink(String fromStopId, String toStopId, int seconds, boolean bidirectional) {}

    /** A time and whether it came from trips inside the requested window. */
    public record Timed(int seconds, boolean inWindow, int samples) {}

    /** A ride from one station to another on one line, and the wait for a train that makes it. */
    public record Stretch(Timed ride, OptionalInt waitSeconds, Integer serviceIntervalSeconds) {}

    private record Sample(int serviceDays, int departure, int seconds) {}

    private final Map<String, List<Trip>> tripsByLine;
    private final Map<String, List<Sample>> hopSamples = new HashMap<>();
    private final Map<String, Set<String>> departureStops = new HashMap<>();
    private final Map<String, Set<String>> arrivalStops = new HashMap<>();
    private final Map<String, List<PathwayLink>> pathwaysByStop = new HashMap<>();
    private final boolean hasPathways;
    /**
     * Times memoized per trip window. Riders' windows only change with their alert schedules, so a
     * full memo drops whole windows, least recently used first, rather than refusing new ones.
     */
    private final Object memoLock = new Object();
    private final LinkedHashMap<String, Map<String, Object>> memoByWindow = new LinkedHashMap<>(64, 0.75f, true);
    private final int maxMemoEntries;
    private int memoEntries;
    /** Walks do not depend on the window; one per pair of platform sets, bounded by the network. */
    private final Map<String, OptionalInt> walkMemo = new ConcurrentHashMap<>();

    private TtcTimetable(Collection<Trip> trips, Collection<PathwayLink> pathways, int maxMemoEntries) {
        this.maxMemoEntries = maxMemoEntries;
        Map<String, List<Trip>> byLine = new HashMap<>();
        for (Trip trip : trips) {
            byLine.computeIfAbsent(trip.lineId(), ignored -> new ArrayList<>()).add(trip);
            List<StopTime> stops = trip.stops();
            for (int index = 0; index + 1 < stops.size(); index++) {
                StopTime current = stops.get(index);
                StopTime next = stops.get(index + 1);
                if (current.stationId().equals(next.stationId())) continue;
                departureStops.computeIfAbsent(key(trip.lineId(), current.stationId(), next.stationId()),
                    ignored -> new LinkedHashSet<>()).add(current.stopId());
                arrivalStops.computeIfAbsent(key(trip.lineId(), next.stationId(), current.stationId()),
                    ignored -> new LinkedHashSet<>()).add(next.stopId());
                int run = next.arrivalSeconds() - current.departureSeconds();
                if (run < MIN_RUN_SECONDS || run > MAX_RUN_SECONDS) continue;
                hopSamples.computeIfAbsent(key(trip.lineId(), current.stationId(), next.stationId()),
                    ignored -> new ArrayList<>()).add(new Sample(trip.serviceDays(), current.departureSeconds(), run));
            }
        }
        byLine.replaceAll((line, list) -> List.copyOf(list));
        this.tripsByLine = Map.copyOf(byLine);
        for (PathwayLink link : pathways) {
            pathwaysByStop.computeIfAbsent(link.fromStopId(), ignored -> new ArrayList<>()).add(link);
            if (link.bidirectional()) {
                pathwaysByStop.computeIfAbsent(link.toStopId(), ignored -> new ArrayList<>())
                    .add(new PathwayLink(link.toStopId(), link.fromStopId(), link.seconds(), true));
            }
        }
        this.hasPathways = !pathways.isEmpty();
    }

    public static TtcTimetable of(Collection<Trip> trips, Collection<PathwayLink> pathways) {
        return new TtcTimetable(trips, pathways, MAX_MEMO_ENTRIES);
    }

    static TtcTimetable of(Collection<Trip> trips, Collection<PathwayLink> pathways, int maxMemoEntries) {
        return new TtcTimetable(trips, pathways, maxMemoEntries);
    }

    public boolean isEmpty() {
        return tripsByLine.isEmpty();
    }

    public boolean hasPathways() {
        return hasPathways;
    }

    /** Median scheduled run time between two neighbouring stations, in this direction of travel. */
    public Optional<Timed> hopSeconds(String lineId, String fromStationId, String toStationId, CommuteTripWindow window) {
        return cached(window, "hop|" + key(lineId, fromStationId, toStationId),
            () -> timed(hopSamples.getOrDefault(key(lineId, fromStationId, toStationId), List.of()), window));
    }

    /** Expected wait for any train leaving a station toward its neighbour, inside the window. */
    public OptionalInt boardingWait(String lineId, String stationId, String towardStationId, CommuteTripWindow window) {
        return cached(window, "wait|" + key(lineId, stationId, towardStationId),
            () -> waitSeconds(hopSamples.getOrDefault(key(lineId, stationId, towardStationId), List.of()), window));
    }

    /**
     * The ride between two stations on one line, timed only from trips that serve both in this
     * order (a short-turning train that never reaches the alighting station does not count), and the
     * expected wait for one of those trips.
     */
    public Optional<Stretch> stretch(String lineId, String boardStationId, String alightStationId, CommuteTripWindow window) {
        return cached(window, "stretch|" + key(lineId, boardStationId, alightStationId), () -> {
            List<Sample> samples = new ArrayList<>();
            for (Trip trip : tripsByLine.getOrDefault(lineId, List.of())) {
                int board = -1;
                List<StopTime> stops = trip.stops();
                for (int index = 0; index < stops.size(); index++) {
                    String station = stops.get(index).stationId();
                    if (board < 0 && station.equals(boardStationId)) {
                        board = index;
                    } else if (board >= 0 && station.equals(alightStationId)) {
                        int ride = stops.get(index).arrivalSeconds() - stops.get(board).departureSeconds();
                        if (ride > 0) samples.add(new Sample(trip.serviceDays(), stops.get(board).departureSeconds(), ride));
                        break;
                    }
                }
            }
            Optional<Timed> ride = timed(samples, window);
            if (ride.isEmpty()) return Optional.<Stretch>empty();
            return Optional.of(new Stretch(ride.get(), waitSeconds(samples, window), serviceInterval(samples, window)));
        });
    }

    /**
     * Shortest pathways walk from the platform a train on {@code arrivingLineId} reaches
     * {@code stationId} at (coming from {@code fromStationId}) to the platform a train on
     * {@code departingLineId} leaves it from (toward {@code towardStationId}). Empty when the feed
     * does not connect the two platforms.
     */
    public OptionalInt walkSeconds(
        String arrivingLineId,
        String fromStationId,
        String stationId,
        String departingLineId,
        String towardStationId
    ) {
        Set<String> sources = arrivalStops.getOrDefault(key(arrivingLineId, stationId, fromStationId), Set.of());
        Set<String> targets = departureStops.getOrDefault(key(departingLineId, stationId, towardStationId), Set.of());
        if (sources.isEmpty() || targets.isEmpty()) return OptionalInt.empty();
        return walkMemo.computeIfAbsent(String.join(",", sources) + ">" + String.join(",", targets),
            ignored -> shortestWalk(sources, targets));
    }

    private OptionalInt shortestWalk(Set<String> sources, Set<String> targets) {
        for (String source : sources) {
            if (targets.contains(source)) return OptionalInt.of(0);
        }
        if (!hasPathways) return OptionalInt.empty();
        Map<String, Integer> best = new HashMap<>();
        PriorityQueue<Map.Entry<String, Integer>> queue = new PriorityQueue<>(Map.Entry.comparingByValue());
        for (String source : sources) {
            best.put(source, 0);
            queue.add(Map.entry(source, 0));
        }
        while (!queue.isEmpty()) {
            Map.Entry<String, Integer> current = queue.remove();
            if (current.getValue() > best.getOrDefault(current.getKey(), Integer.MAX_VALUE)) continue;
            if (targets.contains(current.getKey())) return OptionalInt.of(current.getValue());
            for (PathwayLink link : pathwaysByStop.getOrDefault(current.getKey(), List.of())) {
                int next = current.getValue() + link.seconds();
                if (next < best.getOrDefault(link.toStopId(), Integer.MAX_VALUE)) {
                    best.put(link.toStopId(), next);
                    queue.add(Map.entry(link.toStopId(), next));
                }
            }
        }
        return OptionalInt.empty();
    }

    private Optional<Timed> timed(List<Sample> samples, CommuteTripWindow window) {
        if (samples.isEmpty()) return Optional.empty();
        for (CommuteTripWindow candidate : fallbacks(window)) {
            int[] values = new int[samples.size() * 3];
            int count = 0;
            for (Sample sample : samples) {
                for (CommuteTripWindow.Instance instance : candidate.instances()) {
                    for (int relative : relativeTimes(sample, instance.dayBit())) {
                        if (relative >= instance.startSecond() && relative < instance.endSecond()) {
                            if (count == values.length) values = java.util.Arrays.copyOf(values, count * 2);
                            values[count++] = sample.seconds();
                        }
                    }
                }
            }
            if (count >= (candidate == window ? MIN_WINDOW_SAMPLES : 1)) {
                return Optional.of(new Timed(TimetableMath.median(values, count).orElseThrow(), candidate == window, count));
            }
        }
        return Optional.empty();
    }

    private OptionalInt waitSeconds(List<Sample> samples, CommuteTripWindow window) {
        for (CommuteTripWindow candidate : fallbacks(window)) {
            double total = 0;
            int days = 0;
            for (CommuteTripWindow.Instance instance : candidate.instances()) {
                int[] departures = departuresFor(samples, instance);
                OptionalDouble wait = TimetableMath.expectedWait(
                    departures, departures.length, instance.startSecond(), instance.endSecond());
                if (wait.isPresent()) {
                    total += wait.getAsDouble();
                    days++;
                }
            }
            if (days > 0) return OptionalInt.of((int) Math.round(total / days));
        }
        return OptionalInt.empty();
    }

    /** Median gap between consecutive usable departures inside the window. */
    private Integer serviceInterval(List<Sample> samples, CommuteTripWindow window) {
        List<Integer> gaps = new ArrayList<>();
        for (CommuteTripWindow.Instance instance : window.instances()) {
            int[] departures = departuresFor(samples, instance);
            java.util.Arrays.sort(departures);
            for (int index = 1; index < departures.length; index++) {
                if (departures[index - 1] >= instance.startSecond() && departures[index] < instance.endSecond()) {
                    gaps.add(departures[index] - departures[index - 1]);
                }
            }
        }
        OptionalInt median = TimetableMath.median(gaps);
        return median.isPresent() ? median.getAsInt() : null;
    }

    private int[] departuresFor(List<Sample> samples, CommuteTripWindow.Instance instance) {
        int[] departures = new int[samples.size() * 3];
        int count = 0;
        for (Sample sample : samples) {
            for (int relative : relativeTimes(sample, instance.dayBit())) {
                // Keep departures a little past the window so the last arrivals have a next train.
                if (relative >= instance.startSecond() - 3 * 3600 && relative < instance.endSecond() + 3 * 3600) {
                    departures[count++] = relative;
                }
            }
        }
        return java.util.Arrays.copyOf(departures, count);
    }

    /** The window, then the same days all day, then every day all day. */
    private static List<CommuteTripWindow> fallbacks(CommuteTripWindow window) {
        List<CommuteTripWindow> candidates = new ArrayList<>();
        candidates.add(window);
        CommuteTripWindow sameDays = new CommuteTripWindow(window.dayMask(), null, null);
        if (!sameDays.equals(window)) candidates.add(sameDays);
        if (!CommuteTripWindow.ANY_TIME.equals(sameDays)) candidates.add(CommuteTripWindow.ANY_TIME);
        return candidates;
    }

    /**
     * A departure's time measured from midnight of {@code dayBit}: GTFS service-day seconds may pass
     * 24:00, so a trip of the previous service day at 25:10 is 01:10 that day, and one of the next
     * service day counts after a window that wraps past midnight.
     */
    private static int[] relativeTimes(Sample sample, int dayBit) {
        int[] times = new int[3];
        int count = 0;
        if ((sample.serviceDays() & dayBit) != 0) times[count++] = sample.departure();
        if ((sample.serviceDays() & CommuteTripWindow.previousDay(dayBit)) != 0) {
            times[count++] = sample.departure() - CommuteTripWindow.DAY_SECONDS;
        }
        if ((sample.serviceDays() & CommuteTripWindow.nextDay(dayBit)) != 0) {
            times[count++] = sample.departure() + CommuteTripWindow.DAY_SECONDS;
        }
        return java.util.Arrays.copyOf(times, count);
    }

    @SuppressWarnings("unchecked")
    private <T> T cached(CommuteTripWindow window, String key, Supplier<T> supplier) {
        String windowKey = window.key();
        synchronized (memoLock) {
            Map<String, Object> entries = memoByWindow.get(windowKey);
            Object value = entries == null ? null : entries.get(key);
            if (value != null) return (T) value;
        }
        // Computed outside the lock; two routes racing on one key keep the first value stored.
        T value = supplier.get();
        synchronized (memoLock) {
            Map<String, Object> entries = memoByWindow.computeIfAbsent(windowKey, ignored -> new HashMap<>());
            Object existing = entries.putIfAbsent(key, value);
            if (existing != null) return (T) existing;
            memoEntries++;
            dropLeastRecentlyUsedWindows(windowKey);
        }
        return value;
    }

    /** Drops whole windows, least recently used first, until the memo fits; never the window in use. */
    private void dropLeastRecentlyUsedWindows(String windowInUse) {
        Iterator<Map.Entry<String, Map<String, Object>>> eldest = memoByWindow.entrySet().iterator();
        while (memoEntries > maxMemoEntries && eldest.hasNext()) {
            Map.Entry<String, Map<String, Object>> window = eldest.next();
            if (window.getKey().equals(windowInUse)) continue;
            memoEntries -= window.getValue().size();
            eldest.remove();
        }
    }

    /** Memoized trip windows, least recently used first. */
    List<String> memoizedWindows() {
        synchronized (memoLock) {
            return List.copyOf(memoByWindow.keySet());
        }
    }

    int memoizedEntries() {
        synchronized (memoLock) {
            return memoEntries;
        }
    }

    private static String key(String lineId, String stationId, String otherStationId) {
        return lineId + "|" + stationId + "|" + otherStationId;
    }
}
