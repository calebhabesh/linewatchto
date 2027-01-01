package com.calebhabesh.linewatch.health;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.cache.DashboardCacheProperties;
import com.calebhabesh.linewatch.regional.MetrolinxProperties;
import com.calebhabesh.linewatch.regional.RegionalIngestionRunStore;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class RegionalFeedAvailabilityServiceTest {
    private static final Clock CLOCK = Clock.fixed(
        Instant.parse("2026-06-01T12:00:00Z"),
        ZoneOffset.UTC
    );

    @Test
    void summarizesOnlyRequiredMetrolinxSourceChecksAcrossThirtyTorontoDays() {
        RegionalIngestionRunStore store = mock(RegionalIngestionRunStore.class);
        when(store.findFirstRequiredSourceFetchAt()).thenReturn(Optional.of(
            OffsetDateTime.parse("2026-05-31T04:00:00Z")
        ));
        when(store.requiredSourceFetchDailyCounts(any(), any())).thenReturn(List.of(
            new RegionalIngestionRunStore.SourceFetchDailyCount(LocalDate.parse("2026-05-31"), 1438, 2, 1440),
            new RegionalIngestionRunStore.SourceFetchDailyCount(LocalDate.parse("2026-06-01"), 400, 80, 480)
        ));

        var summary = new RegionalFeedAvailabilityService(
            store, new MetrolinxProperties(), new DashboardCacheProperties(), CLOCK
        ).summarize();

        assertThat(summary.periodDays()).isEqualTo(30);
        assertThat(summary.availabilityPercentage()).isEqualTo(95.73);
        assertThat(summary.monitoringCoveragePercentage()).isEqualTo(100.0);
        assertThat(summary.totalChecks()).isEqualTo(1920);
        assertThat(summary.buckets()).hasSize(30);
        assertThat(summary.buckets().get(27).status()).isEqualTo("unknown");
        assertThat(summary.buckets().get(28).status()).isEqualTo("degraded");
        assertThat(summary.buckets().get(29).status()).isEqualTo("down");
    }

    @Test
    void treatsMissingRegionalObservationsAsUnmonitoredInsteadOfAvailable() {
        RegionalIngestionRunStore store = mock(RegionalIngestionRunStore.class);
        when(store.findFirstRequiredSourceFetchAt()).thenReturn(Optional.empty());
        when(store.requiredSourceFetchDailyCounts(any(), any())).thenReturn(List.of());

        var summary = new RegionalFeedAvailabilityService(
            store, new MetrolinxProperties(), new DashboardCacheProperties(), CLOCK
        ).summarize();

        assertThat(summary.availabilityPercentage()).isNull();
        assertThat(summary.monitoringCoveragePercentage()).isZero();
        assertThat(summary.buckets()).allMatch(bucket -> bucket.status().equals("unknown"));
    }

    @Test
    void countsOncePerTtlAndAgainWhenItEndsOrTheTorontoDayTurns() {
        AtomicReference<Instant> now = new AtomicReference<>(Instant.parse("2026-06-02T03:59:40Z"));
        RegionalIngestionRunStore store = countingStore();
        var service = new RegionalFeedAvailabilityService(
            store, new MetrolinxProperties(), new DashboardCacheProperties(), movingClock(now));

        var first = service.summarize();
        now.set(Instant.parse("2026-06-02T03:59:54Z"));
        assertThat(service.summarize()).isSameAs(first);
        now.set(Instant.parse("2026-06-02T03:59:55Z"));
        assertThat(service.summarize().totalChecks()).isEqualTo(first.totalChecks() + 1);
        // Five seconds later it is June 2 in Toronto: the last bucket is the new day's.
        now.set(Instant.parse("2026-06-02T04:00:00Z"));
        assertThat(service.summarize().buckets().getLast().date()).isEqualTo(LocalDate.parse("2026-06-02"));
        verify(store, times(3)).requiredSourceFetchDailyCounts(any(), any());
    }

    @Test
    void aFailedCountIsNotKeptAndConcurrentReadersShareOneCount() {
        RegionalIngestionRunStore store = countingStore();
        when(store.findFirstRequiredSourceFetchAt())
            .thenThrow(new IllegalStateException("database unavailable"))
            .thenReturn(Optional.empty());
        var service = new RegionalFeedAvailabilityService(
            store, new MetrolinxProperties(), new DashboardCacheProperties(), CLOCK);

        assertThatThrownBy(service::summarize).hasMessage("database unavailable");
        var readers = IntStream.range(0, 16).mapToObj(i -> CompletableFuture.supplyAsync(service::summarize)).toList();
        assertThat(readers).extracting(CompletableFuture::join).containsOnly(service.summarize());
        verify(store, times(2)).requiredSourceFetchDailyCounts(any(), any());
    }

    @Test
    void countsEveryTimeWhenCachingIsOff() {
        RegionalIngestionRunStore store = countingStore();
        DashboardCacheProperties off = new DashboardCacheProperties();
        off.setIngestionHealthTtl(Duration.ZERO);
        var service = new RegionalFeedAvailabilityService(store, new MetrolinxProperties(), off, CLOCK);

        service.summarize();
        service.summarize();

        verify(store, times(2)).requiredSourceFetchDailyCounts(any(), any());
    }

    /** One more successful check on June 1 each time it is asked. */
    private static RegionalIngestionRunStore countingStore() {
        RegionalIngestionRunStore store = mock(RegionalIngestionRunStore.class);
        var checks = new java.util.concurrent.atomic.AtomicInteger(100);
        when(store.findFirstRequiredSourceFetchAt()).thenReturn(Optional.empty());
        when(store.requiredSourceFetchDailyCounts(any(), any())).thenAnswer(call -> {
            int count = checks.incrementAndGet();
            return List.of(new RegionalIngestionRunStore.SourceFetchDailyCount(
                LocalDate.parse("2026-06-01"), count, 0, count));
        });
        return store;
    }

    private static Clock movingClock(AtomicReference<Instant> now) {
        return new Clock() {
            @Override public java.time.ZoneId getZone() { return ZoneOffset.UTC; }
            @Override public Clock withZone(java.time.ZoneId zone) { return this; }
            @Override public Instant instant() { return now.get(); }
        };
    }
}
