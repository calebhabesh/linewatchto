package com.calebhabesh.linewatch.account;

import com.calebhabesh.linewatch.commute.CommuteImpactService;
import com.calebhabesh.linewatch.commute.CommutePathService;
import com.calebhabesh.linewatch.commute.CommuteResponses;
import com.calebhabesh.linewatch.regional.RegionalCommuteImpactService;
import com.calebhabesh.linewatch.regional.RegionalCommutePathService;
import com.calebhabesh.linewatch.regional.RegionalNetworkCatalog;
import com.calebhabesh.linewatch.station.StationEntity;
import com.calebhabesh.linewatch.station.StationRepository;
import com.calebhabesh.linewatch.station.StationResponses;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SavedCommuteService {
    private static final int MAX_LABEL_LENGTH = 120;
    private static final int MAX_STATION_ID_LENGTH = 80;
    private static final int ALL_DAYS_MASK = 127;
    private static final int MAX_DAY_MASK = 127;
    private static final int MINUTE_MIN = 0;
    private static final int MINUTE_MAX = 1439;

    private final SavedCommuteRepository commuteRepository;
    private final StationRepository stationRepository;
    private final CommutePathService commutePathService;
    private final CommuteImpactService commuteImpactService;
    private final RegionalCommutePathService regionalCommutePathService;
    private final RegionalCommuteImpactService regionalCommuteImpactService;
    private final Clock clock;

    @Autowired
    public SavedCommuteService(
        SavedCommuteRepository commuteRepository,
        StationRepository stationRepository,
        CommutePathService commutePathService,
        CommuteImpactService commuteImpactService,
        RegionalCommutePathService regionalCommutePathService,
        RegionalCommuteImpactService regionalCommuteImpactService
    ) {
        this(
            commuteRepository, stationRepository, commutePathService, commuteImpactService,
            regionalCommutePathService, regionalCommuteImpactService, Clock.systemUTC()
        );
    }

    SavedCommuteService(
        SavedCommuteRepository commuteRepository,
        StationRepository stationRepository,
        CommutePathService commutePathService,
        CommuteImpactService commuteImpactService,
        Clock clock
    ) {
        this(commuteRepository, stationRepository, commutePathService, commuteImpactService, null, null, clock);
    }

    SavedCommuteService(
        SavedCommuteRepository commuteRepository,
        StationRepository stationRepository,
        CommutePathService commutePathService,
        CommuteImpactService commuteImpactService,
        RegionalCommutePathService regionalCommutePathService,
        RegionalCommuteImpactService regionalCommuteImpactService,
        Clock clock
    ) {
        this.commuteRepository = commuteRepository;
        this.stationRepository = stationRepository;
        this.commutePathService = commutePathService;
        this.commuteImpactService = commuteImpactService;
        this.regionalCommutePathService = regionalCommutePathService;
        this.regionalCommuteImpactService = regionalCommuteImpactService;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public AccountResponses.SavedCommuteListResponse list(AccountEntity account) {
        List<SavedCommuteEntity> commutes = commuteRepository.findByAccountIdOrderByCreatedAtAsc(account.getId());
        List<String> stationIds = commutes.stream()
            .filter(commute -> "ttc".equals(commute.getNetworkId()))
            .flatMap(commute -> java.util.stream.Stream.of(
                commute.getOriginStationId(), commute.getDestinationStationId(), commute.getViaStationId()))
            .filter(java.util.Objects::nonNull)
            .distinct()
            .toList();
        Map<String, String> stationNamesByKey = stationRepository.findAllById(stationIds)
            .stream()
            .collect(Collectors.toMap(station -> stationKey("ttc", station.getId()), StationEntity::getName));
        commutes.stream()
            .filter(commute -> "regional".equals(commute.getNetworkId()))
            .flatMap(commute -> List.of(commute.getOriginStationId(), commute.getDestinationStationId()).stream())
            .distinct()
            .forEach(stationId -> RegionalNetworkCatalog.station(stationId).ifPresent(station ->
                stationNamesByKey.put(stationKey("regional", stationId), station.name())
            ));
        return new AccountResponses.SavedCommuteListResponse(
            commutes.stream()
                .map(commute -> toResponse(commute, stationNamesByKey))
                .toList()
        );
    }

    @Transactional
    public AccountResponses.SavedCommuteResponse create(AccountEntity account, CreateSavedCommuteRequest request) {
        commuteRepository.lockCommuteOwner(account.getId());
        String originId = normalizeStationId(request.originStationId());
        String destinationId = normalizeStationId(request.destinationStationId());
        String networkId = normalizeNetworkId(request.networkId());
        validateLabelLength(request.label());
        if (originId.equals(destinationId)) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "same_station", "Choose two different stations for this commute.");
        }
        String originName = stationName(networkId, originId, "unknown_origin_station", "Origin station is not mapped.");
        String destinationName = stationName(networkId, destinationId, "unknown_destination_station", "Destination station is not mapped.");
        if (commuteRepository.existsByAccountIdAndNetworkIdAndOriginStationIdAndDestinationStationId(account.getId(), networkId, originId, destinationId)) {
            throw new AccountException(HttpStatus.CONFLICT, "commute_exists", "That commute is already saved.");
        }

        Instant now = clock.instant();
        String label = normalizeLabel(request.label(), originName, destinationName);
        validateUniqueName(account.getId(), label, null);
        boolean watchReturnTrip = request.watchReturnTrip() == null || request.watchReturnTrip();
        String viaId = normalizeViaStationId(networkId, request.viaStationId(), originId, destinationId);
        SavedCommuteEntity commute = SavedCommuteEntity.create(
            nextId(),
            account,
            label,
            networkId,
            originId,
            destinationId,
            watchReturnTrip,
            now
        );
        commute.updateViaStation(viaId, now);
        applyNotificationRule(commute, request.notificationRule(), now);
        requireViaRoute(commute);
        commute = commuteRepository.save(commute);
        return toResponse(commute, namesWithVia(networkId, originId, originName, destinationId, destinationName, viaId));
    }

    @Transactional
    public AccountResponses.SavedCommuteResponse updateRoute(
        AccountEntity account,
        String commuteId,
        UpdateSavedCommuteRequest request
    ) {
        commuteRepository.lockCommuteOwner(account.getId());
        SavedCommuteEntity commute = commuteRepository.findByIdAndAccountId(commuteId, account.getId())
            .orElseThrow(() -> new AccountException(HttpStatus.NOT_FOUND, "commute_not_found", "Commute was not found."));
        String originId = normalizeStationId(request.originStationId());
        String destinationId = normalizeStationId(request.destinationStationId());
        if (originId.equals(destinationId)) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "same_station", "Choose two different stations for this commute.");
        }
        String networkId = commute.getNetworkId();
        String originName = stationName(networkId, originId, "unknown_origin_station", "Origin station is not mapped.");
        String destinationName = stationName(networkId, destinationId, "unknown_destination_station", "Destination station is not mapped.");
        boolean duplicate = (!originId.equals(commute.getOriginStationId()) || !destinationId.equals(commute.getDestinationStationId()))
            && commuteRepository.existsByAccountIdAndNetworkIdAndOriginStationIdAndDestinationStationId(
                account.getId(), networkId, originId, destinationId
            );
        if (duplicate) {
            throw new AccountException(HttpStatus.CONFLICT, "commute_exists", "That commute is already saved.");
        }
        String label = normalizeLabel(request.label(), originName, destinationName);
        // Preserve existing names (including legacy duplicates) on unrelated route edits.
        if (!commute.getLabel().trim().equalsIgnoreCase(label)) {
            validateUniqueName(account.getId(), label, commuteId);
        }
        boolean watchReturnTrip = request.watchReturnTrip() == null ? commute.isWatchReturnTrip() : request.watchReturnTrip();
        // Null keeps the via station; an empty value clears it.
        String viaId = request.viaStationId() == null
            ? (commute.getViaStationId() == null || commute.getViaStationId().equals(originId)
                || commute.getViaStationId().equals(destinationId) ? null : commute.getViaStationId())
            : normalizeViaStationId(networkId, request.viaStationId(), originId, destinationId);
        Instant now = clock.instant();
        commute.updateRoute(label, originId, destinationId, watchReturnTrip, now);
        commute.updateViaStation(viaId, now);
        requireViaRoute(commute);
        commute = commuteRepository.save(commute);
        return toResponse(commute, namesWithVia(networkId, originId, originName, destinationId, destinationName, viaId));
    }

    @Transactional
    public AccountResponses.SavedCommuteResponse updateNotificationRule(
        AccountEntity account,
        String commuteId,
        SavedCommuteNotificationRuleRequest request
    ) {
        SavedCommuteEntity commute = commuteRepository.findByIdAndAccountId(commuteId, account.getId())
            .orElseThrow(() -> new AccountException(HttpStatus.NOT_FOUND, "commute_not_found", "Commute was not found."));
        applyNotificationRule(commute, request, clock.instant());
        commute = commuteRepository.save(commute);

        return toResponse(commute, stationNames(commute));
    }

    @Transactional
    public void delete(AccountEntity account, String commuteId) {
        SavedCommuteEntity commute = commuteRepository.findByIdAndAccountId(commuteId, account.getId())
            .orElseThrow(() -> new AccountException(HttpStatus.NOT_FOUND, "commute_not_found", "Commute was not found."));
        commuteRepository.delete(commute);
    }

    private AccountResponses.SavedCommuteResponse toResponse(SavedCommuteEntity commute, Map<String, String> stationsById) {
        String networkId = commute.getNetworkId();
        String originName = stationsById.getOrDefault(stationKey(networkId, commute.getOriginStationId()), commute.getOriginStationId());
        String destinationName = stationsById.getOrDefault(stationKey(networkId, commute.getDestinationStationId()), commute.getDestinationStationId());
        String viaId = commute.getViaStationId();
        String viaName = viaId == null ? null : stationsById.getOrDefault(stationKey(networkId, viaId), viaId);
        CommuteResponses.CommuteLegResponse outboundLeg = legResponse(
            commute,
            "outbound",
            commute.getOriginStationId(),
            originName,
            commute.getDestinationStationId(),
            destinationName
        );
        CommuteResponses.CommuteLegResponse returnLeg = commute.isWatchReturnTrip()
            ? legResponse(
                commute,
                "return",
                commute.getDestinationStationId(),
                destinationName,
                commute.getOriginStationId(),
                originName
            )
            : null;
        return new AccountResponses.SavedCommuteResponse(
            commute.getId(),
            commute.getLabel(),
            networkId,
            commute.getOriginStationId(),
            originName,
            commute.getDestinationStationId(),
            destinationName,
            originName + " -> " + destinationName,
            commute.isWatchReturnTrip(),
            outboundLeg,
            returnLeg,
            outboundLeg.path(),
            outboundLeg.impact(),
            notificationRuleResponse(commute),
            commute.getCreatedAt(),
            commute.getUpdatedAt(),
            viaId,
            viaName
        );
    }

    private CommuteResponses.CommuteLegResponse legResponse(
        SavedCommuteEntity commute,
        String id,
        String fromStationId,
        String fromStationName,
        String toStationId,
        String toStationName
    ) {
        CommuteResponses.PathResponse path = SavedCommuteRoutes.path(
            commute, id, commutePathService,
            "regional".equals(commute.getNetworkId()) ? requireRegionalPathService() : null);
        CommuteResponses.ImpactResponse impact = annotatedImpactFor(commute, id, path, "regional".equals(commute.getNetworkId())
            ? requireRegionalImpactService().impactFor(path)
            : commuteImpactService.impactFor(path));
        return new CommuteResponses.CommuteLegResponse(
            id,
            fromStationName + " -> " + toStationName,
            fromStationId,
            fromStationName,
            toStationId,
            toStationName,
            path,
            impact
        );
    }

    /**
     * Marks each match the route's alert-type filters leave out (ignoredByRule) and each upcoming
     * planned closure outside the leg's trip times (SavedCommuteTripTimes.outside), then
     * recounts the leg's status without the ignored ones.
     */
    private CommuteResponses.ImpactResponse annotatedImpactFor(
        SavedCommuteEntity commute,
        String legId,
        CommuteResponses.PathResponse path,
        CommuteResponses.ImpactResponse impact
    ) {
        if (impact == null || impact.matchedImpacts() == null || impact.matchedImpacts().isEmpty()) {
            return impact;
        }
        List<CommuteResponses.MatchedImpactResponse> annotatedMatches = impact.matchedImpacts().stream()
            .map(match -> match
                .withIgnoredByRule(!SavedCommuteAlertRules.dashboardMatchCounts(commute, match))
                .withOutsideTripTimes(SavedCommuteTripTimes.outside(commute, legId, match)))
            .toList();
        return commuteImpactService.responseForMatches(path, annotatedMatches);
    }

    private Map<String, String> namesWithVia(
        String networkId, String originId, String originName, String destinationId, String destinationName, String viaId
    ) {
        Map<String, String> names = new java.util.HashMap<>();
        names.put(stationKey(networkId, originId), originName);
        names.put(stationKey(networkId, destinationId), destinationName);
        if (viaId != null) {
            names.put(stationKey(networkId, viaId),
                stationName(networkId, viaId, "unknown_via_station", "Via station is not mapped."));
        }
        return names;
    }

    /** Origin, destination and via station names for a commute's response. */
    private Map<String, String> stationNames(SavedCommuteEntity commute) {
        String networkId = commute.getNetworkId();
        List<String> stationIds = java.util.stream.Stream.of(
                commute.getOriginStationId(), commute.getDestinationStationId(), commute.getViaStationId())
            .filter(java.util.Objects::nonNull)
            .distinct()
            .toList();
        if ("regional".equals(networkId)) {
            return stationIds.stream().collect(Collectors.toMap(
                stationId -> stationKey("regional", stationId),
                stationId -> RegionalNetworkCatalog.station(stationId)
                    .map(StationResponses.StationSummaryResponse::name)
                    .orElse(stationId)
            ));
        }
        return stationRepository.findAllById(stationIds)
            .stream()
            .collect(Collectors.toMap(station -> stationKey("ttc", station.getId()), StationEntity::getName));
    }

    /**
     * A via station routes TTC commutes only. It must be a rapid-transit station other than the
     * route's ends; blank clears it.
     */
    private String normalizeViaStationId(String networkId, String viaStationId, String originId, String destinationId) {
        if (viaStationId == null || viaStationId.isBlank()) {
            return null;
        }
        String viaId = viaStationId.trim();
        if (viaId.length() > MAX_STATION_ID_LENGTH) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_via_station", "Via station is not mapped.");
        }
        if (!"ttc".equals(networkId)) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "via_not_supported",
                "A via station applies to TTC commutes only.");
        }
        if (viaId.equals(originId) || viaId.equals(destinationId)) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "via_is_endpoint",
                "Choose a via station other than the origin and destination.");
        }
        if (stationRepository.findById(viaId).isEmpty() || !commutePathService.knowsStation(viaId)) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "unknown_via_station", "Via station is not mapped.");
        }
        return viaId;
    }

    /** A saved via station must leave both legs a route. */
    private void requireViaRoute(SavedCommuteEntity commute) {
        if (commute.getViaStationId() == null) {
            return;
        }
        boolean routed = SavedCommuteRoutes.path(commute, "outbound", commutePathService, null).available()
            && (!commute.isWatchReturnTrip()
                || SavedCommuteRoutes.path(commute, "return", commutePathService, null).available());
        if (!routed) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "via_unreachable",
                "No route passes through that station.");
        }
    }

    private void validateUniqueName(String accountId, String label, String excludedCommuteId) {
        boolean duplicate = commuteRepository.findByAccountIdOrderByCreatedAtAsc(accountId).stream()
            .filter(commute -> !commute.getId().equals(excludedCommuteId))
            .anyMatch(commute -> commute.getLabel().trim().equalsIgnoreCase(label));
        if (duplicate) {
            throw new AccountException(HttpStatus.CONFLICT, "commute_name_exists",
                "Commute name already exists. Choose a different name.");
        }
    }

    private String normalizeLabel(String label, String originName, String destinationName) {
        String normalized = label == null ? "" : label.trim();
        validateLabelLength(normalized);
        return normalized.isBlank() ? originName + " to " + destinationName : normalized;
    }

    private void validateLabelLength(String label) {
        String normalized = label == null ? "" : label.trim();
        if (normalized.length() > MAX_LABEL_LENGTH) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_commute_label", "Commute label must be 120 characters or less.");
        }
    }

    private String normalizeStationId(String stationId) {
        if (stationId == null || stationId.isBlank()) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "missing_station", "Choose an origin and destination station.");
        }
        String normalized = stationId.trim();
        if (normalized.length() > MAX_STATION_ID_LENGTH) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_station", "Station id must be 80 characters or less.");
        }
        return normalized;
    }

    private String normalizeNetworkId(String networkId) {
        String normalized = networkId == null || networkId.isBlank() ? "ttc" : networkId.trim().toLowerCase(java.util.Locale.CANADA);
        if (!"ttc".equals(normalized) && !"regional".equals(normalized)) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_network", "Choose TTC or GO/UP for this commute.");
        }
        return normalized;
    }

    private String stationName(String networkId, String stationId, String error, String message) {
        if ("regional".equals(networkId)) {
            return RegionalNetworkCatalog.station(stationId).map(station -> station.name())
                .orElseThrow(() -> new AccountException(HttpStatus.BAD_REQUEST, error, message));
        }
        return stationRepository.findById(stationId).map(StationEntity::getName)
            .orElseThrow(() -> new AccountException(HttpStatus.BAD_REQUEST, error, message));
    }

    private String stationKey(String networkId, String stationId) {
        return networkId + ":" + stationId;
    }

    private RegionalCommutePathService requireRegionalPathService() {
        if (regionalCommutePathService == null) throw new IllegalStateException("Regional commute routing is unavailable");
        return regionalCommutePathService;
    }

    private RegionalCommuteImpactService requireRegionalImpactService() {
        if (regionalCommuteImpactService == null) throw new IllegalStateException("Regional commute matching is unavailable");
        return regionalCommuteImpactService;
    }

    private void applyNotificationRule(
        SavedCommuteEntity commute,
        SavedCommuteNotificationRuleRequest request,
        Instant now
    ) {
        if (request == null) {
            return;
        }

        SavedCommuteNotificationScheduleRequest outboundSchedule = request.outboundSchedule();
        SavedCommuteNotificationScheduleRequest returnSchedule = request.returnSchedule();
        int legacyDayMask = validateDayMask(valueOrDefault(request.dayMask(), commute.getNotificationOutboundDayMask()));
        Integer legacyStartMinute = request.startMinute();
        Integer legacyEndMinute = request.endMinute();
        validateTimeWindow(legacyStartMinute, legacyEndMinute);

        int outboundDayMask = outboundSchedule == null
            ? legacyDayMask
            : validateDayMask(valueOrDefault(outboundSchedule.dayMask(), commute.getNotificationOutboundDayMask()));
        Integer outboundStartMinute = outboundSchedule == null ? legacyStartMinute : outboundSchedule.startMinute();
        Integer outboundEndMinute = outboundSchedule == null ? legacyEndMinute : outboundSchedule.endMinute();
        validateTimeWindow(outboundStartMinute, outboundEndMinute);

        int returnDayMask = returnSchedule == null
            ? legacyDayMask
            : validateDayMask(valueOrDefault(returnSchedule.dayMask(), commute.getNotificationReturnDayMask()));
        Integer returnStartMinute = returnSchedule == null ? legacyStartMinute : returnSchedule.startMinute();
        Integer returnEndMinute = returnSchedule == null ? legacyEndMinute : returnSchedule.endMinute();
        validateTimeWindow(returnStartMinute, returnEndMinute);

        SavedCommuteNotificationEventTypesRequest eventTypes = request.eventTypes();
        commute.updateNotificationRule(
            valueOrDefault(request.enabled(), commute.isNotificationEnabled()),
            outboundDayMask,
            outboundStartMinute,
            outboundEndMinute,
            returnDayMask,
            returnStartMinute,
            returnEndMinute,
            valueOrDefault(request.outboundEnabled(), commute.isNotificationOutboundEnabled()),
            valueOrDefault(request.returnEnabled(), commute.isNotificationReturnEnabled()),
            eventTypes == null ? commute.isNotificationSuspensionEnabled() : valueOrDefault(eventTypes.suspensions(), commute.isNotificationSuspensionEnabled()),
            eventTypes == null ? commute.isNotificationDelayEnabled() : valueOrDefault(eventTypes.delays(), commute.isNotificationDelayEnabled()),
            eventTypes == null ? commute.isNotificationTripCancellationEnabled() : valueOrDefault(eventTypes.tripCancellations(), commute.isNotificationTripCancellationEnabled()),
            eventTypes == null ? commute.isNotificationReducedSpeedZoneEnabled() : valueOrDefault(eventTypes.reducedSpeedZones(), commute.isNotificationReducedSpeedZoneEnabled()),
            eventTypes == null ? commute.isNotificationPlannedClosureEnabled() : valueOrDefault(eventTypes.plannedClosures(), commute.isNotificationPlannedClosureEnabled()),
            eventTypes == null ? commute.isNotificationRestoredEnabled() : valueOrDefault(eventTypes.serviceRestored(), commute.isNotificationRestoredEnabled()),
            now
        );
    }

    private AccountResponses.SavedCommuteNotificationRuleResponse notificationRuleResponse(SavedCommuteEntity commute) {
        return new AccountResponses.SavedCommuteNotificationRuleResponse(
            commute.isNotificationEnabled(),
            commute.getNotificationOutboundDayMask(),
            commute.getNotificationOutboundStartMinute(),
            commute.getNotificationOutboundEndMinute(),
            commute.isNotificationOutboundEnabled(),
            commute.isNotificationReturnEnabled(),
            new AccountResponses.SavedCommuteNotificationEventTypesResponse(
                commute.isNotificationSuspensionEnabled(),
                commute.isNotificationDelayEnabled(),
                commute.isNotificationTripCancellationEnabled(),
                commute.isNotificationReducedSpeedZoneEnabled(),
                commute.isNotificationPlannedClosureEnabled(),
                commute.isNotificationRestoredEnabled()
            ),
            new AccountResponses.SavedCommuteNotificationScheduleResponse(
                commute.getNotificationOutboundDayMask(),
                commute.getNotificationOutboundStartMinute(),
                commute.getNotificationOutboundEndMinute()
            ),
            new AccountResponses.SavedCommuteNotificationScheduleResponse(
                commute.getNotificationReturnDayMask(),
                commute.getNotificationReturnStartMinute(),
                commute.getNotificationReturnEndMinute()
            )
        );
    }

    private int validateDayMask(Integer dayMask) {
        int normalized = dayMask == null ? ALL_DAYS_MASK : dayMask;
        if (normalized < 0 || normalized > MAX_DAY_MASK) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_notification_days", "Notification days must be between 0 and 127.");
        }
        return normalized;
    }

    private void validateTimeWindow(Integer startMinute, Integer endMinute) {
        if (startMinute == null && endMinute == null) {
            return;
        }
        if (startMinute == null || endMinute == null) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_notification_window", "Notification start and end time must both be set or both be blank.");
        }
        if (startMinute < MINUTE_MIN || startMinute > MINUTE_MAX || endMinute < MINUTE_MIN || endMinute > MINUTE_MAX) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_notification_window", "Notification times must be between 0 and 1439 minutes.");
        }
        if (startMinute.equals(endMinute)) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_notification_window", "Notification start and end time must be different.");
        }
    }

    private boolean valueOrDefault(Boolean value, boolean fallback) {
        return value == null ? fallback : value;
    }

    private int valueOrDefault(Integer value, int fallback) {
        return value == null ? fallback : value;
    }

    private String nextId() {
        return "commute_" + UUID.randomUUID().toString().replace("-", "");
    }

    public record CreateSavedCommuteRequest(
        String label,
        String originStationId,
        String destinationStationId,
        Boolean watchReturnTrip,
        SavedCommuteNotificationRuleRequest notificationRule,
        String networkId,
        String viaStationId
    ) {
        public CreateSavedCommuteRequest(
            String label,
            String originStationId,
            String destinationStationId,
            Boolean watchReturnTrip,
            SavedCommuteNotificationRuleRequest notificationRule,
            String networkId
        ) {
            this(label, originStationId, destinationStationId, watchReturnTrip, notificationRule, networkId, null);
        }

        public CreateSavedCommuteRequest(
            String label,
            String originStationId,
            String destinationStationId,
            Boolean watchReturnTrip
        ) {
            this(label, originStationId, destinationStationId, watchReturnTrip, null, "ttc");
        }

        public CreateSavedCommuteRequest(
            String label,
            String originStationId,
            String destinationStationId,
            Boolean watchReturnTrip,
            SavedCommuteNotificationRuleRequest notificationRule
        ) {
            this(label, originStationId, destinationStationId, watchReturnTrip, notificationRule, "ttc");
        }
    }

    /** {@code viaStationId}: null keeps the saved via station, an empty value clears it. */
    public record UpdateSavedCommuteRequest(
        String label,
        String originStationId,
        String destinationStationId,
        Boolean watchReturnTrip,
        String viaStationId
    ) {
        public UpdateSavedCommuteRequest(
            String label,
            String originStationId,
            String destinationStationId,
            Boolean watchReturnTrip
        ) {
            this(label, originStationId, destinationStationId, watchReturnTrip, null);
        }
    }

    public record SavedCommuteNotificationEventTypesRequest(
        Boolean suspensions,
        Boolean delays,
        Boolean tripCancellations,
        Boolean reducedSpeedZones,
        Boolean plannedClosures,
        Boolean serviceRestored
    ) {
        public SavedCommuteNotificationEventTypesRequest(
            Boolean suspensions,
            Boolean delays,
            Boolean reducedSpeedZones,
            Boolean plannedClosures,
            Boolean serviceRestored
        ) {
            this(suspensions, delays, null, reducedSpeedZones, plannedClosures, serviceRestored);
        }
    }

    public record SavedCommuteNotificationScheduleRequest(
        Integer dayMask,
        Integer startMinute,
        Integer endMinute
    ) {}

    public record SavedCommuteNotificationRuleRequest(
        Boolean enabled,
        Integer dayMask,
        Integer startMinute,
        Integer endMinute,
        Boolean outboundEnabled,
        Boolean returnEnabled,
        SavedCommuteNotificationEventTypesRequest eventTypes,
        SavedCommuteNotificationScheduleRequest outboundSchedule,
        SavedCommuteNotificationScheduleRequest returnSchedule
    ) {
        public SavedCommuteNotificationRuleRequest(
            Boolean enabled,
            Integer dayMask,
            Integer startMinute,
            Integer endMinute,
            Boolean outboundEnabled,
            Boolean returnEnabled,
            SavedCommuteNotificationEventTypesRequest eventTypes
        ) {
            this(
                enabled,
                dayMask,
                startMinute,
                endMinute,
                outboundEnabled,
                returnEnabled,
                eventTypes,
                null,
                null
            );
        }
    }
}
