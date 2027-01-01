package com.calebhabesh.linewatch.account;

import com.calebhabesh.linewatch.commute.CommuteImpactService;
import com.calebhabesh.linewatch.commute.CommutePathService;
import com.calebhabesh.linewatch.commute.CommuteResponses;
import com.calebhabesh.linewatch.commute.CommuteRouteRequest;
import com.calebhabesh.linewatch.regional.RegionalCommuteImpactService;
import com.calebhabesh.linewatch.regional.RegionalCommuteLineNotices;
import com.calebhabesh.linewatch.regional.RegionalCommutePathService;
import com.calebhabesh.linewatch.regional.RegionalServiceDays;
import com.calebhabesh.linewatch.regional.RegionalNetworkCatalog;
import com.calebhabesh.linewatch.station.StationEntity;
import com.calebhabesh.linewatch.station.StationRepository;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.OptionalLong;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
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
    private final RegionalCommuteLineNotices regionalLineNotices;
    private final RegionalServiceDays regionalServiceDays;
    private final Clock clock;

    @Autowired
    public SavedCommuteService(
        SavedCommuteRepository commuteRepository,
        StationRepository stationRepository,
        CommutePathService commutePathService,
        CommuteImpactService commuteImpactService,
        RegionalCommutePathService regionalCommutePathService,
        RegionalCommuteImpactService regionalCommuteImpactService,
        RegionalCommuteLineNotices regionalLineNotices,
        RegionalServiceDays regionalServiceDays
    ) {
        this(
            commuteRepository, stationRepository, commutePathService, commuteImpactService,
            regionalCommutePathService, regionalCommuteImpactService, regionalLineNotices, regionalServiceDays,
            Clock.systemUTC()
        );
    }

    SavedCommuteService(
        SavedCommuteRepository commuteRepository,
        StationRepository stationRepository,
        CommutePathService commutePathService,
        CommuteImpactService commuteImpactService,
        Clock clock
    ) {
        this(commuteRepository, stationRepository, commutePathService, commuteImpactService, null, null, null, clock);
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
        this(commuteRepository, stationRepository, commutePathService, commuteImpactService,
            regionalCommutePathService, regionalCommuteImpactService, null, clock);
    }

    SavedCommuteService(
        SavedCommuteRepository commuteRepository,
        StationRepository stationRepository,
        CommutePathService commutePathService,
        CommuteImpactService commuteImpactService,
        RegionalCommutePathService regionalCommutePathService,
        RegionalCommuteImpactService regionalCommuteImpactService,
        RegionalCommuteLineNotices regionalLineNotices,
        Clock clock
    ) {
        this(commuteRepository, stationRepository, commutePathService, commuteImpactService,
            regionalCommutePathService, regionalCommuteImpactService, regionalLineNotices, null, clock);
    }

    SavedCommuteService(
        SavedCommuteRepository commuteRepository,
        StationRepository stationRepository,
        CommutePathService commutePathService,
        CommuteImpactService commuteImpactService,
        RegionalCommutePathService regionalCommutePathService,
        RegionalCommuteImpactService regionalCommuteImpactService,
        RegionalCommuteLineNotices regionalLineNotices,
        RegionalServiceDays regionalServiceDays,
        Clock clock
    ) {
        this.regionalServiceDays = regionalServiceDays;
        this.commuteRepository = commuteRepository;
        this.stationRepository = stationRepository;
        this.commutePathService = commutePathService;
        this.commuteImpactService = commuteImpactService;
        this.regionalCommutePathService = regionalCommutePathService;
        this.regionalCommuteImpactService = regionalCommuteImpactService;
        this.regionalLineNotices = regionalLineNotices;
        this.clock = clock;
    }

    /**
     * The TTC schedule, TTC alerts, and GO/UP alerts one answer goes by: each is read once, when a leg
     * first needs it, however many commutes the rider saved. Made anew for every request.
     */
    private record Reads(
        Function<CommuteRouteRequest, CommuteResponses.PathResponse> ttcPaths,
        Function<CommuteResponses.PathResponse, CommuteResponses.ImpactResponse> ttcImpacts,
        Function<CommuteResponses.PathResponse, CommuteResponses.ImpactResponse> regionalImpacts
    ) {}

    private Reads newReads() {
        return new Reads(
            commutePathService.forOneAnswer(),
            commuteImpactService.forOneAnswer(),
            regionalCommuteImpactService == null ? null : regionalCommuteImpactService.forOneAnswer());
    }

    @Transactional(readOnly = true)
    public AccountResponses.SavedCommuteListResponse list(AccountEntity account) {
        Reads reads = newReads();
        List<SavedCommuteEntity> commutes = commuteRepository.findByAccountIdOrderByCreatedAtAsc(account.getId());
        Set<StationRef> refs = new LinkedHashSet<>();
        commutes.forEach(commute -> refs.addAll(stationRefs(commute)));
        CrossNetworkTransfers.points().forEach(point -> {
            refs.add(new StationRef("regional", point.regionalStationId()));
            refs.add(new StationRef("ttc", point.ttcStationId()));
        });
        Map<String, String> stationNamesByKey = stationNames(refs);
        return new AccountResponses.SavedCommuteListResponse(
            commutes.stream()
                .map(commute -> toResponse(commute, stationNamesByKey, reads))
                .toList(),
            CrossNetworkTransfers.points().stream()
                .map(point -> transferPointResponse(point, false, stationNamesByKey))
                .toList(),
            regionalLineNotices != null && commutes.stream().anyMatch(SavedCommuteEntity::involvesRegional)
                ? regionalLineNotices.current() : List.of()
        );
    }

    @Transactional
    public AccountResponses.SavedCommuteResponse create(AccountEntity account, CreateSavedCommuteRequest request) {
        Reads reads = newReads();
        commuteRepository.lockCommuteOwner(account.getId());
        String originId = normalizeStationId(request.originStationId());
        String destinationId = normalizeStationId(request.destinationStationId());
        String requestedNetwork = normalizeNetworkId(request.networkId());
        String originNetworkId = endpointNetworkId(request.originNetworkId(), requestedNetwork);
        String destinationNetworkId = endpointNetworkId(request.destinationNetworkId(), requestedNetwork);
        String networkId = commuteNetworkId(originNetworkId, destinationNetworkId);
        if (request.networkId() != null && !request.networkId().isBlank() && !requestedNetwork.equals(networkId)) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_network",
                "The stations' networks do not match this commute's network.");
        }
        validateLabelLength(request.label());
        requireDifferentStations(originNetworkId, originId, destinationNetworkId, destinationId);
        String originName = stationName(originNetworkId, originId, "unknown_origin_station", "Origin station is not mapped.");
        String destinationName = stationName(destinationNetworkId, destinationId, "unknown_destination_station", "Destination station is not mapped.");
        if (commuteRepository.existsByAccountIdAndNetworkIdAndOriginStationIdAndDestinationStationId(account.getId(), networkId, originId, destinationId)) {
            throw new AccountException(HttpStatus.CONFLICT, "commute_exists", "That commute is already saved.");
        }

        Instant now = clock.instant();
        String label = normalizeLabel(request.label(), originName, destinationName);
        validateUniqueName(account.getId(), label, null);
        boolean watchReturnTrip = request.watchReturnTrip() == null || request.watchReturnTrip();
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
        commute.updateNetworks(originNetworkId, destinationNetworkId, now);
        commute.updateViaStation(normalizeViaStationId(commute, request.viaStationId()), now);
        applyNotificationRule(commute, request.notificationRule(), now);
        chooseTransferPoint(commute, request.transferPointId() == null ? "" : request.transferPointId(), now, reads);
        requireViaRoute(commute, reads);
        commute = commuteRepository.save(commute);
        return toResponse(commute, responseNames(commute, originName, destinationName), reads);
    }

    @Transactional
    public AccountResponses.SavedCommuteResponse updateRoute(
        AccountEntity account,
        String commuteId,
        UpdateSavedCommuteRequest request
    ) {
        Reads reads = newReads();
        commuteRepository.lockCommuteOwner(account.getId());
        SavedCommuteEntity commute = commuteRepository.findByIdAndAccountId(commuteId, account.getId())
            .orElseThrow(() -> new AccountException(HttpStatus.NOT_FOUND, "commute_not_found", "Commute was not found."));
        String originId = normalizeStationId(request.originStationId());
        String destinationId = normalizeStationId(request.destinationStationId());
        String originNetworkId = request.originNetworkId() == null || request.originNetworkId().isBlank()
            ? commute.getOriginNetworkId() : endpointNetworkId(request.originNetworkId(), null);
        String destinationNetworkId = request.destinationNetworkId() == null || request.destinationNetworkId().isBlank()
            ? commute.getDestinationNetworkId() : endpointNetworkId(request.destinationNetworkId(), null);
        String networkId = commuteNetworkId(originNetworkId, destinationNetworkId);
        requireDifferentStations(originNetworkId, originId, destinationNetworkId, destinationId);
        String originName = stationName(originNetworkId, originId, "unknown_origin_station", "Origin station is not mapped.");
        String destinationName = stationName(destinationNetworkId, destinationId, "unknown_destination_station", "Destination station is not mapped.");
        boolean routeKeyChanged = !networkId.equals(commute.getNetworkId())
            || !originId.equals(commute.getOriginStationId())
            || !destinationId.equals(commute.getDestinationStationId());
        if (routeKeyChanged && commuteRepository.existsByAccountIdAndNetworkIdAndOriginStationIdAndDestinationStationId(
            account.getId(), networkId, originId, destinationId
        )) {
            throw new AccountException(HttpStatus.CONFLICT, "commute_exists", "That commute is already saved.");
        }
        String label = normalizeLabel(request.label(), originName, destinationName);
        // Preserve existing names (including legacy duplicates) on unrelated route edits.
        if (!commute.getLabel().trim().equalsIgnoreCase(label)) {
            validateUniqueName(account.getId(), label, commuteId);
        }
        boolean watchReturnTrip = request.watchReturnTrip() == null ? commute.isWatchReturnTrip() : request.watchReturnTrip();
        String savedVia = commute.getViaStationId();
        Instant now = clock.instant();
        commute.updateRoute(label, originId, destinationId, watchReturnTrip, now);
        commute.updateNetworks(originNetworkId, destinationNetworkId, now);
        // Null keeps the via station while it still fits the route; an empty value clears it.
        commute.updateViaStation(request.viaStationId() == null
            ? keptViaStationId(commute, savedVia)
            : normalizeViaStationId(commute, request.viaStationId()), now);
        chooseTransferPoint(commute, request.transferPointId(), now, reads);
        requireViaRoute(commute, reads);
        commute = commuteRepository.save(commute);
        return toResponse(commute, responseNames(commute, originName, destinationName), reads);
    }

    @Transactional
    public AccountResponses.SavedCommuteResponse updateNotificationRule(
        AccountEntity account,
        String commuteId,
        SavedCommuteNotificationRuleRequest request
    ) {
        Reads reads = newReads();
        SavedCommuteEntity commute = commuteRepository.findByIdAndAccountId(commuteId, account.getId())
            .orElseThrow(() -> new AccountException(HttpStatus.NOT_FOUND, "commute_not_found", "Commute was not found."));
        Instant now = clock.instant();
        applyNotificationRule(commute, request, now);
        // Trip times change which transfer is fastest; a transfer the rider picked stays.
        refreshAutomaticTransferPoint(commute, now, reads);
        commute = commuteRepository.save(commute);

        return toResponse(commute, stationNames(stationRefs(commute)), reads);
    }

    @Transactional
    public void delete(AccountEntity account, String commuteId) {
        SavedCommuteEntity commute = commuteRepository.findByIdAndAccountId(commuteId, account.getId())
            .orElseThrow(() -> new AccountException(HttpStatus.NOT_FOUND, "commute_not_found", "Commute was not found."));
        commuteRepository.delete(commute);
    }

    private AccountResponses.SavedCommuteResponse toResponse(
        SavedCommuteEntity commute,
        Map<String, String> stationsById,
        Reads reads
    ) {
        String originName = name(stationsById, commute.getOriginNetworkId(), commute.getOriginStationId());
        String destinationName = name(stationsById, commute.getDestinationNetworkId(), commute.getDestinationStationId());
        String viaId = commute.getViaStationId();
        String viaName = viaId == null ? null : name(stationsById, "ttc", viaId);
        CommuteResponses.CommuteLegResponse outboundLeg = legResponse(commute, "outbound", stationsById, reads);
        CommuteResponses.CommuteLegResponse returnLeg = commute.isWatchReturnTrip()
            ? legResponse(commute, "return", stationsById, reads)
            : null;
        AccountResponses.TransferPointResponse transferPoint = CrossNetworkTransfers.point(commute.getTransferPointId())
            .map(point -> transferPointResponse(point, commute.isTransferPointChosen(), stationsById))
            .orElse(null);
        return new AccountResponses.SavedCommuteResponse(
            commute.getId(),
            commute.getLabel(),
            commute.getNetworkId(),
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
            viaName,
            commute.getOriginNetworkId(),
            commute.getDestinationNetworkId(),
            transferPoint
        );
    }

    private CommuteResponses.CommuteLegResponse legResponse(
        SavedCommuteEntity commute,
        String legId,
        Map<String, String> stationsById,
        Reads reads
    ) {
        boolean returnLeg = "return".equals(legId);
        String fromStationId = returnLeg ? commute.getDestinationStationId() : commute.getOriginStationId();
        String toStationId = returnLeg ? commute.getOriginStationId() : commute.getDestinationStationId();
        String fromNetworkId = returnLeg ? commute.getDestinationNetworkId() : commute.getOriginNetworkId();
        String toNetworkId = returnLeg ? commute.getOriginNetworkId() : commute.getDestinationNetworkId();
        String fromStationName = name(stationsById, fromNetworkId, fromStationId);
        String toStationName = name(stationsById, toNetworkId, toStationId);
        SavedCommuteRoutes.Leg leg = SavedCommuteRoutes.leg(
            commute, legId, reads.ttcPaths(), commute.involvesRegional() ? requireRegionalPathService() : null);

        if (!leg.crossNetwork()) {
            SavedCommuteRoutes.Part part = leg.parts().getFirst();
            CommuteResponses.ImpactResponse impact = annotatedImpactFor(commute, part, rawImpact(part, reads));
            return new CommuteResponses.CommuteLegResponse(
                legId,
                fromStationName + " -> " + toStationName,
                fromStationId,
                fromStationName,
                toStationId,
                toStationName,
                part.path(),
                impact
            ).withNextTrip(nextTrip(commute, leg, part.path(), java.util.Collections.singletonList(impact)))
                .withFirstAffectedTrips(firstAffectedTrips(commute, legId, leg.parts(), java.util.Collections.singletonList(impact)));
        }

        List<CommuteResponses.CommuteLegPartResponse> parts = new ArrayList<>();
        List<CrossNetworkLegs.PartImpact> partImpacts = new ArrayList<>();
        for (SavedCommuteRoutes.Part part : leg.parts()) {
            CommuteResponses.ImpactResponse impact = SavedCommuteRoutes.walkOnly(part)
                ? CrossNetworkLegs.walkOnlyImpact()
                : annotatedImpactFor(commute, part, rawImpact(part, reads));
            partImpacts.add(new CrossNetworkLegs.PartImpact(part.networkId(), impact));
            parts.add(new CommuteResponses.CommuteLegPartResponse(
                part.networkId(),
                part.fromStationId(),
                name(stationsById, part.networkId(), part.fromStationId()),
                part.toStationId(),
                name(stationsById, part.networkId(), part.toStationId()),
                part.path(),
                impact
            ));
        }
        CommuteResponses.PathResponse path = SavedCommuteRoutes.combinedPath(leg);
        SavedCommuteRoutes.Part arriving = leg.parts().getFirst();
        SavedCommuteRoutes.Part departing = leg.parts().getLast();
        CrossNetworkTransfers.Point point = leg.transfer();
        return new CommuteResponses.CommuteLegResponse(
            legId,
            fromStationName + " -> " + toStationName,
            fromStationId,
            fromStationName,
            toStationId,
            toStationName,
            path,
            CrossNetworkLegs.impact(path, partImpacts),
            List.copyOf(parts),
            new CommuteResponses.CrossNetworkTransferResponse(
                point.id(),
                point.name(),
                arriving.networkId(),
                arriving.toStationId(),
                name(stationsById, arriving.networkId(), arriving.toStationId()),
                departing.networkId(),
                departing.fromStationId(),
                name(stationsById, departing.networkId(), departing.fromStationId()),
                point.walkSeconds(),
                point.outdoor(),
                point.source()
            )
        ).withNextTrip(nextTrip(commute, leg, path,
            partImpacts.stream().map(CrossNetworkLegs.PartImpact::impact).toList()))
            .withFirstAffectedTrips(firstAffectedTrips(commute, legId, leg.parts(),
                partImpacts.stream().map(CrossNetworkLegs.PartImpact::impact).toList()));
    }

    /**
     * Each upcoming planned match that reaches the leg's trips, with the first trip it reaches
     * (SavedCommuteTripTimes.firstMeetingTrip). Each part's matches are judged on that part's own
     * trip times, as the next trip's are; a match on more than one part keeps its earliest trip.
     */
    private List<CommuteResponses.FirstAffectedTripResponse> firstAffectedTrips(
        SavedCommuteEntity commute,
        String legId,
        List<SavedCommuteRoutes.Part> parts,
        List<CommuteResponses.ImpactResponse> impacts
    ) {
        SavedCommuteNotificationSchedule.Window legWindow = SavedCommuteNotificationSchedule.Window.forLeg(commute, legId);
        Instant now = clock.instant();
        Map<String, CommuteResponses.FirstAffectedTripResponse> tripsById = new java.util.LinkedHashMap<>();
        for (int index = 0; index < parts.size() && index < impacts.size(); index++) {
            CommuteResponses.ImpactResponse impact = impacts.get(index);
            if (impact == null || impact.matchedImpacts() == null) {
                continue;
            }
            SavedCommuteNotificationSchedule.Window partWindow = parts.get(index).tripTimes();
            for (CommuteResponses.MatchedImpactResponse match : impact.matchedImpacts()) {
                SavedCommuteTripTimes.firstMeetingTrip(legWindow, partWindow, match, now).ifPresent(trip -> tripsById.merge(
                    match.id(),
                    new CommuteResponses.FirstAffectedTripResponse(
                        match.id(), trip.startsAt(), trip.endsAt(), legWindow.startMinute() == null),
                    (kept, other) -> other.startsAt().isBefore(kept.startsAt()) ? other : kept));
            }
        }
        return List.copyOf(tripsById.values());
    }

    /**
     * The leg's trip under way, else its next one, and the matches that reach it. A trip stays under
     * way for the leg's typical time after its times end. Each part's matches are judged on that
     * part's own trip times on the trip's day (a later cross-network part's window runs on by the
     * time it takes to reach it).
     */
    private CommuteResponses.NextTripResponse nextTrip(
        SavedCommuteEntity commute,
        SavedCommuteRoutes.Leg leg,
        CommuteResponses.PathResponse path,
        List<CommuteResponses.ImpactResponse> impacts
    ) {
        List<SavedCommuteRoutes.Part> parts = leg.parts();
        SavedCommuteNotificationSchedule.Window legWindow = SavedCommuteNotificationSchedule.Window.forLeg(commute, leg.legId());
        int travelSeconds = travelSeconds(path);
        SavedCommuteNotificationSchedule.Occurrence trip =
            SavedCommuteNotificationSchedule.currentOrNext(legWindow, clock.instant(), travelSeconds).orElse(null);
        if (trip == null) {
            return null;
        }
        List<String> impactIds = new ArrayList<>();
        for (int index = 0; index < parts.size() && index < impacts.size(); index++) {
            CommuteResponses.ImpactResponse impact = impacts.get(index);
            if (impact == null || impact.matchedImpacts() == null) {
                continue;
            }
            SavedCommuteNotificationSchedule.Occurrence partTrip = SavedCommuteNotificationSchedule
                .occurrenceOn(parts.get(index).tripTimes(), trip.date())
                .orElse(trip);
            impact.matchedImpacts().stream()
                .filter(match -> SavedCommuteTripTimes.meetsOccurrence(partTrip, match))
                .map(CommuteResponses.MatchedImpactResponse::id)
                .filter(id -> !impactIds.contains(id))
                .forEach(impactIds::add);
        }
        // All-day trip times start at midnight, still the day before's service, so they go by their date.
        boolean allDay = legWindow.startMinute() == null;
        java.time.LocalDate serviceDate = allDay ? trip.date() : RegionalServiceDays.serviceDate(trip.startsAt());
        CommuteResponses.NoTrainsResponse noTrains = noTrains(parts, serviceDate);
        return new CommuteResponses.NextTripResponse(
            trip.startsAt(), trip.endsAt(), trip.endsAt().plusSeconds(travelSeconds), allDay, impactIds,
            noTrains, noTrains == null ? fewTrains(parts, serviceDate) : null);
    }

    /**
     * Whether the timetable plans no trains for a GO/UP part of the leg on the trip's day: a weekday rider's
     * next trip can fall on a holiday.
     */
    private CommuteResponses.NoTrainsResponse noTrains(
        List<SavedCommuteRoutes.Part> parts,
        java.time.LocalDate date
    ) {
        if (regionalServiceDays == null) return null;
        return parts.stream()
            .filter(part -> part.regional() && !SavedCommuteRoutes.walkOnly(part))
            .map(part -> regionalServiceDays.withoutTrains(part.path(), date).orElse(null))
            .filter(java.util.Objects::nonNull)
            .findFirst().orElse(null);
    }

    /** The GO/UP part of the leg with the fewest trains on the trip's day, when that is only a few. */
    private CommuteResponses.FewTrainsResponse fewTrains(List<SavedCommuteRoutes.Part> parts, java.time.LocalDate date) {
        if (regionalCommutePathService == null) return null;
        return parts.stream()
            .filter(part -> part.regional() && !SavedCommuteRoutes.walkOnly(part))
            .flatMap(part -> regionalCommutePathService.fewTrains(part.path(), date).stream())
            .min(java.util.Comparator.comparingInt(CommuteResponses.FewTrainsResponse::trains))
            .orElse(null);
    }

    private static int travelSeconds(CommuteResponses.PathResponse path) {
        return path == null || !path.available() ? 0 : Math.max(0, path.estimatedTravelSeconds());
    }

    /** The part's matches from its own network's source (GO/UP only while its poll is fresh). */
    private CommuteResponses.ImpactResponse rawImpact(SavedCommuteRoutes.Part part, Reads reads) {
        if (!part.regional()) return reads.ttcImpacts().apply(part.path());
        if (reads.regionalImpacts() == null) throw new IllegalStateException("Regional commute matching is unavailable");
        return reads.regionalImpacts().apply(part.path());
    }

    /**
     * Marks each match the route's alert-type filters leave out (ignoredByRule), how each one in
     * effect now stands against the part's trips, and each one known to miss them
     * (SavedCommuteTripReach; a cross-network commute's later part uses its extended window), then
     * recounts the status and travel time from what reaches the trips.
     */
    private CommuteResponses.ImpactResponse annotatedImpactFor(
        SavedCommuteEntity commute,
        SavedCommuteRoutes.Part part,
        CommuteResponses.ImpactResponse impact
    ) {
        if (impact == null || impact.matchedImpacts() == null || impact.matchedImpacts().isEmpty()) {
            return impact;
        }
        Instant now = clock.instant();
        List<CommuteResponses.MatchedImpactResponse> annotatedMatches = impact.matchedImpacts().stream()
            .map(match -> SavedCommuteTripReach.judge(
                match.withIgnoredByRule(!SavedCommuteAlertRules.dashboardMatchCounts(commute, match)),
                part.tripTimes(), travelSeconds(part.path()), part.regional(), now))
            .toList();
        return commuteImpactService.responseForMatches(part.path(), annotatedMatches);
    }

    /**
     * Where a cross-network commute changes networks. {@code requested}: an id picks that point; an
     * empty value picks the fastest; null keeps a point the rider picked (else picks the fastest).
     * The fastest is the lowest route-choice cost over the watched legs at their trip times: each
     * leg's time, a reluctance per change of train, and the point's penalty (street walks). It is
     * kept until the route or its trip times change, so new schedules do not move the route.
     */
    private void chooseTransferPoint(SavedCommuteEntity commute, String requested, Instant now, Reads reads) {
        if (!commute.isCrossNetwork()) {
            commute.updateTransferPoint(null, false, now);
            return;
        }
        if (requested != null && !requested.isBlank()) {
            CrossNetworkTransfers.Point point = CrossNetworkTransfers.point(requested)
                .orElseThrow(() -> new AccountException(HttpStatus.BAD_REQUEST, "unknown_transfer_point",
                    "That transfer between the TTC and GO/UP is not available."));
            commute.updateTransferPoint(point.id(), true, now);
            requireTransferRoute(commute, reads);
            return;
        }
        if (requested == null && commute.isTransferPointChosen()) {
            requireTransferRoute(commute, reads);
            return;
        }
        if (!chooseFastestTransferPoint(commute, now, reads)) {
            throw commute.getViaStationId() != null
                ? new AccountException(HttpStatus.BAD_REQUEST, "via_unreachable", "No route passes through that station.")
                : new AccountException(HttpStatus.BAD_REQUEST, "no_cross_network_route",
                    "No reviewed transfer between the TTC and GO/UP connects those stations.");
        }
        clearViaAtTransfer(commute, now);
    }

    /** Re-picks the fastest point after a trip-time change; keeps the current one if none routes. */
    private void refreshAutomaticTransferPoint(SavedCommuteEntity commute, Instant now, Reads reads) {
        if (!commute.isCrossNetwork() || commute.isTransferPointChosen()) {
            return;
        }
        String current = commute.getTransferPointId();
        if (!chooseFastestTransferPoint(commute, now, reads)) {
            commute.updateTransferPoint(current, false, now);
        }
        clearViaAtTransfer(commute, now);
    }

    private boolean chooseFastestTransferPoint(SavedCommuteEntity commute, Instant now, Reads reads) {
        CrossNetworkTransfers.Point best = null;
        long bestCost = Long.MAX_VALUE;
        for (CrossNetworkTransfers.Point point : CrossNetworkTransfers.points()) {
            commute.updateTransferPoint(point.id(), false, now);
            OptionalLong cost = transferRouteCost(commute, point, reads);
            if (cost.isPresent() && cost.getAsLong() < bestCost) {
                best = point;
                bestCost = cost.getAsLong();
            }
        }
        if (best == null) {
            return false;
        }
        commute.updateTransferPoint(best.id(), false, now);
        return true;
    }

    private void requireTransferRoute(SavedCommuteEntity commute, Reads reads) {
        CrossNetworkTransfers.Point point = CrossNetworkTransfers.point(commute.getTransferPointId()).orElseThrow();
        if (transferRouteCost(commute, point, reads).isEmpty()) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "transfer_unreachable",
                "No route connects both stations through " + point.name() + ".");
        }
    }

    /** The watched legs' route-choice cost through the commute's current point; empty when a leg has no route. */
    private OptionalLong transferRouteCost(SavedCommuteEntity commute, CrossNetworkTransfers.Point point, Reads reads) {
        long cost = 0;
        for (String legId : commute.isWatchReturnTrip() ? List.of("outbound", "return") : List.of("outbound")) {
            SavedCommuteRoutes.Leg leg = SavedCommuteRoutes.leg(commute, legId, reads.ttcPaths(), requireRegionalPathService());
            if (!leg.available()) {
                return OptionalLong.empty();
            }
            CommuteResponses.PathResponse path = SavedCommuteRoutes.combinedPath(leg);
            cost += path.estimatedTravelSeconds()
                + (long) CommutePathService.TRANSFER_RELUCTANCE_SECONDS * path.transferStationIds().size()
                + point.routePenaltySeconds();
        }
        return OptionalLong.of(cost);
    }

    /** A via station at the transfer point is where the TTC part starts or ends; it routes nothing. */
    private void clearViaAtTransfer(SavedCommuteEntity commute, Instant now) {
        String via = commute.getViaStationId();
        CrossNetworkTransfers.point(commute.getTransferPointId())
            .filter(point -> point.ttcStationId().equals(via))
            .ifPresent(point -> commute.updateViaStation(null, now));
    }

    /**
     * Two ends must be different places: on one network, different stations; across networks,
     * not the two stations of one transfer point (Union GO to Union TTC is only a walk).
     */
    private void requireDifferentStations(String originNetworkId, String originId, String destinationNetworkId, String destinationId) {
        boolean same = originNetworkId.equals(destinationNetworkId)
            ? originId.equals(destinationId)
            : CrossNetworkTransfers.points().stream().anyMatch(point ->
                point.stationId(originNetworkId).equals(originId) && point.stationId(destinationNetworkId).equals(destinationId));
        if (same) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "same_station", "Choose two different stations for this commute.");
        }
    }

    /** A station and the network whose catalog names it (station ids repeat across networks). */
    private record StationRef(String networkId, String stationId) {}

    /** The stations a commute's response names: its ends, via station, and transfer point. */
    private List<StationRef> stationRefs(SavedCommuteEntity commute) {
        List<StationRef> refs = new ArrayList<>();
        refs.add(new StationRef(commute.getOriginNetworkId(), commute.getOriginStationId()));
        refs.add(new StationRef(commute.getDestinationNetworkId(), commute.getDestinationStationId()));
        if (commute.getViaStationId() != null) {
            refs.add(new StationRef("ttc", commute.getViaStationId()));
        }
        CrossNetworkTransfers.point(commute.getTransferPointId()).ifPresent(point -> {
            refs.add(new StationRef("regional", point.regionalStationId()));
            refs.add(new StationRef("ttc", point.ttcStationId()));
        });
        return refs;
    }

    /** Names by {@code network:id}: TTC from the station table (one query), GO/UP from the catalog. */
    private Map<String, String> stationNames(java.util.Collection<StationRef> refs) {
        Map<String, String> names = new HashMap<>();
        List<String> ttcIds = refs.stream()
            .filter(ref -> "ttc".equals(ref.networkId()))
            .map(StationRef::stationId)
            .distinct()
            .toList();
        if (!ttcIds.isEmpty()) {
            stationRepository.findAllById(ttcIds)
                .forEach(station -> names.put(stationKey("ttc", station.getId()), station.getName()));
        }
        refs.stream()
            .filter(ref -> "regional".equals(ref.networkId()))
            .forEach(ref -> RegionalNetworkCatalog.station(ref.stationId()).ifPresent(station ->
                names.put(stationKey("regional", ref.stationId()), station.name())));
        return names;
    }

    /** Names for a commute just saved: its resolved ends, then its via station and transfer point. */
    private Map<String, String> responseNames(SavedCommuteEntity commute, String originName, String destinationName) {
        Map<String, String> names = new HashMap<>();
        names.put(stationKey(commute.getOriginNetworkId(), commute.getOriginStationId()), originName);
        names.put(stationKey(commute.getDestinationNetworkId(), commute.getDestinationStationId()), destinationName);
        for (StationRef ref : stationRefs(commute)) {
            names.computeIfAbsent(stationKey(ref.networkId(), ref.stationId()), ignored -> "regional".equals(ref.networkId())
                ? RegionalNetworkCatalog.station(ref.stationId()).map(station -> station.name()).orElse(ref.stationId())
                : stationRepository.findById(ref.stationId()).map(StationEntity::getName).orElse(ref.stationId()));
        }
        return names;
    }

    private String name(Map<String, String> names, String networkId, String stationId) {
        return names.getOrDefault(stationKey(networkId, stationId), stationId);
    }

    private AccountResponses.TransferPointResponse transferPointResponse(
        CrossNetworkTransfers.Point point,
        boolean chosen,
        Map<String, String> names
    ) {
        return new AccountResponses.TransferPointResponse(
            point.id(),
            point.name(),
            point.regionalStationId(),
            name(names, "regional", point.regionalStationId()),
            point.ttcStationId(),
            name(names, "ttc", point.ttcStationId()),
            point.walkSeconds(),
            point.outdoor(),
            chosen
        );
    }

    /**
     * A via station routes the TTC part of a commute: a TTC commute, or the TTC side of a
     * cross-network one. It must be a rapid-transit station other than the route's TTC ends;
     * blank clears it.
     */
    private String normalizeViaStationId(SavedCommuteEntity commute, String viaStationId) {
        if (viaStationId == null || viaStationId.isBlank()) {
            return null;
        }
        String viaId = viaStationId.trim();
        if (viaId.length() > MAX_STATION_ID_LENGTH) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_via_station", "Via station is not mapped.");
        }
        if (!commute.involvesTtc()) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "via_not_supported",
                "A via station applies to TTC routes only.");
        }
        if (ttcEndpoints(commute).contains(viaId)) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "via_is_endpoint",
                "Choose a via station other than the origin and destination.");
        }
        if (stationRepository.findById(viaId).isEmpty() || !commutePathService.knowsStation(viaId)) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "unknown_via_station", "Via station is not mapped.");
        }
        return viaId;
    }

    /** The saved via station when it still fits an edited route (TTC, and not one of its TTC ends). */
    private String keptViaStationId(SavedCommuteEntity commute, String savedVia) {
        if (savedVia == null || !commute.involvesTtc() || ttcEndpoints(commute).contains(savedVia)) {
            return null;
        }
        return savedVia;
    }

    private List<String> ttcEndpoints(SavedCommuteEntity commute) {
        List<String> ends = new ArrayList<>();
        if ("ttc".equals(commute.getOriginNetworkId())) ends.add(commute.getOriginStationId());
        if ("ttc".equals(commute.getDestinationNetworkId())) ends.add(commute.getDestinationStationId());
        return ends;
    }

    /** A saved via station must leave both legs a route. */
    private void requireViaRoute(SavedCommuteEntity commute, Reads reads) {
        if (commute.getViaStationId() == null) {
            return;
        }
        RegionalCommutePathService regionalPaths = commute.involvesRegional() ? requireRegionalPathService() : null;
        boolean routed = SavedCommuteRoutes.leg(commute, "outbound", reads.ttcPaths(), regionalPaths).available()
            && (!commute.isWatchReturnTrip()
                || SavedCommuteRoutes.leg(commute, "return", reads.ttcPaths(), regionalPaths).available());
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

    /** {@code ttc}, {@code regional}, or {@code cross} (blank: TTC). */
    private String normalizeNetworkId(String networkId) {
        String normalized = networkId == null || networkId.isBlank() ? "ttc" : networkId.trim().toLowerCase(java.util.Locale.CANADA);
        if (!"ttc".equals(normalized) && !"regional".equals(normalized) && !SavedCommuteEntity.CROSS_NETWORK_ID.equals(normalized)) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_network", "Choose TTC or GO/UP for this commute.");
        }
        return normalized;
    }

    /** One end's network: its own when given, else the commute's (which must then be one network). */
    private String endpointNetworkId(String endpointNetworkId, String commuteNetworkId) {
        if (endpointNetworkId == null || endpointNetworkId.isBlank()) {
            if (commuteNetworkId == null || SavedCommuteEntity.CROSS_NETWORK_ID.equals(commuteNetworkId)) {
                throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_network",
                    "Choose the network of each station for a commute across the TTC and GO/UP.");
            }
            return commuteNetworkId;
        }
        String normalized = endpointNetworkId.trim().toLowerCase(java.util.Locale.CANADA);
        if (!"ttc".equals(normalized) && !"regional".equals(normalized)) {
            throw new AccountException(HttpStatus.BAD_REQUEST, "invalid_network", "Choose TTC or GO/UP for each station.");
        }
        return normalized;
    }

    private static String commuteNetworkId(String originNetworkId, String destinationNetworkId) {
        return originNetworkId.equals(destinationNetworkId) ? originNetworkId : SavedCommuteEntity.CROSS_NETWORK_ID;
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

    /**
     * {@code networkId}: {@code ttc}, {@code regional}, or {@code cross}. A cross-network commute
     * names each end's network ({@code originNetworkId}, {@code destinationNetworkId}; different
     * networks make it cross-network even without {@code networkId}) and may pick its
     * {@code transferPointId} (blank: the fastest). {@code viaStationId} routes its TTC part.
     */
    public record CreateSavedCommuteRequest(
        String label,
        String originStationId,
        String destinationStationId,
        Boolean watchReturnTrip,
        SavedCommuteNotificationRuleRequest notificationRule,
        String networkId,
        String viaStationId,
        String originNetworkId,
        String destinationNetworkId,
        String transferPointId
    ) {
        public CreateSavedCommuteRequest(
            String label,
            String originStationId,
            String destinationStationId,
            Boolean watchReturnTrip,
            SavedCommuteNotificationRuleRequest notificationRule,
            String networkId,
            String viaStationId
        ) {
            this(label, originStationId, destinationStationId, watchReturnTrip, notificationRule, networkId, viaStationId,
                null, null, null);
        }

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

    /**
     * {@code viaStationId}: null keeps the saved via station, an empty value clears it. Endpoint
     * networks: null keeps each end's network; different networks make the commute cross-network.
     * {@code transferPointId}: null keeps a transfer the rider picked (else picks the fastest), an
     * empty value picks the fastest, an id picks that transfer.
     */
    public record UpdateSavedCommuteRequest(
        String label,
        String originStationId,
        String destinationStationId,
        Boolean watchReturnTrip,
        String viaStationId,
        String originNetworkId,
        String destinationNetworkId,
        String transferPointId
    ) {
        public UpdateSavedCommuteRequest(
            String label,
            String originStationId,
            String destinationStationId,
            Boolean watchReturnTrip,
            String viaStationId
        ) {
            this(label, originStationId, destinationStationId, watchReturnTrip, viaStationId, null, null, null);
        }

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
