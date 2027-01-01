package com.calebhabesh.linewatch.observability;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Objects;
import java.util.function.Supplier;

/**
 * Caches a metric source query for a short scrape window so all gauges backed by that source
 * observe one consistent snapshot during a Prometheus scrape instead of repeating identical
 * database queries.
 */
final class ScrapeSnapshotCache<T> {
    static final Duration SNAPSHOT_TTL = Duration.ofSeconds(5);

    private final Clock clock;
    private final Duration ttl;
    private final Supplier<T> loader;
    private volatile Entry<T> cached;

    ScrapeSnapshotCache(Clock clock, Supplier<T> loader) {
        this(clock, SNAPSHOT_TTL, loader);
    }

    ScrapeSnapshotCache(Clock clock, Duration ttl, Supplier<T> loader) {
        this.clock = Objects.requireNonNull(clock, "clock");
        this.ttl = Objects.requireNonNull(ttl, "ttl");
        this.loader = Objects.requireNonNull(loader, "loader");
    }

    T get() {
        Instant now = clock.instant();
        Entry<T> current = cached;
        if (isFresh(current, now)) {
            return current.value();
        }
        synchronized (this) {
            now = clock.instant();
            current = cached;
            if (isFresh(current, now)) {
                return current.value();
            }
            T value = loader.get();
            cached = new Entry<>(value, clock.instant());
            return value;
        }
    }

    private boolean isFresh(Entry<T> entry, Instant now) {
        return entry != null
            && !now.isBefore(entry.capturedAt())
            && now.isBefore(entry.capturedAt().plus(ttl));
    }

    private record Entry<T>(T value, Instant capturedAt) {}
}
