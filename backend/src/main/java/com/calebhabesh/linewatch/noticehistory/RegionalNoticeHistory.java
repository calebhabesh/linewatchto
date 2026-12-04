package com.calebhabesh.linewatch.noticehistory;

import com.calebhabesh.linewatch.regional.MetrolinxSourceSystem;
import com.calebhabesh.linewatch.regional.RegionalSurfaceServiceNoticeService;
import com.calebhabesh.linewatch.regional.RegionalSurfaceServiceNoticeService.DisplayNotice;
import java.time.OffsetDateTime;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/**
 * Records GO/UP Service Notices as the panel lists them, after each successful GO/UP apply (plan 18
 * N3): GO Bus notices, rail timetable and unverified-scope notices, and ordinary notices. A Metrolinx
 * source counts as complete only when its last fetch read the whole collection
 * ({@code MetrolinxFeed.completeSources()}), so a notice from a source that failed is never missed.
 */
@Component
public class RegionalNoticeHistory {
    public static final String NETWORK = "regional";

    private final RegionalSurfaceServiceNoticeService notices;
    private final NoticeHistoryRecorder recorder;

    public RegionalNoticeHistory(RegionalSurfaceServiceNoticeService notices, NoticeHistoryRecorder recorder) {
        this.notices = notices;
        this.recorder = recorder;
    }

    public void record(Map<String, Boolean> completeSources, OffsetDateTime now) {
        Set<String> complete = completeSources.entrySet().stream()
            .filter(source -> Boolean.TRUE.equals(source.getValue()))
            .map(Map.Entry::getKey)
            .collect(Collectors.toUnmodifiableSet());
        recorder.recordWithinRun(NETWORK, () -> currentNotices(now), complete, now);
    }

    List<NoticeHistorySnapshot> currentNotices(OffsetDateTime now) {
        return notices.currentDisplayNotices(now).stream().map(this::snapshot).toList();
    }

    NoticeHistorySnapshot snapshot(DisplayNotice display) {
        var detail = display.detail();
        // An ordinary notice is keyed by its source record, whatever the record's classification
        // says: a later model reading can add or drop its timetable and unverified-scope notices
        // (keyed by the reading's clause) without touching it. Its panel ID switches between the
        // record's code and bare number when an edit makes it a timetable announcement or not.
        Set<String> recordIds = RegionalSurfaceServiceNoticeService.recordNoticeIds(display.sourceId());
        Set<String> members = new LinkedHashSet<>(recordIds.contains(detail.id()) ? recordIds : Set.of(detail.id()));
        // Repeats listed under this one, any of which can become the listed ID when this one goes.
        members.addAll(display.absorbedIds());
        return new NoticeHistorySnapshot(
            detail.id(),
            members,
            display.sourceSystem(),
            display.sourceId(),
            mode(detail.routeType(), detail.routeIds()),
            detail.routeType(),
            detail.category(),
            // Metrolinx doesn't class notices as live or planned, and a class derived from the poll
            // time would change the fingerprint by itself.
            null,
            detail.title(),
            detail.description(),
            detail.location(),
            null,
            detail.cause(),
            detail.direction(),
            detail.routeIds(),
            detail.stops().stream()
                .map(stop -> new NoticeHistorySnapshot.Stop(stop.stopId(), stop.stopName()))
                .toList(),
            detail.startAt(),
            recordedEnd(display),
            // GTFS-RT and clause notices stamp the record's last poll as their update time; that is
            // when LineWatchTO read it, not when Metrolinx changed it.
            detail.updatedAt() == null || detail.updatedAt().isEqual(display.lastSeenAt()) ? null : detail.updatedAt(),
            detail.url()
        );
    }

    /**
     * Metrolinx's GO GTFS-RT feed ends every alert a fixed time after the fetch (19 hours after the
     * record's last poll, or 20 on records last read before the clock change: all 1,835 records on
     * dev, 2026-11-30), so the end moves on every poll. It is not an end, and recording it made
     * each poll an update. The JSON feeds' ends are real and kept.
     */
    static OffsetDateTime recordedEnd(DisplayNotice display) {
        return MetrolinxSourceSystem.GO_GTFS_ALERTS.equals(display.sourceSystem()) ? null : display.detail().endAt();
    }

    static String mode(String routeType, List<String> routeIds) {
        return RegionalSurfaceServiceNoticeService.isBusNotice(routeType, routeIds)
            ? NoticeHistorySnapshot.MODE_SURFACE : NoticeHistorySnapshot.MODE_RAIL;
    }
}
