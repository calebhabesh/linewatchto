package com.calebhabesh.linewatch.noticehistory;

import com.calebhabesh.linewatch.surface.SurfaceServiceNotice;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeMerger;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeService;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeService.DisplayNotice;
import java.time.OffsetDateTime;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * Records TTC streetcar and bus notices as the Service Notices panel lists them, after each
 * successful TTC apply. Live Alerts are complete whenever the run applies; the GTFS-RT supplement
 * only when every feed was read (plan 18 N1).
 */
@Component
public class TtcNoticeHistory {
    public static final String NETWORK = "ttc";
    public static final String LIVE_ALERTS = "ttc-live-alerts";
    public static final String GTFS_RT = "ttc-gtfs-rt";
    private static final String ID_PREFIX = "ttc-surface-";
    private static final String GTFS_RT_ID_PREFIX = ID_PREFIX + SurfaceServiceNoticeMerger.GTFS_RT_PREFIX;

    private final SurfaceServiceNoticeService notices;
    private final NoticeHistoryRecorder recorder;

    public TtcNoticeHistory(SurfaceServiceNoticeService notices, NoticeHistoryRecorder recorder) {
        this.notices = notices;
        this.recorder = recorder;
    }

    public void record(boolean gtfsRtSupplementComplete, OffsetDateTime now) {
        Set<String> complete = gtfsRtSupplementComplete ? Set.of(LIVE_ALERTS, GTFS_RT) : Set.of(LIVE_ALERTS);
        recorder.recordWithinRun(NETWORK, this::currentNotices, complete, now);
    }

    List<NoticeHistorySnapshot> currentNotices() {
        return notices.currentDisplayNotices().stream().map(TtcNoticeHistory::snapshot).toList();
    }

    static NoticeHistorySnapshot snapshot(DisplayNotice display) {
        SurfaceServiceNotice notice = display.notice();
        var detail = display.detail();
        Set<String> members = new LinkedHashSet<>();
        members.add(detail.id());
        members.addAll(display.absorbedIds());
        for (String member : List.copyOf(members)) {
            members.add(twin(member));
        }
        boolean gtfsRt = notice.sourceId() != null
            && notice.sourceId().startsWith(SurfaceServiceNoticeMerger.GTFS_RT_PREFIX);
        return new NoticeHistorySnapshot(
            detail.id(),
            members,
            gtfsRt ? GTFS_RT : LIVE_ALERTS,
            notice.sourceId(),
            NoticeHistorySnapshot.MODE_SURFACE,
            detail.routeType(),
            detail.category(),
            SurfaceServiceNotice.SERVICE_ALERT.equals(detail.alertClass())
                ? NoticeHistorySnapshot.TIMING_LIVE
                : NoticeHistorySnapshot.TIMING_PLANNED,
            detail.title(),
            detail.description(),
            detail.location(),
            notice.effect(),
            detail.cause(),
            detail.direction(),
            detail.routeIds(),
            detail.stops().stream()
                .map(stop -> new NoticeHistorySnapshot.Stop(stop.stopId(), stop.stopName()))
                .toList(),
            detail.startAt(),
            detail.endAt(),
            detail.updatedAt(),
            detail.url()
        );
    }

    /**
     * TTC publishes one alert in Live Alerts ({@code 80209}) and GTFS-RT ({@code gtfsrt-80209})
     * under one alert ID, and the panel lists the merged pair under the GTFS-RT copy's ID. When
     * either copy comes or goes, the panel's ID for the alert changes; both IDs are one notice.
     */
    private static String twin(String noticeId) {
        if (noticeId.startsWith(GTFS_RT_ID_PREFIX)) {
            return ID_PREFIX + noticeId.substring(GTFS_RT_ID_PREFIX.length());
        }
        if (noticeId.startsWith(ID_PREFIX)) {
            return GTFS_RT_ID_PREFIX + noticeId.substring(ID_PREFIX.length());
        }
        return noticeId;
    }
}
