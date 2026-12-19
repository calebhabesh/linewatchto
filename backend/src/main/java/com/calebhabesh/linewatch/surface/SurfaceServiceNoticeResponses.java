package com.calebhabesh.linewatch.surface;

import java.time.OffsetDateTime;
import java.util.List;

public class SurfaceServiceNoticeResponses {

    /**
     * @param railAlertCopies GO/UP only: GO Bus notices whose text a GO/UP rail alert already tells
     *     (Metrolinx posts a weekend closure again for the buses that replace its trains). The
     *     Service Notices list leaves them out, as the rail alert tells them; GO bus route and stop
     *     panels, which show no rail alert, read them here.
     */
    public record SurfaceServiceNoticesResponse(
        OffsetDateTime generatedAt,
        boolean fresh,
        String source,
        List<CategorySummary> categories,
        List<NoticeDetail> notices,
        List<RailAlertCopy> railAlertCopies
    ) {
        public SurfaceServiceNoticesResponse {
            // A response cached before the field existed reads it as null.
            railAlertCopies = railAlertCopies == null ? List.of() : railAlertCopies;
        }

        public SurfaceServiceNoticesResponse(
            OffsetDateTime generatedAt, boolean fresh, String source,
            List<CategorySummary> categories, List<NoticeDetail> notices
        ) {
            this(generatedAt, fresh, source, categories, notices, List.of());
        }
    }

    /** A GO Bus notice and the GO/UP rail alert that tells its text, which opening it shows. */
    public record RailAlertCopy(NoticeDetail notice, String railAlertId) {}

    public record CategorySummary(
        String category,
        String label,
        int count
    ) {}

    public record NoticeDetail(
        String id,
        String category,
        String routeType,
        List<String> routeIds,
        String title,
        String description,
        String location,
        List<String> stopIds,
        List<StopDetail> stops,
        String direction,
        String cause,
        OffsetDateTime startAt,
        OffsetDateTime endAt,
        OffsetDateTime updatedAt,
        String url,
        String source,
        boolean scheduleAnnouncement,
        String alertClass,
        boolean effectUnstated
    ) {
        public NoticeDetail(
            String id,
            String category,
            String routeType,
            List<String> routeIds,
            String title,
            String description,
            String location,
            List<String> stopIds,
            List<StopDetail> stops,
            String direction,
            String cause,
            OffsetDateTime startAt,
            OffsetDateTime endAt,
            OffsetDateTime updatedAt,
            String url,
            String source,
            boolean scheduleAnnouncement,
            String alertClass
        ) {
            this(id, category, routeType, routeIds, title, description, location, stopIds, stops,
                direction, cause, startAt, endAt, updatedAt, url, source, scheduleAnnouncement,
                alertClass, false);
        }
    }

    public record StopDetail(
        String stopId,
        String stopName
    ) {}
}
