package com.calebhabesh.linewatch.regional;

import com.calebhabesh.linewatch.commute.CommuteResponses;
import com.calebhabesh.linewatch.commute.CommuteRouteRequest;
import com.calebhabesh.linewatch.commute.CommuteTransferRules;
import com.calebhabesh.linewatch.commute.CommuteTripWindow;
import com.calebhabesh.linewatch.commute.TimetableMath;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Optional;
import java.util.Set;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.PriorityQueue;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * Routes a GO/UP commute leg over the trains scheduled at the times it is ridden, when a leg's
 * trip window is known ({@link #path(CommuteRouteRequest)}): RAPTOR journeys for every train
 * leaving the origin inside the window, on a representative upcoming date for each of the leg's
 * days, and the route most of them take. The time is the median of those journeys from the first
 * train's departure (riders plan around GO trains, so no wait at the origin), including the actual
 * connection at each transfer. Without a timetable for the window it falls back to the model below.
 *
 * <p>Fallback: computes a default path over the reviewed GO/UP schematic topology and times it from the
 * active GO and UP timetables. Each link weighs its median scheduled run time in its direction of
 * travel; the reported time takes each single-line stretch of the path from trips that stop at
 * both of its ends, so express service between those stations counts. Links the timetables do not
 * cover fall back to fixed topology weights, and the path is then labelled a planning estimate.
 */
@Service
public class RegionalCommutePathService {
    private static final Logger log = LoggerFactory.getLogger(RegionalCommutePathService.class);

    static final int GO_SEGMENT_SECONDS = 420;
    static final int UP_SEGMENT_SECONDS = 300;
    static final int TRANSFER_SECONDS = 600;
    public static final String SCHEDULED_SOURCE = "regional-gtfs-scheduled-median";
    public static final String MIXED_SOURCE = "regional-mixed-scheduled-fallback";
    public static final String TOPOLOGY_SOURCE = "regional-topology-estimate";
    /** Timed from trains that connect inside the leg's trip window (or all day on its days). */
    public static final String TIMETABLE_SOURCE = "regional-gtfs-timetable";
    static final ZoneId TORONTO = ZoneId.of("America/Toronto");
    private static final int REPRESENTATIVE_DATE_CANDIDATES = 3;
    private static final int MAX_CACHED_PATHS = 2_048;

    private static final Snapshot TOPOLOGY_ONLY = Snapshot.build("", Map.of());

    private final RegionalGtfsScheduleRepository repository;
    private final CommuteTransferRules transferRules;
    private final Clock clock;
    private volatile Snapshot snapshot = TOPOLOGY_ONLY;
    private final Map<String, CommuteResponses.PathResponse> cachedPaths = Collections.synchronizedMap(
        new LinkedHashMap<>(256, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, CommuteResponses.PathResponse> eldest) {
                return size() > MAX_CACHED_PATHS;
            }
        });

    /** Topology weights only, for callers without a timetable. */
    public RegionalCommutePathService() {
        this(null);
    }

    public RegionalCommutePathService(RegionalGtfsScheduleRepository repository) {
        this(repository, new CommuteTransferRules(), Clock.systemUTC());
    }

    @Autowired
    public RegionalCommutePathService(
        RegionalGtfsScheduleRepository repository,
        CommuteTransferRules transferRules,
        Clock clock
    ) {
        this.repository = repository;
        this.transferRules = transferRules;
        this.clock = clock;
    }

    /**
     * The leg's route over the trains that run in its trip window; the static model when the
     * timetable has none. GO/UP commutes take no via station. With {@code waitForFirstTrain} (the
     * GO/UP part of a cross-network commute after its TTC part) the time also counts the expected
     * wait for the first train of a rider arriving at a random moment in the window.
     */
    public CommuteResponses.PathResponse path(CommuteRouteRequest request) {
        String origin = normalize(request.originStationId());
        String destination = normalize(request.destinationStationId());
        if (origin == null || destination == null || origin.equals(destination)
            || RegionalNetworkCatalog.station(origin).isEmpty() || RegionalNetworkCatalog.station(destination).isEmpty()) {
            return unavailable();
        }
        Snapshot current = currentSnapshot();
        if (current.planner() != null) {
            LocalDate today = LocalDate.now(clock.withZone(TORONTO));
            String cacheKey = current.signature() + "|" + today + "|" + origin + ">" + destination + "|" + request.window().key()
                + (request.waitForFirstTrain() ? "|wait" : "");
            CommuteResponses.PathResponse cached = cachedPaths.get(cacheKey);
            if (cached != null) return cached;
            Optional<CommuteResponses.PathResponse> timed;
            try {
                timed = timetablePath(current, origin, destination, request.window(), today, request.waitForFirstTrain());
            } catch (RuntimeException failure) {
                log.warn("Regional timetable routing failed; using scheduled medians: {}", failure.getClass().getSimpleName());
                timed = Optional.empty();
            }
            CommuteResponses.PathResponse result = timed.orElseGet(() -> path(origin, destination));
            cachedPaths.put(cacheKey, result);
            return result;
        }
        return path(origin, destination);
    }

    public CommuteResponses.PathResponse path(String originStationId, String destinationStationId) {
        String origin = normalize(originStationId);
        String destination = normalize(destinationStationId);
        if (origin == null || destination == null || origin.equals(destination)
            || RegionalNetworkCatalog.station(origin).isEmpty() || RegionalNetworkCatalog.station(destination).isEmpty()) {
            return unavailable();
        }

        Snapshot current = currentSnapshot();
        PriorityQueue<State> queue = new PriorityQueue<>(Comparator
            .comparingInt(State::seconds)
            .thenComparingInt(state -> state.segmentIds().size())
            .thenComparing(State::key));
        Map<StateKey, Integer> best = new LinkedHashMap<>();
        queue.add(new State(origin, null, List.of(origin), List.of(), List.of(), List.of(), List.of(), 0));
        best.put(new StateKey(origin, null), 0);

        while (!queue.isEmpty()) {
            State state = queue.remove();
            if (destination.equals(state.stationId()) && !state.segmentIds().isEmpty()) {
                return available(state, current);
            }
            if (state.seconds() > best.getOrDefault(new StateKey(state.stationId(), state.lineId()), Integer.MAX_VALUE)) {
                continue;
            }
            for (Edge edge : current.graph().getOrDefault(state.stationId(), List.of())) {
                boolean transfer = state.lineId() != null && !state.lineId().equals(edge.lineId());
                int nextSeconds = state.seconds() + edge.seconds() + (transfer ? TRANSFER_SECONDS : 0);
                StateKey key = new StateKey(edge.toStationId(), edge.lineId());
                if (nextSeconds >= best.getOrDefault(key, Integer.MAX_VALUE)) continue;
                best.put(key, nextSeconds);

                List<String> stations = append(state.stationIds(), edge.toStationId());
                List<String> segments = append(state.segmentIds(), edge.segmentId());
                List<CommuteResponses.PathSegmentHopResponse> hops = append(state.hops(),
                    new CommuteResponses.PathSegmentHopResponse(
                        edge.segmentId(), edge.lineId(), state.stationId(), edge.toStationId(), edge.direction()
                    ));
                List<String> lines = state.lineIds().contains(edge.lineId())
                    ? state.lineIds() : append(state.lineIds(), edge.lineId());
                List<String> transfers = transfer && !state.transferIds().contains(state.stationId())
                    ? append(state.transferIds(), state.stationId()) : state.transferIds();
                queue.add(new State(edge.toStationId(), edge.lineId(), stations, segments, hops, lines, transfers, nextSeconds));
            }
        }
        return unavailable();
    }

    private Snapshot currentSnapshot() {
        if (repository == null) return TOPOLOGY_ONLY;
        Snapshot cached = snapshot;
        String signature;
        try {
            signature = repository.activeImportSignature();
        } catch (RuntimeException failure) {
            log.warn("Regional schedule signature unavailable; keeping current commute weights: {}",
                failure.getClass().getSimpleName());
            return cached;
        }
        if (signature.equals(cached.signature())) return cached;

        synchronized (this) {
            cached = snapshot;
            if (signature.equals(cached.signature())) return cached;
            try {
                Map<String, Integer> pairs = new HashMap<>();
                for (RegionalGtfsScheduleRepository.StationPairTime pair : repository.scheduledStationPairTimes()) {
                    if (pair.seconds() > 0) pairs.put(key(pair.lineId(), pair.fromStationId(), pair.toStationId()), pair.seconds());
                }
                Snapshot next = Snapshot.build(signature, pairs).withPlanner(loadPlanner());
                snapshot = next;
                cachedPaths.clear();
                return next;
            } catch (RuntimeException failure) {
                // Keep the previous weights; the next call retries the load.
                log.warn("Regional schedule ride times unavailable; keeping current commute weights: {}",
                    failure.getClass().getSimpleName());
                return cached;
            }
        }
    }

    private CommuteResponses.PathResponse available(State state, Snapshot current) {
        Timing timing = timing(state.hops(), current);
        String corridors = state.lineIds().stream()
            .map(lineId -> RegionalNetworkCatalog.route(lineId).map(RegionalNetworkCatalog.Route::number).orElse(lineId))
            .reduce((left, right) -> left + " + " + right).orElse("regional rail");
        String transfer = state.transferIds().isEmpty() ? "" : ", " + state.transferIds().size() + " transfer" + (state.transferIds().size() == 1 ? "" : "s");
        int minutes = Math.max(1, Math.round(timing.seconds() / 60.0f));
        String summary = SCHEDULED_SOURCE.equals(timing.source())
            ? "Default scheduled regional route: " + state.stationIds().size() + " stations on " + corridors + transfer
                + ", about " + minutes + " min"
            : "Default regional route: " + state.stationIds().size() + " stations on " + corridors + transfer
                + ", planning estimate about " + minutes + " min";
        return new CommuteResponses.PathResponse(
            "available", state.stationIds(), state.segmentIds(), state.hops(), state.lineIds(), state.transferIds(),
            timing.seconds(), timing.source(), summary
        );
    }

    /** Times each single-line stretch from the timetable where it can, and adds a transfer allowance between them. */
    private Timing timing(List<CommuteResponses.PathSegmentHopResponse> hops, Snapshot current) {
        int seconds = 0;
        int legs = 0;
        int scheduledLegs = 0;
        boolean anyScheduled = false;
        int start = 0;
        while (start < hops.size()) {
            String lineId = hops.get(start).lineId();
            int end = start;
            while (end + 1 < hops.size() && hops.get(end + 1).lineId().equals(lineId)) end++;

            Integer ride = current.pairSeconds().get(
                key(lineId, hops.get(start).fromStationId(), hops.get(end).toStationId()));
            if (ride != null) {
                seconds += ride;
                scheduledLegs++;
                anyScheduled = true;
            } else {
                boolean allScheduled = true;
                for (int index = start; index <= end; index++) {
                    CommuteResponses.PathSegmentHopResponse hop = hops.get(index);
                    Weight weight = current.weights().get(key(lineId, hop.fromStationId(), hop.toStationId()));
                    seconds += weight.seconds();
                    allScheduled &= weight.scheduled();
                    anyScheduled |= weight.scheduled();
                }
                if (allScheduled) scheduledLegs++;
            }
            legs++;
            start = end + 1;
        }
        seconds += Math.max(0, legs - 1) * TRANSFER_SECONDS;
        String source = legs > 0 && scheduledLegs == legs ? SCHEDULED_SOURCE
            : anyScheduled ? MIXED_SOURCE : TOPOLOGY_SOURCE;
        return new Timing(seconds, source);
    }

    /**
     * Set when a ride on the route has only a few trains on a service date (Union to Niagara Falls has one):
     * trains that stop at both its ends in order, on any line. The ride with the fewest speaks for the route.
     * Empty when a ride has no train of its own that day, which is a change of trains or no service, not a count.
     */
    public Optional<CommuteResponses.FewTrainsResponse> fewTrains(CommuteResponses.PathResponse path, LocalDate date) {
        if (path == null || !path.available() || path.segmentHops() == null || path.segmentHops().isEmpty()) {
            return Optional.empty();
        }
        RegionalTimetable timetable = currentSnapshot().timetable();
        if (timetable == null) return Optional.empty();
        List<RegionalTimetable.Trip> trips = timetable.tripsOn(date);
        CommuteResponses.FewTrainsResponse fewest = null;
        for (CommuteResponses.PathSegmentHopResponse ride : RegionalServiceDays.stretches(path.segmentHops())) {
            int trains = (int) trips.stream().filter(trip -> {
                int from = trip.stationIds().indexOf(ride.fromStationId());
                return from >= 0 && trip.stationIds().lastIndexOf(ride.toStationId()) > from;
            }).count();
            if (trains == 0) return Optional.empty();
            if (fewest == null || trains < fewest.trains()) {
                fewest = new CommuteResponses.FewTrainsResponse(date, trains, ride.fromStationId(), ride.toStationId());
            }
        }
        return Optional.ofNullable(fewest).filter(ride -> ride.trains() < RegionalServiceDays.FEWER_TRAINS_UNDER);
    }

    private Optional<Map.Entry<RegionalTimetable, RegionalJourneyPlanner>> loadPlanner() {
        try {
            RegionalTimetable timetable = repository.loadActiveTimetable();
            if (timetable == null || timetable.isEmpty()) return Optional.empty();
            RegionalJourneyPlanner planner = new RegionalJourneyPlanner(timetable, this::connectionSeconds);
            return Optional.of(Map.entry(timetable, planner));
        } catch (RuntimeException failure) {
            log.warn("Regional timetable unavailable for commute routing; using scheduled medians: {}",
                failure.getClass().getSimpleName());
            return Optional.empty();
        }
    }

    private int connectionSeconds(String stationId, String fromLineId, String toLineId) {
        return transferRule(stationId, fromLineId, toLineId).walkSeconds();
    }

    private CommuteTransferRules.Rule transferRule(String stationId, String fromLineId, String toLineId) {
        return transferRules.match(new CommuteTransferRules.Transfer(
                RegionalNetworkCatalog.NETWORK_ID, stationId, fromLineId, "*", toLineId, "*"), false)
            .orElseThrow(() -> new IllegalStateException("transfer-rules.csv has no regional default row"));
    }

    private Optional<CommuteResponses.PathResponse> timetablePath(
        Snapshot current, String origin, String destination, CommuteTripWindow window, LocalDate today,
        boolean waitForFirstTrain
    ) {
        List<CommuteTripWindow> candidates = new ArrayList<>();
        candidates.add(window);
        CommuteTripWindow sameDays = new CommuteTripWindow(window.dayMask(), null, null);
        if (!sameDays.equals(window)) candidates.add(sameDays);
        if (!CommuteTripWindow.ANY_TIME.equals(sameDays)) candidates.add(CommuteTripWindow.ANY_TIME);

        for (CommuteTripWindow candidate : candidates) {
            Map<LocalDate, List<RegionalJourneyPlanner.Journey>> byDate = new LinkedHashMap<>();
            Map<LocalDate, CommuteTripWindow.Instance> instances = new HashMap<>();
            for (CommuteTripWindow.Instance instance : candidate.instances()) {
                LocalDate date = representativeDate(current.timetable(), today, instance.dayBit());
                if (date == null) continue;
                List<RegionalJourneyPlanner.Journey> journeys = current.planner().journeys(date, instance, origin, destination);
                if (!journeys.isEmpty()) {
                    byDate.put(date, journeys);
                    instances.put(date, instance);
                }
            }
            if (byDate.isEmpty()) continue;
            // timetable: trains inside the leg's trip times (a whole-day leg included, as on the
            // TTC); all-day: on its days, outside its hours; any-day: no trains on its days at all
            // (Richmond Hill on a weekend).
            String basis = candidate == window ? "timetable"
                : candidate.dayMask() == window.dayMask() ? "all-day" : "any-day";
            Optional<CommuteResponses.PathResponse> response = timetableResponse(
                byDate, basis, waitForFirstTrain ? instances : null);
            if (response.isPresent()) return response;
        }
        return Optional.empty();
    }

    /**
     * The upcoming date that stands for one of the leg's weekdays: of its next few occurrences in
     * the timetable, the one with the most trips, so a holiday schedule does not stand for a
     * normal week.
     */
    private LocalDate representativeDate(RegionalTimetable timetable, LocalDate today, int dayBit) {
        DayOfWeek day = dayOfWeek(dayBit);
        LocalDate first = timetable.firstDate().orElse(today);
        LocalDate last = timetable.lastDate().orElse(today);
        LocalDate date = today.isBefore(first) ? first : today;
        while (date.getDayOfWeek() != day) date = date.plusDays(1);
        LocalDate best = null;
        int bestTrips = 0;
        for (int occurrence = 0; occurrence < REPRESENTATIVE_DATE_CANDIDATES && !date.isAfter(last); occurrence++) {
            int trips = timetable.tripsOn(date).size();
            if (trips > bestTrips) {
                best = date;
                bestTrips = trips;
            }
            date = date.plusWeeks(1);
        }
        return best;
    }

    private static DayOfWeek dayOfWeek(int dayBit) {
        return switch (dayBit) {
            case 1 -> DayOfWeek.SUNDAY;
            case 2 -> DayOfWeek.MONDAY;
            case 4 -> DayOfWeek.TUESDAY;
            case 8 -> DayOfWeek.WEDNESDAY;
            case 16 -> DayOfWeek.THURSDAY;
            case 32 -> DayOfWeek.FRIDAY;
            default -> DayOfWeek.SATURDAY;
        };
    }

    /**
     * {@code arrivalWindows}: when set, the rider reaches the origin at a random moment in each
     * date's window, so the first train's expected wait is part of the time.
     */
    private Optional<CommuteResponses.PathResponse> timetableResponse(
        Map<LocalDate, List<RegionalJourneyPlanner.Journey>> byDate, String basis,
        Map<LocalDate, CommuteTripWindow.Instance> arrivalWindows
    ) {
        Map<String, List<RegionalJourneyPlanner.Journey>> bySignature = new LinkedHashMap<>();
        byDate.values().forEach(journeys -> journeys.forEach(journey ->
            bySignature.computeIfAbsent(journey.signature(), ignored -> new ArrayList<>()).add(journey)));
        List<RegionalJourneyPlanner.Journey> chosen = bySignature.values().stream()
            .max(Comparator.<List<RegionalJourneyPlanner.Journey>>comparingInt(List::size)
                .thenComparing(list -> -TimetableMath.median(list.stream().map(RegionalJourneyPlanner.Journey::duration).toList()).orElse(0)))
            .orElse(List.of());
        if (chosen.isEmpty()) return Optional.empty();
        List<RegionalJourneyPlanner.Leg> legs = chosen.getFirst().legs();

        List<String> stationIds = new ArrayList<>();
        List<String> segmentIds = new ArrayList<>();
        List<CommuteResponses.PathSegmentHopResponse> hops = new ArrayList<>();
        List<String> lineIds = new ArrayList<>();
        List<String> transferIds = new ArrayList<>();
        for (int index = 0; index < legs.size(); index++) {
            RegionalJourneyPlanner.Leg leg = legs.get(index);
            Optional<List<CommuteResponses.PathSegmentHopResponse>> ridden =
                lineHops(leg.lineId(), leg.boardStationId(), leg.alightStationId());
            if (ridden.isEmpty()) return Optional.empty();
            if (stationIds.isEmpty()) stationIds.add(leg.boardStationId());
            if (index > 0 && !transferIds.contains(leg.boardStationId())) transferIds.add(leg.boardStationId());
            if (!lineIds.contains(leg.lineId())) lineIds.add(leg.lineId());
            for (CommuteResponses.PathSegmentHopResponse hop : ridden.get()) {
                hops.add(hop);
                segmentIds.add(hop.segmentId());
                stationIds.add(hop.toStationId());
            }
        }

        int total = TimetableMath.median(chosen.stream().map(RegionalJourneyPlanner.Journey::duration).toList()).orElseThrow();
        int ride = TimetableMath.median(chosen.stream().map(journey -> journey.legs().stream()
            .mapToInt(leg -> leg.arrival() - leg.departure()).sum()).toList()).orElseThrow();
        List<CommuteResponses.PathTransferResponse> transfers = new ArrayList<>();
        int walk = 0;
        for (int index = 1; index < legs.size(); index++) {
            final int legIndex = index;
            RegionalJourneyPlanner.Leg arriving = legs.get(index - 1);
            RegionalJourneyPlanner.Leg departing = legs.get(index);
            CommuteTransferRules.Rule rule = transferRule(departing.boardStationId(), arriving.lineId(), departing.lineId());
            int gap = TimetableMath.median(chosen.stream().map(journey ->
                journey.legs().get(legIndex).departure() - journey.legs().get(legIndex - 1).arrival()).toList()).orElseThrow();
            int transferWalk = Math.min(rule.walkSeconds(), Math.max(0, gap));
            walk += transferWalk;
            transfers.add(new CommuteResponses.PathTransferResponse(
                departing.boardStationId(), arriving.lineId(), departing.lineId(),
                transferWalk, Math.max(0, gap - transferWalk), rule.source()));
        }
        ride = Math.min(ride, total);
        walk = Math.min(walk, total - ride);
        int wait = Math.max(0, total - ride - walk);

        List<Integer> gaps = new ArrayList<>();
        Set<String> chosenSignature = Set.of(chosen.getFirst().signature());
        for (List<RegionalJourneyPlanner.Journey> journeys : byDate.values()) {
            List<Integer> departures = journeys.stream()
                .filter(journey -> chosenSignature.contains(journey.signature()))
                .map(RegionalJourneyPlanner.Journey::departure).sorted().toList();
            for (int index = 1; index < departures.size(); index++) gaps.add(departures.get(index) - departures.get(index - 1));
        }
        Integer interval = TimetableMath.median(gaps).isPresent() ? TimetableMath.median(gaps).getAsInt() : null;

        int firstTrainWait = arrivalWindows == null ? 0 : firstTrainWait(byDate, arrivalWindows, interval);
        total += firstTrainWait;
        wait += firstTrainWait;

        String corridors = lineIds.stream()
            .map(lineId -> RegionalNetworkCatalog.route(lineId).map(RegionalNetworkCatalog.Route::number).orElse(lineId))
            .reduce((left, right) -> left + " + " + right).orElse("regional rail");
        String transferPart = transferIds.isEmpty() ? "" : ", " + transferIds.size() + " transfer" + (transferIds.size() == 1 ? "" : "s");
        String intervalPart = interval == null ? "" : ", trains about every " + Math.max(1, Math.round(interval / 60.0f)) + " min";
        if (firstTrainWait > 0) {
            intervalPart += ", including about " + Math.max(1, Math.round(firstTrainWait / 60.0f)) + " min for the first train";
        }
        int minutes = Math.max(1, Math.round(total / 60.0f));
        String summary = ("timetable".equals(basis) ? "Scheduled regional route for your trip times: " : "Scheduled regional route: ")
            + stationIds.stream().distinct().count() + " stations on " + corridors + transferPart
            + ", about " + minutes + " min" + intervalPart;
        return Optional.of(new CommuteResponses.PathResponse(
            "available", List.copyOf(stationIds), List.copyOf(segmentIds), List.copyOf(hops), List.copyOf(lineIds),
            List.copyOf(transferIds), total, TIMETABLE_SOURCE, summary, null,
            new CommuteResponses.PathTimingResponse(ride, wait, walk, basis, true, interval),
            transfers));
    }

    /**
     * The expected wait for the first train of a rider who reaches the origin at a random moment
     * in the window and takes the next train that gets them there soonest: the median over the
     * representative dates of {@link TimetableMath#expectedWait}. A date with fewer than two such
     * trains gives no estimate; with none at all, half the usual interval between trains.
     */
    private static int firstTrainWait(
        Map<LocalDate, List<RegionalJourneyPlanner.Journey>> byDate,
        Map<LocalDate, CommuteTripWindow.Instance> arrivalWindows,
        Integer interval
    ) {
        List<Integer> waits = new ArrayList<>();
        for (Map.Entry<LocalDate, List<RegionalJourneyPlanner.Journey>> entry : byDate.entrySet()) {
            CommuteTripWindow.Instance window = arrivalWindows.get(entry.getKey());
            if (window == null) continue;
            int[] departures = entry.getValue().stream().mapToInt(RegionalJourneyPlanner.Journey::departure).distinct().toArray();
            TimetableMath.expectedWait(departures, departures.length, window.startSecond(), window.endSecond())
                .ifPresent(expected -> waits.add((int) Math.round(expected)));
        }
        if (!waits.isEmpty()) return TimetableMath.median(waits).orElse(0);
        return interval == null ? 0 : interval / 2;
    }

    /** The catalog segments a train of one line rides between two of its stations. */
    private Optional<List<CommuteResponses.PathSegmentHopResponse>> lineHops(String lineId, String fromStationId, String toStationId) {
        Map<String, List<RegionalNetworkCatalog.Segment>> byStation = new HashMap<>();
        for (RegionalNetworkCatalog.Segment segment : RegionalNetworkCatalog.segments()) {
            if (!segment.lineId().equals(lineId)) continue;
            byStation.computeIfAbsent(segment.stationAId(), ignored -> new ArrayList<>()).add(segment);
            byStation.computeIfAbsent(segment.stationBId(), ignored -> new ArrayList<>()).add(segment);
        }
        Map<String, RegionalNetworkCatalog.Segment> cameBy = new HashMap<>();
        java.util.ArrayDeque<String> queue = new java.util.ArrayDeque<>();
        queue.add(fromStationId);
        cameBy.put(fromStationId, null);
        while (!queue.isEmpty()) {
            String station = queue.remove();
            if (station.equals(toStationId)) break;
            for (RegionalNetworkCatalog.Segment segment : byStation.getOrDefault(station, List.of())) {
                String next = segment.stationAId().equals(station) ? segment.stationBId() : segment.stationAId();
                if (cameBy.containsKey(next)) continue;
                cameBy.put(next, segment);
                queue.add(next);
            }
        }
        if (!cameBy.containsKey(toStationId) || fromStationId.equals(toStationId)) return Optional.empty();
        List<CommuteResponses.PathSegmentHopResponse> hops = new ArrayList<>();
        String station = toStationId;
        while (!station.equals(fromStationId)) {
            RegionalNetworkCatalog.Segment segment = cameBy.get(station);
            String previous = segment.stationAId().equals(station) ? segment.stationBId() : segment.stationAId();
            hops.add(new CommuteResponses.PathSegmentHopResponse(
                segment.id(), lineId, previous, station, segment.stationAId().equals(previous) ? "forward" : "reverse"));
            station = previous;
        }
        Collections.reverse(hops);
        return Optional.of(hops);
    }

    private CommuteResponses.PathResponse unavailable() {
        return new CommuteResponses.PathResponse(
            "unavailable", List.of(), List.of(), List.of(), List.of(), List.of(), 0, "unavailable",
            "No reviewed GO/UP route connects those stations."
        );
    }

    private String normalize(String value) {
        return value == null || value.isBlank() ? null : value.trim().toLowerCase(java.util.Locale.CANADA);
    }

    private static String key(String lineId, String fromStationId, String toStationId) {
        return lineId + "|" + fromStationId + "|" + toStationId;
    }

    private static <T> List<T> append(List<T> values, T value) {
        List<T> next = new ArrayList<>(values);
        next.add(value);
        return List.copyOf(next);
    }

    private record Weight(int seconds, boolean scheduled) {}
    private record Timing(int seconds, String source) {}
    private record Edge(String toStationId, String segmentId, String lineId, String direction, int seconds) {}
    private record StateKey(String stationId, String lineId) {}
    private record State(
        String stationId,
        String lineId,
        List<String> stationIds,
        List<String> segmentIds,
        List<CommuteResponses.PathSegmentHopResponse> hops,
        List<String> lineIds,
        List<String> transferIds,
        int seconds
    ) {
        String key() {
            return String.join("|", stationIds) + "|" + String.join("|", lineIds);
        }
    }

    /** The routing graph and ride times for one set of active imports. */
    private record Snapshot(
        String signature,
        Map<String, List<Edge>> graph,
        Map<String, Weight> weights,
        Map<String, Integer> pairSeconds,
        RegionalTimetable timetable,
        RegionalJourneyPlanner planner
    ) {
        Snapshot withPlanner(Optional<Map.Entry<RegionalTimetable, RegionalJourneyPlanner>> loaded) {
            return loaded.map(entry -> new Snapshot(signature, graph, weights, pairSeconds, entry.getKey(), entry.getValue()))
                .orElse(this);
        }

        static Snapshot build(String signature, Map<String, Integer> pairSeconds) {
            Map<String, List<Edge>> graph = new LinkedHashMap<>();
            Map<String, Weight> weights = new HashMap<>();
            for (RegionalNetworkCatalog.Segment segment : RegionalNetworkCatalog.segments()) {
                Weight forward = weight(segment, segment.stationAId(), segment.stationBId(), pairSeconds);
                Weight reverse = weight(segment, segment.stationBId(), segment.stationAId(), pairSeconds);
                weights.put(key(segment.lineId(), segment.stationAId(), segment.stationBId()), forward);
                weights.put(key(segment.lineId(), segment.stationBId(), segment.stationAId()), reverse);
                graph.computeIfAbsent(segment.stationAId(), ignored -> new ArrayList<>()).add(
                    new Edge(segment.stationBId(), segment.id(), segment.lineId(), "forward", forward.seconds()));
                graph.computeIfAbsent(segment.stationBId(), ignored -> new ArrayList<>()).add(
                    new Edge(segment.stationAId(), segment.id(), segment.lineId(), "reverse", reverse.seconds()));
            }
            graph.replaceAll((station, edges) -> edges.stream()
                .sorted(Comparator.comparing(Edge::lineId).thenComparing(Edge::segmentId).thenComparing(Edge::toStationId))
                .toList());
            return new Snapshot(signature, Map.copyOf(graph), Map.copyOf(weights), Map.copyOf(pairSeconds), null, null);
        }

        /** The link's run time in this direction, else the opposite direction's, else the topology weight. */
        private static Weight weight(
            RegionalNetworkCatalog.Segment segment, String fromStationId, String toStationId, Map<String, Integer> pairSeconds
        ) {
            Integer seconds = pairSeconds.get(key(segment.lineId(), fromStationId, toStationId));
            if (seconds == null) seconds = pairSeconds.get(key(segment.lineId(), toStationId, fromStationId));
            if (seconds != null) return new Weight(seconds, true);
            return new Weight("regional-up".equals(segment.lineId()) ? UP_SEGMENT_SECONDS : GO_SEGMENT_SECONDS, false);
        }
    }
}
