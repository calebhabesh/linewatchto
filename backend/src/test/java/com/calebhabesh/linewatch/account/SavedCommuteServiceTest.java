package com.calebhabesh.linewatch.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.commute.CommuteImpactService;
import com.calebhabesh.linewatch.commute.CommutePathService;
import com.calebhabesh.linewatch.commute.CommuteResponses;
import com.calebhabesh.linewatch.alert.AlertDashboardService;
import com.calebhabesh.linewatch.regional.RegionalCommuteImpactService;
import com.calebhabesh.linewatch.regional.RegionalCommuteLineNotices;
import com.calebhabesh.linewatch.regional.RegionalCommutePathService;
import com.calebhabesh.linewatch.station.StationEntity;
import com.calebhabesh.linewatch.station.StationRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import static com.calebhabesh.linewatch.commute.RouteRequestMatchers.leg;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;

class SavedCommuteServiceTest {
    private final SavedCommuteRepository commuteRepository = mock(SavedCommuteRepository.class);
    private final StationRepository stationRepository = mock(StationRepository.class);
    private final CommutePathService commutePathService = mock(CommutePathService.class);
    private final CommuteImpactService commuteImpactService = mock(CommuteImpactService.class);
    private final Clock clock = Clock.fixed(Instant.parse("2026-06-05T14:30:00Z"), ZoneOffset.UTC);
    private final SavedCommuteService service = new SavedCommuteService(
        commuteRepository,
        stationRepository,
        commutePathService,
        commuteImpactService,
        clock
    );

    private final AccountEntity account = AccountEntity.create(
        "user_1",
        "rider@example.com",
        "Rider",
        "$2a$hash",
        false,
        Instant.parse("2026-06-05T14:00:00Z")
    );

    @BeforeEach
    void routeAndMatchEachAnswerWithTheStubs() {
        when(commutePathService.forOneAnswer()).thenReturn(commutePathService::path);
        when(commuteImpactService.forOneAnswer()).thenReturn(commuteImpactService::impactFor);
    }

    private static RegionalCommuteImpactService regionalImpacts() {
        RegionalCommuteImpactService impacts = mock(RegionalCommuteImpactService.class);
        when(impacts.forOneAnswer()).thenReturn(impacts::impactFor);
        return impacts;
    }

    private void stubCommutePathAndImpact(String originStationId, String destinationStationId) {
        CommuteResponses.PathResponse path = new CommuteResponses.PathResponse(
            "available",
            List.of(originStationId, destinationStationId),
            List.of("segment_" + originStationId + "_" + destinationStationId),
            List.of(),
            List.of("line-1"),
            List.of(),
            300,
            "gtfs-scheduled-median",
            "Default scheduled route: 2 stations on Line 1, about 5 min"
        );
        when(commutePathService.path(leg(originStationId, destinationStationId))).thenReturn(path);
        when(commuteImpactService.impactFor(path)).thenReturn(new CommuteResponses.ImpactResponse(
            "clear",
            "clear",
            "Clear",
            "No active or planned LineWatch impacts match this route.",
            List.of()
        ));
    }

    private CommuteResponses.PathResponse stubPath(String originStationId, String destinationStationId) {
        CommuteResponses.PathResponse path = new CommuteResponses.PathResponse(
            "available",
            List.of(originStationId, destinationStationId),
            List.of("segment_" + originStationId + "_" + destinationStationId),
            List.of(),
            List.of("line-1"),
            List.of(),
            300,
            "gtfs-scheduled-median",
            "Default scheduled route: 2 stations on Line 1, about 5 min"
        );
        when(commutePathService.path(leg(originStationId, destinationStationId))).thenReturn(path);
        when(commuteImpactService.impactFor(path)).thenReturn(new CommuteResponses.ImpactResponse(
            "clear",
            "clear",
            "Clear",
            "No active or planned LineWatch impacts match this route.",
            List.of()
        ));
        return path;
    }

    private void stubNameValidationStations() {
        when(stationRepository.findById("finch")).thenReturn(Optional.of(new StationEntity("finch", "Finch", 0, 0, false, 10, null)));
        when(stationRepository.findById("union")).thenReturn(Optional.of(new StationEntity("union", "Union", 0, 0, true, 20, null)));
    }

    @Test
    void rejectsDuplicateNamesIgnoringCaseAndSurroundingSpacesAcrossNetworks() {
        stubNameValidationStations();
        SavedCommuteEntity existing = SavedCommuteEntity.create("existing", account, " Test ", "regional", "a", "b", true, clock.instant());
        when(commuteRepository.findByAccountIdOrderByCreatedAtAsc(account.getId())).thenReturn(List.of(existing));
        for (String name : List.of("Test", "test", " TEST ")) {
            assertThatThrownBy(() -> service.create(account,
                new SavedCommuteService.CreateSavedCommuteRequest(name, "finch", "union", true)))
                .isInstanceOfSatisfying(AccountException.class, error -> {
                    assertThat(error.getStatus()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.getError()).isEqualTo("commute_name_exists");
                    assertThat(error.getMessage()).contains("Choose a different name");
                });
        }
        verify(commuteRepository, never()).save(any());
        var order = org.mockito.Mockito.inOrder(commuteRepository);
        order.verify(commuteRepository).lockCommuteOwner(account.getId());
        order.verify(commuteRepository).findByAccountIdOrderByCreatedAtAsc(account.getId());
    }

    @Test
    void rejectsRenamingToAnotherCommutesName() {
        stubNameValidationStations();
        SavedCommuteEntity edited = SavedCommuteEntity.create("edited", account, "Work", "finch", "union", clock.instant());
        SavedCommuteEntity existing = SavedCommuteEntity.create("existing", account, "Test", "a", "b", clock.instant());
        when(commuteRepository.findByIdAndAccountId("edited", account.getId())).thenReturn(Optional.of(edited));
        when(commuteRepository.findByAccountIdOrderByCreatedAtAsc(account.getId())).thenReturn(List.of(edited, existing));
        assertThatThrownBy(() -> service.updateRoute(account, "edited",
            new SavedCommuteService.UpdateSavedCommuteRequest(" test ", "finch", "union", true)))
            .isInstanceOfSatisfying(AccountException.class, error -> assertThat(error.getError()).isEqualTo("commute_name_exists"));
        assertThat(edited.getLabel()).isEqualTo("Work");
        verify(commuteRepository, never()).save(any());
    }

    @Test
    void allowsUnchangedNameWhenEditingEvenWithLegacyDuplicates() {
        stubNameValidationStations();
        SavedCommuteEntity edited = SavedCommuteEntity.create("edited", account, "Test", "finch", "union", clock.instant());
        when(commuteRepository.findByIdAndAccountId("edited", account.getId())).thenReturn(Optional.of(edited));
        when(commuteRepository.save(any(SavedCommuteEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        stubCommutePathAndImpact("finch", "union");
        assertThat(service.updateRoute(account, "edited",
            new SavedCommuteService.UpdateSavedCommuteRequest(" TEST ", "finch", "union", true)).label()).isEqualTo("TEST");
    }

    @Test
    void rejectsDuplicateGeneratedDefaultName() {
        stubNameValidationStations();
        when(commuteRepository.findByAccountIdOrderByCreatedAtAsc(account.getId())).thenReturn(List.of(
            SavedCommuteEntity.create("existing", account, "Finch to Union", "a", "b", clock.instant())));
        assertThatThrownBy(() -> service.create(account,
            new SavedCommuteService.CreateSavedCommuteRequest("", "finch", "union", true)))
            .isInstanceOfSatisfying(AccountException.class, error -> assertThat(error.getError()).isEqualTo("commute_name_exists"));
    }

    @Test
    void createsSavedCommuteWithResolvedStationNames() {
        StationEntity finch = new StationEntity("finch", "Finch", 0, 0, false, 10, null);
        StationEntity union = new StationEntity("union", "Union", 0, 0, true, 20, null);
        when(stationRepository.findById("finch")).thenReturn(Optional.of(finch));
        when(stationRepository.findById("union")).thenReturn(Optional.of(union));
        when(commuteRepository.save(any(SavedCommuteEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        stubCommutePathAndImpact("finch", "union");

        AccountResponses.SavedCommuteResponse response = service.create(
            account,
            new SavedCommuteService.CreateSavedCommuteRequest("Morning commute", "finch", "union", null)
        );

        assertThat(response.label()).isEqualTo("Morning commute");
        assertThat(response.originStationName()).isEqualTo("Finch");
        assertThat(response.destinationStationName()).isEqualTo("Union");
        assertThat(response.routeLabel()).isEqualTo("Finch -> Union");
        assertThat(response.path().estimatedTravelSeconds()).isEqualTo(300);
        assertThat(response.path().weightSource()).isEqualTo("gtfs-scheduled-median");
        assertThat(response.impact().statusLabel()).isEqualTo("Clear");
        assertThat(response.notificationRule()).satisfies(rule -> {
            assertThat(rule.enabled()).isTrue();
            assertThat(rule.dayMask()).isEqualTo(62);
            assertThat(rule.startMinute()).isEqualTo(390);
            assertThat(rule.endMinute()).isEqualTo(570);
            assertThat(rule.outboundSchedule()).isEqualTo(
                new AccountResponses.SavedCommuteNotificationScheduleResponse(62, 390, 570)
            );
            assertThat(rule.returnSchedule()).isEqualTo(
                new AccountResponses.SavedCommuteNotificationScheduleResponse(62, 900, 1140)
            );
            assertThat(rule.outboundEnabled()).isTrue();
            assertThat(rule.returnEnabled()).isTrue();
            assertThat(rule.eventTypes().suspensions()).isTrue();
            assertThat(rule.eventTypes().delays()).isTrue();
            assertThat(rule.eventTypes().reducedSpeedZones()).isTrue();
            assertThat(rule.eventTypes().plannedClosures()).isTrue();
            assertThat(rule.eventTypes().serviceRestored()).isTrue();
        });
    }

    @Test
    void createsSavedCommuteWithGranularNotificationRule() {
        StationEntity queen = new StationEntity("queen", "Queen", 0, 0, false, 10, null);
        StationEntity bloorYonge = new StationEntity("bloor-yonge", "Bloor-Yonge", 0, 0, true, 20, null);
        when(stationRepository.findById("queen")).thenReturn(Optional.of(queen));
        when(stationRepository.findById("bloor-yonge")).thenReturn(Optional.of(bloorYonge));
        when(commuteRepository.save(any(SavedCommuteEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        stubPath("queen", "bloor-yonge");

        AccountResponses.SavedCommuteResponse response = service.create(
            account,
            new SavedCommuteService.CreateSavedCommuteRequest(
                "Evening commute",
                "queen",
                "bloor-yonge",
                false,
                new SavedCommuteService.SavedCommuteNotificationRuleRequest(
                    true,
                    62,
                    16 * 60 + 30,
                    17 * 60 + 30,
                    true,
                    false,
                    new SavedCommuteService.SavedCommuteNotificationEventTypesRequest(
                        true,
                        true,
                        false,
                        false,
                        true
                    )
                )
            )
        );

        assertThat(response.notificationRule()).satisfies(rule -> {
            assertThat(rule.enabled()).isTrue();
            assertThat(rule.dayMask()).isEqualTo(62);
            assertThat(rule.startMinute()).isEqualTo(990);
            assertThat(rule.endMinute()).isEqualTo(1050);
            assertThat(rule.outboundEnabled()).isTrue();
            assertThat(rule.returnEnabled()).isFalse();
            assertThat(rule.eventTypes().reducedSpeedZones()).isFalse();
            assertThat(rule.eventTypes().plannedClosures()).isFalse();
        });
        ArgumentCaptor<SavedCommuteEntity> savedCommute = ArgumentCaptor.forClass(SavedCommuteEntity.class);
        verify(commuteRepository).save(savedCommute.capture());
        assertThat(savedCommute.getValue().getNotificationDayMask()).isEqualTo(62);
        assertThat(savedCommute.getValue().getNotificationStartMinute()).isEqualTo(990);
        assertThat(savedCommute.getValue().isNotificationReducedSpeedZoneEnabled()).isFalse();
    }

    @Test
    void createsSavedCommuteWithReturnTripWatchedByDefault() {
        StationEntity lawrenceWest = new StationEntity("lawrence-west", "Lawrence West", 0, 0, false, 10, null);
        StationEntity keele = new StationEntity("keele", "Keele", 0, 0, false, 20, null);
        when(stationRepository.findById("lawrence-west")).thenReturn(Optional.of(lawrenceWest));
        when(stationRepository.findById("keele")).thenReturn(Optional.of(keele));
        when(commuteRepository.save(any(SavedCommuteEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        stubPath("lawrence-west", "keele");
        stubPath("keele", "lawrence-west");

        AccountResponses.SavedCommuteResponse response = service.create(
            account,
            new SavedCommuteService.CreateSavedCommuteRequest("West-end commute", "lawrence-west", "keele", null)
        );

        assertThat(response.watchReturnTrip()).isTrue();
        assertThat(response.outboundLeg().id()).isEqualTo("outbound");
        assertThat(response.outboundLeg().routeLabel()).isEqualTo("Lawrence West -> Keele");
        assertThat(response.returnLeg()).isNotNull();
        assertThat(response.returnLeg().id()).isEqualTo("return");
        assertThat(response.returnLeg().routeLabel()).isEqualTo("Keele -> Lawrence West");
        verify(commutePathService).path(leg("lawrence-west", "keele"));
        verify(commutePathService).path(leg("keele", "lawrence-west"));
    }

    @Test
    void createsOneWaySavedCommuteWhenReturnTripIsDisabled() {
        StationEntity lawrenceWest = new StationEntity("lawrence-west", "Lawrence West", 0, 0, false, 10, null);
        StationEntity keele = new StationEntity("keele", "Keele", 0, 0, false, 20, null);
        when(stationRepository.findById("lawrence-west")).thenReturn(Optional.of(lawrenceWest));
        when(stationRepository.findById("keele")).thenReturn(Optional.of(keele));
        when(commuteRepository.save(any(SavedCommuteEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        stubPath("lawrence-west", "keele");

        AccountResponses.SavedCommuteResponse response = service.create(
            account,
            new SavedCommuteService.CreateSavedCommuteRequest("One way", "lawrence-west", "keele", false)
        );

        assertThat(response.watchReturnTrip()).isFalse();
        assertThat(response.outboundLeg().routeLabel()).isEqualTo("Lawrence West -> Keele");
        assertThat(response.returnLeg()).isNull();
        verify(commutePathService).path(leg("lawrence-west", "keele"));
        verify(commutePathService, never()).path(leg("keele", "lawrence-west"));
    }

    @Test
    void rejectsSameOriginAndDestination() {
        assertThatThrownBy(() -> service.create(
            account,
            new SavedCommuteService.CreateSavedCommuteRequest("Loop", "union", "union", null)
        ))
            .isInstanceOf(AccountException.class)
            .extracting("status")
            .isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void rejectsOverlongSavedCommuteLabelBeforeSaving() {
        assertThatThrownBy(() -> service.create(
            account,
            new SavedCommuteService.CreateSavedCommuteRequest("A".repeat(121), "finch", "union", null)
        ))
            .isInstanceOf(AccountException.class)
            .hasMessageContaining("Commute label must be 120 characters or less");
        verify(commuteRepository, never()).save(any(SavedCommuteEntity.class));
    }

    @Test
    void rejectsOverlongStationIdsBeforeRepositoryLookup() {
        String stationId = "a".repeat(81);

        assertThatThrownBy(() -> service.create(
            account,
            new SavedCommuteService.CreateSavedCommuteRequest("Bad station", stationId, "union", null)
        ))
            .isInstanceOf(AccountException.class)
            .hasMessageContaining("Station id must be 80 characters or less");
        verify(stationRepository, never()).findById(stationId);
    }

    @Test
    void listsCommutesForCurrentAccountOnly() {
        StationEntity finch = new StationEntity("finch", "Finch", 0, 0, false, 10, null);
        StationEntity union = new StationEntity("union", "Union", 0, 0, true, 20, null);
        SavedCommuteEntity commute = SavedCommuteEntity.create(
            "commute_1",
            account,
            "Morning commute",
            "finch",
            "union",
            true,
            Instant.parse("2026-06-05T14:30:00Z")
        );
        when(commuteRepository.findByAccountIdOrderByCreatedAtAsc("user_1")).thenReturn(List.of(commute));
        // One query names the commutes' stations and the transfer points' TTC stations.
        when(stationRepository.findAllById(any())).thenReturn(List.of(finch, union));
        stubPath("finch", "union");
        stubPath("union", "finch");

        AccountResponses.SavedCommuteListResponse response = service.list(account);

        assertThat(response.commutes()).singleElement().satisfies(item -> {
            assertThat(item.id()).isEqualTo("commute_1");
            assertThat(item.routeLabel()).isEqualTo("Finch -> Union");
            assertThat(item.path().estimatedTravelSeconds()).isEqualTo(300);
            assertThat(item.path().weightSource()).isEqualTo("gtfs-scheduled-median");
            assertThat(item.impact().statusLabel()).isEqualTo("Clear");
            assertThat(item.notificationRule().dayMask()).isEqualTo(62);
        });
    }

    @Test
    void updatesSavedCommuteNotificationRuleForCurrentAccount() {
        StationEntity finch = new StationEntity("finch", "Finch", 0, 0, false, 10, null);
        StationEntity union = new StationEntity("union", "Union", 0, 0, true, 20, null);
        SavedCommuteEntity commute = SavedCommuteEntity.create(
            "commute_1",
            account,
            "Morning commute",
            "finch",
            "union",
            true,
            Instant.parse("2026-06-05T14:30:00Z")
        );
        when(commuteRepository.findByIdAndAccountId("commute_1", "user_1")).thenReturn(Optional.of(commute));
        when(commuteRepository.save(commute)).thenReturn(commute);
        when(stationRepository.findAllById(List.of("finch", "union"))).thenReturn(List.of(finch, union));
        stubPath("finch", "union");
        stubPath("union", "finch");

        AccountResponses.SavedCommuteResponse response = service.updateNotificationRule(
            account,
            "commute_1",
            new SavedCommuteService.SavedCommuteNotificationRuleRequest(
                true,
                62,
                8 * 60,
                9 * 60,
                true,
                true,
                new SavedCommuteService.SavedCommuteNotificationEventTypesRequest(
                    true,
                    false,
                    true,
                    true,
                    false
                ),
                new SavedCommuteService.SavedCommuteNotificationScheduleRequest(62, 7 * 60, 9 * 60 + 30),
                new SavedCommuteService.SavedCommuteNotificationScheduleRequest(62, 15 * 60, 19 * 60)
            )
        );

        assertThat(response.notificationRule()).satisfies(rule -> {
            assertThat(rule.dayMask()).isEqualTo(62);
            assertThat(rule.startMinute()).isEqualTo(420);
            assertThat(rule.endMinute()).isEqualTo(570);
            assertThat(rule.eventTypes().delays()).isFalse();
            assertThat(rule.eventTypes().serviceRestored()).isFalse();
            assertThat(rule.outboundSchedule()).satisfies(schedule -> {
                assertThat(schedule.dayMask()).isEqualTo(62);
                assertThat(schedule.startMinute()).isEqualTo(420);
                assertThat(schedule.endMinute()).isEqualTo(570);
            });
            assertThat(rule.returnSchedule()).satisfies(schedule -> {
                assertThat(schedule.dayMask()).isEqualTo(62);
                assertThat(schedule.startMinute()).isEqualTo(900);
                assertThat(schedule.endMinute()).isEqualTo(1140);
            });
        });
        verify(commuteRepository).save(commute);
    }

    @Test
    void disabledEventTypesDoNotMarkSavedCommuteAffectedButRemainVisibleAsIgnoredRouteMatches() {
        CommuteResponses.ImpactResponse impact = reducedSpeedZoneCommuteImpact(true, true);

        assertThat(impact.status()).isEqualTo("clear");
        assertThat(impact.severity()).isEqualTo("clear");
        assertThat(impact.statusLabel()).isEqualTo("Clear by filters");
        assertThat(impact.matchedImpacts()).singleElement().satisfies(match -> {
            assertThat(match.kind()).isEqualTo("reduced-speed-zone");
            assertThat(match.ignoredByRule()).isTrue();
        });
        assertThat(impact.travelTimeEstimate().status()).isEqualTo("estimated");
        assertThat(impact.travelTimeEstimate().extraHighSeconds()).isPositive();
    }

    @Test
    void notificationSwitchesNeverHideImpactsOnTheRoute() {
        // Notifications off hide the alert-type filters too, so nothing is filtered.
        assertThat(reducedSpeedZoneCommuteImpact(false, true)).satisfies(impact -> {
            assertThat(impact.status()).isEqualTo("affected");
            assertThat(impact.matchedImpacts()).singleElement()
                .satisfies(match -> assertThat(match.ignoredByRule()).isFalse());
        });
        // A leg's notifications off still count its impacts (only the RSZ type filter is off here).
        SavedCommuteEntity rule = SavedCommuteEntity.create("c", account, "Work", "a", "b", false, Instant.parse("2026-06-05T14:30:00Z"));
        rule.updateNotificationRule(true, 127, null, null, false, false, true, true, true, true, true, Instant.parse("2026-06-05T14:31:00Z"));
        CommuteResponses.MatchedImpactResponse delay = new CommuteResponses.MatchedImpactResponse(
            "d", "delay", "current", "minor", "Delay", "line-1", "1", null, null, null, "TTC", List.of(), List.of(),
            null, null, null, "active-now", null, false);
        assertThat(SavedCommuteAlertRules.dashboardMatchCounts(rule, delay)).isTrue();
    }

    @Test
    void eachLegNamesItsNextTripAndTheMatchesThatReachIt() {
        // Fri Jun 5, 10:30 AM in Toronto: the morning trip is over, so Monday's is next; the trip home is today.
        SavedCommuteEntity commute = SavedCommuteEntity.create("commute_1", account, "Work", "finch", "union", true, clock.instant());
        commute.updateNotificationRule(true, 62, 390, 570, 62, 900, 1140, true, true, true, true, true, true, true, clock.instant());
        stubPath("finch", "union");
        stubPath("union", "finch");
        CommuteResponses.MatchedImpactResponse delay = new CommuteResponses.MatchedImpactResponse(
            "delay-now", "delay", "current", "minor", "Delay", "line-1", "1", null, null, null, "TTC", List.of(), List.of(),
            null, null, null, "active-now", null, false);
        // Monday 5:00 to 7:00 AM reaches Monday's trip; Tuesday 7:00 to 8:00 AM only a later one.
        CommuteResponses.MatchedImpactResponse monday = plannedClosure("closure-monday",
            "2026-06-08T05:00:00-04:00", "2026-06-08T07:00:00-04:00");
        CommuteResponses.MatchedImpactResponse tuesday = plannedClosure("closure-tuesday",
            "2026-06-09T07:00:00-04:00", "2026-06-09T08:00:00-04:00");
        when(commuteImpactService.impactFor(any())).thenReturn(new CommuteResponses.ImpactResponse(
            "affected", "minor", "Affected now", "", List.of(delay, monday, tuesday)));
        when(commuteImpactService.responseForMatches(any(), any())).thenAnswer(invocation -> new CommuteResponses.ImpactResponse(
            "affected", "minor", "Affected now", "", invocation.getArgument(1)));
        when(commuteRepository.findByAccountIdOrderByCreatedAtAsc("user_1")).thenReturn(List.of(commute));
        stubNameValidationStations();

        AccountResponses.SavedCommuteResponse response = service.list(account).commutes().getFirst();

        assertThat(response.outboundLeg().nextTrip()).satisfies(trip -> {
            assertThat(trip.startsAt()).isEqualTo(Instant.parse("2026-06-08T10:30:00Z"));
            assertThat(trip.endsAt()).isEqualTo(Instant.parse("2026-06-08T13:30:00Z"));
            assertThat(trip.lastArrivalAt()).isEqualTo(trip.endsAt().plusSeconds(response.outboundLeg().path().estimatedTravelSeconds()));
            assertThat(trip.allDay()).isFalse();
            // Friday's delay says nothing about Monday's trip.
            assertThat(trip.impactIds()).containsExactly("closure-monday");
        });
        assertThat(response.outboundLeg().impact().matchedImpacts().getFirst().tripReach()).isEqualTo("now");
        assertThat(response.returnLeg().nextTrip()).satisfies(trip -> {
            assertThat(trip.startsAt()).isEqualTo(Instant.parse("2026-06-05T19:00:00Z"));
            assertThat(trip.impactIds()).isEmpty();
        });
        // Upcoming work names the first trip it reaches; the delay in effect and work outside the trip times do not.
        assertThat(response.outboundLeg().firstAffectedTrips())
            .extracting(CommuteResponses.FirstAffectedTripResponse::impactId, CommuteResponses.FirstAffectedTripResponse::startsAt)
            .containsExactly(
                org.assertj.core.groups.Tuple.tuple("closure-monday", Instant.parse("2026-06-08T10:30:00Z")),
                org.assertj.core.groups.Tuple.tuple("closure-tuesday", Instant.parse("2026-06-09T10:30:00Z")));
        assertThat(response.returnLeg().firstAffectedTrips()).isEmpty();
    }

    private static CommuteResponses.MatchedImpactResponse plannedClosure(String id, String startsAt, String endsAt) {
        return new CommuteResponses.MatchedImpactResponse(
            id, "planned-closure", "planned", "planned", "Planned Closure", "line-1", "1", null, null, null, "TTC",
            List.of(), List.of(), null, null, null, "upcoming", null, false)
            .withServiceWindows(new CommuteResponses.ServiceWindows(List.of(new CommuteResponses.ServiceWindow(
                OffsetDateTime.parse(startsAt), OffsetDateTime.parse(endsAt), false)), true));
    }

    private CommuteResponses.ImpactResponse reducedSpeedZoneCommuteImpact(boolean notificationsEnabled, boolean outboundEnabled) {
        AlertDashboardService dashboardService = mock(AlertDashboardService.class);
        SavedCommuteService serviceWithRealImpactMatching = new SavedCommuteService(
            commuteRepository,
            stationRepository,
            commutePathService,
            new CommuteImpactService(dashboardService),
            clock
        );
        StationEntity vaughan = new StationEntity("vaughan-metropolitan-centre", "Vaughan Metropolitan Centre", 0, 0, true, 10, null);
        StationEntity union = new StationEntity("union", "Union", 0, 0, true, 20, null);
        SavedCommuteEntity commute = SavedCommuteEntity.create(
            "commute_1",
            account,
            "Work",
            "vaughan-metropolitan-centre",
            "union",
            false,
            Instant.parse("2026-06-05T14:30:00Z")
        );
        commute.updateNotificationRule(
            notificationsEnabled,
            127,
            null,
            null,
            outboundEnabled,
            true,
            true,
            true,
            false,
            true,
            true,
            Instant.parse("2026-06-05T14:31:00Z")
        );
        String segmentId = "line-1-vaughan-metropolitan-centre-union";
        CommuteResponses.PathResponse path = new CommuteResponses.PathResponse(
            "available",
            List.of("vaughan-metropolitan-centre", "union"),
            List.of(segmentId),
            List.of(new CommuteResponses.PathSegmentHopResponse(
                segmentId,
                "line-1",
                "vaughan-metropolitan-centre",
                "union",
                "forward"
            )),
            List.of("line-1"),
            List.of(),
            2520,
            "gtfs-scheduled-median",
            "Default scheduled route: 2 stations on Line 1, about 42 min"
        );
        when(commuteRepository.findByAccountIdOrderByCreatedAtAsc("user_1")).thenReturn(List.of(commute));
        when(stationRepository.findAllById(List.of("vaughan-metropolitan-centre", "union"))).thenReturn(List.of(vaughan, union));
        when(commutePathService.path(leg("vaughan-metropolitan-centre", "union"))).thenReturn(path);
        when(dashboardService.activeAlerts(any())).thenReturn(List.of());
        when(dashboardService.delays(any())).thenReturn(List.of());
        when(dashboardService.reducedSpeedZones(any())).thenReturn(List.of(new AlertDashboardService.ReducedSpeedZoneDto(
            "rsz-line-1",
            "line-1",
            "1",
            "Reduced Speed Zone",
            "Sheppard West to Wilson",
            "Southbound",
            "Trains are operating through a reduced speed zone.",
            OffsetDateTime.parse("2026-06-05T10:20:00-04:00"),
            OffsetDateTime.parse("2026-06-05T10:25:00-04:00"),
            List.of(segmentId),
            List.of("ttc-route-1"),
            List.of(),
            "TTC Live Alerts",
            null,
            null,
            null,
            null,
            null,
            null,
            null
        )));
        when(dashboardService.activeSegmentImpacts(any())).thenReturn(Map.of());
        when(dashboardService.plannedClosures(any())).thenReturn(List.of());
        when(dashboardService.activeStationNodeImpacts(any())).thenReturn(List.of());

        return serviceWithRealImpactMatching.list(account).commutes().getFirst().outboundLeg().impact();
    }

    @Test
    void theListCarriesLineNoticesOnlyForARiderOfGoOrUp() {
        RegionalCommutePathService regionalPathService = mock(RegionalCommutePathService.class);
        RegionalCommuteImpactService regionalImpactService = regionalImpacts();
        RegionalCommuteLineNotices lineNotices = mock(RegionalCommuteLineNotices.class);
        SavedCommuteService regionalService = new SavedCommuteService(
            commuteRepository, stationRepository, commutePathService, commuteImpactService,
            regionalPathService, regionalImpactService, lineNotices, clock
        );
        when(commuteRepository.findByAccountIdOrderByCreatedAtAsc("user_1")).thenReturn(List.of());

        assertThat(regionalService.list(account).lineNotices()).isEmpty();
        verify(lineNotices, never()).current();

        CommuteResponses.PathResponse path = new CommuteResponses.PathResponse(
            "available", List.of("bloor", "pearson-airport"), List.of("segment-up-bloor-mount-dennis"), List.of(),
            List.of("regional-up"), List.of(), 900, "regional-topology-estimate", "Default regional route"
        );
        CommuteResponses.ImpactResponse clear = new CommuteResponses.ImpactResponse(
            "clear", "clear", "Clear", "No fresh regional impacts match this route.", List.of()
        );
        when(commuteRepository.findByAccountIdOrderByCreatedAtAsc("user_1")).thenReturn(List.of(SavedCommuteEntity.create(
            "commute_1", account, "Airport", "regional", "bloor", "pearson-airport", false,
            Instant.parse("2026-06-05T14:00:00Z"))));
        when(regionalPathService.path(leg("bloor", "pearson-airport"))).thenReturn(path);
        when(regionalImpactService.impactFor(path)).thenReturn(clear);
        CommuteResponses.LineNoticeResponse notice = new CommuteResponses.LineNoticeResponse(
            "possible-impact", "regional-go-1-up", List.of("regional-up"), "Dec. 11-12: Service adjustments", null, null, null);
        when(lineNotices.current()).thenReturn(List.of(notice));

        AccountResponses.SavedCommuteListResponse response = regionalService.list(account);

        assertThat(response.lineNotices()).containsExactly(notice);
        // Information only: the leg stays as its matches say.
        assertThat(response.commutes().getFirst().outboundLeg().impact().status()).isEqualTo("clear");
        assertThat(response.commutes().getFirst().outboundLeg().impact().matchedImpacts()).isEmpty();
    }

    @Test
    void theNextTripSaysWhenItsOwnDayHasNoScheduledTrains() {
        RegionalCommutePathService regionalPathService = mock(RegionalCommutePathService.class);
        RegionalCommuteImpactService regionalImpactService = regionalImpacts();
        com.calebhabesh.linewatch.regional.RegionalServiceDays serviceDays =
            mock(com.calebhabesh.linewatch.regional.RegionalServiceDays.class);
        SavedCommuteService regionalService = new SavedCommuteService(
            commuteRepository, stationRepository, commutePathService, commuteImpactService,
            regionalPathService, regionalImpactService, null, serviceDays, clock
        );
        CommuteResponses.PathResponse path = new CommuteResponses.PathResponse(
            "available", List.of("milton", "union"), List.of("segment-mi"), List.of(),
            List.of("regional-mi"), List.of(), 3600, "regional-topology-estimate", "Default regional route"
        );
        SavedCommuteEntity commute = SavedCommuteEntity.create(
            "commute_1", account, "Work", "regional", "milton", "union", false, Instant.parse("2026-06-05T14:00:00Z"));
        // Weekdays 7:00-9:30 AM: on Friday morning after it, the next trip is Monday's.
        commute.updateNotificationRule(true, 62, 420, 570, true, false, true, false, true, false, true,
            Instant.parse("2026-06-05T14:05:00Z"));
        java.time.LocalDate monday = java.time.LocalDate.of(2026, 6, 8);
        CommuteResponses.NoTrainsResponse none = new CommuteResponses.NoTrainsResponse(monday, monday.plusDays(1));
        when(commuteRepository.findByAccountIdOrderByCreatedAtAsc("user_1")).thenReturn(List.of(commute));
        when(regionalPathService.path(any(com.calebhabesh.linewatch.commute.CommuteRouteRequest.class))).thenReturn(path);
        when(regionalImpactService.impactFor(path)).thenReturn(new CommuteResponses.ImpactResponse(
            "clear", "clear", "Clear", "No fresh regional impacts match this route.", List.of()));
        when(serviceDays.withoutTrains(any(), any())).thenReturn(Optional.empty());
        when(serviceDays.withoutTrains(path, monday)).thenReturn(Optional.of(none));

        CommuteResponses.CommuteLegResponse leg = regionalService.list(account).commutes().getFirst().outboundLeg();

        assertThat(leg.nextTrip().noTrains()).isEqualTo(none);
        assertThat(leg.nextTrip().fewTrains()).isNull();
        // The timetable is not a disruption: the leg's impacts stay as they are.
        assertThat(leg.impact().status()).isEqualTo("clear");
        assertThat(leg.nextTrip().impactIds()).isEmpty();

        // The day has trains after all, but only a few.
        CommuteResponses.FewTrainsResponse few = new CommuteResponses.FewTrainsResponse(monday, 6, "milton", "union");
        when(serviceDays.withoutTrains(path, monday)).thenReturn(Optional.empty());
        when(regionalPathService.fewTrains(path, monday)).thenReturn(Optional.of(few));
        leg = regionalService.list(account).commutes().getFirst().outboundLeg();
        assertThat(leg.nextTrip().noTrains()).isNull();
        assertThat(leg.nextTrip().fewTrains()).isEqualTo(few);
        assertThat(leg.impact().status()).isEqualTo("clear");
    }

    @Test
    void createsNetworkScopedRegionalCommuteWithRouteNotificationRules() {
        RegionalCommutePathService regionalPathService = mock(RegionalCommutePathService.class);
        RegionalCommuteImpactService regionalImpactService = regionalImpacts();
        SavedCommuteService regionalService = new SavedCommuteService(
            commuteRepository,
            stationRepository,
            commutePathService,
            commuteImpactService,
            regionalPathService,
            regionalImpactService,
            clock
        );
        CommuteResponses.PathResponse path = new CommuteResponses.PathResponse(
            "available",
            List.of("bloor", "mount-dennis", "weston", "pearson-airport"),
            List.of("segment-up-bloor-mount-dennis", "segment-up-mount-dennis-weston", "segment-up-weston-pearson-airport"),
            List.of(),
            List.of("regional-up"),
            List.of(),
            900,
            "regional-topology-estimate",
            "Default regional route: 4 stations on UP, planning estimate about 15 min"
        );
        CommuteResponses.ImpactResponse impact = new CommuteResponses.ImpactResponse(
            "clear", "clear", "Clear", "No fresh regional impacts match this route.", List.of()
        );
        when(regionalPathService.path(leg("bloor", "pearson-airport"))).thenReturn(path);
        when(regionalImpactService.impactFor(path)).thenReturn(impact);
        when(commuteRepository.existsByAccountIdAndNetworkIdAndOriginStationIdAndDestinationStationId(
            "user_1", "regional", "bloor", "pearson-airport"
        )).thenReturn(false);
        when(commuteRepository.save(any(SavedCommuteEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        AccountResponses.SavedCommuteResponse response = regionalService.create(
            account,
            new SavedCommuteService.CreateSavedCommuteRequest(
                "Airport",
                "bloor",
                "pearson-airport",
                false,
                null,
                "regional"
            )
        );

        assertThat(response.networkId()).isEqualTo("regional");
        assertThat(response.originStationName()).isEqualTo("Bloor");
        assertThat(response.destinationStationName()).isEqualTo("Pearson Airport");
        assertThat(response.path().lineIds()).containsExactly("regional-up");
        assertThat(response.notificationRule().enabled()).isTrue();
        verify(stationRepository, never()).findById(any());
        verify(commutePathService, never()).path(any(com.calebhabesh.linewatch.commute.CommuteRouteRequest.class));
    }

    @Test
    void updatesTtcCommuteRouteAndRecalculatesBothLegsWithoutChangingNotificationRules() {
        StationEntity queen = new StationEntity("queen", "Queen", 0, 0, false, 10, null);
        StationEntity bloorYonge = new StationEntity("bloor-yonge", "Bloor-Yonge", 0, 0, true, 20, null);
        SavedCommuteEntity commute = SavedCommuteEntity.create(
            "commute_1",
            account,
            "Old route",
            "finch",
            "union",
            false,
            Instant.parse("2026-06-05T14:00:00Z")
        );
        commute.updateNotificationRule(
            true,
            62,
            420,
            570,
            true,
            false,
            true,
            false,
            true,
            false,
            true,
            Instant.parse("2026-06-05T14:05:00Z")
        );
        when(commuteRepository.findByIdAndAccountId("commute_1", "user_1")).thenReturn(Optional.of(commute));
        when(commuteRepository.existsByAccountIdAndNetworkIdAndOriginStationIdAndDestinationStationId(
            "user_1", "ttc", "queen", "bloor-yonge"
        )).thenReturn(false);
        when(stationRepository.findById("queen")).thenReturn(Optional.of(queen));
        when(stationRepository.findById("bloor-yonge")).thenReturn(Optional.of(bloorYonge));
        when(commuteRepository.save(commute)).thenReturn(commute);
        stubPath("queen", "bloor-yonge");
        stubPath("bloor-yonge", "queen");

        AccountResponses.SavedCommuteResponse response = service.updateRoute(
            account,
            "commute_1",
            new SavedCommuteService.UpdateSavedCommuteRequest(
                "Downtown",
                "queen",
                "bloor-yonge",
                true
            )
        );

        assertThat(response.networkId()).isEqualTo("ttc");
        assertThat(response.label()).isEqualTo("Downtown");
        assertThat(response.routeLabel()).isEqualTo("Queen -> Bloor-Yonge");
        assertThat(response.watchReturnTrip()).isTrue();
        assertThat(response.outboundLeg().path().segmentIds())
            .containsExactly("segment_queen_bloor-yonge");
        assertThat(response.returnLeg().path().segmentIds())
            .containsExactly("segment_bloor-yonge_queen");
        assertThat(response.notificationRule()).satisfies(rule -> {
            assertThat(rule.enabled()).isTrue();
            assertThat(rule.outboundEnabled()).isTrue();
            assertThat(rule.returnEnabled()).isFalse();
            assertThat(rule.eventTypes().delays()).isFalse();
            assertThat(rule.eventTypes().reducedSpeedZones()).isTrue();
            assertThat(rule.eventTypes().plannedClosures()).isFalse();
        });
        verify(commutePathService).path(leg("queen", "bloor-yonge"));
        verify(commutePathService).path(leg("bloor-yonge", "queen"));
    }

    @Test
    void routesBothLegsOfATtcCommuteThroughItsViaStationAtEachLegsTripTimes() {
        stubNameValidationStations();
        when(stationRepository.findById("spadina")).thenReturn(Optional.of(new StationEntity("spadina", "Spadina", 0, 0, true, 15, null)));
        when(commutePathService.knowsStation("spadina")).thenReturn(true);
        when(commuteRepository.save(any(SavedCommuteEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        stubPath("finch", "union");
        stubPath("union", "finch");

        AccountResponses.SavedCommuteResponse response = service.create(
            account,
            new SavedCommuteService.CreateSavedCommuteRequest("Work", "finch", "union", true, null, "ttc", " spadina ")
        );

        assertThat(response.viaStationId()).isEqualTo("spadina");
        assertThat(response.viaStationName()).isEqualTo("Spadina");
        ArgumentCaptor<com.calebhabesh.linewatch.commute.CommuteRouteRequest> requests =
            ArgumentCaptor.forClass(com.calebhabesh.linewatch.commute.CommuteRouteRequest.class);
        verify(commutePathService, org.mockito.Mockito.atLeast(2)).path(requests.capture());
        assertThat(requests.getAllValues()).anySatisfy(request -> {
            assertThat(request.originStationId()).isEqualTo("finch");
            assertThat(request.viaStationId()).isEqualTo("spadina");
            assertThat(request.window()).isEqualTo(new com.calebhabesh.linewatch.commute.CommuteTripWindow(62, 390, 570));
        });
        assertThat(requests.getAllValues()).anySatisfy(request -> {
            assertThat(request.originStationId()).isEqualTo("union");
            assertThat(request.viaStationId()).isEqualTo("spadina");
            assertThat(request.window()).isEqualTo(new com.calebhabesh.linewatch.commute.CommuteTripWindow(62, 900, 1140));
        });
    }

    @Test
    void rejectsViaStationsThatCannotRouteTheCommute() {
        stubNameValidationStations();
        when(stationRepository.findById("kipling")).thenReturn(Optional.of(new StationEntity("kipling", "Kipling", 0, 0, false, 30, null)));
        when(commutePathService.knowsStation("kipling")).thenReturn(true);
        when(commutePathService.path(leg("finch", "union"))).thenReturn(new CommuteResponses.PathResponse(
            "unavailable", List.of("finch", "union"), List.of(), List.of(), List.of(), List.of(), 0,
            "unavailable", "No route passes through the chosen station"));

        assertThatThrownBy(() -> service.create(account,
            new SavedCommuteService.CreateSavedCommuteRequest("Work", "finch", "union", false, null, "ttc", "kipling")))
            .isInstanceOfSatisfying(AccountException.class, error -> assertThat(error.getError()).isEqualTo("via_unreachable"));
        assertThatThrownBy(() -> service.create(account,
            new SavedCommuteService.CreateSavedCommuteRequest("Work", "finch", "union", false, null, "ttc", "union")))
            .isInstanceOfSatisfying(AccountException.class, error -> assertThat(error.getError()).isEqualTo("via_is_endpoint"));
        assertThatThrownBy(() -> service.create(account,
            new SavedCommuteService.CreateSavedCommuteRequest("Work", "finch", "union", false, null, "ttc", "nowhere")))
            .isInstanceOfSatisfying(AccountException.class, error -> assertThat(error.getError()).isEqualTo("unknown_via_station"));
        verify(commuteRepository, never()).save(any(SavedCommuteEntity.class));
    }

    @Test
    void routeEditsKeepTheViaStationUnlessTheyClearIt() {
        stubNameValidationStations();
        when(stationRepository.findById("spadina")).thenReturn(Optional.of(new StationEntity("spadina", "Spadina", 0, 0, true, 15, null)));
        when(commutePathService.knowsStation("spadina")).thenReturn(true);
        SavedCommuteEntity commute = SavedCommuteEntity.create("commute_1", account, "Work", "finch", "union", false, clock.instant());
        commute.updateViaStation("spadina", clock.instant());
        when(commuteRepository.findByIdAndAccountId("commute_1", "user_1")).thenReturn(Optional.of(commute));
        when(commuteRepository.save(any(SavedCommuteEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        stubPath("finch", "union");

        AccountResponses.SavedCommuteResponse kept = service.updateRoute(account, "commute_1",
            new SavedCommuteService.UpdateSavedCommuteRequest("Work", "finch", "union", false));
        AccountResponses.SavedCommuteResponse cleared = service.updateRoute(account, "commute_1",
            new SavedCommuteService.UpdateSavedCommuteRequest("Work", "finch", "union", false, ""));

        assertThat(kept.viaStationId()).isEqualTo("spadina");
        assertThat(cleared.viaStationId()).isNull();
        assertThat(commute.getViaStationId()).isNull();
    }

    @Test
    void gtfsGoAndUpCommutesTakeNoViaStation() {
        assertThatThrownBy(() -> service.create(account,
            new SavedCommuteService.CreateSavedCommuteRequest("Go", "union", "oakville", false, null, "regional", "exhibition")))
            .isInstanceOfSatisfying(AccountException.class, error -> assertThat(error.getError()).isEqualTo("via_not_supported"));
    }
}
