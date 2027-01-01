package com.calebhabesh.linewatch.reliability;

import com.calebhabesh.linewatch.reliability.ReliabilityIntervalCalculator.TimeRange;
import com.calebhabesh.linewatch.reliability.ReliabilityRangeRepository.LineInfo;
import com.calebhabesh.linewatch.reliability.ReliabilityScheduleCapture.ServiceSpan;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;
import org.springframework.lang.Nullable;

/**
 * What one request has already read for one network, so its steps do not read it again. Make a new
 * one per request and never keep it: nothing here expires. Not thread-safe.
 *
 * <p>Spans are reused only for the same scope and dates, because the first date of a read decides
 * where later overnight spans start. Complete schedule days and observation windows do not depend
 * on the rest of the range, so a wider earlier read also answers a narrower one.
 */
final class ReliabilityRequestReads {
    private final String networkId;
    private final int version;
    private final LocalDate derivedThrough;
    private final Supplier<List<LineInfo>> lines;
    private final ReliabilityScheduleCapture scheduleCapture;
    private final ReliabilityObservationRollup observationRollup;

    private final Map<SpanKey, List<ServiceSpan>> serviceSpans = new HashMap<>();
    private final Map<SpanKey, List<ServiceSpan>> capturedSpans = new HashMap<>();
    private final List<DaysRead> daysRead = new ArrayList<>();
    private final List<WindowsRead> windowsRead = new ArrayList<>();

    private record SpanKey(@Nullable String stationId, LocalDate from, LocalDate to) {}

    private record DaysRead(LocalDate from, LocalDate to, Set<LocalDate> days) {}

    private record WindowsRead(OffsetDateTime since, OffsetDateTime until, List<TimeRange> windows) {}

    ReliabilityRequestReads(
        String networkId,
        int version,
        @Nullable LocalDate derivedThrough,
        Supplier<List<LineInfo>> lines,
        ReliabilityScheduleCapture scheduleCapture,
        ReliabilityObservationRollup observationRollup
    ) {
        this.networkId = networkId;
        this.version = version;
        this.derivedThrough = derivedThrough;
        this.lines = lines;
        this.scheduleCapture = scheduleCapture;
        this.observationRollup = observationRollup;
    }

    String networkId() {
        return networkId;
    }

    int version() {
        return version;
    }

    /** The last derived date, or null before the first derivation. */
    @Nullable
    LocalDate derivedThrough() {
        return derivedThrough;
    }

    List<LineInfo> lines() {
        return lines.get();
    }

    /** As {@link ReliabilityScheduleCapture#serviceSpans}. */
    List<ServiceSpan> serviceSpans(@Nullable String stationId, LocalDate from, LocalDate to) {
        return serviceSpans.computeIfAbsent(new SpanKey(stationId, from, to),
            key -> scheduleCapture.serviceSpans(networkId, stationId, from, to));
    }

    /** As {@link ReliabilityScheduleCapture#capturedAllSpans}. */
    List<ServiceSpan> capturedAllSpans(LocalDate from, LocalDate to) {
        return capturedSpans.computeIfAbsent(new SpanKey(null, from, to),
            key -> scheduleCapture.capturedAllSpans(networkId, from, to));
    }

    /** As {@link ReliabilityScheduleCapture#completeScheduleDays}. */
    Set<LocalDate> completeScheduleDays(LocalDate from, LocalDate to) {
        for (DaysRead read : daysRead) {
            if (from.isBefore(read.from()) || to.isAfter(read.to())) continue;
            Set<LocalDate> days = new LinkedHashSet<>(read.days());
            days.removeIf(day -> day.isBefore(from) || day.isAfter(to));
            return days;
        }
        Set<LocalDate> days = scheduleCapture.completeScheduleDays(networkId, from, to);
        daysRead.add(new DaysRead(from, to, days));
        return days;
    }

    /** As {@link ReliabilityObservationRollup#observationWindows}. */
    List<TimeRange> observationWindows(OffsetDateTime since, OffsetDateTime until) {
        if (!since.isBefore(until)) return List.of();
        for (WindowsRead read : windowsRead) {
            if (since.isBefore(read.since()) || until.isAfter(read.until())) continue;
            return ReliabilityIntervalCalculator.intersect(read.windows(), List.of(new TimeRange(since, until)));
        }
        List<TimeRange> windows = observationRollup.observationWindows(networkId, since, until);
        windowsRead.add(new WindowsRead(since, until, windows));
        return windows;
    }
}
