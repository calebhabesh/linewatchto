package com.calebhabesh.linewatch.observability;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class ScrapeSnapshotCacheTest {
    private static final Instant START = Instant.parse("2026-06-20T19:00:00Z");

    @Test
    void cachesWithinTtlAndRefreshesAtBoundaryAndOnBackwardsClock() {
        MutableTestClock clock = new MutableTestClock(START);
        AtomicInteger loads = new AtomicInteger();
        ScrapeSnapshotCache<String> cache = new ScrapeSnapshotCache<>(clock, () -> "v" + loads.incrementAndGet());

        assertThat(cache.get()).isEqualTo("v1");
        clock.set(START.plusMillis(4_999));
        assertThat(cache.get()).isEqualTo("v1");
        assertThat(loads.get()).isEqualTo(1);

        clock.set(START.plus(ScrapeSnapshotCache.SNAPSHOT_TTL));
        assertThat(cache.get()).isEqualTo("v2");
        assertThat(loads.get()).isEqualTo(2);

        // Moving clock backwards refreshes cleanly rather than pinning a stale snapshot.
        clock.set(START.plusSeconds(4));
        assertThat(cache.get()).isEqualTo("v3");
        assertThat(loads.get()).isEqualTo(3);
    }

    @Test
    void doesNotCacheLoaderExceptions() {
        MutableTestClock clock = new MutableTestClock(START);
        AtomicInteger attempts = new AtomicInteger();
        ScrapeSnapshotCache<String> cache = new ScrapeSnapshotCache<>(clock, () -> {
            if (attempts.incrementAndGet() == 1) {
                throw new IllegalStateException("transient db error");
            }
            return "recovered";
        });

        assertThatThrownBy(cache::get)
            .isInstanceOf(IllegalStateException.class)
            .hasMessage("transient db error");
        assertThat(cache.get()).isEqualTo("recovered");
        assertThat(attempts.get()).isEqualTo(2);
    }

    @Test
    void coalescesConcurrentColdScrapeCallsIntoSingleLoad() throws Exception {
        Clock clock = Clock.fixed(START, ZoneOffset.UTC);
        AtomicInteger loads = new AtomicInteger();
        CountDownLatch ready = new CountDownLatch(8);
        CountDownLatch start = new CountDownLatch(1);
        ScrapeSnapshotCache<String> cache = new ScrapeSnapshotCache<>(clock, () -> "snap-" + loads.incrementAndGet());

        try (var pool = Executors.newFixedThreadPool(8)) {
            List<Future<String>> futures = new ArrayList<>();
            for (int i = 0; i < 8; i++) {
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    start.await();
                    return cache.get();
                }));
            }
            ready.await();
            start.countDown();
            for (Future<String> future : futures) {
                assertThat(future.get()).isEqualTo("snap-1");
            }
        }
        assertThat(loads.get()).isEqualTo(1);
    }
}
