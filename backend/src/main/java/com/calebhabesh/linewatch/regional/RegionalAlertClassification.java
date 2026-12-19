package com.calebhabesh.linewatch.regional;

import com.fasterxml.jackson.annotation.JsonIgnore;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

/**
 * Deterministic semantic buckets for one canonical Metrolinx rider event.
 *
 * <p>This is deliberately richer than {@link RegionalNormalizedAlert}. A classified event is only
 * projected into the dashboard when its service effect and topology scope are sufficiently clear.
 *
 * @param cause what Metrolinx filed, or a cause its words name; it helps decide planned work
 * @param statedCause the cause the notice states, for display only ({@link RegionalStatedCause}); null when
 *     it states none clearly
 */
public record RegionalAlertClassification(
    String canonicalEventId,
    List<SourceReference> sources,
    List<String> lineIds,
    List<String> tripNumbers,
    String timing,
    String serviceEffect,
    String operatingChange,
    String scope,
    String cause,
    String replacementService,
    Integer maximumDelayMinutes,
    String title,
    String description,
    OffsetDateTime activePeriodStart,
    OffsetDateTime activePeriodEnd,
    String activePeriodBasis,
    OffsetDateTime sourceActivePeriodStart,
    OffsetDateTime sourceActivePeriodEnd,
    OffsetDateTime publishedAt,
    List<String> stationIds,
    List<String> spanStationIds,
    Map<String, String> stationRoles,
    Map<String, List<String>> fieldSources,
    @JsonIgnore String primaryRawPayload,
    List<Impact> impacts,
    LineAttribution lineAttribution,
    String statedCause
) {
    public RegionalAlertClassification {
        tripNumbers = tripNumbers == null ? List.of() : List.copyOf(tripNumbers);
        impacts = impacts == null ? List.of() : List.copyOf(impacts);
        // Classifications stored before attribution existed took their lines from the tags.
        if (lineAttribution == null) lineAttribution = LineAttribution.sourceTags(lineIds);
    }

    /** An event that states no cause. */
    public RegionalAlertClassification(
        String canonicalEventId, List<SourceReference> sources, List<String> lineIds,
        List<String> tripNumbers, String timing, String serviceEffect, String operatingChange,
        String scope, String cause, String replacementService, Integer maximumDelayMinutes,
        String title, String description, OffsetDateTime activePeriodStart,
        OffsetDateTime activePeriodEnd, String activePeriodBasis,
        OffsetDateTime sourceActivePeriodStart, OffsetDateTime sourceActivePeriodEnd,
        OffsetDateTime publishedAt, List<String> stationIds, List<String> spanStationIds,
        Map<String, String> stationRoles, Map<String, List<String>> fieldSources,
        String primaryRawPayload, List<Impact> impacts, LineAttribution lineAttribution
    ) {
        this(canonicalEventId, sources, lineIds, tripNumbers, timing, serviceEffect,
            operatingChange, scope, cause, replacementService, maximumDelayMinutes, title,
            description, activePeriodStart, activePeriodEnd, activePeriodBasis,
            sourceActivePeriodStart, sourceActivePeriodEnd, publishedAt, stationIds,
            spanStationIds, stationRoles, fieldSources, primaryRawPayload, impacts, lineAttribution, null);
    }

    /** An event whose lines come from Metrolinx's tags, as every event did before attribution. */
    public RegionalAlertClassification(
        String canonicalEventId, List<SourceReference> sources, List<String> lineIds,
        List<String> tripNumbers, String timing, String serviceEffect, String operatingChange,
        String scope, String cause, String replacementService, Integer maximumDelayMinutes,
        String title, String description, OffsetDateTime activePeriodStart,
        OffsetDateTime activePeriodEnd, String activePeriodBasis,
        OffsetDateTime sourceActivePeriodStart, OffsetDateTime sourceActivePeriodEnd,
        OffsetDateTime publishedAt, List<String> stationIds, List<String> spanStationIds,
        Map<String, String> stationRoles, Map<String, List<String>> fieldSources,
        String primaryRawPayload, List<Impact> impacts
    ) {
        this(canonicalEventId, sources, lineIds, tripNumbers, timing, serviceEffect,
            operatingChange, scope, cause, replacementService, maximumDelayMinutes, title,
            description, activePeriodStart, activePeriodEnd, activePeriodBasis,
            sourceActivePeriodStart, sourceActivePeriodEnd, publishedAt, stationIds,
            spanStationIds, stationRoles, fieldSources, primaryRawPayload, impacts, null);
    }

    public RegionalAlertClassification(
        String canonicalEventId, List<SourceReference> sources, List<String> lineIds,
        List<String> tripNumbers, String timing, String serviceEffect, String operatingChange,
        String scope, String cause, String replacementService, Integer maximumDelayMinutes,
        String title, String description, OffsetDateTime activePeriodStart,
        OffsetDateTime activePeriodEnd, String activePeriodBasis,
        OffsetDateTime sourceActivePeriodStart, OffsetDateTime sourceActivePeriodEnd,
        OffsetDateTime publishedAt, List<String> stationIds, List<String> spanStationIds,
        Map<String, String> stationRoles, Map<String, List<String>> fieldSources,
        String primaryRawPayload
    ) {
        this(canonicalEventId, sources, lineIds, tripNumbers, timing, serviceEffect,
            operatingChange, scope, cause, replacementService, maximumDelayMinutes, title,
            description, activePeriodStart, activePeriodEnd, activePeriodBasis,
            sourceActivePeriodStart, sourceActivePeriodEnd, publishedAt, stationIds,
            spanStationIds, stationRoles, fieldSources, primaryRawPayload, List.of(), null);
    }

    /** The cause to show riders, {@link RegionalStatedCause#UNKNOWN} when nothing says why. */
    @JsonIgnore
    public String riderCause() {
        return RegionalStatedCause.forRiders(statedCause, cause);
    }

    /**
     * Posted only on lines it does not describe: Metrolinx tagged other lines so their riders see
     * it, and its lines come from its own words.
     */
    @JsonIgnore
    public boolean crossPost() {
        return !lineIds.isEmpty() && !lineAttribution.taggedLineIds().isEmpty()
            && java.util.Collections.disjoint(lineIds, lineAttribution.taggedLineIds());
    }

    /** Returns this event unchanged except that it also references the given source records. */
    public RegionalAlertClassification withAdditionalSources(List<SourceReference> additional) {
        List<SourceReference> combined = new java.util.ArrayList<>(sources);
        additional.stream().filter(source -> !combined.contains(source)).forEach(combined::add);
        return new RegionalAlertClassification(canonicalEventId, List.copyOf(combined), lineIds, tripNumbers,
            timing, serviceEffect, operatingChange, scope, cause, replacementService, maximumDelayMinutes,
            title, description, activePeriodStart, activePeriodEnd, activePeriodBasis,
            sourceActivePeriodStart, sourceActivePeriodEnd, publishedAt, stationIds, spanStationIds,
            stationRoles, fieldSources, primaryRawPayload, impacts, lineAttribution, statedCause);
    }

    /** Returns this event unchanged except for its canonical event ID. */
    public RegionalAlertClassification withCanonicalEventId(String eventId) {
        return new RegionalAlertClassification(eventId, sources, lineIds, tripNumbers,
            timing, serviceEffect, operatingChange, scope, cause, replacementService, maximumDelayMinutes,
            title, description, activePeriodStart, activePeriodEnd, activePeriodBasis,
            sourceActivePeriodStart, sourceActivePeriodEnd, publishedAt, stationIds, spanStationIds,
            stationRoles, fieldSources, primaryRawPayload, impacts, lineAttribution, statedCause);
    }

    /** Returns this event on fewer of its lines; its attribution still records every tagged line. */
    public RegionalAlertClassification withLineIds(List<String> narrowedLineIds) {
        return new RegionalAlertClassification(canonicalEventId, sources, List.copyOf(narrowedLineIds), tripNumbers,
            timing, serviceEffect, operatingChange, scope, cause, replacementService, maximumDelayMinutes,
            title, description, activePeriodStart, activePeriodEnd, activePeriodBasis,
            sourceActivePeriodStart, sourceActivePeriodEnd, publishedAt, stationIds, spanStationIds,
            stationRoles, fieldSources, primaryRawPayload, impacts, lineAttribution, statedCause);
    }

    /**
     * How the event's lines were chosen. Metrolinx's line tags say whose riders should see a notice,
     * which is not always the lines it describes; see {@link RegionalLineAttribution}.
     *
     * @param taggedLineIds lines Metrolinx tagged the notice with
     * @param audienceLineIds tagged lines the notice is addressed to but does not describe
     * @param basis {@link #SOURCE_TAGS}, {@link #TITLE_LINES} or {@link #AUDIENCE_WORDING}
     */
    public record LineAttribution(List<String> taggedLineIds, List<String> audienceLineIds, String basis) {
        /** The tags are the event's lines. */
        public static final String SOURCE_TAGS = "source-tags";
        /** The title names the event's lines; tags it does not support are audiences. */
        public static final String TITLE_LINES = "title-lines";
        /** The body addresses riders of the tagged lines about the lines it names ("If you are looking to connect to ..."). */
        public static final String AUDIENCE_WORDING = "audience-wording";

        public LineAttribution {
            taggedLineIds = taggedLineIds == null ? List.of() : List.copyOf(taggedLineIds);
            audienceLineIds = audienceLineIds == null ? List.of() : List.copyOf(audienceLineIds);
            if (basis == null || basis.isBlank()) basis = SOURCE_TAGS;
        }

        public static LineAttribution sourceTags(List<String> lineIds) {
            return new LineAttribution(lineIds, List.of(), SOURCE_TAGS);
        }
    }

    public record Impact(
        String id, String serviceEffect, String scope, List<String> stationIds,
        OffsetDateTime start, OffsetDateTime endExclusive, String basis,
        String evidence, String uncertainty
    ) {
        public Impact {
            stationIds = stationIds == null ? List.of() : List.copyOf(stationIds);
        }

        /** This impact with its timing, place or line marked unverified, which keeps it off the dashboard. */
        public Impact withUncertainty(String reason) {
            return new Impact(id, serviceEffect, scope, stationIds, start, endExclusive, basis, evidence, reason);
        }
    }

    public record SourceReference(String sourceSystem, String sourceId) {
        public String key() {
            return sourceSystem + ":" + sourceId;
        }
    }
}
