package com.calebhabesh.linewatch.station;

import com.calebhabesh.linewatch.alert.AlertDashboardService;
import com.calebhabesh.linewatch.arrival.ArrivalPrediction;
import com.calebhabesh.linewatch.arrival.ArrivalService;
import com.calebhabesh.linewatch.cache.DashboardCacheProperties;
import com.calebhabesh.linewatch.cache.DashboardCacheService;
import com.calebhabesh.linewatch.ingestion.IngestionFreshness;
import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeService;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import tools.jackson.core.type.TypeReference;

@Service
public class StationService {
    private static final String DATA_MODE = "seeded-demo";
    private static final String DEMO_ARRIVALS_DISCLAIMER =
        "Station details use seeded backend data. Arrivals are demo placeholders, not live TTC predictions.";
    private static final String SCHEDULED_ARRIVALS_DISCLAIMER =
        "Scheduled arrivals use TTC timetable data and are not live train predictions.";
    private static final String UNAVAILABLE_ARRIVALS_DISCLAIMER =
        "Scheduled arrival data is currently unavailable. Arrival predictions are not live TTC predictions.";
    private static final String LIVE_ARRIVALS_DISCLAIMER =
        "Arrival predictions are source-labeled and may be affected by active TTC service alerts.";
    static final String STATION_SUMMARIES_CACHE_KEY = "stations:ttc:all";
    static final String PLANNED_CLOSURE_TITLES_CACHE_KEY = "station-detail:ttc:planned-closure-titles";
    static final String REDUCED_SPEED_ZONES_CACHE_KEY = "station-detail:ttc:reduced-speed-zones";
    private static final TypeReference<StationResponses.StationListResponse> STATION_SUMMARIES_TYPE =
        new TypeReference<>() {};
    private static final TypeReference<Map<String, String>> PLANNED_CLOSURE_TITLES_TYPE =
        new TypeReference<>() {};
    private static final TypeReference<List<AlertDashboardService.ReducedSpeedZoneDto>> REDUCED_SPEED_ZONES_TYPE =
        new TypeReference<>() {};
    private static final StationResponses.StationAccessOutageCountsResponse ZERO_ACCESS_OUTAGE_COUNTS =
        new StationResponses.StationAccessOutageCountsResponse(0, 0);

    private final StationRepository stationRepository;
    private final TransitLineRepository transitLineRepository;
    private final StationLineRepository stationLineRepository;
    private final StationAccessStatusRepository accessStatusRepository;
    private final StationImpactRepository impactRepository;
    private final StationLiveReadRepository liveReadRepository;
    private final IngestionFreshness ingestionFreshness;
    private final ArrivalService arrivalService;
    private final AlertDashboardService alertDashboardService;
    private final TtcStationNoticeService stationNoticeService;
    private final DashboardCacheService cache;
    private final DashboardCacheProperties cacheProperties;
    private final ConcurrentHashMap<String, StationTopology> stationTopologyCache = new ConcurrentHashMap<>();

    public StationService(
        StationRepository stationRepository,
        TransitLineRepository transitLineRepository,
        StationLineRepository stationLineRepository,
        StationAccessStatusRepository accessStatusRepository,
        StationImpactRepository impactRepository,
        StationLiveReadRepository liveReadRepository,
        IngestionFreshness ingestionFreshness,
        ArrivalService arrivalService,
        AlertDashboardService alertDashboardService,
        TtcStationNoticeService stationNoticeService
    ) {
        this(
            stationRepository,
            transitLineRepository,
            stationLineRepository,
            accessStatusRepository,
            impactRepository,
            liveReadRepository,
            ingestionFreshness,
            arrivalService,
            alertDashboardService,
            stationNoticeService,
            null,
            null
        );
    }

    @Autowired
    public StationService(
        StationRepository stationRepository,
        TransitLineRepository transitLineRepository,
        StationLineRepository stationLineRepository,
        StationAccessStatusRepository accessStatusRepository,
        StationImpactRepository impactRepository,
        StationLiveReadRepository liveReadRepository,
        IngestionFreshness ingestionFreshness,
        ArrivalService arrivalService,
        AlertDashboardService alertDashboardService,
        TtcStationNoticeService stationNoticeService,
        @Autowired(required = false) DashboardCacheService cache,
        @Autowired(required = false) DashboardCacheProperties cacheProperties
    ) {
        this.stationRepository = stationRepository;
        this.transitLineRepository = transitLineRepository;
        this.stationLineRepository = stationLineRepository;
        this.accessStatusRepository = accessStatusRepository;
        this.impactRepository = impactRepository;
        this.liveReadRepository = liveReadRepository;
        this.ingestionFreshness = ingestionFreshness;
        this.arrivalService = arrivalService;
        this.alertDashboardService = alertDashboardService;
        this.stationNoticeService = stationNoticeService;
        this.cache = cache;
        this.cacheProperties = cacheProperties;
    }

    public StationResponses.StationListResponse stationSummaries() {
        return stationSummaries(null, null, null, null, null, null, null, null, null, null);
    }

    public StationResponses.StationListResponse stationSummaries(
        Boolean wheelchair,
        Boolean elevator,
        Boolean washroom,
        Boolean parking,
        String lineId,
        String query
    ) {
        return stationSummaries(wheelchair, elevator, washroom, parking, null, null, null, null, lineId, query);
    }

    public StationResponses.StationListResponse stationSummaries(
        Boolean wheelchair,
        Boolean elevator,
        Boolean washroom,
        Boolean parking,
        Boolean bicycleLockup,
        Boolean bicycleRepair,
        Boolean bikeShare,
        Boolean ppudo,
        String lineId,
        String query
    ) {
        StationResponses.StationListResponse unfiltered = cachedStationSummaries();
        boolean hasLineFilter = lineId != null && !lineId.isBlank();
        boolean hasQueryFilter = query != null && !query.isBlank();
        if (!Boolean.TRUE.equals(wheelchair)
            && !Boolean.TRUE.equals(elevator)
            && !Boolean.TRUE.equals(washroom)
            && !Boolean.TRUE.equals(parking)
            && !Boolean.TRUE.equals(bicycleLockup)
            && !Boolean.TRUE.equals(bicycleRepair)
            && !Boolean.TRUE.equals(bikeShare)
            && !Boolean.TRUE.equals(ppudo)
            && !hasLineFilter
            && !hasQueryFilter) {
            return unfiltered;
        }

        String normalizedQuery = hasQueryFilter ? query.toLowerCase().trim() : null;
        List<StationResponses.StationSummaryResponse> filtered = unfiltered.stations().stream()
            .filter(summary -> {
                if (Boolean.TRUE.equals(wheelchair) && !summary.wheelchairAccessible()) return false;
                if (Boolean.TRUE.equals(elevator) && !summary.hasElevator()) return false;
                if (Boolean.TRUE.equals(washroom) && !summary.hasWashroom()) return false;
                if (Boolean.TRUE.equals(parking) && !summary.hasParking()) return false;
                if (Boolean.TRUE.equals(bicycleLockup) && !summary.hasBicycleLockup()) return false;
                if (Boolean.TRUE.equals(bicycleRepair) && !summary.hasBicycleRepair()) return false;
                if (Boolean.TRUE.equals(bikeShare) && !summary.hasBikeShare()) return false;
                if (Boolean.TRUE.equals(ppudo) && !summary.hasPpudo()) return false;
                if (hasLineFilter && !summary.lineIds().contains(lineId)) return false;
                if (normalizedQuery != null && !summary.name().toLowerCase().contains(normalizedQuery)) return false;
                return true;
            })
            .toList();

        return new StationResponses.StationListResponse(unfiltered.generatedAt(), filtered);
    }

    private StationResponses.StationListResponse cachedStationSummaries() {
        if (cache == null || cacheProperties == null) {
            return loadUnfilteredStationSummaries();
        }
        return cache.getOrCompute(
            STATION_SUMMARIES_CACHE_KEY,
            STATION_SUMMARIES_TYPE,
            cacheProperties.getAlertsTtl(),
            this::loadUnfilteredStationSummaries
        );
    }

    private StationResponses.StationListResponse loadUnfilteredStationSummaries() {
        List<StationEntity> stations = stationRepository.findAllByOrderBySortOrderAscNameAsc();
        Map<String, List<StationLineEntity>> stationLinesByStation = stationLineRepository.findAllByOrderByStationIdAscSortOrderAsc()
            .stream()
            .collect(Collectors.groupingBy(StationLineEntity::getStationId));
        boolean dashboardFresh = ingestionFreshness.isDashboardFresh();
        Map<String, StationResponses.StationAccessOutageCountsResponse> accessOutageCountsByStation = dashboardFresh
            ? accessOutageCounts(liveReadRepository.findActiveOutageCountsByStationId())
            : Map.of();
        Map<String, String> accessByStation = dashboardFresh
            ? statuses(accessOutageCountsByStation.keySet(), "outage")
            : accessStatusRepository.findAll()
                .stream()
                .collect(Collectors.toMap(
                    StationAccessStatusEntity::getStationId,
                    StationAccessStatusEntity::getStatus,
                    (existing, replacement) -> existing
                ));
        Map<String, Boolean> activeImpactByStation = dashboardFresh
            ? flags(liveReadRepository.findStationIdsWithActiveAlerts())
            : impactRepository.findAll()
                .stream()
                .collect(Collectors.toMap(
                    StationImpactEntity::getStationId,
                    impact -> impact.getType().equals("active-alert"),
                    Boolean::logicalOr
                ));

        List<StationResponses.StationSummaryResponse> summaries = stations.stream()
            .map(station -> {
                List<StationLineEntity> stationLines = stationLinesByStation.getOrDefault(station.getId(), List.of());
                List<String> lineIds = stationLines.stream().map(StationLineEntity::getLineId).toList();
                boolean wheelchairAccessible = stationLines.stream().anyMatch(StationLineEntity::isWheelchairAccessible);
                boolean hasElevator = stationLines.stream().anyMatch(StationLineEntity::hasElevator);
                boolean hasWashroom = station.hasWashroom();
                boolean hasParking = station.hasParking();
                boolean hasBicycleLockup = station.hasBicycleLockup();
                boolean hasBicycleRepair = station.hasBicycleRepair();
                boolean hasBikeShare = station.hasBikeShare();
                boolean hasPpudo = station.hasPpudo();

                return new StationResponses.StationSummaryResponse(
                    station.getId(),
                    station.getName(),
                    station.getMapX(),
                    station.getMapY(),
                    station.isInterchange(),
                    lineIds,
                    activeImpactByStation.getOrDefault(station.getId(), false),
                    accessByStation.getOrDefault(station.getId(), "normal"),
                    accessOutageCountsByStation.getOrDefault(station.getId(), ZERO_ACCESS_OUTAGE_COUNTS),
                    wheelchairAccessible,
                    hasElevator,
                    hasWashroom,
                    hasParking,
                    hasBicycleLockup,
                    hasBicycleRepair,
                    hasBikeShare,
                    hasPpudo
                );
            })
            .toList();

        return new StationResponses.StationListResponse(DATA_MODE, summaries);
    }

    public StationResponses.StationDetailResponse stationDetail(String id) {
        StationTopology topology = stationTopology(id);
        StationEntity station = topology.station();
        List<StationResponses.StationLineResponse> lines = topology.lines();

        boolean dashboardFresh = ingestionFreshness.isDashboardFresh();
        StationResponses.StationAccessResponse access = dashboardFresh
            ? toLiveAccessResponse(liveReadRepository.findActiveOutagesByStationId(id))
            : accessStatusRepository.findById(id)
                .map(this::toAccessResponse)
                .orElse(new StationResponses.StationAccessResponse(
                    "normal",
                    "No station access advisories in demo data.",
                    "Fixture seed",
                    List.of()
                ));

        List<StationResponses.StationImpactResponse> impacts = dashboardFresh
            ? toLiveImpactResponses(id)
            : impactRepository.findByStationIdOrderBySortOrderAsc(id)
                .stream()
                .map(this::toImpactResponse)
                .toList();

        List<ArrivalPrediction> predictions = arrivalService.arrivalsFor(station.getId(), lines);
        List<StationResponses.StationArrivalResponse> arrivals = predictions.stream()
            .map(pred -> new StationResponses.StationArrivalResponse(
                pred.lineId(),
                pred.direction(),
                pred.minutes(),
                pred.predictedAt(),
                pred.label(),
                pred.source(),
                pred.status()
            ))
            .toList();

        String arrivalsSource = arrivalSourceFor(predictions);

        List<StationResponses.StationNoticeResponse> notices = stationNoticeService.currentForStation(id).stream()
            .map(notice -> new StationResponses.StationNoticeResponse(
                notice.id(),
                notice.category(),
                notice.title(),
                notice.summary(),
                notice.sourceUrl(),
                notice.effectiveStart(),
                notice.effectiveEnd(),
                notice.sourceUpdatedAt(),
                notice.lastVerifiedAt(),
                notice.source()
            ))
            .toList();

        return new StationResponses.StationDetailResponse(
            station.getId(),
            station.getName(),
            station.getMapX(),
            station.getMapY(),
            station.isInterchange(),
            lines,
            access,
            impacts,
            notices,
            arrivals,
            arrivalsSource,
            toArrivalContext(impacts),
            DATA_MODE,
            disclaimerFor(predictions),
            station.hasWashroom(),
            station.hasParking(),
            station.hasBicycleLockup(),
            station.hasBicycleRepair(),
            station.hasBikeShare(),
            station.hasPpudo()
        );
    }

    private StationTopology stationTopology(String id) {
        StationTopology cached = id != null ? stationTopologyCache.get(id) : null;
        if (cached != null) {
            return cached;
        }
        StationEntity station = stationRepository.findById(id)
            .orElseThrow(() -> new StationNotFoundException(id));

        List<StationLineEntity> stationLines = stationLineRepository.findByStationIdOrderBySortOrderAsc(id);
        List<String> lineIds = stationLines.stream().map(StationLineEntity::getLineId).toList();
        Map<String, TransitLineEntity> linesById = transitLineRepository.findAllById(lineIds)
            .stream()
            .collect(Collectors.toMap(TransitLineEntity::getId, Function.identity()));

        List<StationResponses.StationLineResponse> lines = stationLines.stream()
            .map(stationLine -> toLineResponse(stationLine, linesById.get(stationLine.getLineId())))
            .sorted(Comparator.comparing(StationResponses.StationLineResponse::id))
            .toList();

        StationTopology resolved = new StationTopology(station, lines);
        if (id != null) {
            stationTopologyCache.putIfAbsent(id, resolved);
        }
        return resolved;
    }

    private String disclaimerFor(List<ArrivalPrediction> predictions) {
        if (predictions.stream().anyMatch(prediction -> prediction.status().equals("live"))) {
            return LIVE_ARRIVALS_DISCLAIMER;
        }
        if (predictions.stream().anyMatch(prediction -> prediction.status().equals("scheduled"))) {
            return SCHEDULED_ARRIVALS_DISCLAIMER;
        }
        if (predictions.stream().anyMatch(prediction -> prediction.status().equals("unavailable"))) {
            return UNAVAILABLE_ARRIVALS_DISCLAIMER;
        }
        return DEMO_ARRIVALS_DISCLAIMER;
    }

    private String arrivalSourceFor(List<ArrivalPrediction> predictions) {
        if (predictions.isEmpty()) {
            return "Arrival source unavailable";
        }
        String joined = predictions.stream()
            .map(ArrivalPrediction::source)
            .filter(source -> source != null && !source.isBlank())
            .distinct()
            .collect(java.util.stream.Collectors.joining(" / "));
        return joined.isBlank() ? "Arrival source unavailable" : joined;
    }

    private StationResponses.StationArrivalContextResponse toArrivalContext(
        List<StationResponses.StationImpactResponse> impacts
    ) {
        return impacts.stream()
            .filter(impact -> impact.type().equals("active-alert") || impact.type().equals("planned-closure"))
            .findFirst()
            .map(impact -> new StationResponses.StationArrivalContextResponse(
                true,
                "Schedule may be disrupted",
                impact.title(),
                impact.severity(),
                impact.source()
            ))
            .orElse(new StationResponses.StationArrivalContextResponse(
                false,
                "Schedule active",
                "No active service impacts linked to this station.",
                "normal",
                "LineWatchTO"
            ));
    }

    private StationResponses.StationLineResponse toLineResponse(
        StationLineEntity stationLine,
        TransitLineEntity line
    ) {
        if (line == null) {
            throw new IllegalStateException("Station line references unknown transit line: " + stationLine.getLineId());
        }

        return new StationResponses.StationLineResponse(
            line.getId(),
            line.getNumber(),
            line.getName(),
            line.getColor(),
            stationLine.getPlatformLabel(),
            stationLine.isWheelchairAccessible(),
            stationLine.hasElevator()
        );
    }

    private StationResponses.StationAccessResponse toAccessResponse(StationAccessStatusEntity access) {
        return new StationResponses.StationAccessResponse(
            access.getStatus(),
            access.getSummary(),
            access.getUpdatedAgo(),
            List.of()
        );
    }

    private StationResponses.StationAccessResponse toLiveAccessResponse(
        List<StationLiveReadRepository.FacilityOutage> outages
    ) {
        List<StationResponses.StationFacilityOutageResponse> responses = outages.stream()
            .map(outage -> new StationResponses.StationFacilityOutageResponse(
                outage.id(),
                outage.assetType(),
                outage.title(),
                outage.description(),
                outage.cause(),
                outage.updatedAt(),
                "TTC Live Alerts"
            ))
            .toList();
        String summary = responses.isEmpty()
            ? "No active TTC accessibility outages are linked to this station."
            : responses.size() + " active TTC accessibility "
                + (responses.size() == 1 ? "outage is" : "outages are")
                + " linked to this station.";
        return new StationResponses.StationAccessResponse(
            responses.isEmpty() ? "normal" : "outage",
            summary,
            "TTC Live Alerts",
            responses
        );
    }

    private StationResponses.StationImpactResponse toImpactResponse(StationImpactEntity impact) {
        return new StationResponses.StationImpactResponse(
            impact.getId(),
            impact.getType(),
            impact.getSeverity(),
            impact.getTitle(),
            impact.getSummary(),
            impact.getUpdatedAgo(),
            null,
            impact.getSource()
        );
    }

    private StationResponses.StationImpactResponse toImpactResponse(
        StationLiveReadRepository.LinkedAlert alert,
        String plannedClosureTitle
    ) {
        return new StationResponses.StationImpactResponse(
            alert.id(),
            alert.type(),
            alert.severity(),
            plannedClosureTitle == null ? alert.title() : plannedClosureTitle,
            alert.description(),
            null,
            alert.updatedAt(),
            alertSourceLabel(alert.sourceAlertType())
        );
    }

    private String alertSourceLabel(String sourceAlertType) {
        return "GTFS-RT".equalsIgnoreCase(sourceAlertType)
            ? "TTC GTFS-RT"
            : "TTC Live Alerts";
    }

    private List<StationResponses.StationImpactResponse> toLiveImpactResponses(String stationId) {
        List<StationLiveReadRepository.LinkedAlert> alerts = liveReadRepository.findActiveAlertsByStationId(stationId);
        if (alerts.isEmpty()) {
            return List.of();
        }
        boolean hasPlannedClosure = false;
        boolean hasNonPlannedAlert = false;
        for (StationLiveReadRepository.LinkedAlert alert : alerts) {
            if (isPlannedClosure(alert)) {
                hasPlannedClosure = true;
            } else {
                hasNonPlannedAlert = true;
            }
            if (hasPlannedClosure && hasNonPlannedAlert) {
                break;
            }
        }
        Map<String, String> plannedClosureTitlesById = hasPlannedClosure
            ? cachedPlannedClosureTitlesById()
            : Map.of();
        List<AlertDashboardService.ReducedSpeedZoneDto> reducedSpeedZones = hasNonPlannedAlert
            ? cachedReducedSpeedZones()
            : List.of();
        return toDistinctLiveImpactResponses(
            alerts,
            plannedClosureTitlesById,
            reducedSpeedZones
        );
    }

    private Map<String, String> cachedPlannedClosureTitlesById() {
        if (cache == null || cacheProperties == null) {
            return alertDashboardService.dashboardVisiblePlannedClosureTitlesById();
        }
        return cache.getOrCompute(
            PLANNED_CLOSURE_TITLES_CACHE_KEY,
            PLANNED_CLOSURE_TITLES_TYPE,
            cacheProperties.getAlertsTtl(),
            alertDashboardService::dashboardVisiblePlannedClosureTitlesById
        );
    }

    private List<AlertDashboardService.ReducedSpeedZoneDto> cachedReducedSpeedZones() {
        if (cache == null || cacheProperties == null) {
            return alertDashboardService.reducedSpeedZones();
        }
        return cache.getOrCompute(
            REDUCED_SPEED_ZONES_CACHE_KEY,
            REDUCED_SPEED_ZONES_TYPE,
            cacheProperties.getAlertsTtl(),
            alertDashboardService::reducedSpeedZones
        );
    }

    private List<StationResponses.StationImpactResponse> toDistinctLiveImpactResponses(
        List<StationLiveReadRepository.LinkedAlert> alerts,
        Map<String, String> plannedClosureTitlesById,
        List<AlertDashboardService.ReducedSpeedZoneDto> reducedSpeedZones
    ) {
        Map<String, AlertDashboardService.ReducedSpeedZoneDto> reducedSpeedZoneBySourceAlertId =
            reducedSpeedZones.stream()
                .flatMap(zone -> zone.sourceAlertIds().stream().map(sourceAlertId -> Map.entry(sourceAlertId, zone)))
                .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
        Map<String, StationResponses.StationImpactResponse> impactsByIdentity = new LinkedHashMap<>();
        for (StationLiveReadRepository.LinkedAlert alert : alerts) {
            if (isPlannedClosure(alert) && !plannedClosureTitlesById.containsKey(alert.id())) {
                continue;
            }
            AlertDashboardService.ReducedSpeedZoneDto reducedSpeedZone =
                reducedSpeedZoneBySourceAlertId.get(alert.id());
            StationResponses.StationImpactResponse response = toImpactResponse(
                alert,
                plannedClosureTitlesById.get(alert.id())
            );
            if (reducedSpeedZone != null) {
                response = toReducedSpeedZoneImpactResponse(response, reducedSpeedZone);
            }
            impactsByIdentity.putIfAbsent(stationImpactIdentity(response, reducedSpeedZone), response);
        }
        return List.copyOf(impactsByIdentity.values());
    }

    private StationResponses.StationImpactResponse toReducedSpeedZoneImpactResponse(
        StationResponses.StationImpactResponse sourceImpact,
        AlertDashboardService.ReducedSpeedZoneDto reducedSpeedZone
    ) {
        return new StationResponses.StationImpactResponse(
            reducedSpeedZone.id(),
            sourceImpact.type(),
            sourceImpact.severity(),
            sourceImpact.title(),
            sourceImpact.summary(),
            sourceImpact.updatedAgo(),
            reducedSpeedZone.updatedAt() == null ? sourceImpact.updatedAt() : reducedSpeedZone.updatedAt(),
            reducedSpeedZone.source() == null || reducedSpeedZone.source().isBlank()
                ? sourceImpact.source()
                : reducedSpeedZone.source()
        );
    }

    private boolean isPlannedClosure(StationLiveReadRepository.LinkedAlert alert) {
        return "planned-closure".equals(alert.type());
    }

    private String stationImpactIdentity(
        StationResponses.StationImpactResponse impact,
        AlertDashboardService.ReducedSpeedZoneDto reducedSpeedZone
    ) {
        if (reducedSpeedZone != null) {
            return "reduced-speed-zone|" + reducedSpeedZone.id();
        }
        if (impact.type().equals("planned-closure")) {
            String title = normalizedImpactText(impact.title());
            String fallbackSummary = normalizedImpactText(impact.summary());
            return "planned-closure|"
                + normalizedImpactText(impact.severity())
                + "|"
                + (title.isBlank() ? fallbackSummary : title);
        }
        return "source-alert|" + impact.id();
    }

    private String normalizedImpactText(String value) {
        if (value == null) {
            return "";
        }
        return value.trim().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
    }

    private Map<String, String> statuses(Set<String> stationIds, String status) {
        return stationIds.stream().collect(Collectors.toMap(Function.identity(), ignored -> status));
    }

    private Map<String, Boolean> flags(Set<String> stationIds) {
        return stationIds.stream().collect(Collectors.toMap(Function.identity(), ignored -> true));
    }

    private Map<String, StationResponses.StationAccessOutageCountsResponse> accessOutageCounts(
        List<StationLiveReadRepository.FacilityOutageCount> outageCounts
    ) {
        Map<String, int[]> countsByStation = new HashMap<>();
        for (StationLiveReadRepository.FacilityOutageCount outageCount : outageCounts) {
            int[] counts = countsByStation.computeIfAbsent(outageCount.stationId(), ignored -> new int[2]);
            if (outageCount.assetType().equals("elevator")) {
                counts[0] = outageCount.count();
            } else if (outageCount.assetType().equals("escalator")) {
                counts[1] = outageCount.count();
            }
        }

        return countsByStation.entrySet().stream()
            .collect(Collectors.toMap(
                Map.Entry::getKey,
                entry -> new StationResponses.StationAccessOutageCountsResponse(entry.getValue()[0], entry.getValue()[1])
            ));
    }

    private record StationTopology(
        StationEntity station,
        List<StationResponses.StationLineResponse> lines
    ) {}
}
