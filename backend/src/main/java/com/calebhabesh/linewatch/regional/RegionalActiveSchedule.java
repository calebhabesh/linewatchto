package com.calebhabesh.linewatch.regional;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicReference;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Holds the active GO/UP timetable in memory. Reading it takes seconds, so it is read in the background
 * when the backend starts and when an import activates, one read at a time, and the timetable it replaces
 * is served until the new one is ready.
 *
 * <p>With none to serve yet, callers wait for the read under way: without a timetable a commute gets another
 * route and time, and a line with no trains today reads as running.
 */
@Component
public class RegionalActiveSchedule implements SmartInitializingSingleton {
    private static final Logger log = LoggerFactory.getLogger(RegionalActiveSchedule.class);
    static final Duration RETRY_INTERVAL = Duration.ofSeconds(30);

    /**
     * @param schedule the timetable to go by; null without one
     * @param trusted  false when the active imports are unknown or could not be read, so the timetable may be
     *                 an old one: good enough to time a ride, not to say which days a line runs
     */
    public record Reading(RegionalSchedule schedule, boolean trusted) {}

    private record Failure(String signature, Instant retryAt) {}

    private final RegionalGtfsScheduleRepository repository;
    private final Clock clock;
    private final Executor background;
    private final AtomicReference<CompletableFuture<RegionalSchedule>> underWay = new AtomicReference<>();
    private volatile RegionalSchedule loaded;
    private volatile Failure failure;

    @Autowired
    public RegionalActiveSchedule(RegionalGtfsScheduleRepository repository, Clock clock) {
        // Its own thread: callers may wait for the read on every thread of a shared pool.
        this(repository, clock, task -> Thread.ofPlatform().daemon().name("linewatch-go-timetable").start(task));
    }

    RegionalActiveSchedule(RegionalGtfsScheduleRepository repository, Clock clock, Executor background) {
        this.repository = repository;
        this.clock = clock;
        this.background = background;
    }

    /** Before the web server opens, so this read has its database connection before any request can wait for it. */
    @Override
    public void afterSingletonsInstantiated() {
        refresh();
    }

    /** Reads the active imports in the background, unless they are the ones held or are being read. */
    public void refresh() {
        CompletableFuture<RegionalSchedule> read = new CompletableFuture<>();
        if (!underWay.compareAndSet(null, read)) return;
        try {
            background.execute(() -> read(read));
        } catch (RuntimeException | Error rejected) {
            underWay.set(null);
            read.completeExceptionally(rejected);
            log.warn("Regional timetable read did not start: {}", rejected.getClass().getSimpleName());
        }
    }

    /** Whether a timetable is in memory, so {@link #current} answers without waiting for a read. */
    public boolean held() {
        return loaded != null;
    }

    public Reading current() {
        String active;
        try {
            active = repository.activeImportSignature();
        } catch (RuntimeException unavailable) {
            log.warn("Regional schedule signature unavailable; keeping the current timetable: {}",
                unavailable.getClass().getSimpleName());
            return new Reading(loaded, false);
        }
        if (active == null || active.isEmpty()) return new Reading(null, true);
        RegionalSchedule held = loaded;
        if (held == null) {
            held = readFirst();
            return new Reading(held, held != null);
        }
        if (active.equals(held.signature())) return new Reading(held, true);
        Failure failed = failure;
        if (failed == null || !clock.instant().isBefore(failed.retryAt())) refresh();
        failed = failure;
        return new Reading(loaded, failed == null || !active.equals(failed.signature()));
    }

    /**
     * Joins the read under way, or reads on the calling thread: requests waiting for another thread could
     * hold every database connection it needs.
     */
    private RegionalSchedule readFirst() {
        CompletableFuture<RegionalSchedule> own = new CompletableFuture<>();
        CompletableFuture<RegionalSchedule> read = underWay.compareAndExchange(null, own);
        if (read == null) {
            read = own;
            read(own);
        }
        try {
            return read.join();
        } catch (CompletionException failed) {
            return loaded;
        }
    }

    private void read(CompletableFuture<RegionalSchedule> read) {
        String active = null;
        try {
            active = repository.activeImportSignature();
            RegionalSchedule held = loaded;
            if (active != null && !active.isEmpty() && (held == null || !active.equals(held.signature()))) {
                held = repository.loadActiveSchedule();
                loaded = held;
            }
            failure = null;
            underWay.set(null);
            read.complete(held);
        } catch (RuntimeException | Error failed) {
            log.warn("Regional timetable unavailable; keeping the current one: {}", failed.getClass().getSimpleName());
            failure = new Failure(active, clock.instant().plus(RETRY_INTERVAL));
            underWay.set(null);
            read.completeExceptionally(failed);
        }
    }
}
