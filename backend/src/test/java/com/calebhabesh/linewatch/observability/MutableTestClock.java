package com.calebhabesh.linewatch.observability;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicReference;

final class MutableTestClock extends Clock {
    private final AtomicReference<Instant> current;
    private final ZoneId zone;

    MutableTestClock(Instant initial) {
        this(new AtomicReference<>(initial), ZoneOffset.UTC);
    }

    private MutableTestClock(AtomicReference<Instant> current, ZoneId zone) {
        this.current = current;
        this.zone = zone;
    }

    void set(Instant instant) {
        current.set(instant);
    }

    void advance(Duration delta) {
        current.updateAndGet(instant -> instant.plus(delta));
    }

    @Override
    public ZoneId getZone() {
        return zone;
    }

    @Override
    public Clock withZone(ZoneId zone) {
        return new MutableTestClock(current, zone);
    }

    @Override
    public Instant instant() {
        return current.get();
    }
}
