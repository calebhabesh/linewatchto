package com.calebhabesh.linewatch.commute;

import com.calebhabesh.linewatch.station.LineSegmentEntity;
import com.calebhabesh.linewatch.station.LineSegmentRepository;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.PriorityQueue;
import java.util.Set;
import java.util.function.Function;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.function.SingletonSupplier;

/**
 * Routes a TTC commute leg over the rapid-transit segment graph and times it from the active
 * schedule for the hours the leg is ridden.
 *
 * <p>The search is Dijkstra over states (station, line, the station arrived from, whether the
 * rider's via station is behind them). Changing line, or reversing on one line, is a transfer.
 * Each step costs its time: scheduled run time in that direction of travel inside the leg's trip
 * window, the expected wait for the next train (from scheduled departures, for a rider arriving at
 * a random moment), and the platform-to-platform walk ({@link CommuteTransferRules}: TTC pathways,
 * else reviewed estimates). A transfer also costs a route-choice penalty that is never added to the
 * time shown, so a long passage can steer routes without inflating their times.
 *
 * <p>The chosen path is then timed stretch by stretch from trips that serve both ends of each
 * stretch (so short turns do not count), with the wait for one of those trips.
 */
@Service
public class CommutePathService {
    static final int FALLBACK_SEGMENT_SECONDS = 120;
    /** Cost-only allowance per change of train, so routes of equal time prefer fewer transfers. */
    public static final int TRANSFER_RELUCTANCE_SECONDS = 60;
    static final String NETWORK_ID = "ttc";
    static final String PATHWAYS_SOURCE = "ttc-gtfs-pathways";
    private static final int MAX_CACHED_PATHS = 2_048;

    private final LineSegmentRepository lineSegmentRepository;
    private final CommuteTravelTimeRepository travelTimeRepository;
    private final CommuteTransferRules transferRules;
    private volatile GraphSnapshot graphSnapshot;
    private final Map<String, CommuteResponses.PathResponse> cachedPaths = Collections.synchronizedMap(
        new LinkedHashMap<>(256, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, CommuteResponses.PathResponse> eldest) {
                return size() > MAX_CACHED_PATHS;
            }
        });

    public CommutePathService(
        LineSegmentRepository lineSegmentRepository,
        CommuteTravelTimeRepository travelTimeRepository
    ) {
        this(lineSegmentRepository, travelTimeRepository, new CommuteTransferRules());
    }

    @Autowired
    public CommutePathService(
        LineSegmentRepository lineSegmentRepository,
        CommuteTravelTimeRepository travelTimeRepository,
        CommuteTransferRules transferRules
    ) {
        this.lineSegmentRepository = lineSegmentRepository;
        this.travelTimeRepository = travelTimeRepository;
        this.transferRules = transferRules;
    }

    /** The default route at any time of any day. */
    public CommuteResponses.PathResponse path(String originStationId, String destinationStationId) {
        return path(CommuteRouteRequest.anyTime(originStationId, destinationStationId));
    }

    /**
     * Routes for every leg of one answer (a rider's whole commute list) on one schedule, checked when
     * the first leg needs it. Keep it for that answer only: it never notices a newer import.
     */
    public Function<CommuteRouteRequest, CommuteResponses.PathResponse> forOneAnswer() {
        Supplier<GraphSnapshot> schedule = SingletonSupplier.of(this::graphSnapshot);
        return request -> path(request, schedule);
    }

    public CommuteResponses.PathResponse path(CommuteRouteRequest request) {
        return path(request, this::graphSnapshot);
    }

    private CommuteResponses.PathResponse path(CommuteRouteRequest request, Supplier<GraphSnapshot> schedule) {
        String origin = request.originStationId();
        String destination = request.destinationStationId();
        if (origin == null || destination == null || origin.equals(destination)) {
            return unavailable(origin, destination, request.viaStationId());
        }
        GraphSnapshot snapshot = schedule.get();
        String cacheKey = snapshot.signature() + "|" + request.key();
        CommuteResponses.PathResponse cached = cachedPaths.get(cacheKey);
        if (cached != null) {
            return cached;
        }
        CommuteResponses.PathResponse computed = search(snapshot, request);
        cachedPaths.put(cacheKey, computed);
        return computed;
    }

    /** Whether the station is on the rapid-transit graph (a via station must be). */
    public boolean knowsStation(String stationId) {
        return stationId != null && graphSnapshot().graph().containsKey(stationId);
    }

    private CommuteResponses.PathResponse search(GraphSnapshot snapshot, CommuteRouteRequest request) {
        String origin = request.originStationId();
        String destination = request.destinationStationId();
        String via = request.viaStationId();
        if (via != null && !snapshot.graph().containsKey(via)) {
            return unavailable(origin, destination, via);
        }
        CommuteTripWindow window = request.window();
        // At a station with more than one line the rider changes trains there; elsewhere the route
        // only has to pass through it (Union, to ride the Line 1 loop).
        boolean viaIsInterchange = via != null && snapshot.linesAt(via).size() > 1;

        PriorityQueue<Node> queue = new PriorityQueue<>(Comparator
            .comparingInt(Node::cost)
            .thenComparingInt(Node::transferCount)
            .thenComparingInt(Node::hopCount)
            .thenComparingLong(Node::sequence));
        Map<StateKey, Integer> bestCost = new HashMap<>();
        long[] sequence = {0};
        Node start = new Node(new StateKey(origin, null, null, via == null), null, null, 0, 0, 0, 0, 0, null,
            sequence[0]++, null);
        queue.add(start);
        bestCost.put(start.key(), 0);

        while (!queue.isEmpty()) {
            Node current = queue.remove();
            if (current.cost() > bestCost.getOrDefault(current.key(), Integer.MAX_VALUE)) {
                continue;
            }
            if (current.key().stationId().equals(destination) && current.key().viaReached() && current.edge() != null) {
                return available(snapshot, request, current);
            }
            Edge arriving = current.edge();
            for (Edge edge : snapshot.graph().getOrDefault(current.key().stationId(), List.of())) {
                boolean boarding = arriving == null;
                boolean change = !boarding
                    && (!edge.lineId().equals(arriving.lineId()) || edge.toStationId().equals(arriving.fromStationId()));
                Weight ride = weight(snapshot, edge, window);
                int wait = boarding || change ? boardingWait(snapshot, edge, window) : 0;
                TransferStep transfer = change ? transferStep(snapshot, current.key().stationId(), arriving, edge) : null;
                int walk = transfer == null ? 0 : transfer.walkSeconds();
                int penalty = transfer == null ? 0 : transfer.penaltySeconds() + TRANSFER_RELUCTANCE_SECONDS;
                int nextTime = current.time() + ride.seconds() + wait + walk;
                int nextCost = current.cost() + ride.seconds() + wait + walk + penalty;
                boolean viaReached = current.key().viaReached()
                    || (viaIsInterchange
                        ? change && current.key().stationId().equals(via) && !edge.lineId().equals(arriving.lineId())
                        : edge.toStationId().equals(via));
                StateKey nextKey = new StateKey(edge.toStationId(), edge.lineId(), edge.fromStationId(), viaReached);
                if (nextCost >= bestCost.getOrDefault(nextKey, Integer.MAX_VALUE)) {
                    continue;
                }
                bestCost.put(nextKey, nextCost);
                queue.add(new Node(
                    nextKey, current, edge, nextTime, nextCost,
                    current.transferCount() + (change ? 1 : 0), current.hopCount() + 1,
                    wait, transfer, sequence[0]++, ride
                ));
            }
        }
        return unavailable(origin, destination, via);
    }

    private Weight weight(GraphSnapshot snapshot, Edge edge, CommuteTripWindow window) {
        TtcTimetable timetable = snapshot.timetable();
        if (timetable != null) {
            Optional<TtcTimetable.Timed> timed = timetable.hopSeconds(edge.lineId(), edge.fromStationId(), edge.toStationId(), window);
            if (timed.isEmpty()) {
                // A direction the schedule never runs (or a renamed stop): the other direction's time.
                timed = timetable.hopSeconds(edge.lineId(), edge.toStationId(), edge.fromStationId(), window);
            }
            if (timed.isPresent()) {
                return new Weight(timed.get().seconds(), CommuteTravelTimeRepository.GTFS_SOURCE, timed.get().inWindow());
            }
        }
        CommuteTravelTimeRepository.SegmentTravelTime seeded = snapshot.seededWeights().get(edge.segmentId());
        if (seeded != null) {
            return new Weight(seeded.travelSeconds(), seeded.source(), false);
        }
        return new Weight(FALLBACK_SEGMENT_SECONDS, "fallback", false);
    }

    private int boardingWait(GraphSnapshot snapshot, Edge edge, CommuteTripWindow window) {
        TtcTimetable timetable = snapshot.timetable();
        if (timetable == null) return 0;
        return timetable.boardingWait(edge.lineId(), edge.fromStationId(), edge.toStationId(), window).orElse(0);
    }

    private TransferStep transferStep(GraphSnapshot snapshot, String stationId, Edge arriving, Edge departing) {
        CommuteTransferRules.Transfer transfer = new CommuteTransferRules.Transfer(
            NETWORK_ID, stationId, arriving.lineId(), arriving.compassDirection(),
            departing.lineId(), departing.compassDirection());
        int penalty = transferRules.penaltySeconds(transfer);
        Optional<CommuteTransferRules.Rule> correction = transferRules.match(transfer, true);
        if (correction.isPresent()) {
            return new TransferStep(stationId, arriving.lineId(), departing.lineId(),
                correction.get().walkSeconds(), penalty, correction.get().source());
        }
        TtcTimetable timetable = snapshot.timetable();
        if (timetable != null) {
            OptionalInt walk = timetable.walkSeconds(
                arriving.lineId(), arriving.fromStationId(), stationId, departing.lineId(), departing.toStationId());
            if (walk.isPresent()) {
                return new TransferStep(stationId, arriving.lineId(), departing.lineId(), walk.getAsInt(), penalty,
                    PATHWAYS_SOURCE);
            }
        }
        CommuteTransferRules.Rule rule = transferRules.match(transfer, false)
            .orElseThrow(() -> new IllegalStateException("transfer-rules.csv has no TTC default row"));
        return new TransferStep(stationId, arriving.lineId(), departing.lineId(), rule.walkSeconds(), penalty,
            rule.source());
    }

    private CommuteResponses.PathResponse available(GraphSnapshot snapshot, CommuteRouteRequest request, Node destination) {
        List<Node> nodes = new ArrayList<>();
        for (Node node = destination; node != null && node.edge() != null; node = node.parent()) {
            nodes.add(node);
        }
        Collections.reverse(nodes);

        List<String> stationIds = new ArrayList<>();
        stationIds.add(request.originStationId());
        List<String> segmentIds = new ArrayList<>();
        List<CommuteResponses.PathSegmentHopResponse> hops = new ArrayList<>();
        Set<String> lineIds = new LinkedHashSet<>();
        Set<String> transferStations = new LinkedHashSet<>();
        List<String> weightSources = new ArrayList<>();
        List<Stretch> stretches = new ArrayList<>();
        for (Node node : nodes) {
            Edge edge = node.edge();
            stationIds.add(edge.toStationId());
            segmentIds.add(edge.segmentId());
            hops.add(new CommuteResponses.PathSegmentHopResponse(
                edge.segmentId(), edge.lineId(), edge.fromStationId(), edge.toStationId(),
                edge.forward() ? "forward" : "reverse"));
            lineIds.add(edge.lineId());
            weightSources.add(node.ride().source());
            if (stretches.isEmpty() || node.transfer() != null) {
                if (node.transfer() != null) transferStations.add(edge.fromStationId());
                stretches.add(new Stretch(edge.lineId(), edge.fromStationId(), node.transfer(), node.waitSeconds()));
            }
            Stretch stretch = stretches.getLast();
            stretch.alightStationId = edge.toStationId();
            stretch.hopSeconds += node.ride().seconds();
            stretch.inWindow &= node.ride().inWindow();
        }

        TtcTimetable timetable = snapshot.timetable();
        CommuteTripWindow window = request.window();
        int rideSeconds = 0;
        int waitSeconds = 0;
        int walkSeconds = 0;
        boolean inWindow = !window.allDay();
        Integer serviceInterval = null;
        List<CommuteResponses.PathTransferResponse> transfers = new ArrayList<>();
        for (int index = 0; index < stretches.size(); index++) {
            Stretch stretch = stretches.get(index);
            int ride = stretch.hopSeconds;
            int wait = stretch.searchWait;
            boolean stretchInWindow = stretch.inWindow;
            if (timetable != null) {
                Optional<TtcTimetable.Stretch> timed = timetable.stretch(
                    stretch.lineId, stretch.boardStationId, stretch.alightStationId, window);
                if (timed.isPresent()) {
                    ride = timed.get().ride().seconds();
                    stretchInWindow = timed.get().ride().inWindow();
                    wait = timed.get().waitSeconds().orElse(wait);
                    if (index == 0) serviceInterval = timed.get().serviceIntervalSeconds();
                }
            }
            inWindow &= stretchInWindow;
            rideSeconds += ride;
            waitSeconds += wait;
            if (stretch.transfer != null) {
                walkSeconds += stretch.transfer.walkSeconds();
                transfers.add(new CommuteResponses.PathTransferResponse(
                    stretch.transfer.stationId(), stretch.transfer.fromLineId(), stretch.transfer.toLineId(),
                    stretch.transfer.walkSeconds(), wait, stretch.transfer.walkSource()));
            }
        }
        String basis = timetable == null ? "static" : inWindow ? "trip-times" : "all-day";
        CommuteResponses.PathTimingResponse timing = new CommuteResponses.PathTimingResponse(
            rideSeconds, waitSeconds, walkSeconds, basis, timetable != null, serviceInterval);
        int totalSeconds = rideSeconds + waitSeconds + walkSeconds;
        String weightSource = weightSource(weightSources);
        return new CommuteResponses.PathResponse(
            "available",
            List.copyOf(stationIds),
            List.copyOf(segmentIds),
            List.copyOf(hops),
            List.copyOf(lineIds),
            List.copyOf(transferStations),
            totalSeconds,
            weightSource,
            summary(request.viaStationId(), weightSource, stationIds, lineIds, totalSeconds),
            request.viaStationId(),
            timing,
            transfers
        );
    }

    private GraphSnapshot graphSnapshot() {
        String signature = normalizedScheduleSignature();
        GraphSnapshot current = graphSnapshot;
        if (current != null && current.signature().equals(signature)) {
            return current;
        }

        synchronized (this) {
            current = graphSnapshot;
            if (current != null && current.signature().equals(signature)) {
                return current;
            }

            List<LineSegmentEntity> segments = lineSegmentRepository.findAllByOrderBySortOrderAsc().stream()
                .sorted(Comparator.comparingInt(LineSegmentEntity::getSortOrder).thenComparing(LineSegmentEntity::getId))
                .toList();
            Map<String, CommuteTravelTimeRepository.SegmentTravelTime> seeded =
                emptyWhenNull(travelTimeRepository.findSeededFallbackSegmentWeights());
            TtcTimetable timetable = "no-active-gtfs-import".equals(signature) ? null : travelTimeRepository.loadActiveTimetable();
            if (timetable != null && timetable.isEmpty()) {
                timetable = null;
            }
            GraphSnapshot next = new GraphSnapshot(signature, graph(segments), timetable, seeded);
            graphSnapshot = next;
            cachedPaths.clear();
            return next;
        }
    }

    private String normalizedScheduleSignature() {
        String signature = travelTimeRepository.activeScheduleSignature();
        return signature == null || signature.isBlank() ? "no-active-gtfs-import" : signature;
    }

    private Map<String, List<Edge>> graph(List<LineSegmentEntity> segments) {
        Map<String, List<Edge>> graph = new LinkedHashMap<>();
        for (LineSegmentEntity segment : segments) {
            if (isBlank(segment.getStationAId()) || isBlank(segment.getStationBId())
                || isBlank(segment.getId()) || isBlank(segment.getLineId())) {
                continue;
            }
            String forward = normalizedDirection(segment.getForwardDirection());
            addEdge(graph, new Edge(segment.getStationAId(), segment.getStationBId(), segment.getId(),
                segment.getLineId(), true, forward, segment.getSortOrder()));
            addEdge(graph, new Edge(segment.getStationBId(), segment.getStationAId(), segment.getId(),
                segment.getLineId(), false, opposite(forward), segment.getSortOrder()));
        }
        graph.replaceAll((stationId, edges) -> edges.stream()
            .sorted(Comparator.comparingInt(Edge::sortOrder).thenComparing(Edge::segmentId).thenComparing(Edge::toStationId))
            .toList());
        return graph;
    }

    private void addEdge(Map<String, List<Edge>> graph, Edge edge) {
        graph.computeIfAbsent(edge.fromStationId(), ignored -> new ArrayList<>()).add(edge);
        graph.computeIfAbsent(edge.toStationId(), ignored -> new ArrayList<>());
    }

    private static String normalizedDirection(String direction) {
        return direction == null || direction.isBlank() ? "*" : direction.trim().toLowerCase(Locale.ROOT);
    }

    private static String opposite(String direction) {
        return switch (direction) {
            case "northbound" -> "southbound";
            case "southbound" -> "northbound";
            case "eastbound" -> "westbound";
            case "westbound" -> "eastbound";
            default -> "*";
        };
    }

    private Map<String, CommuteTravelTimeRepository.SegmentTravelTime> emptyWhenNull(
        Map<String, CommuteTravelTimeRepository.SegmentTravelTime> weights
    ) {
        return weights == null ? Map.of() : weights;
    }

    private String summary(String viaStationId, String weightSource, List<String> stationIds, Set<String> lineIds, int seconds) {
        String prefix = viaStationId != null
            ? "Route via your chosen station"
            : CommuteTravelTimeRepository.GTFS_SOURCE.equals(weightSource) ? "Default scheduled route" : "Default route";
        long stations = stationIds.stream().distinct().count();
        String stationPart = stations + (stations == 1 ? " station" : " stations");
        List<String> lines = List.copyOf(lineIds);
        String linePart = lines.size() == 1
            ? "Line " + lineNumber(lines.getFirst())
            : "Lines " + joinLineNumbers(lines);
        return prefix + ": " + stationPart + " on " + linePart + ", about " + Math.max(1, Math.round(seconds / 60.0f)) + " min";
    }

    private String weightSource(List<String> sources) {
        if (sources.isEmpty()) {
            return "unavailable";
        }
        if (sources.stream().allMatch(CommuteTravelTimeRepository.GTFS_SOURCE::equals)) {
            return CommuteTravelTimeRepository.GTFS_SOURCE;
        }
        if (sources.stream().anyMatch(CommuteTravelTimeRepository.GTFS_SOURCE::equals)) {
            return "mixed-scheduled-fallback";
        }
        if (sources.stream().anyMatch(CommuteTravelTimeRepository.SEEDED_FALLBACK_SOURCE::equals)) {
            return "seeded-fallback";
        }
        return "topology-fallback";
    }

    private String joinLineNumbers(List<String> lineIds) {
        List<String> numbers = lineIds.stream().map(this::lineNumber).toList();
        if (numbers.size() <= 1) {
            return String.join("", numbers);
        }
        return String.join(", ", numbers.subList(0, numbers.size() - 1))
            + " and "
            + numbers.getLast();
    }

    private String lineNumber(String lineId) {
        return lineId == null ? "" : lineId.replace("line-", "").toUpperCase(Locale.ROOT);
    }

    private CommuteResponses.PathResponse unavailable(String origin, String destination, String viaStationId) {
        List<String> stationIds = origin == null || destination == null
            ? List.of()
            : List.of(origin, destination);
        return new CommuteResponses.PathResponse(
            "unavailable",
            stationIds,
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            0,
            "unavailable",
            viaStationId == null ? "Route path unavailable" : "No route passes through the chosen station",
            viaStationId,
            null,
            List.of()
        );
    }

    private boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    private record GraphSnapshot(
        String signature,
        Map<String, List<Edge>> graph,
        TtcTimetable timetable,
        Map<String, CommuteTravelTimeRepository.SegmentTravelTime> seededWeights
    ) {
        Set<String> linesAt(String stationId) {
            Set<String> lines = new LinkedHashSet<>();
            graph.getOrDefault(stationId, List.of()).forEach(edge -> lines.add(edge.lineId()));
            return lines;
        }
    }

    private record Edge(
        String fromStationId,
        String toStationId,
        String segmentId,
        String lineId,
        boolean forward,
        String compassDirection,
        int sortOrder
    ) {}

    private record Weight(int seconds, String source, boolean inWindow) {}

    private record TransferStep(
        String stationId,
        String fromLineId,
        String toLineId,
        int walkSeconds,
        int penaltySeconds,
        String walkSource
    ) {}

    private record StateKey(String stationId, String lineId, String arrivedFromStationId, boolean viaReached) {}

    private record Node(
        StateKey key,
        Node parent,
        Edge edge,
        int time,
        int cost,
        int transferCount,
        int hopCount,
        int waitSeconds,
        TransferStep transfer,
        long sequence,
        Weight ride
    ) {}

    /** One single-line stretch of the chosen path, timed after the search. */
    private static final class Stretch {
        final String lineId;
        final String boardStationId;
        final TransferStep transfer;
        final int searchWait;
        String alightStationId;
        int hopSeconds;
        boolean inWindow = true;

        Stretch(String lineId, String boardStationId, TransferStep transfer, int searchWait) {
            this.lineId = lineId;
            this.boardStationId = boardStationId;
            this.transfer = transfer;
            this.searchWait = searchWait;
        }
    }
}
