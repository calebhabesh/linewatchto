package com.calebhabesh.linewatch.regional;

import com.calebhabesh.linewatch.commute.CommuteResponses.LineNoticeResponse;
import com.calebhabesh.linewatch.surface.SurfaceServiceNoticeResponses.NoticeDetail;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;

/**
 * What My Commutes tells a rider about a GO/UP line besides its alerts: the line's Possible Impacts
 * (a closure or delay whose place or dates could not be read) and its schedule announcements. Information
 * only: it is no part of {@link RegionalCommuteImpactService}'s matches, so it never sets a leg's
 * status or travel time and no push reads it. Empty while the Metrolinx source is stale.
 */
@Service
public class RegionalCommuteLineNotices {
    private final RegionalAlertStore alertStore;
    private final RegionalSurfaceServiceNoticeService notices;
    private final RegionalIngestionFreshness freshness;

    public RegionalCommuteLineNotices(
        RegionalAlertStore alertStore,
        RegionalSurfaceServiceNoticeService notices,
        RegionalIngestionFreshness freshness
    ) {
        this.alertStore = alertStore;
        this.notices = notices;
        this.freshness = freshness;
    }

    public List<LineNoticeResponse> current() {
        if (!freshness.isFresh()) return List.of();
        return Stream.concat(possibleImpacts().stream(), scheduleAnnouncements()).toList();
    }

    /**
     * Soonest first, undated ones leading, as the line lists them. Metrolinx posts a notice for several
     * lines as a copy for each, so the same title and dates are one notice.
     */
    private List<LineNoticeResponse> possibleImpacts() {
        Map<String, List<RegionalNormalizedAlert>> byNotice = new LinkedHashMap<>();
        alertStore.findActiveAlerts().stream()
            .filter(alert -> "advisory".equals(alert.impactKind()))
            .sorted(Comparator.comparing(RegionalNormalizedAlert::activePeriodStart,
                Comparator.nullsFirst(Comparator.naturalOrder())).thenComparing(RegionalNormalizedAlert::id))
            .forEach(alert -> byNotice.computeIfAbsent(
                alert.title() + "|" + alert.activePeriodStart() + "|" + alert.activePeriodEnd(),
                ignored -> new ArrayList<>()).add(alert));
        return byNotice.values().stream().map(alerts -> {
            RegionalNormalizedAlert first = alerts.getFirst();
            return new LineNoticeResponse("possible-impact", first.id(),
                alerts.stream().map(RegionalNormalizedAlert::lineId).distinct().toList(), first.title(),
                first.activePeriodStart(), first.activePeriodEnd(),
                first.publishedAt() == null ? first.sourceUpdatedAt() : first.publishedAt());
        }).toList();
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
