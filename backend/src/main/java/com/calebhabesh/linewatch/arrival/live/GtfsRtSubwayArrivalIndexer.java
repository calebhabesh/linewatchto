package com.calebhabesh.linewatch.arrival.live;

import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository;
import com.calebhabesh.linewatch.station.LineSegmentEntity;
import com.calebhabesh.linewatch.station.LineSegmentRepository;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

@Component
public class GtfsRtSubwayArrivalIndexer {
    private final GtfsScheduleReadRepository repository;
    private final LineSegmentRepository lineSegmentRepository;
    private volatile StaticLookups lookups;

    public GtfsRtSubwayArrivalIndexer(
        GtfsScheduleReadRepository repository,
        LineSegmentRepository lineSegmentRepository
    ) {
        this.repository = repository;
        this.lineSegmentRepository = lineSegmentRepository;
    }

    public GtfsRtSubwayArrivalSnapshot index(GtfsRtSubwayTripUpdateFeed feed, OffsetDateTime indexedAt) {
        Optional<Long> importId = repository.findActiveImportId();
        if (importId.isEmpty()) {
            return new GtfsRtSubwayArrivalSnapshot(feed.feedCreatedAt(), indexedAt, List.of());
        }

        Map<String, List<GtfsRtSubwayTripUpdate>> tripsByLine = feed.trips()
            .stream()
            .collect(Collectors.groupingBy(
                GtfsRtSubwayTripUpdate::lineId,
                LinkedHashMap::new,
                Collectors.toList()
            ));

        StaticLookups lookups = lookupsFor(importId.get());
        Map<String, Map<String, GtfsScheduleReadRepository.StationMapping>> mappingsByLine = new LinkedHashMap<>();
        for (Map.Entry<String, List<GtfsRtSubwayTripUpdate>> entry : tripsByLine.entrySet()) {
            mappingsByLine.put(
                entry.getKey(),
                stationMappings(lookups, entry.getKey(), distinctStopIds(entry.getValue()))
            );
        }

        Map<StationStepKey, String> segmentDirections = lookups.segmentDirections();
        List<GtfsRtSubwayStationArrival> arrivals = new ArrayList<>();
        for (GtfsRtSubwayTripUpdate trip : feed.trips()) {
            Map<String, GtfsScheduleReadRepository.StationMapping> mappings = mappingsByLine.getOrDefault(
                trip.lineId(),
                Map.of()
            );
            List<PendingArrival> tripArrivals = new ArrayList<>();
            for (GtfsRtSubwayStopTimeUpdate stopUpdate : trip.stopUpdates()) {
                GtfsScheduleReadRepository.StationMapping mapping = mappings.get(stopUpdate.stopId());
                if (mapping == null) {
                    continue;
                }
                tripArrivals.add(new PendingArrival(
                    mapping,
                    stopUpdate
                ));
            }
            tripArrivals = fillKnownSkippedStops(trip, tripArrivals);

            for (int index = 0; index < tripArrivals.size(); index++) {
                PendingArrival arrival = tripArrivals.get(index);
                GtfsScheduleReadRepository.StationMapping mapping = arrival.mapping();
                GtfsRtSubwayStopTimeUpdate stopUpdate = arrival.stopUpdate();
                arrivals.add(new GtfsRtSubwayStationArrival(
                    mapping.stationId(),
                    trip.lineId(),
                    platformDirection(trip, tripArrivals, index, segmentDirections),
                    stopUpdate.predictedAt(),
                    stopUpdate.departureAt(),
                    trip.vehicleId(),
                    trip.tripId(),
                    stopUpdate.stopId(),
                    stopUpdate.stopSequence(),
                    mapping.sortOrder()
                ));
            }
        }

        return new GtfsRtSubwayArrivalSnapshot(feed.feedCreatedAt(), indexedAt, arrivals);
    }

    /**
     * The feed is indexed every second, but stop mappings only change with a new import, and line
     * segments only change with a migration. Both are kept until the active import changes.
     */
    private StaticLookups lookupsFor(long importId) {
        StaticLookups current = lookups;
        if (current == null || current.importId() != importId) {
            current = new StaticLookups(importId, segmentDirections(), new ConcurrentHashMap<>());
            // An empty answer is not kept, so a database that is still being filled is read again.
            if (!current.segmentDirections().isEmpty()) {
                lookups = current;
            }
        }
        return current;
    }

    /** Reads only the stops not looked up before; a stop without a mapping is remembered as empty. */
    private Map<String, GtfsScheduleReadRepository.StationMapping> stationMappings(
        StaticLookups lookups,
        String lineId,
        List<String> stopIds
    ) {
        Map<String, Optional<GtfsScheduleReadRepository.StationMapping>> known =
            lookups.mappingsByLine().computeIfAbsent(lineId, ignored -> new ConcurrentHashMap<>());
        List<String> unknown = stopIds.stream().filter(stopId -> !known.containsKey(stopId)).toList();
        if (!unknown.isEmpty()) {
            Map<String, GtfsScheduleReadRepository.StationMapping> found = new LinkedHashMap<>();
            for (GtfsScheduleReadRepository.StationMapping mapping
                : repository.findStationMappings(lookups.importId(), lineId, unknown)) {
                found.putIfAbsent(mapping.stopId(), mapping);
            }
            unknown.forEach(stopId -> known.put(stopId, Optional.ofNullable(found.get(stopId))));
        }
        Map<String, GtfsScheduleReadRepository.StationMapping> mappings = new LinkedHashMap<>();
        for (String stopId : stopIds) {
            known.get(stopId).ifPresent(mapping -> mappings.put(stopId, mapping));
        }
        return mappings;
    }

    private List<String> distinctStopIds(List<GtfsRtSubwayTripUpdate> trips) {
        Set<String> stopIds = new LinkedHashSet<>();
        for (GtfsRtSubwayTripUpdate trip : trips) {
            for (GtfsRtSubwayStopTimeUpdate update : trip.stopUpdates()) {
                stopIds.add(update.stopId());
            }
        }
        return List.copyOf(stopIds);
    }

    private List<PendingArrival> fillKnownSkippedStops(
        GtfsRtSubwayTripUpdate trip,
        List<PendingArrival> tripArrivals
    ) {
        if (!"line-1".equals(trip.lineId()) || tripArrivals.size() < 2) {
            return tripArrivals;
        }

        List<PendingArrival> resolved = new ArrayList<>();
        for (int index = 0; index < tripArrivals.size(); index++) {
            PendingArrival current = tripArrivals.get(index);
            resolved.add(current);
            if (index == tripArrivals.size() - 1) {
                continue;
            }

            PendingArrival next = tripArrivals.get(index + 1);
            skippedStAndrewSouthbound(current, next).ifPresent(resolved::add);
        }
        return resolved;
    }

    private Optional<PendingArrival> skippedStAndrewSouthbound(PendingArrival current, PendingArrival next) {
        if (!"osgoode".equals(current.mapping().stationId()) || !"union".equals(next.mapping().stationId())) {
            return Optional.empty();
        }
        int currentSequence = current.stopUpdate().stopSequence();
        int nextSequence = next.stopUpdate().stopSequence();
        if (nextSequence - currentSequence != 2) {
            return Optional.empty();
        }

        int missingSequence = currentSequence + 1;
        OffsetDateTime predictedAt = interpolate(
            current.stopUpdate().predictedAt(),
            next.stopUpdate().predictedAt(),
            currentSequence,
            missingSequence,
            nextSequence
        );
        return Optional.of(new PendingArrival(
            // TTC GTFS-RT currently jumps from Osgoode SB to Union and omits the static St Andrew SB stop.
            new GtfsScheduleReadRepository.StationMapping(
                "18373",
                "st-andrew",
                current.mapping().sortOrder() + 1
            ),
            new GtfsRtSubwayStopTimeUpdate("18373", missingSequence, predictedAt)
        ));
    }

    private OffsetDateTime interpolate(
        OffsetDateTime from,
        OffsetDateTime to,
        int fromSequence,
        int targetSequence,
        int toSequence
    ) {
        int sequenceSpan = toSequence - fromSequence;
        if (sequenceSpan <= 0 || !to.isAfter(from)) {
            return from;
        }
        double fraction = (targetSequence - fromSequence) / (double) sequenceSpan;
        long offsetSeconds = Math.round(Duration.between(from, to).toSeconds() * fraction);
        return from.plusSeconds(offsetSeconds);
    }

    private Map<StationStepKey, String> segmentDirections() {
        Map<StationStepKey, String> directions = new LinkedHashMap<>();
        for (LineSegmentEntity segment : emptyWhenNull(lineSegmentRepository.findAllByOrderBySortOrderAsc())) {
            String forwardDirection = titleDirection(segment.getForwardDirection());
            if (forwardDirection.isBlank()) {
                continue;
            }
            directions.put(
                new StationStepKey(segment.getLineId(), segment.getStationAId(), segment.getStationBId()),
                forwardDirection
            );
            directions.put(
                new StationStepKey(segment.getLineId(), segment.getStationBId(), segment.getStationAId()),
                opposite(forwardDirection)
            );
        }
        return directions;
    }

    private String platformDirection(
        GtfsRtSubwayTripUpdate trip,
        List<PendingArrival> tripArrivals,
        int index,
        Map<StationStepKey, String> segmentDirections
    ) {
        PendingArrival current = tripArrivals.get(index);
        if ("line-1".equals(trip.lineId()) && "union".equals(current.mapping().stationId())) {
            return trip.direction();
        }

        for (int nextIndex = index + 1; nextIndex < tripArrivals.size(); nextIndex++) {
            PendingArrival next = tripArrivals.get(nextIndex);
            if (next.mapping().stationId().equals(current.mapping().stationId())) {
                continue;
            }
            String direction = segmentDirections.get(new StationStepKey(
                trip.lineId(),
                current.mapping().stationId(),
                next.mapping().stationId()
            ));
            if (direction != null) {
                return direction;
            }
            break;
        }

        for (int previousIndex = index - 1; previousIndex >= 0; previousIndex--) {
            PendingArrival previous = tripArrivals.get(previousIndex);
            if (previous.mapping().stationId().equals(current.mapping().stationId())) {
                continue;
            }
            String direction = segmentDirections.get(new StationStepKey(
                trip.lineId(),
                previous.mapping().stationId(),
                current.mapping().stationId()
            ));
            if (direction != null) {
                return direction;
            }
            break;
        }

        return trip.direction();
    }

    private List<LineSegmentEntity> emptyWhenNull(List<LineSegmentEntity> segments) {
        return segments == null ? List.of() : segments;
    }

    private String titleDirection(String direction) {
        String normalized = normalize(direction);
        return switch (normalized) {
            case "northbound" -> "Northbound";
            case "southbound" -> "Southbound";
            case "eastbound" -> "Eastbound";
            case "westbound" -> "Westbound";
            default -> "";
        };
    }

    private String opposite(String direction) {
        return switch (direction) {
            case "Northbound" -> "Southbound";
            case "Southbound" -> "Northbound";
            case "Eastbound" -> "Westbound";
            case "Westbound" -> "Eastbound";
            default -> "";
        };
    }

    private String normalize(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
    }

    private record PendingArrival(
        GtfsScheduleReadRepository.StationMapping mapping,
        GtfsRtSubwayStopTimeUpdate stopUpdate
    ) {}

    private record StationStepKey(String lineId, String fromStationId, String toStationId) {}

    private record StaticLookups(
        long importId,
        Map<StationStepKey, String> segmentDirections,
        Map<String, Map<String, Optional<GtfsScheduleReadRepository.StationMapping>>> mappingsByLine
    ) {}
}
