package com.calebhabesh.linewatch.regional;

import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Elevator and escalator outages at GO and UP stations. Metrolinx files most as {@code Amenity}
 * records, but nightly and long closures as general station information and UP Express ones as
 * station messages, so a record in another category is an outage when its title says one is out.
 */
@Component
public class RegionalAccessibilityOutageNormalizer {
    private static final ZoneId TORONTO_ZONE = ZoneId.of("America/Toronto");
    private static final DateTimeFormatter METROLINX_DATE_TIME =
        DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss", Locale.CANADA);
    private static final List<String> RESTORATION_PHRASES = List.of(
        "back in service", "returned to service", "now in service", "service restored"
    );
    private static final Pattern TITLE_OUTAGE = Pattern.compile(
        "(?i)\\b(?:elevator|escalator)s?\\b.*\\b(?:out of (?:service|order)|clos(?:ed|ures?)|outages?|unavailable|maintenance)\\b");

    private final ObjectMapper objectMapper;

    public RegionalAccessibilityOutageNormalizer() {
        this(JsonMapper.builder().findAndAddModules().build());
    }

    @Autowired
    public RegionalAccessibilityOutageNormalizer(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public List<RegionalAccessibilityOutage> normalize(
        List<RegionalAccessibilityOutageReadRepository.SourceRecord> records, OffsetDateTime now
    ) {
        List<RegionalAccessibilityOutage> outages = new ArrayList<>();
        for (var record : records) {
            normalize(record.sourceId(), parse(record.rawPayload()), record.lastSeenAt(), now).ifPresent(outages::add);
        }
        return List.copyOf(outages);
    }

    /** The outage one record reports, if any. Service Notices leaves out a record this makes an outage of. */
    java.util.Optional<RegionalAccessibilityOutage> normalize(
        String sourceId, JsonNode message, OffsetDateTime lastSeenAt, OffsetDateTime now
    ) {
        boolean outageCategory = "amenity".equalsIgnoreCase(text(message, "Category"))
            && "elevator-escalator disruption".equalsIgnoreCase(text(message, "SubCategory"));
        String title = text(message, "SubjectEnglish");
        String description = text(message, "BodyEnglish");
        OffsetDateTime postedAt = parseTimestamp(text(message, "PostedDateTime"), lastSeenAt);
        if (!outageCategory) {
            if (!TITLE_OUTAGE.matcher(title).find()) return java.util.Optional.empty();
            // "Nov. 23-24: Elevator ... closed", posted on the 20th, is a notice until the 23rd.
            OffsetDateTime statedStart = RegionalNoticeStart.statedAfter(title, description, postedAt);
            if (statedStart != null && statedStart.isAfter(now)) return java.util.Optional.empty();
        }
        String titleSearchable = title.toLowerCase(Locale.CANADA);
        String searchable = (title + " " + description).toLowerCase(Locale.CANADA);
        String assetType = titleSearchable.contains("escalator") ? "escalator"
            : titleSearchable.contains("elevator") ? "elevator"
            : searchable.contains("escalator") ? "escalator"
            : searchable.contains("elevator") ? "elevator"
            : null;
        if (assetType == null) {
            return java.util.Optional.empty();
        }

        List<String> stationIds = values(message.path("Stops"), "Code").stream()
            .map(RegionalNetworkCatalog::stationIdForStopCode)
            .flatMap(java.util.Optional::stream)
            .distinct()
            .toList();
        List<String> lineIds = values(message.path("Lines"), "Code").stream()
            .map(RegionalNetworkCatalog::lineIdForSourceCode)
            .flatMap(java.util.Optional::stream)
            .distinct()
            .filter(lineId -> stationIds.stream().anyMatch(stationId ->
                RegionalNetworkCatalog.route(lineId)
                    .map(route -> route.stationIds().contains(stationId))
                    .orElse(false)))
            .toList();
        if (stationIds.isEmpty() || lineIds.isEmpty()) {
            return java.util.Optional.empty();
        }

        // Such a title is trusted over a body that says when the elevator will be back in service.
        boolean restoration = RESTORATION_PHRASES.stream()
            .anyMatch(outageCategory ? searchable::contains : titleSearchable::contains);
        return java.util.Optional.of(new RegionalAccessibilityOutage(
            "regional-accessibility-" + safeId(sourceId),
            sourceId,
            assetType,
            EnglishClockTextFormatter.toTwelveHourClock(
                title.isBlank() ? humanizeAsset(assetType) + " service update" : title
            ),
            EnglishClockTextFormatter.toTwelveHourClock(description),
            outageCategory ? text(message, "SubCategory") : "",
            postedAt,
            List.copyOf(new LinkedHashSet<>(stationIds)),
            List.copyOf(new LinkedHashSet<>(lineIds)),
            restoration
        ));
    }

    private JsonNode parse(String rawPayload) {
        try {
            return objectMapper.readTree(rawPayload);
        } catch (Exception exception) {
            throw new IllegalArgumentException("Unable to parse Metrolinx accessibility record", exception);
        }
    }

    private List<String> values(JsonNode array, String field) {
        if (array == null || !array.isArray()) return List.of();
        List<String> values = new ArrayList<>();
        array.forEach(node -> {
            String value = text(node, field);
            if (!value.isBlank()) values.add(value);
        });
        return List.copyOf(values);
    }

    private OffsetDateTime parseTimestamp(String value, OffsetDateTime fallback) {
        try {
            return LocalDateTime.parse(value, METROLINX_DATE_TIME).atZone(TORONTO_ZONE).toOffsetDateTime();
        } catch (DateTimeParseException ignored) {
            return fallback;
        }
    }

    private String text(JsonNode node, String field) {
        JsonNode value = node == null ? null : node.get(field);
        return value == null || value.isNull() ? "" : value.asText("").trim();
    }

    private String safeId(String value) {
        return value.toLowerCase(Locale.CANADA).replaceAll("[^a-z0-9_-]+", "-");
    }

    private String humanizeAsset(String assetType) {
        return assetType.substring(0, 1).toUpperCase(Locale.CANADA) + assetType.substring(1);
    }
}
