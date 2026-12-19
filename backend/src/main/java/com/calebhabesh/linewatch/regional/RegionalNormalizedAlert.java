package com.calebhabesh.linewatch.regional;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * A GO/UP alert on one line.
 *
 * @param impactKind {@code planned-closure} (planned work), {@code suspension} (an incident that stops
 *     service), or {@code delay}; the projection shows planned work in effect as a suspension
 * @param plannedWork planned work rather than an incident: the stored kind is {@code planned-closure}, or
 *     this is the suspension that planned work in effect is shown as. It stays a planned advisory there.
 * @param residualDelays leftover delays after a resolved incident ({@code service-recovering}): shown as
 *     a Residual Delays card with no map overlay and no push notification
 * @param locationUnknown exact place on the corridor was not stated: shown with "Exact location not given",
 *     no map overlay, and no push notification
 */
public record RegionalNormalizedAlert(
    String id,
    String sourceSystem,
    String sourceId,
    String lineId,
    String impactKind,
    String title,
    String description,
    String cause,
    OffsetDateTime activePeriodStart,
    OffsetDateTime activePeriodEnd,
    OffsetDateTime sourceUpdatedAt,
    List<String> stationIds,
    List<String> affectedSegmentIds,
    String activePeriodBasis,
    String rawPayload,
    String replacementService,
    Integer maximumDelayMinutes,
    OffsetDateTime publishedAt,
    boolean plannedWork,
    boolean residualDelays,
    boolean locationUnknown
) {
    public RegionalNormalizedAlert(
        String id, String sourceSystem, String sourceId, String lineId, String impactKind,
        String title, String description, String cause, OffsetDateTime activePeriodStart,
        OffsetDateTime activePeriodEnd, OffsetDateTime sourceUpdatedAt, List<String> stationIds,
        List<String> affectedSegmentIds, String activePeriodBasis, String rawPayload,
        String replacementService, Integer maximumDelayMinutes, OffsetDateTime publishedAt,
        boolean plannedWork
    ) {
        this(id, sourceSystem, sourceId, lineId, impactKind, title, description, cause,
            activePeriodStart, activePeriodEnd, sourceUpdatedAt, stationIds, affectedSegmentIds,
            activePeriodBasis, rawPayload, replacementService, maximumDelayMinutes, publishedAt,
            plannedWork, false, false);
    }
    /**
     * A stored alert, as normalization or the store gives it: planned work is {@code planned-closure},
     * which {@link MetrolinxAlertNormalizer} decides once from what the notice states
     * ({@link RegionalPlannedWork}). Only {@link RegionalAlertProjection} sets {@code plannedWork} apart
     * from the kind, when planned work in effect shows as a suspension.
     */
    public RegionalNormalizedAlert(
        String id, String sourceSystem, String sourceId, String lineId, String impactKind,
        String title, String description, String cause, OffsetDateTime activePeriodStart,
        OffsetDateTime activePeriodEnd, OffsetDateTime sourceUpdatedAt, List<String> stationIds,
        List<String> affectedSegmentIds, String activePeriodBasis, String rawPayload,
        String replacementService, Integer maximumDelayMinutes, OffsetDateTime publishedAt
    ) {
        this(id, sourceSystem, sourceId, lineId, impactKind, title, description, cause,
            activePeriodStart, activePeriodEnd, sourceUpdatedAt, stationIds, affectedSegmentIds,
            activePeriodBasis, rawPayload, replacementService, maximumDelayMinutes, publishedAt,
            "planned-closure".equals(impactKind));
    }

    public RegionalNormalizedAlert(
        String id, String sourceSystem, String sourceId, String lineId, String impactKind,
        String title, String description, String cause, OffsetDateTime activePeriodStart,
        OffsetDateTime activePeriodEnd, OffsetDateTime sourceUpdatedAt, List<String> stationIds,
        List<String> affectedSegmentIds, String activePeriodBasis, String rawPayload,
        String replacementService, Integer maximumDelayMinutes
    ) {
        this(id, sourceSystem, sourceId, lineId, impactKind, title, description, cause,
            activePeriodStart, activePeriodEnd, sourceUpdatedAt, stationIds, affectedSegmentIds,
            activePeriodBasis, rawPayload, replacementService, maximumDelayMinutes, null);
    }

    public RegionalNormalizedAlert(
        String id, String sourceSystem, String sourceId, String lineId, String impactKind,
        String title, String description, String cause, OffsetDateTime activePeriodStart,
        OffsetDateTime activePeriodEnd, OffsetDateTime sourceUpdatedAt, List<String> stationIds,
        List<String> affectedSegmentIds, String activePeriodBasis, String rawPayload
    ) {
        this(id, sourceSystem, sourceId, lineId, impactKind, title, description, cause,
            activePeriodStart, activePeriodEnd, sourceUpdatedAt, stationIds, affectedSegmentIds,
            activePeriodBasis, rawPayload, null, null);
    }

    public RegionalNormalizedAlert(
        String id,
        String sourceSystem,
        String sourceId,
        String lineId,
        String impactKind,
        String title,
        String description,
        String cause,
        OffsetDateTime activePeriodStart,
        OffsetDateTime activePeriodEnd,
        OffsetDateTime sourceUpdatedAt,
        List<String> stationIds,
        List<String> affectedSegmentIds,
        String rawPayload
    ) {
        this(
            id, sourceSystem, sourceId, lineId, impactKind, title, description, cause,
            activePeriodStart, activePeriodEnd, sourceUpdatedAt, stationIds, affectedSegmentIds,
            "source-active-period", rawPayload
        );
    }

    /** The same alert drawn as {@code kind}, keeping whether it is planned work. */
    RegionalNormalizedAlert shownAs(String kind, OffsetDateTime start, List<String> segmentIds) {
        return new RegionalNormalizedAlert(id, sourceSystem, sourceId, lineId, kind, title, description, cause,
            start, activePeriodEnd, sourceUpdatedAt, stationIds, segmentIds, activePeriodBasis, rawPayload,
            replacementService, maximumDelayMinutes, publishedAt, plannedWork, residualDelays, locationUnknown);
    }

    public boolean hasDateOnlyServiceWindow() {
        return "text-date-range".equals(activePeriodBasis)
            && activePeriodStart != null
            && activePeriodEnd != null;
    }

    /** Closures at several listed stops that close no track between them. */
    public boolean listsStationClosures() {
        return !"advisory".equals(impactKind)
            && stationIds != null && stationIds.size() > 1
            && (affectedSegmentIds == null || affectedSegmentIds.isEmpty());
    }

    /**
     * Names each separately closed section ("Union ↔ Mount Dennis and Mount Pleasant ↔ Stratford"),
     * joining each section's end stations with {@code connector}. Null unless the alert's segments
     * form two or more separate stretches of its line.
     */
    public String sectionsLabel(java.util.function.BinaryOperator<String> connector) {
        List<List<String>> sections = RegionalSpans.sections(lineId, affectedSegmentIds);
        if (sections.size() < 2) return null;
        List<String> labels = sections.stream()
            .map(section -> connector.apply(stationName(section.getFirst()), stationName(section.getLast())))
            .toList();
        return String.join(", ", labels.subList(0, labels.size() - 1)) + " and " + labels.getLast();
    }

    private static String stationName(String stationId) {
        return RegionalNetworkCatalog.station(stationId).map(station -> station.name()).orElse(stationId);
    }

    /** Names each listed stop in route order ("Clarkson, Oakville & Burlington"), never as a span. */
    public String stationListLabel() {
        List<String> ordered = RegionalNetworkCatalog.route(lineId)
            .map(route -> route.stationIds().stream().filter(stationIds::contains).toList())
            .filter(ids -> !ids.isEmpty())
            .orElse(stationIds);
        List<String> names = ordered.stream()
            .map(id -> RegionalNetworkCatalog.station(id).map(station -> station.name()).orElse(id))
            .toList();
        if (names.size() < 2) return String.join("", names);
        return String.join(", ", names.subList(0, names.size() - 1)) + " & " + names.getLast();
    }
}
