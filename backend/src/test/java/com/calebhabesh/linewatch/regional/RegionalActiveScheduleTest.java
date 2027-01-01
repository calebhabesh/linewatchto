package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class RegionalActiveScheduleTest {
    private final RegionalGtfsScheduleRepository repository = mock(RegionalGtfsScheduleRepository.class);
    private final Clock clock = mock(Clock.class);
    private Instant now = Instant.parse("2026-12-31T12:00:00Z");
    private final ArrayDeque<Runnable> background = new ArrayDeque<>();
    private final RegionalActiveSchedule active = new RegionalActiveSchedule(repository, clock, background::add);

    @BeforeEach
    void setUp() {
        when(clock.instant()).thenAnswer(call -> now);
    }

    @Test
    void theStartupReadMeansNoRequestReads() {
        RegionalSchedule first = imported("go:1");
        active.afterSingletonsInstantiated();
        verify(repository, never()).loadActiveSchedule();
        background.remove().run();

        assertThat(active.current()).isEqualTo(new RegionalActiveSchedule.Reading(first, true));
        verify(repository, times(1)).loadActiveSchedule();
    }

    @Test
    void theOldTimetableIsServedWhileOneBackgroundReadReplacesIt() {
        RegionalSchedule old = held("go:1");
        RegionalSchedule next = imported("go:2");

        for (int request = 0; request < 20; request++) {
            assertThat(active.current()).isEqualTo(new RegionalActiveSchedule.Reading(old, true));
        }
        active.refresh();
        assertThat(background).hasSize(1);
        verify(repository, times(1)).loadActiveSchedule();

        background.remove().run();
        assertThat(active.current()).isEqualTo(new RegionalActiveSchedule.Reading(next, true));
        verify(repository, times(2)).loadActiveSchedule();
    }

    @Test
    void anImportActivatingDuringAReadIsReadNext() {
        held("go:1");
        RegionalSchedule second = schedule("go:2");
        when(repository.activeImportSignature()).thenReturn("go:2");
        when(repository.loadActiveSchedule()).thenAnswer(call -> {
            when(repository.activeImportSignature()).thenReturn("go:3");
            return second;
        });
        active.refresh();
        background.remove().run();

        assertThat(active.current().schedule()).isSameAs(second);
        assertThat(background).hasSize(1);
    }

    @Test
    void callersWithNoTimetableYetShareOneRead() throws Exception {
        RegionalSchedule first = schedule("go:1");
        CountDownLatch reading = new CountDownLatch(1);
        CountDownLatch finish = new CountDownLatch(1);
        when(repository.activeImportSignature()).thenReturn("go:1");
        when(repository.loadActiveSchedule()).thenAnswer(call -> {
            reading.countDown();
            finish.await(10, TimeUnit.SECONDS);
            return first;
        });
        active.refresh();
        try (ExecutorService threads = Executors.newCachedThreadPool()) {
            threads.execute(background.remove());
            assertThat(reading.await(10, TimeUnit.SECONDS)).isTrue();
            List<Future<RegionalActiveSchedule.Reading>> callers = new ArrayList<>();
            for (int caller = 0; caller < 20; caller++) callers.add(threads.submit(active::current));
            // None answers without a timetable while the read is under way.
            Thread.sleep(50);
            assertThat(callers).noneMatch(Future::isDone);
            finish.countDown();
            for (Future<RegionalActiveSchedule.Reading> caller : callers) {
                assertThat(caller.get(10, TimeUnit.SECONDS).schedule()).isSameAs(first);
            }
        }
        verify(repository, times(1)).loadActiveSchedule();
    }

    @Test
    void aFailedFirstReadReleasesItsCallersAndTheNextOneReadsAgain() {
        when(repository.activeImportSignature()).thenReturn("go:1");
        when(repository.loadActiveSchedule()).thenThrow(new IllegalStateException("down"));
        assertThat(active.current()).isEqualTo(new RegionalActiveSchedule.Reading(null, false));

        RegionalSchedule first = imported("go:1");
        assertThat(active.current()).isEqualTo(new RegionalActiveSchedule.Reading(first, true));
        // Both on the calling thread, which may hold the only free database connection.
        assertThat(background).isEmpty();
    }

    @Test
    void aFailedReplacementKeepsTheOldTimetableUntrustedAndRetriesLater() {
        RegionalSchedule old = held("go:1");
        when(repository.activeImportSignature()).thenReturn("go:2");
        doThrow(new IllegalStateException("down")).when(repository).loadActiveSchedule();
        active.refresh();
        background.remove().run();

        assertThat(active.current()).isEqualTo(new RegionalActiveSchedule.Reading(old, false));
        assertThat(background).isEmpty();

        now = now.plus(RegionalActiveSchedule.RETRY_INTERVAL);
        RegionalSchedule next = imported("go:2");
        assertThat(active.current()).isEqualTo(new RegionalActiveSchedule.Reading(old, false));
        background.remove().run();
        assertThat(active.current()).isEqualTo(new RegionalActiveSchedule.Reading(next, true));
    }

    @Test
    void runningOutOfMemoryDuringAReadDoesNotStopLaterOnes() {
        RegionalSchedule old = held("go:1");
        when(repository.activeImportSignature()).thenReturn("go:2");
        doThrow(new OutOfMemoryError("test")).when(repository).loadActiveSchedule();
        active.refresh();
        background.remove().run();
        assertThat(active.current().schedule()).isSameAs(old);

        active.refresh();
        assertThat(background).hasSize(1);
    }

    @Test
    void anUnknownOrMissingImportIsNeverReadOrTrusted() {
        when(repository.activeImportSignature()).thenReturn("");
        assertThat(active.current().schedule()).isNull();
        verify(repository, never()).loadActiveSchedule();

        RegionalSchedule old = held("go:1");
        when(repository.activeImportSignature()).thenThrow(new IllegalStateException("down"));
        assertThat(active.current()).isEqualTo(new RegionalActiveSchedule.Reading(old, false));
    }

    private RegionalSchedule held(String signature) {
        RegionalSchedule schedule = imported(signature);
        assertThat(active.current().schedule()).isSameAs(schedule);
        return schedule;
    }

    private RegionalSchedule imported(String signature) {
        RegionalSchedule schedule = schedule(signature);
        doReturn(signature).when(repository).activeImportSignature();
        doReturn(schedule).when(repository).loadActiveSchedule();
        return schedule;
    }

    private static RegionalSchedule schedule(String signature) {
        return new RegionalSchedule(signature, RegionalTimetable.of(List.of(), List.of(), List.of()), List.of(), List.of());
    }
}
