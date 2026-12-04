package com.calebhabesh.linewatch.alert;

import java.time.OffsetDateTime;
import java.util.List;

public final class AlertHistoryResponses {
    private AlertHistoryResponses() {}

    public record AlertHistoryResponse(
        OffsetDateTime generatedAt,
        String period,
        OffsetDateTime since,
        OffsetDateTime until,
        List<AlertHistoryIncidentDto> incidents,
        /** {@code rail}, {@code surface} or {@code all} (plan 18); {@code alerts} when none was asked for. */
        String mode,
        /** When this network's notice history began; null before its first recorded poll. */
        OffsetDateTime noticeHistoryStartedAt
    ) {}

    public record AlertHistoryIncidentDto(
        String incidentId,
        String alertId,
        String sourceId,
        String lineId,
        String lineNumber,
        String lineName,
        String eventType,
        String title,
        String location,
        String displayDirection,
        String source,
        String cause,
        String status,
        String latestState,
        OffsetDateTime latestEventAt,
        OffsetDateTime firstSeenAt,
        OffsetDateTime lastUpdatedAt,
        OffsetDateTime clearedAt,
        Long durationMinutes,
        List<AlertHistoryEventDto> events,
        /** Station ids the latest snapshot names along the line, for drawing where it was. */
        List<String> stationIds,
        /** {@code rail} or {@code surface}. */
        String mode,
        /** {@code alert} (a rail alert) or {@code notice} (a recorded Service Notice). */
        String kind,
        // Notice fields, null on alerts.
        List<String> routeIds,
        List<AlertHistoryStopDto> stops,
        String routeType,
        String category,
        /** {@code live} or {@code planned} (TTC); null when the source doesn't say. */
        String timing,
        String url,
        /** Listed when recording began: no opening time or duration is known. */
        Boolean beforeHistory,
        /**
         * A TTC planned advisory, one record for every alert telling it ({@link TtcPlannedAdvisoryHistory}):
         * posted and then no longer listed, never restored. Null on everything else, as are the next three.
         */
        Boolean plannedAdvisory,
        /** Kinds it also counts as: {@code suspension} or {@code limited-service} once a closure has run. */
        List<String> alsoEventTypes,
        /** The closure nights and weekends that have run or are running, newest first. */
        List<AlertHistoryClosureDto> closures,
        /** Every alert it tells, those in effect first: a notification or the map may know it by any of them. */
        List<String> alertIds,
        /**
         * Structured schedule for planned advisories (TTC exact windows or GO/UP service days), powering
         * progress indicators. Null for unplanned alerts, notices, and source-period or undated notices.
         */
        AlertHistoryPlannedScheduleDto plannedSchedule
    ) {
        /** Anything but a TTC planned advisory. */
        public AlertHistoryIncidentDto(
            String incidentId, String alertId, String sourceId, String lineId, String lineNumber,
            String lineName, String eventType, String title, String location, String displayDirection,
            String source, String cause, String status, String latestState, OffsetDateTime latestEventAt,
            OffsetDateTime firstSeenAt, OffsetDateTime lastUpdatedAt, OffsetDateTime clearedAt,
            Long durationMinutes, List<AlertHistoryEventDto> events, List<String> stationIds, String mode,
            String kind, List<String> routeIds, List<AlertHistoryStopDto> stops, String routeType,
            String category, String timing, String url, Boolean beforeHistory
        ) {
            this(incidentId, alertId, sourceId, lineId, lineNumber, lineName, eventType, title, location,
                displayDirection, source, cause, status, latestState, latestEventAt, firstSeenAt, lastUpdatedAt,
                clearedAt, durationMinutes, events, stationIds, mode, kind, routeIds, stops, routeType, category,
                timing, url, beforeHistory, null, null, null, null, null);
        }

        AlertHistoryIncidentDto withEventType(String type) {
            return new AlertHistoryIncidentDto(incidentId, alertId, sourceId, lineId, lineNumber, lineName, type,
                title, location, displayDirection, source, cause, status, latestState, latestEventAt, firstSeenAt,
                lastUpdatedAt, clearedAt, durationMinutes, events, stationIds, mode, kind, routeIds, stops,
                routeType, category, timing, url, beforeHistory, plannedAdvisory, alsoEventTypes, closures, alertIds,
                plannedSchedule);
        }

        AlertHistoryIncidentDto withPlannedSchedule(
            Boolean planned,
            AlertHistoryPlannedScheduleDto schedule
        ) {
            return new AlertHistoryIncidentDto(incidentId, alertId, sourceId, lineId, lineNumber, lineName, eventType,
                title, location, displayDirection, source, cause, status, latestState, latestEventAt, firstSeenAt,
                lastUpdatedAt, clearedAt, durationMinutes, events, stationIds, mode, kind, routeIds, stops,
                routeType, category, timing, url, beforeHistory, planned, alsoEventTypes, closures, alertIds,
                schedule);
        }
    }

    public record AlertHistoryPlannedScheduleDto(
        /** {@code exact} (TTC clock windows) or {@code service-days} (GO/UP stated dates). */
        String windowPrecision,
        boolean nightly,
        /** {@code suspension} or {@code limited-service} when established; null when unclassified. */
        String serviceEffect,
        String windowDates,
        String windowHours,
        /** End of the final window when regular service resumes; null when partial or followed on its line. */
        OffsetDateTime lastWindowEnd,
        List<AlertDashboardService.PlannedClosureDto.ScheduledWindow> windows
    ) {}

    /** One closure of a planned advisory; {@code endedAt} and {@code durationMinutes} are null while it is in effect. */
    public record AlertHistoryClosureDto(
        String alertId,
        /** {@code suspension} or {@code limited-service}. */
        String eventType,
        OffsetDateTime startedAt,
        OffsetDateTime endedAt,
        Long durationMinutes
    ) {}

    public record AlertHistoryStopDto(String stopId, String stopName) {}

    public record AlertHistoryEventDto(
        Long id,
        String state,
        String label,
        OffsetDateTime happenedAt,
        String title,
        String description,
        String location,
        String displayDirection,
        String cause,
        String source
    ) {}
}
