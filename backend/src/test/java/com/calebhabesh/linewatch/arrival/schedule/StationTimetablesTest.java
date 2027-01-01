package com.calebhabesh.linewatch.arrival.schedule;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository.ScheduledDeparture;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository.ServicePeriod;
import com.calebhabesh.linewatch.arrival.schedule.GtfsScheduleReadRepository.StationDepartures;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class StationTimetablesTest {
    private static final LocalDate THURSDAY = LocalDate.parse("2026-06-04");
    private static final LocalDate FRIDAY = THURSDAY.plusDays(1);
    private static final ServicePeriod OLD = period(1, "2026-06-01", "2026-06-30");
    private static final ServicePeriod NEW = period(2, "2026-06-01", "2026-06-30");

    private GtfsScheduleReadRepository repository;
    private StationTimetables timetables;

    @BeforeEach
    void setUp() {
        repository = mock(GtfsScheduleReadRepository.class);
        timetables = new StationTimetables(repository);
        when(repository.findServicePeriods()).thenReturn(List.of(OLD));
        when(repository.findActiveServiceIds(anyLong(), any())).thenReturn(List.of("WKD"));
        when(repository.findStationDepartures(eq(1L), any())).thenReturn(rows(1000));
        when(repository.findStationDepartures(eq(2L), any())).thenReturn(rows(2000));
    }

    @Test
    void readsAStationOncePerImportAcrossDatesAndCalls() {
        assertThat(seconds(THURSDAY, FRIDAY)).containsExactly(1000, 1000);
        assertThat(seconds(THURSDAY, FRIDAY)).containsExactly(1000, 1000);

        verify(repository, times(1)).findStationDepartures(1L, "union");
        verify(repository, times(1)).findActiveServiceIds(1L, THURSDAY);
        verify(repository, times(1)).findActiveServiceIds(1L, FRIDAY);
        verify(repository, times(2)).findServicePeriods();
    }

    @Test
    void aNewImportAnswersTheNextCallAndTheOldOneIsDropped() {
        assertThat(seconds(THURSDAY)).containsExactly(1000);

        when(repository.findServicePeriods()).thenReturn(List.of(NEW, OLD));

        assertThat(seconds(THURSDAY)).containsExactly(2000);
        assertThat(timetables.heldImports()).containsExactly(NEW);
    }

    @Test
    void aDateIsAnsweredByTheFirstImportCoveringIt() {
        ServicePeriod fromFriday = period(2, "2026-06-05", "2026-06-30");
        when(repository.findServicePeriods()).thenReturn(List.of(fromFriday, OLD));

        assertThat(seconds(THURSDAY, FRIDAY)).containsExactly(1000, 2000);
        assertThat(timetables.heldImports()).containsExactlyInAnyOrder(OLD, fromFriday);
        assertThat(timetables.serviceDays(List.of(LocalDate.parse("2026-07-01")))).isEmpty();
    }

    @Test
    void daysAlreadyResolvedKeepTheirImportWhenAnotherArrives() {
        List<StationTimetables.ServiceDay> resolved = timetables.serviceDays(List.of(THURSDAY, FRIDAY));

        when(repository.findServicePeriods()).thenReturn(List.of(NEW));
        assertThat(seconds(THURSDAY, FRIDAY)).containsExactly(2000, 2000);

        assertThat(secondsOf(resolved)).containsExactly(1000, 1000);
        assertThat(seconds(THURSDAY, FRIDAY)).containsExactly(2000, 2000);
        assertThat(timetables.heldImports()).containsExactly(NEW);
    }

    @Test
    void aReadThatFinishesAfterANewImportArrivesIsNotServedForIt() throws Exception {
        CountDownLatch reading = new CountDownLatch(1);
        CountDownLatch finish = new CountDownLatch(1);
        when(repository.findStationDepartures(1L, "union")).thenAnswer(ignored -> {
            reading.countDown();
            assertThat(finish.await(10, TimeUnit.SECONDS)).isTrue();
            return rows(1000);
        });
        try (var executor = Executors.newFixedThreadPool(1)) {
            Future<List<Integer>> slow = executor.submit(() -> seconds(THURSDAY));
            assertThat(reading.await(10, TimeUnit.SECONDS)).isTrue();

            when(repository.findServicePeriods()).thenReturn(List.of(NEW));
            assertThat(seconds(THURSDAY)).containsExactly(2000);
            finish.countDown();

            assertThat(slow.get(10, TimeUnit.SECONDS)).containsExactly(1000);
            assertThat(seconds(THURSDAY)).containsExactly(2000);
        }
    }

    @Test
    void concurrentCallersShareOneReadAndItsFailureWhichIsNotKept() throws Exception {
        int callers = 8;
        CountDownLatch reading = new CountDownLatch(1);
        CountDownLatch finish = new CountDownLatch(1);
        when(repository.findStationDepartures(1L, "union")).thenAnswer(ignored -> {
            reading.countDown();
            assertThat(finish.await(10, TimeUnit.SECONDS)).isTrue();
            throw new IllegalStateException("database gone");
        });
        List<Thread> threads = new ArrayList<>();
        List<Future<List<Integer>>> results = new ArrayList<>();
        try (var executor = Executors.newFixedThreadPool(callers, task -> {
            Thread thread = new Thread(task);
            threads.add(thread);
            return thread;
        })) {
            for (int caller = 0; caller < callers; caller++) {
                results.add(executor.submit(() -> seconds(THURSDAY)));
            }
            assertThat(reading.await(10, TimeUnit.SECONDS)).isTrue();
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
            // One caller waits for the latch, with a time limit; the others wait for its read.
            while (threads.stream().filter(thread -> thread.getState() == Thread.State.WAITING).count() < callers - 1
                && System.nanoTime() < deadline) {
                Thread.onSpinWait();
            }
            finish.countDown();
            for (Future<List<Integer>> result : results) {
                assertThatThrownBy(() -> result.get(10, TimeUnit.SECONDS))
                    .isInstanceOf(ExecutionException.class)
                    .hasRootCauseMessage("database gone")
                    .cause().isInstanceOf(IllegalStateException.class);
            }
        }
        verify(repository, times(1)).findStationDepartures(1L, "union");

        doReturn(rows(1000)).when(repository).findStationDepartures(1L, "union");
        assertThat(seconds(THURSDAY)).containsExactly(1000);
    }

    @Test
    void aFailedReadOfTheImportsFailsTheCallInsteadOfAnsweringFromMemory() {
        seconds(THURSDAY);
        when(repository.findServicePeriods()).thenThrow(new IllegalStateException("database gone"));

        assertThatThrownBy(() -> seconds(THURSDAY)).isInstanceOf(IllegalStateException.class);
    }

    private List<Integer> seconds(LocalDate... dates) {
        return secondsOf(timetables.serviceDays(List.of(dates)));
    }

    private static List<Integer> secondsOf(List<StationTimetables.ServiceDay> days) {
        return days.stream()
            .flatMap(day -> day.departures("union", List.of("line-1"), 0, 4).stream())
            .map(ScheduledDeparture::departureSeconds)
            .toList();
    }

    private static List<StationDepartures> rows(int... seconds) {
        return List.of(new StationDepartures("WKD", "line-1", "Northbound to Finch", seconds));
    }

    private static ServicePeriod period(long importId, String start, String end) {
        return new ServicePeriod(
            importId, OffsetDateTime.parse("2026-05-01T00:00:00Z"), LocalDate.parse(start), LocalDate.parse(end));
    }
}
