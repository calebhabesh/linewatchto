package com.calebhabesh.linewatch.push;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.account.AccountEntity;
import com.calebhabesh.linewatch.account.SavedCommuteRepository;
import com.calebhabesh.linewatch.alert.AlertHistoryRepository;
import com.calebhabesh.linewatch.alert.TtcDashboardReadModel;
import com.calebhabesh.linewatch.ingestion.IngestionFreshness;
import com.calebhabesh.linewatch.ingestion.TtcAlertIngestionSucceededEvent;
import com.calebhabesh.linewatch.regional.RegionalIngestionFreshness;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.context.ApplicationContext;
import org.springframework.context.event.ContextClosedEvent;

/** One push check with accounts side by side: every account is sent {@code PUSHES} pushes, in order. */
@Timeout(30)
class PushParallelCheckTest {
    private static final Instant NOW = Instant.parse("2026-06-05T15:00:00Z");
    private static final int PUSHES = 3;

    private final Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
    private final PushSubscriptionRepository subscriptions = mock(PushSubscriptionRepository.class);
    private final PushNotificationPreferenceService preferences = mock(PushNotificationPreferenceService.class);
    private final LineSubscriptionPushPlanner linePlanner = mock(LineSubscriptionPushPlanner.class);
    private final RegionalLineSubscriptionPushPlanner regionalPlanner = mock(RegionalLineSubscriptionPushPlanner.class);
    private final PushLineEventObservationService lineObservations = mock(PushLineEventObservationService.class);
    private final PushSavedCommuteEventObservationService commuteObservations = mock(PushSavedCommuteEventObservationService.class);
    private final PushProperties properties = new PushProperties();
    private final Map<String, List<String>> sentByAccount = new ConcurrentHashMap<>();
    private volatile WebPushClient pushService = (subscription, topic, payload) -> PushDeliveryResult.accepted(201);

    @BeforeEach
    void setUp() {
        properties.setReceiptSigningSecret("test-receipt-secret");
        properties.setParallelAccounts(4);
        TtcDashboardReadModel read = mock(TtcDashboardReadModel.class);
        when(read.dashboardLive()).thenReturn(true);
        when(linePlanner.readAlerts()).thenReturn(read);
        when(regionalPlanner.readFreshAlerts()).thenReturn(Optional.empty());
        when(regionalPlanner.candidatesFor(anyString(), anyList(), any(), any())).thenReturn(List.of());
        when(linePlanner.candidatesFor(anyString(), anyList(), any(), any())).thenAnswer(call -> {
            call.<java.util.function.Supplier<TtcDashboardReadModel>>getArgument(3).get();
            String account = call.getArgument(0);
            return IntStream.range(0, PUSHES).mapToObj(index -> candidate(account, index)).toList();
        });
        when(preferences.subscribedLineIds(anyString())).thenReturn(List.of("line-1"));
        when(preferences.allows(any(), any())).thenReturn(true);
        when(preferences.preferenceEntityForAccountId(anyString()))
            .thenAnswer(call -> PushNotificationPreferenceEntity.create(account(call.getArgument(0)), NOW));
        when(subscriptions.findByAccountIdAndEnabledTrue(anyString()))
            .thenAnswer(call -> List.of(PushSubscriptionEntity.create(
                "device_" + call.getArgument(0), account(call.getArgument(0)), "https://push.invalid/device",
                "hash", "p256dh", "auth", "Test", NOW.minus(Duration.ofDays(1)))));
    }

    @Test
    void sendsSideBySideWithinTheLimitAndInOrderForEachAccount() {
        accounts(20);
        // One account at a time may use the database, yet four sends wait together: a waiting send holds nothing.
        properties.setParallelDatabaseWork(1);
        CyclicBarrier fourTogether = new CyclicBarrier(4);
        AtomicInteger inFlight = new AtomicInteger();
        AtomicInteger mostInFlight = new AtomicInteger();
        pushService = (subscription, topic, payload) -> {
            mostInFlight.accumulateAndGet(inFlight.incrementAndGet(), Math::max);
            try {
                fourTogether.await(10, TimeUnit.SECONDS);
            } catch (Exception exception) {
                throw new IllegalStateException("Sends did not run side by side", exception);
            } finally {
                inFlight.decrementAndGet();
            }
            return PushDeliveryResult.accepted(201);
        };

        PushNotificationDispatchService.PushEvaluationResult result = service().evaluateSavedCommuteNotifications();

        assertThat(result).isEqualTo(new PushNotificationDispatchService.PushEvaluationResult(20, 0, null));
        assertThat(mostInFlight).hasValue(4);
        assertThat(sentByAccount).hasSize(20).allSatisfy((account, topics) -> assertThat(topics).containsExactlyElementsOf(
            IntStream.range(0, PUSHES).mapToObj(index -> topic(account, index)).toList()));
    }

    @Test
    void anAlertIsRecordedAsSeenOnlyWhenItsTurnToSendComes() {
        accounts(1);
        PushNotificationDispatchService service = service();
        List<String> steps = new CopyOnWriteArrayList<>();
        when(lineObservations.observe(any(), any(), any())).thenAnswer(call -> {
            steps.add("seen");
            return new PushLineEventObservationService.ObservationDecision(null, true, false);
        });
        pushService = (subscription, topic, payload) -> {
            steps.add("sent");
            return PushDeliveryResult.accepted(201);
        };

        service.evaluateSavedCommuteNotifications();

        assertThat(steps).containsExactly("seen", "sent", "seen", "sent", "seen", "sent");
    }

    @Test
    void readsAlertsOnceForFiftyAccounts() {
        accounts(120);

        service().evaluateSavedCommuteNotifications();

        verify(linePlanner, times(3)).readAlerts();
        assertThat(sentByAccount).hasSize(120);
    }

    @Test
    void anAlertReadThatFailsStopsOnlyTheAccountThatMadeIt() {
        accounts(10);
        TtcDashboardReadModel read = mock(TtcDashboardReadModel.class);
        when(linePlanner.readAlerts()).thenThrow(new IllegalStateException("database is down")).thenReturn(read);

        PushNotificationDispatchService.PushEvaluationResult result = service().evaluateSavedCommuteNotifications();

        assertThat(result).isEqualTo(new PushNotificationDispatchService.PushEvaluationResult(10, 1, "database is down"));
        assertThat(sentByAccount).hasSize(9);
    }

    @Test
    void alertsMissingFromAStaleReadAreNotCleared() {
        accounts(1);
        TtcDashboardReadModel stale = mock(TtcDashboardReadModel.class);
        when(linePlanner.readAlerts()).thenReturn(stale);
        doReturn(List.of()).when(linePlanner).candidatesFor(anyString(), anyList(), any(), any());
        PushLineEventObservationEntity seen = mock(PushLineEventObservationEntity.class);
        when(seen.getLineId()).thenReturn("line-1");
        when(lineObservations.activeObservations("user_0")).thenReturn(List.of(seen));

        service().evaluateSavedCommuteNotifications();

        verify(lineObservations, never()).markCleared(any(), any());
        assertThat(sentByAccount).isEmpty();
    }

    @Test
    void aStoppingServerFinishesStartedAccountsAndStartsNoMore() throws Exception {
        accounts(20);
        CountDownLatch started = new CountDownLatch(4);
        CountDownLatch stop = new CountDownLatch(1);
        pushService = (subscription, topic, payload) -> {
            started.countDown();
            await(stop);
            return PushDeliveryResult.accepted(201);
        };
        PushNotificationDispatchService service = service();
        CompletableFuture<PushNotificationDispatchService.PushEvaluationResult> check =
            CompletableFuture.supplyAsync(service::evaluateSavedCommuteNotifications);
        await(started);

        service.stopStartingAccounts(new ContextClosedEvent(mock(ApplicationContext.class)));
        stop.countDown();

        assertThat(check.get(10, TimeUnit.SECONDS).accountsEvaluated()).isEqualTo(4);
        assertThat(sentByAccount).hasSize(4).allSatisfy((account, topics) -> assertThat(topics).hasSize(PUSHES));
        service.evaluateSavedCommuteNotifications();
        assertThat(sentByAccount).hasSize(4);
    }

    @Test
    void aPollDuringACheckRunsOneMoreAfterItNeverBesideIt() throws Exception {
        PushNotificationDispatchService dispatch = mock(PushNotificationDispatchService.class);
        AtomicInteger running = new AtomicInteger();
        List<Integer> together = new CopyOnWriteArrayList<>();
        CountDownLatch firstStarted = new CountDownLatch(1);
        CountDownLatch finishFirst = new CountDownLatch(1);
        when(dispatch.evaluateSavedCommuteNotifications()).thenAnswer(call -> {
            together.add(running.incrementAndGet());
            firstStarted.countDown();
            await(finishFirst);
            running.decrementAndGet();
            return new PushNotificationDispatchService.PushEvaluationResult(0, 0, null);
        });
        PushNotificationJob job = new PushNotificationJob(dispatch, mock(PushEvaluationHealthService.class));
        PushNotificationIngestionListener listener = new PushNotificationIngestionListener(job);
        CompletableFuture<Void> timer = CompletableFuture.runAsync(job::evaluateSavedCommuteNotifications);
        await(firstStarted);

        List<CompletableFuture<Void>> polls = IntStream.range(0, 3).mapToObj(index -> CompletableFuture.runAsync(() ->
            listener.onTtcAlertIngestionSucceeded(new TtcAlertIngestionSucceededEvent(index, OffsetDateTime.now())))).toList();
        // Two of the three polls find one already waiting and leave.
        while (polls.stream().filter(CompletableFuture::isDone).count() < 2) Thread.onSpinWait();
        assertThat(together).containsExactly(1);
        finishFirst.countDown();
        CompletableFuture.allOf(polls.toArray(CompletableFuture[]::new)).get(10, TimeUnit.SECONDS);
        timer.get(10, TimeUnit.SECONDS);

        assertThat(together).containsExactly(1, 1);
    }

    private PushNotificationDispatchService service() {
        PushNotificationFormatter formatter = new PushNotificationFormatter(clock);
        when(lineObservations.observe(any(), any(), any())).thenAnswer(call ->
            new PushLineEventObservationService.ObservationDecision(null, true, false));
        PushNotificationEventRepository events = mock(PushNotificationEventRepository.class);
        when(events.save(any())).thenAnswer(call -> call.getArgument(0));
        return new PushNotificationDispatchService(
            mock(SavedCommuteRepository.class),
            new PushCandidateResolver(mock(SavedCommutePushPlanner.class), linePlanner, regionalPlanner),
            events, subscriptions, mock(PushNotificationDeliveryRepository.class),
            mock(PushNotificationClientEventRepository.class),
            (subscription, topic, payload) -> {
                PushDeliveryResult result = pushService.send(subscription, topic, payload);
                sentByAccount.computeIfAbsent(subscription.getAccount().getId(), id -> new CopyOnWriteArrayList<>()).add(topic);
                return result;
            },
            preferences, lineObservations, commuteObservations, formatter, new PushReceiptTokenService(properties),
            mock(IngestionFreshness.class), mock(RegionalIngestionFreshness.class), mock(AlertHistoryRepository.class),
            properties, clock, mock(PushSubscriptionLifecycleService.class));
    }

    private void accounts(int count) {
        List<String> ids = new ArrayList<>();
        for (int index = 0; index < count; index++) ids.add("user_" + index);
        when(subscriptions.findEnabledAccountIds()).thenReturn(ids);
    }

    private AccountEntity account(String id) {
        return AccountEntity.create(id, id + "@example.com", "Rider", "$2a$hash", false, NOW.minus(Duration.ofDays(2)));
    }

    private static String key(String account, int index) {
        return "line-current|line-1|suspension|alert-" + account + "-" + index;
    }

    private static String topic(String account, int index) {
        return PushNotificationDispatchService.topicFor(PushNotificationDisplayTags.active(key(account, index)));
    }

    private PushNotificationCandidate candidate(String account, int index) {
        FormattedPushNotification text = new PushNotificationFormatter(clock).formatActive(new PushNotificationFacts(
            "line-1", "1", "suspension", "on-change", "Union to Bloor-Yonge", null, false, null, null, NOW, null,
            "No service", "No service", null, null));
        String source = "line-current|line-1|alert-" + account + "-" + index;
        return new PushNotificationCandidate(account, null, null, "line-1", "1", "line-current", "suspension", "on-change",
            source, key(account, index), account + "|" + source, text, "/", "update", true, NOW);
    }

    private static void await(CountDownLatch latch) {
        try {
            if (!latch.await(10, TimeUnit.SECONDS)) throw new IllegalStateException("Timed out");
        } catch (InterruptedException exception) {
            throw new IllegalStateException(exception);
        }
    }
}
