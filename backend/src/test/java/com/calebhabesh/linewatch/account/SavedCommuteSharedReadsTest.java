package com.calebhabesh.linewatch.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.alert.AlertDashboardService;
import com.calebhabesh.linewatch.alert.TtcDashboardReadModel;
import com.calebhabesh.linewatch.commute.CommuteImpactService;
import com.calebhabesh.linewatch.commute.CommutePathService;
import com.calebhabesh.linewatch.commute.CommuteResponses;
import com.calebhabesh.linewatch.commute.CommuteTravelTimeRepository;
import com.calebhabesh.linewatch.regional.MetrolinxSourceSystem;
import com.calebhabesh.linewatch.regional.RegionalAlertStore;
import com.calebhabesh.linewatch.regional.RegionalCommuteImpactService;
import com.calebhabesh.linewatch.regional.RegionalCommutePathService;
import com.calebhabesh.linewatch.regional.RegionalIngestionFreshness;
import com.calebhabesh.linewatch.regional.RegionalNormalizedAlert;
import com.calebhabesh.linewatch.station.LineSegmentEntity;
import com.calebhabesh.linewatch.station.LineSegmentRepository;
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
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * One answer reads the TTC alerts, the TTC schedule signature, and the GO/UP alerts once each, however
 * many commutes it covers, and the next answer reads them again. Real routing and matching over stubbed sources.
 */
class SavedCommuteSharedReadsTest {
    private static final Instant NOW = Instant.parse("2026-06-05T11:30:00Z");
    private static final OffsetDateTime STARTED = OffsetDateTime.parse("2026-06-05T11:00:00Z");

    private final Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
    private final SavedCommuteRepository commutes = mock(SavedCommuteRepository.class);
    private final StationRepository stations = mock(StationRepository.class);
    private final LineSegmentRepository segments = mock(LineSegmentRepository.class);
    private final CommuteTravelTimeRepository travelTimes = mock(CommuteTravelTimeRepository.class);
    private final AlertDashboardService dashboard = mock(AlertDashboardService.class);
    private final RegionalAlertStore regionalAlerts = mock(RegionalAlertStore.class);
    private final RegionalIngestionFreshness freshness = mock(RegionalIngestionFreshness.class);
    private final CommuteImpactService ttcImpacts = new CommuteImpactService(dashboard);
    private final SavedCommuteService service = new SavedCommuteService(
        commutes, stations, new CommutePathService(segments, travelTimes), ttcImpacts,
        new RegionalCommutePathService(),
        new RegionalCommuteImpactService(regionalAlerts, freshness, ttcImpacts, clock), clock);
    private final AccountEntity account = AccountEntity.create(
        "user_1", "rider@example.com", "Rider", "$2a$hash", false, NOW);

    @BeforeEach
    void stubSources() {
        when(stations.findAllById(any())).thenReturn(List.of());
        when(stations.findById(anyString())).thenAnswer(call -> {
            String id = call.getArgument(0);
            return Optional.of(new StationEntity(id, id, 0, 0, false, 1, null));
        });
        when(segments.findAllByOrderBySortOrderAsc()).thenReturn(List.of(
            new LineSegmentEntity("finch-dundas", "line-1", "finch", "dundas", null, "M 0 0", 1),
            new LineSegmentEntity("dundas-union", "line-1", "dundas", "union", null, "M 0 0", 2)));
        when(travelTimes.findSeededFallbackSegmentWeights()).thenReturn(Map.of());
        when(travelTimes.activeScheduleSignature()).thenReturn("no-active-gtfs-import");
        when(dashboard.activeAlerts(any())).thenAnswer(call -> model(call.getArgument(0)).activeAlerts());
        when(dashboard.activeSegmentImpacts(any())).thenAnswer(call -> model(call.getArgument(0)).segmentImpacts());
        when(dashboard.createReadModel()).thenReturn(ttcSuspension("ttc-1"));
        when(freshness.isFresh()).thenReturn(true);
        when(regionalAlerts.findActiveAlerts()).thenReturn(List.of(goDelay("go-1")));
        when(commutes.save(any(SavedCommuteEntity.class))).thenAnswer(call -> call.getArgument(0));
        saved(ttc("a", "finch", "union"), ttc("b", "finch", "dundas"), ttc("c", "dundas", "union"),
            regional("d", "milton", "union"), regional("e", "milton", "kipling"), cross("f"), cross("g"));
    }

    @Test
    void aListReadsEachSourceOnceForAllItsCommutes() {
        AccountResponses.SavedCommuteListResponse response = service.list(account);

        assertThat(impactIds(response, "a")).containsExactly("ttc-1");
        assertThat(impactIds(response, "b")).containsExactly("ttc-1");
        assertThat(impactIds(response, "c")).isEmpty();
        assertThat(impactIds(response, "d")).containsExactly("go-1");
        assertThat(impactIds(response, "f")).containsExactlyInAnyOrder("go-1", "ttc-1");
        verify(dashboard, times(1)).createReadModel();
        verify(travelTimes, times(1)).activeScheduleSignature();
        verify(regionalAlerts, times(1)).findActiveAlerts();
        verify(freshness, times(1)).isFresh();
    }

    @Test
    void readingOnceAnswersAsReadingForEveryLegDoes() {
        AccountResponses.SavedCommuteListResponse together = service.list(account);
        List<AccountResponses.SavedCommuteResponse> apart = new ArrayList<>();
        for (SavedCommuteEntity commute : commutes.findByAccountIdOrderByCreatedAtAsc("user_1")) {
            saved(commute);
            apart.addAll(service.list(account).commutes());
        }

        assertThat(together.commutes()).isEqualTo(apart);
    }

    @Test
    void theNextAnswerSeesAlertsThatChangedSinceTheLast() {
        assertThat(impactIds(service.list(account), "f")).containsExactlyInAnyOrder("go-1", "ttc-1");

        when(dashboard.createReadModel()).thenReturn(ttcSuspension("ttc-2"));
        when(regionalAlerts.findActiveAlerts()).thenReturn(List.of(goDelay("go-2")));
        assertThat(impactIds(service.list(account), "f")).containsExactlyInAnyOrder("go-2", "ttc-2");

        when(freshness.isFresh()).thenReturn(false);
        assertThat(commute(service.list(account), "d").outboundLeg().impact().status()).isEqualTo("unavailable");
    }

    @Test
    void anAlertArrivingMidAnswerNeverSplitsTheList() {
        AtomicInteger reads = new AtomicInteger();
        when(dashboard.createReadModel()).thenAnswer(call -> ttcSuspension("ttc-" + reads.incrementAndGet()));

        AccountResponses.SavedCommuteListResponse response = service.list(account);

        assertThat(List.of(impactIds(response, "a"), impactIds(response, "b")))
            .containsOnly(List.of("ttc-1"));
        assertThat(impactIds(service.list(account), "a")).containsExactly("ttc-2");
    }

    @Test
    void aNewScheduleImportIsRoutedOnFromTheNextAnswer() {
        assertThat(seconds(service.list(account), "b")).isEqualTo(120);

        when(travelTimes.activeScheduleSignature()).thenReturn("2:200");
        when(travelTimes.findSeededFallbackSegmentWeights()).thenReturn(Map.of("finch-dundas",
            new CommuteTravelTimeRepository.SegmentTravelTime("finch-dundas", 300, 1, "seeded-fallback")));

        assertThat(seconds(service.list(account), "b")).isEqualTo(300);
    }

    @Test
    void aFailedReadFailsThatAnswerOnly() {
        when(dashboard.createReadModel()).thenThrow(new IllegalStateException("database down"));
        assertThatThrownBy(() -> service.list(account)).hasMessage("database down");

        org.mockito.Mockito.doReturn(ttcSuspension("ttc-1")).when(dashboard).createReadModel();
        assertThat(impactIds(service.list(account), "a")).containsExactly("ttc-1");
    }

    @Test
    void nothingIsReadForANetworkNoCommuteUses() {
        saved();
        service.list(account);
        saved(regional("d", "milton", "union"));
        service.list(account);
        verify(dashboard, never()).createReadModel();
        verify(travelTimes, never()).activeScheduleSignature();

        saved(ttc("a", "finch", "union"));
        service.list(account);
        verify(regionalAlerts, times(1)).findActiveAlerts();
    }

    @Test
    void ridersAskingAtOnceEachReadForThemselves() throws Exception {
        int riders = 16;
        AccountResponses.SavedCommuteListResponse expected = service.list(account);
        CyclicBarrier start = new CyclicBarrier(riders);
        ExecutorService pool = Executors.newFixedThreadPool(riders);
        try {
            Callable<AccountResponses.SavedCommuteListResponse> read = () -> {
                start.await();
                return service.list(account);
            };
            List<Future<AccountResponses.SavedCommuteListResponse>> answers = new ArrayList<>();
            for (int rider = 0; rider < riders; rider++) answers.add(pool.submit(read));
            for (Future<AccountResponses.SavedCommuteListResponse> answer : answers) {
                assertThat(answer.get()).isEqualTo(expected);
            }
        } finally {
            pool.shutdownNow();
        }
        verify(dashboard, times(riders + 1)).createReadModel();
        verify(regionalAlerts, times(riders + 1)).findActiveAlerts();
    }

    @Test
    void savingAndEditingOneCommuteReadEachSourceOnce() {
        saved();
        SavedCommuteEntity edited = cross("f");
        when(commutes.findByIdAndAccountId("f", "user_1")).thenReturn(Optional.of(edited));

        // Every transfer point is priced both ways before the answer is matched.
        service.create(account, new SavedCommuteService.CreateSavedCommuteRequest(
            "New", "milton", "dundas", true, null, "cross", null, "regional", "ttc", null));
        verify(travelTimes, times(1)).activeScheduleSignature();
        verify(dashboard, times(1)).createReadModel();
        verify(regionalAlerts, times(1)).findActiveAlerts();

        service.updateRoute(account, "f", new SavedCommuteService.UpdateSavedCommuteRequest("F", "milton", "finch", true));
        verify(travelTimes, times(2)).activeScheduleSignature();
        verify(dashboard, times(2)).createReadModel();
        verify(regionalAlerts, times(2)).findActiveAlerts();
    }

    private void saved(SavedCommuteEntity... list) {
        when(commutes.findByAccountIdOrderByCreatedAtAsc("user_1")).thenReturn(List.of(list));
    }

    private SavedCommuteEntity ttc(String id, String from, String to) {
        return SavedCommuteEntity.create(id, account, id, "ttc", from, to, true, NOW);
    }

    private SavedCommuteEntity regional(String id, String from, String to) {
        return SavedCommuteEntity.create(id, account, id, "regional", from, to, true, NOW);
    }

    private SavedCommuteEntity cross(String id) {
        SavedCommuteEntity commute = SavedCommuteEntity.create(id, account, id, "cross", "milton", "finch", true, NOW);
        commute.updateNetworks("regional", "ttc", NOW);
        commute.updateTransferPoint("union", false, NOW);
        return commute;
    }

    private static TtcDashboardReadModel model(TtcDashboardReadModel given) {
        assertThat(given).as("alerts read for this answer").isNotNull();
        return given;
    }

    /** Line 1 is suspended between Finch and Dundas. */
    private static TtcDashboardReadModel ttcSuspension(String id) {
        AlertDashboardService.ActiveAlertDto alert = new AlertDashboardService.ActiveAlertDto(
            id, "line-1", "1", "No service", "suspension", "Finch to Dundas", null, "No service.", STARTED, STARTED,
            List.of("finch-dundas"), false, "TTC Live Alerts", null, null, null, null, null);
        return new TtcDashboardReadModel(STARTED, Optional.empty(), true, List.of(), List.of(), List.of(), Map.of(),
            List.of(), null, List.of(alert), List.of(), List.of(), List.of(), List.of(),
            Map.of("finch-dundas", List.of(new AlertDashboardService.SegmentImpact(
                "suspension", id, "bidirectional", List.of(id)))),
            List.of());
    }

    private static RegionalNormalizedAlert goDelay(String id) {
        return new RegionalNormalizedAlert(id, MetrolinxSourceSystem.GO_SERVICE_ALERTS, id, "regional-mi", "delay",
            "Milton line delay", "Trains are late.", null, STARTED, null, STARTED, List.of(), List.of(), "");
    }

    private static AccountResponses.SavedCommuteResponse commute(
        AccountResponses.SavedCommuteListResponse response, String id
    ) {
        return response.commutes().stream().filter(commute -> commute.id().equals(id)).findFirst().orElseThrow();
    }

    private static int seconds(AccountResponses.SavedCommuteListResponse response, String id) {
        return commute(response, id).outboundLeg().path().estimatedTravelSeconds();
    }

    private static List<String> impactIds(AccountResponses.SavedCommuteListResponse response, String id) {
        return List.copyOf(Set.copyOf(commute(response, id).outboundLeg().impact().matchedImpacts().stream()
            .map(CommuteResponses.MatchedImpactResponse::id).toList()));
    }
}
