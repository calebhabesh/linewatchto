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
        Boolean beforeHistory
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
