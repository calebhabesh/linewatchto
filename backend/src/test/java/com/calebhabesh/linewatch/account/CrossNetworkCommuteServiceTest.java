package com.calebhabesh.linewatch.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.commute.CommuteImpactService;
import com.calebhabesh.linewatch.commute.CommutePathService;
import com.calebhabesh.linewatch.commute.CommuteResponses;
import com.calebhabesh.linewatch.commute.CommuteRouteRequest;
import com.calebhabesh.linewatch.regional.RegionalCommuteImpactService;
import com.calebhabesh.linewatch.regional.RegionalCommutePathService;
import com.calebhabesh.linewatch.station.StationEntity;
import com.calebhabesh.linewatch.station.StationRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.StreamSupport;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

/**
 * Cross-network My Commutes: a commute from a GO/UP station to a TTC station (or back) changes
 * networks at one reviewed transfer point, chosen as the fastest unless the rider picks one.
 */
class CrossNetworkCommuteServiceTest {
    /** TTC rides (seconds) between station pairs; any pair not listed has no route. */
    private static final Map<String, Integer> TTC_RIDES = Map.of(
        "union>dundas", 420, "dundas>union", 420,
        "kipling>dundas", 1800, "dundas>kipling", 1800,
        "union>finch", 1500, "finch>union", 1500
    );
    /** GO/UP rides (seconds); an arrival from the TTC adds {@link #GO_FIRST_TRAIN_WAIT}. */
    private static final Map<String, Integer> GO_RIDES = Map.of(
        "milton>union", 3600, "union>milton", 3600,
        "milton>kipling", 2700, "kipling>milton", 2700,
        "kipling>union", 1100, "union>kipling", 1100
    );
    private static final int GO_FIRST_TRAIN_WAIT = 600;

    private final SavedCommuteRepository commuteRepository = mock(SavedCommuteRepository.class);
    private final StationRepository stationRepository = mock(StationRepository.class);
    private final CommutePathService ttcPaths = mock(CommutePathService.class);
    private final CommuteImpactService ttcImpacts = mock(CommuteImpactService.class);
    private final RegionalCommutePathService regionalPaths = mock(RegionalCommutePathService.class);
    private final RegionalCommuteImpactService regionalImpacts = mock(RegionalCommuteImpactService.class);
    private final Clock clock = Clock.fixed(Instant.parse("2026-06-05T14:30:00Z"), ZoneOffset.UTC);
    private final SavedCommuteService service = new SavedCommuteService(
        commuteRepository, stationRepository, ttcPaths, ttcImpacts, regionalPaths, regionalImpacts, clock);
    private final AccountEntity account = AccountEntity.create(
        "user_1", "rider@example.com", "Rider", "$2a$hash", false, Instant.parse("2026-06-05T14:00:00Z"));
    private final List<CommuteRouteRequest> regionalRequests = new ArrayList<>();
    private final List<CommuteRouteRequest> ttcRequests = new ArrayList<>();

    @BeforeEach
    void stubNetworks() {
        when(stationRepository.findById(anyString())).thenAnswer(invocation ->
            Optional.of(station(invocation.getArgument(0))));
        when(stationRepository.findAllById(any())).thenAnswer(invocation -> {
            Iterable<String> ids = invocation.getArgument(0);
            return StreamSupport.stream(ids.spliterator(), false).map(CrossNetworkCommuteServiceTest::station).toList();
        });
        when(ttcPaths.knowsStation(anyString())).thenReturn(true);
        when(ttcPaths.path(any(CommuteRouteRequest.class))).thenAnswer(invocation -> {
            CommuteRouteRequest request = invocation.getArgument(0);
            ttcRequests.add(request);
            Integer ride = TTC_RIDES.get(request.originStationId() + ">" + request.destinationStationId());
            return ride == null ? unavailable() : path(request, "line-1", ride, 0);
        });
        when(regionalPaths.path(any(CommuteRouteRequest.class))).thenAnswer(invocation -> {
            CommuteRouteRequest request = invocation.getArgument(0);
            regionalRequests.add(request);
            Integer ride = GO_RIDES.get(request.originStationId() + ">" + request.destinationStationId());
            return ride == null ? unavailable()
                : path(request, "regional-mi", ride, request.waitForFirstTrain() ? GO_FIRST_TRAIN_WAIT : 0);
        });
        when(ttcPaths.forOneAnswer()).thenReturn(ttcPaths::path);
        when(ttcImpacts.forOneAnswer()).thenReturn(ttcImpacts::impactFor);
        when(regionalImpacts.forOneAnswer()).thenReturn(regionalImpacts::impactFor);
        when(ttcImpacts.impactFor(any())).thenReturn(clear());
        when(ttcImpacts.responseForMatches(any(), any())).thenAnswer(invocation -> clearWith(invocation.getArgument(1)));
        when(regionalImpacts.impactFor(any())).thenReturn(clear());
        when(commuteRepository.save(any(SavedCommuteEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
    }

    @Test
    void savesAGoToTtcCommuteThroughTheFastestTransferPoint() {
        AccountResponses.SavedCommuteResponse response = service.create(account, crossRequest("milton", "dundas", null));

        assertThat(response.networkId()).isEqualTo("cross");
        assertThat(response.originNetworkId()).isEqualTo("regional");
        assertThat(response.destinationNetworkId()).isEqualTo("ttc");
        assertThat(response.originStationName()).isEqualTo("Milton");
        assertThat(response.destinationStationName()).isEqualTo("Dundas");
        // Union: 3600 + 420 walk + 420 out, 420 + 420 + 600 wait + 3600 back. Kipling is slower both ways.
        assertThat(response.transferPoint().id()).isEqualTo("union");
        assertThat(response.transferPoint().chosen()).isFalse();
        assertThat(response.transferPoint().ttcStationName()).isEqualTo("Union");

        CommuteResponses.CommuteLegResponse outbound = response.outboundLeg();
        assertThat(outbound.parts()).extracting(CommuteResponses.CommuteLegPartResponse::networkId)
            .containsExactly("regional", "ttc");
        assertThat(outbound.parts().get(0).fromStationId()).isEqualTo("milton");
        assertThat(outbound.parts().get(0).toStationName()).isEqualTo("Union");
        assertThat(outbound.parts().get(1).fromStationName()).isEqualTo("Union");
        assertThat(outbound.crossTransfer().walkSeconds()).isEqualTo(420);
        assertThat(outbound.crossTransfer().fromNetworkId()).isEqualTo("regional");
        assertThat(outbound.crossTransfer().outdoor()).isFalse();
        assertThat(outbound.path().estimatedTravelSeconds()).isEqualTo(3600 + 420 + 420);
        assertThat(outbound.path().timing().walkSeconds()).isEqualTo(420);
        assertThat(outbound.impact().status()).isEqualTo("clear");

        CommuteResponses.CommuteLegResponse back = response.returnLeg();
        assertThat(back.parts()).extracting(CommuteResponses.CommuteLegPartResponse::networkId)
            .containsExactly("ttc", "regional");
        assertThat(back.path().estimatedTravelSeconds()).isEqualTo(420 + 420 + GO_FIRST_TRAIN_WAIT + 3600);
    }

    @Test
    void timesTheLaterPartForWhenItIsRiddenAndCountsTheWaitForItsFirstTrain() {
        service.create(account, crossRequest("milton", "dundas", "union"));

        // Return leg: 15:00-19:00 at Dundas; the GO part starts 420 + 420 s later, rounded to 15 min.
        CommuteRouteRequest goAfterTtc = regionalRequests.stream()
            .filter(request -> "union".equals(request.originStationId()) && "milton".equals(request.destinationStationId()))
            .findFirst().orElseThrow();
        assertThat(goAfterTtc.waitForFirstTrain()).isTrue();
        assertThat(goAfterTtc.window().startMinute()).isEqualTo(15 * 60 + 15);
        assertThat(goAfterTtc.window().endMinute()).isEqualTo(19 * 60 + 15);
        // Outbound leg: the GO part starts the trip, so riders plan around its trains.
        CommuteRouteRequest goFirst = regionalRequests.stream()
            .filter(request -> "milton".equals(request.originStationId()) && "union".equals(request.destinationStationId()))
            .findFirst().orElseThrow();
        assertThat(goFirst.waitForFirstTrain()).isFalse();
        assertThat(goFirst.window().startMinute()).isEqualTo(6 * 60 + 30);
    }

    @Test
    void keepsATransferPointTheRiderPicked() {
        AccountResponses.SavedCommuteResponse response = service.create(account, crossRequest("milton", "dundas", "kipling"));

        assertThat(response.transferPoint().id()).isEqualTo("kipling");
        assertThat(response.transferPoint().chosen()).isTrue();
        assertThat(response.outboundLeg().parts().get(1).fromStationId()).isEqualTo("kipling");
    }

    @Test
    void startsWithTheWalkWhenTheOriginIsTheTransferStationAndClaimsNothingForIt() {
        when(regionalImpacts.impactFor(any())).thenReturn(staleRegional());

        AccountResponses.SavedCommuteResponse response = service.create(account, crossRequest("union", "dundas", null));

        assertThat(response.transferPoint().id()).isEqualTo("union");
        CommuteResponses.CommuteLegPartResponse walk = response.outboundLeg().parts().getFirst();
        assertThat(walk.path().segmentIds()).isEmpty();
        assertThat(walk.impact().status()).isEqualTo("clear");
        assertThat(response.outboundLeg().impact().status()).isEqualTo("clear");
        assertThat(response.outboundLeg().path().estimatedTravelSeconds()).isEqualTo(420 + 420);
        verify(regionalPaths, never()).path(org.mockito.ArgumentMatchers.argThat(request ->
            "union".equals(request.originStationId()) && "union".equals(request.destinationStationId())));
    }

    @Test
    void unknownGoUpStatusIsNotClear() {
        when(regionalImpacts.impactFor(any())).thenReturn(staleRegional());

        AccountResponses.SavedCommuteResponse response = service.create(account, crossRequest("milton", "dundas", null));

        assertThat(response.outboundLeg().impact().status()).isEqualTo("unavailable");
        assertThat(response.outboundLeg().impact().detail()).contains("GO/UP impacts are unavailable");
        assertThat(response.outboundLeg().parts().get(1).impact().status()).isEqualTo("clear");
        assertThat(response.outboundLeg().impact().travelTimeEstimate().confidence()).isEqualTo("low");
    }

    @Test
    void aKnownTtcDelayStillShowsWhileGoUpStatusIsUnknown() {
        when(regionalImpacts.impactFor(any())).thenReturn(staleRegional());
        CommuteResponses.MatchedImpactResponse delay = lineOneDelay();
        when(ttcImpacts.impactFor(any())).thenReturn(new CommuteResponses.ImpactResponse(
            "affected", "minor", "Affected now", "1 current impact matches this route.", List.of(delay),
            new CommuteResponses.TravelTimeEstimateResponse("estimated", 420, 600, 840, 180, 420, "medium", "")));
        when(ttcImpacts.responseForMatches(any(), any())).thenAnswer(invocation -> new CommuteResponses.ImpactResponse(
            "affected", "minor", "Affected now", "1 current impact matches this route.", invocation.getArgument(1),
            new CommuteResponses.TravelTimeEstimateResponse("estimated", 420, 600, 840, 180, 420, "medium", "")));

        AccountResponses.SavedCommuteResponse response = service.create(account, crossRequest("milton", "dundas", null));

        CommuteResponses.ImpactResponse impact = response.outboundLeg().impact();
        assertThat(impact.status()).isEqualTo("affected");
        assertThat(impact.matchedImpacts()).extracting(CommuteResponses.MatchedImpactResponse::id).containsExactly("delay-line-1");
        assertThat(impact.detail()).contains("GO/UP impacts are unavailable");
        assertThat(impact.travelTimeEstimate().extraLowSeconds()).isEqualTo(180);
        assertThat(impact.travelTimeEstimate().baselineSeconds()).isEqualTo(3600 + 420 + 420);
    }

    @Test
    void eachPartJudgesAnAlertOnItsOwnTripAndAnUnknownNetworkIsNeverHiddenByOneThatMissesTheTrip() {
        // Fri 10:30 AM. The morning trip times ended at 9:30, but a rider who set off then reaches the
        // TTC part after the GO ride and the walk, so the delay is on their way. The trip home is at 3 PM.
        when(regionalImpacts.impactFor(any())).thenReturn(staleRegional());
        when(ttcImpacts.impactFor(any())).thenReturn(new CommuteResponses.ImpactResponse(
            "affected", "minor", "Affected now", "", List.of(lineOneDelay())));
        when(ttcImpacts.responseForMatches(any(), any())).thenAnswer(invocation -> new CommuteResponses.ImpactResponse(
            "affected", "minor", "", "", invocation.getArgument(1)));

        AccountResponses.SavedCommuteResponse response = service.create(account, crossRequest("milton", "dundas", null));

        assertThat(response.outboundLeg().impact().matchedImpacts()).singleElement()
            .satisfies(match -> assertThat(match.tripReach()).isEqualTo("trip"));
        assertThat(response.outboundLeg().impact().status()).isEqualTo("affected");
        assertThat(response.outboundLeg().nextTrip().impactIds()).containsExactly("delay-line-1");
        assertThat(response.outboundLeg().nextTrip().startsAt()).isEqualTo(Instant.parse("2026-06-05T10:30:00Z"));

        assertThat(response.returnLeg().impact().matchedImpacts()).singleElement()
            .satisfies(match -> assertThat(match.tripReach()).isEqualTo("now"));
        assertThat(response.returnLeg().impact().status()).isEqualTo("unavailable");
        assertThat(response.returnLeg().nextTrip().impactIds()).isEmpty();
    }

    @Test
    void rejectsTheTwoStationsOfOneTransferPoint() {
        assertThatThrownBy(() -> service.create(account, crossRequest("union", "union", null)))
            .isInstanceOfSatisfying(AccountException.class, error -> assertThat(error.getError()).isEqualTo("same_station"));
    }

    @Test
    void needsEachEndsNetworkForACrossNetworkCommute() {
        assertThatThrownBy(() -> service.create(account, new SavedCommuteService.CreateSavedCommuteRequest(
            "", "milton", "dundas", true, null, "cross", null, null, null, null)))
            .isInstanceOfSatisfying(AccountException.class, error -> assertThat(error.getError()).isEqualTo("invalid_network"));
    }

    @Test
    void rejectsAnUnknownTransferPointAndOneWithoutARoute() {
        assertThatThrownBy(() -> service.create(account, crossRequest("milton", "dundas", "eglinton")))
            .isInstanceOfSatisfying(AccountException.class, error -> assertThat(error.getError()).isEqualTo("unknown_transfer_point"));
        assertThatThrownBy(() -> service.create(account, crossRequest("milton", "dundas", "kennedy")))
            .isInstanceOfSatisfying(AccountException.class, error -> {
                assertThat(error.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST);
                assertThat(error.getError()).isEqualTo("transfer_unreachable");
            });
    }

    @Test
    void refusesWhenNoTransferPointConnectsTheStations() {
        assertThatThrownBy(() -> service.create(account, crossRequest("barrie-south", "dundas", null)))
            .isInstanceOfSatisfying(AccountException.class, error -> assertThat(error.getError()).isEqualTo("no_cross_network_route"));
    }

    @Test
    void aViaStationAtTheTransferPointIsDropped() {
        AccountResponses.SavedCommuteResponse response = service.create(account, new SavedCommuteService.CreateSavedCommuteRequest(
            "", "milton", "dundas", true, null, null, "union", "regional", "ttc", null));

        assertThat(response.transferPoint().id()).isEqualTo("union");
        assertThat(response.viaStationId()).isNull();
    }

    @Test
    void routesOnlyTheTtcPartThroughAViaStation() {
        service.create(account, new SavedCommuteService.CreateSavedCommuteRequest(
            "", "milton", "finch", true, null, null, "st-george", "regional", "ttc", "union"));

        assertThat(ttcRequests).isNotEmpty().allMatch(request -> "st-george".equals(request.viaStationId()));
        assertThat(regionalRequests).isNotEmpty().allMatch(request -> request.viaStationId() == null);
    }

    @Test
    void rejectsAViaStationForAGoUpOnlyCommute() {
        assertThatThrownBy(() -> service.create(account, new SavedCommuteService.CreateSavedCommuteRequest(
            "", "milton", "union", true, null, "regional", "st-george")))
            .isInstanceOfSatisfying(AccountException.class, error -> assertThat(error.getError()).isEqualTo("via_not_supported"));
    }

    @Test
    void routeEditsKeepAPickedTransferPointAndRepickAnAutomaticOne() {
        SavedCommuteEntity picked = savedCross("commute_picked", "kipling", true);
        SavedCommuteEntity automatic = savedCross("commute_auto", "kipling", false);
        when(commuteRepository.findByIdAndAccountId("commute_picked", "user_1")).thenReturn(Optional.of(picked));
        when(commuteRepository.findByIdAndAccountId("commute_auto", "user_1")).thenReturn(Optional.of(automatic));

        assertThat(service.updateRoute(account, "commute_picked",
            new SavedCommuteService.UpdateSavedCommuteRequest("Work", "milton", "dundas", true, null))
            .transferPoint().id()).isEqualTo("kipling");
        assertThat(service.updateRoute(account, "commute_auto",
            new SavedCommuteService.UpdateSavedCommuteRequest("Work 2", "milton", "dundas", true, null))
            .transferPoint().id()).isEqualTo("union");
        // An empty value goes back to the fastest.
        assertThat(service.updateRoute(account, "commute_picked",
            new SavedCommuteService.UpdateSavedCommuteRequest("Work", "milton", "dundas", true, null, null, null, ""))
            .transferPoint()).satisfies(point -> {
                assertThat(point.id()).isEqualTo("union");
                assertThat(point.chosen()).isFalse();
            });
    }

    @Test
    void anEditCanMakeACrossNetworkCommuteOneNetworkAgain() {
        SavedCommuteEntity commute = savedCross("commute_1", "union", false);
        when(commuteRepository.findByIdAndAccountId("commute_1", "user_1")).thenReturn(Optional.of(commute));

        AccountResponses.SavedCommuteResponse response = service.updateRoute(account, "commute_1",
            new SavedCommuteService.UpdateSavedCommuteRequest("Work", "union", "finch", true, null, "ttc", "ttc", null));

        assertThat(response.networkId()).isEqualTo("ttc");
        assertThat(response.transferPoint()).isNull();
        assertThat(response.outboundLeg().parts()).isNull();
        assertThat(commute.getTransferPointId()).isNull();
    }

    @Test
    void listsTheTransferPointsForTheRouteEditor() {
        when(commuteRepository.findByAccountIdOrderByCreatedAtAsc("user_1")).thenReturn(List.of());

        AccountResponses.SavedCommuteListResponse response = service.list(account);

        assertThat(response.transferPoints()).extracting(AccountResponses.TransferPointResponse::id)
            .containsExactly("union", "kipling", "kennedy", "mount-dennis", "downsview-park",
                "bloor-dundas-west", "danforth-main-street");
        assertThat(response.transferPoints()).filteredOn(AccountResponses.TransferPointResponse::outdoor)
            .extracting(AccountResponses.TransferPointResponse::id)
            .containsExactly("bloor-dundas-west", "danforth-main-street");
        assertThat(response.transferPoints().get(5).regionalStationName()).isEqualTo("Bloor");
    }

    private SavedCommuteEntity savedCross(String id, String transferPointId, boolean chosen) {
        SavedCommuteEntity commute = SavedCommuteEntity.create(
            id, account, "Work", "cross", "milton", "dundas", true, clock.instant());
        commute.updateNetworks("regional", "ttc", clock.instant());
        commute.updateTransferPoint(transferPointId, chosen, clock.instant());
        return commute;
    }

    private static SavedCommuteService.CreateSavedCommuteRequest crossRequest(String goStation, String ttcStation, String transferPointId) {
        return new SavedCommuteService.CreateSavedCommuteRequest(
            "", goStation, ttcStation, true, null, null, null, "regional", "ttc", transferPointId);
    }

    private static StationEntity station(String id) {
        String name = java.util.Arrays.stream(id.split("-"))
            .map(word -> Character.toUpperCase(word.charAt(0)) + word.substring(1))
            .reduce((left, right) -> left + " " + right).orElse(id);
        return new StationEntity(id, name, 0, 0, false, 10, null);
    }

    private static CommuteResponses.PathResponse path(CommuteRouteRequest request, String lineId, int ride, int wait) {
        return new CommuteResponses.PathResponse(
            "available",
            List.of(request.originStationId(), request.destinationStationId()),
            List.of(lineId + "-" + request.originStationId() + "-" + request.destinationStationId()),
            List.of(),
            List.of(lineId),
            List.of(),
            ride + wait,
            "regional-mi".equals(lineId) ? "regional-gtfs-timetable" : "gtfs-scheduled-median",
            "test route",
            request.viaStationId(),
            new CommuteResponses.PathTimingResponse(ride, wait, 0, "regional-mi".equals(lineId) ? "timetable" : "trip-times", true, null),
            List.of()
        );
    }

    private static CommuteResponses.PathResponse unavailable() {
        return new CommuteResponses.PathResponse(
            "unavailable", List.of(), List.of(), List.of(), List.of(), List.of(), 0, "unavailable", "No route");
    }

    private static CommuteResponses.ImpactResponse clear() {
        return clearWith(List.of());
    }

    private static CommuteResponses.ImpactResponse clearWith(List<CommuteResponses.MatchedImpactResponse> matches) {
        return new CommuteResponses.ImpactResponse("clear", "clear", "Clear", "No impacts.", matches,
            new CommuteResponses.TravelTimeEstimateResponse("standard", 0, 0, 0, 0, 0, "high", "Typical commute."));
    }

    private static CommuteResponses.ImpactResponse staleRegional() {
        return new CommuteResponses.ImpactResponse(
            "unavailable", "unavailable", "Impact data unavailable",
            "Regional alert matching is unavailable because the latest successful Metrolinx poll is missing or stale.",
            List.of(),
            new CommuteResponses.TravelTimeEstimateResponse("standard", 3600, 3600, 3600, 0, 0, "low", "Planning estimate only."));
    }

    private static CommuteResponses.MatchedImpactResponse lineOneDelay() {
        return new CommuteResponses.MatchedImpactResponse(
            "delay-line-1", "delay", "current", "minor", "Delay", "line-1", "1", "Union to Dundas", "Northbound",
            "Delays.", "TTC Live Alerts", List.of("line-1-union-dundas"), List.of(),
            OffsetDateTime.parse("2026-06-05T10:20:00-04:00"), OffsetDateTime.parse("2026-06-05T10:25:00-04:00"),
            null, "active-now", OffsetDateTime.parse("2026-06-05T10:20:00-04:00"));
    }
}
