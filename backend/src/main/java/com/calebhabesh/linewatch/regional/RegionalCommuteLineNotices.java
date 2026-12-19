package com.calebhabesh.linewatch.regional;

import com.calebhabesh.linewatch.commute.CommuteResponses.LineNoticeResponse;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeResponses.NoticeDetail;
import java.util.List;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;

/**
 * What My Commutes tells a rider about a GO/UP line besides its alerts: its schedule announcements.
 * Information only: it is no part of {@link RegionalCommuteImpactService}'s matches, so it never sets a
 * leg's status or travel time and no push reads it. Empty while the Metrolinx source is stale.
 */
@Service
public class RegionalCommuteLineNotices {
    private final RegionalSurfaceServiceNoticeService notices;
    private final RegionalIngestionFreshness freshness;

    public RegionalCommuteLineNotices(
        RegionalSurfaceServiceNoticeService notices,
        RegionalIngestionFreshness freshness
    ) {
        this.notices = notices;
        this.freshness = freshness;
    }

    public List<LineNoticeResponse> current() {
        if (!freshness.isFresh()) return List.of();
        return scheduleAnnouncements().toList();
    }

    private Stream<LineNoticeResponse> scheduleAnnouncements() {
        return notices.getSurfaceNotices(null, null, null).notices().stream()
            .filter(NoticeDetail::scheduleAnnouncement)
            .map(notice -> new LineNoticeResponse("schedule-announcement", notice.id(),
                notice.routeIds().stream().map(RegionalNetworkCatalog::lineIdForSourceCode)
                    .flatMap(java.util.Optional::stream).distinct().toList(),
                notice.title(), notice.startAt(), notice.endAt(), notice.updatedAt()))
            .filter(notice -> !notice.lineIds().isEmpty());
    }
}
