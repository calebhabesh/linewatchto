package com.calebhabesh.linewatch.regional;

import com.calebhabesh.linewatch.regional.RegionalGtfsScheduleRepository.StationPairTime;
import com.calebhabesh.linewatch.regional.RegionalGtfsScheduleRepository.StationService;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * Builds a {@link RegionalSchedule} from departures read trip by trip, in stop order. Ids and stop lists
 * repeat across tens of thousands of trips, so each is kept once.
 */
final class RegionalScheduleBuilder {
    private static final int MIN_RIDE_SECONDS = 30;
    private static final int MAX_RIDE_SECONDS = 14_400;

    private record StopKey(String lineId, String stationId, String serviceKey, boolean towardUnion) {}
    private record PairKey(String lineId, String fromStationId, String toStationId) {}
    private record Pattern(String lineId, List<String> stationIds) {}

    private static final class StopTrains {
        int first = Integer.MAX_VALUE;
        int last = Integer.MIN_VALUE;
        boolean midday;
        int trains;
        String lastTripKey;
    }

    private final Map<String, String> ids = new HashMap<>();
    private final Map<List<String>, List<String>> stopLists = new HashMap<>();
    private final List<RegionalTimetable.Trip> trips = new ArrayList<>();
    private final Map<StopKey, StopTrains> stops = new HashMap<>();
    private long importId;
    private String tripId;
    private String tripKey;
    private String lineId;
    private String serviceKey;
    private final List<String> stations = new ArrayList<>();
    private final List<Integer> times = new ArrayList<>();

    /** The next departure. One with no stop sequence counts for its station but cannot be placed in its trip. */
    void departure(
        long importId, String tripId, String lineId, String serviceId, String stationId, String direction,
        int seconds, boolean ordered
    ) {
        if (tripKey == null || importId != this.importId || !tripId.equals(this.tripId)) {
            finishTrip();
            this.importId = importId;
            this.tripId = tripId;
            tripKey = importId + ":" + tripId;
            this.lineId = id(lineId);
            serviceKey = id(importId + ":" + serviceId);
        }
        String station = id(stationId);
        StopTrains stop = stops.computeIfAbsent(
            new StopKey(this.lineId, station, serviceKey, direction.contains("Union Station")), ignored -> new StopTrains());
        stop.first = Math.min(stop.first, seconds);
        stop.last = Math.max(stop.last, seconds);
        stop.midday |= seconds >= RegionalServiceDays.MIDDAY_FROM_SECONDS && seconds <= RegionalServiceDays.MIDDAY_TO_SECONDS;
        if (!tripKey.equals(stop.lastTripKey)) {
            stop.trains++;
            stop.lastTripKey = tripKey;
        }
        if (!ordered) return;
        // A stop listed twice in a row (arrival and departure rows) keeps its later time.
        if (!stations.isEmpty() && stations.getLast().equals(station)) {
            times.set(times.size() - 1, seconds);
        } else {
            stations.add(station);
            times.add(seconds);
        }
    }

    RegionalSchedule build(
        String signature, List<RegionalTimetable.ServiceCalendar> calendars, List<RegionalTimetable.ServiceException> exceptions
    ) {
        finishTrip();
        List<StationService> services = new ArrayList<>(stops.size());
        stops.forEach((key, stop) -> services.add(new StationService(
            key.lineId(), key.stationId(), key.serviceKey(), key.towardUnion(), stop.first, stop.last, stop.midday, stop.trains)));
        return new RegionalSchedule(
            signature, RegionalTimetable.of(trips, calendars, exceptions), stationPairTimes(), List.copyOf(services));
    }

    private void finishTrip() {
        if (stations.size() > 1) {
            List<String> stopList = List.copyOf(stations);
            List<String> known = stopLists.putIfAbsent(stopList, stopList);
            trips.add(new RegionalTimetable.Trip(tripKey, lineId, serviceKey, known == null ? stopList : known,
                times.stream().mapToInt(Integer::intValue).toArray()));
        }
        stations.clear();
        times.clear();
    }

    /** The lower median ride of every ordered pair of stations, over the trips of each line that stop at both. */
    private List<StationPairTime> stationPairTimes() {
        Map<Pattern, List<int[]>> patterns = new HashMap<>();
        for (RegionalTimetable.Trip trip : trips) {
            patterns.computeIfAbsent(new Pattern(trip.lineId(), trip.stationIds()), ignored -> new ArrayList<>()).add(trip.times());
        }
        // How many trips take each number of seconds, by pair.
        Map<PairKey, TreeMap<Integer, Integer>> rides = new HashMap<>();
        patterns.forEach((pattern, patternTimes) -> {
            List<String> stationIds = pattern.stationIds();
            for (int from = 0; from < stationIds.size(); from++) {
                for (int to = from + 1; to < stationIds.size(); to++) {
                    if (stationIds.get(from).equals(stationIds.get(to))) continue;
                    TreeMap<Integer, Integer> counts = rides.computeIfAbsent(
                        new PairKey(pattern.lineId(), stationIds.get(from), stationIds.get(to)), ignored -> new TreeMap<>());
                    for (int[] trip : patternTimes) {
                        int ride = trip[to] - trip[from];
                        if (ride >= MIN_RIDE_SECONDS && ride <= MAX_RIDE_SECONDS) counts.merge(ride, 1, Integer::sum);
                    }
                }
            }
        });
        List<StationPairTime> pairs = new ArrayList<>(rides.size());
        rides.forEach((pair, counts) -> {
            int total = counts.values().stream().mapToInt(Integer::intValue).sum();
            int seen = 0;
            for (Map.Entry<Integer, Integer> count : counts.entrySet()) {
                seen += count.getValue();
                if (seen * 2 < total) continue;
                pairs.add(new StationPairTime(pair.lineId(), pair.fromStationId(), pair.toStationId(), count.getKey(), total));
                break;
            }
        });
        return List.copyOf(pairs);
    }

    private String id(String value) {
        String known = ids.putIfAbsent(value, value);
        return known == null ? value : known;
    }
}
