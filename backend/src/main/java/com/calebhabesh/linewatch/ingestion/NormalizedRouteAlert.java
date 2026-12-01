package com.calebhabesh.linewatch.ingestion;

import java.time.OffsetDateTime;
import java.util.List;

public record NormalizedRouteAlert(
    String id,
    String sourceId,
    String lineId,
    String type,
    String severity,
    String title,
    String description,
    String sourceAlertType,
    String effect,
    String effectDescription,
    AlertDirection direction,
    String cause,
    String causeDescription,
    String targetRemoval,
    AlertImpactKind impactKind,
    String rszLength,
    String stationDistance,
    String trackPercent,
    String reducedSpeed,
    String averageSpeed,
    String startStationId,
    String endStationId,
    OffsetDateTime activePeriodStart,
    OffsetDateTime activePeriodEnd,
    OffsetDateTime sourceUpdatedAt,
    String shuttleType,
    String shuttleStart,
    String shuttleEnd,
    String rawPayload,
    List<String> stationIds,
    List<NormalizedAlertPeriod> periods,
    String fingerprint,
    // TTC's complete wording when the published title is cut short (TtcAlertTitles); else null.
    // Kept out of the fingerprint so completing a title is not a source update.
    String fullTitle
) {
    public NormalizedRouteAlert(
        String id, String sourceId, String lineId, String type, String severity, String title,
        String description, String sourceAlertType, String effect, String effectDescription,
        AlertDirection direction, String cause, String causeDescription, String targetRemoval,
        AlertImpactKind impactKind, String rszLength, String stationDistance, String trackPercent,
        String reducedSpeed, String averageSpeed, String startStationId, String endStationId,
        OffsetDateTime activePeriodStart, OffsetDateTime activePeriodEnd, OffsetDateTime sourceUpdatedAt,
        String shuttleType, String shuttleStart, String shuttleEnd, String rawPayload,
        List<String> stationIds, List<NormalizedAlertPeriod> periods, String fingerprint
    ) {
        this(
            id, sourceId, lineId, type, severity, title, description, sourceAlertType,
            effect, effectDescription, direction, cause, causeDescription, targetRemoval,
            impactKind, rszLength, stationDistance, trackPercent, reducedSpeed, averageSpeed,
            startStationId, endStationId, activePeriodStart, activePeriodEnd, sourceUpdatedAt,
            shuttleType, shuttleStart, shuttleEnd, rawPayload, stationIds, periods, fingerprint,
            null
        );
    }

    public NormalizedRouteAlert withPeriods(List<NormalizedAlertPeriod> periods) {
        return new NormalizedRouteAlert(
            id, sourceId, lineId, type, severity, title, description, sourceAlertType,
            effect, effectDescription, direction, cause, causeDescription, targetRemoval,
            impactKind, rszLength, stationDistance, trackPercent, reducedSpeed, averageSpeed,
            startStationId, endStationId, activePeriodStart, activePeriodEnd, sourceUpdatedAt,
            shuttleType, shuttleStart, shuttleEnd, rawPayload, stationIds, List.copyOf(periods),
            fingerprint, fullTitle
        );
    }

    /** What riders read: the complete wording when TTC published one, else the title. */
    public String displayTitle() {
        return TtcAlertTitles.displayTitle(title, fullTitle);
    }
}
