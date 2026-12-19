package com.calebhabesh.linewatch.regional;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Hand-graded GO/UP notice texts ({@code regional/notice-reading-cases.json}) and the grader that
 * checks a validated model reading against them.
 *
 * <p>Each case is one distinct notice text the classifier sends for reading, taken from production
 * history (Sept.-Nov. 2026) with near-duplicates dropped, and lists the readings that are correct
 * for it. A reading is correct when one accepted alternative matches its effect, its place, and its
 * replacement. Places are closed or affected sections ({@code {"sections": [[a, b], ...]}}, order
 * free, merged along the route), listed stations ({@code {"listed": [...]}}), {@code "corridor"}
 * (also a section covering the whole line), {@code "none"} (the reading cannot say where),
 * {@code "not-corridor"} (a notice about named trains, which never covers the whole line), or
 * {@code "any"}. A replacement of {@code "unknown"} is never wrong, because the classifier's value
 * stands then; {@code skipped} stations are graded separately. A notice that may close service also says
 * whether it is planned work or an incident ({@code "work": "planned"} or {@code "incident"}), which
 * decides the kind it is stored as ({@code RegionalStoredKindTest}).
 *
 * <p>{@code cause} lists every label that names the cause the notice states; null among them means naming
 * none is correct too. It grades the wording rule ({@link RegionalStatedCause}); the model is not asked for one.
 */
final class NoticeReadingCases {
    static final String RESOURCE = "/regional/notice-reading-cases.json";

    static final OffsetDateTime NOW = OffsetDateTime.parse("2026-12-03T18:00:00Z");
    private static final ObjectMapper MAPPER = JsonMapper.builder().findAndAddModules().build();

    /** The ways Metrolinx files a notice about trains: category, subcategory and GTFS-RT effect (Sept.-Dec. 2026). */
    record Filing(String category, String subcategory, String effect) {}
    static final List<Filing> FILINGS = List.of(
        new Filing("Service Disruption", "Train Delay", "SIGNIFICANT_DELAYS"),
        new Filing("Service Disruption", "Modified Trip", "MODIFIED_SERVICE"),
        new Filing("Service Disruption", "Information", "OTHER_EFFECT"),
        new Filing("Service Disruption", "Train Holding", "SIGNIFICANT_DELAYS"),
        new Filing("Disruptions", "Top Red Banner", "MODIFIED_SERVICE"),
        new Filing("General Information", "GO Train General Service Alert", "OTHER_EFFECT"));

    /** A category that claims no effect, so only the words and the reading decide. */
    static final Filing INFORMATION = FILINGS.get(2);

    private NoticeReadingCases() {}

    record Case(
        String id, List<String> lines, String title, String description, List<String> tagged,
        List<Accept> accept, List<String> skipped, String note, String work, List<String> cause
    ) {
        RegionalAlertExtractionInput input() {
            return new RegionalAlertExtractionInput(id, lines, title, description, tagged);
        }
    }

    /** One correct reading: any listed effect, any listed place, and (when given) any listed replacement. */
    record Accept(List<String> effects, List<Place> places, List<String> replacements) {}

    /** {@code kind} is sections, listed, corridor, none, not-corridor or any. */
    record Place(String kind, List<List<String>> sections, List<String> stations) {
        @Override
        public String toString() {
            return switch (kind) {
                case "sections" -> "sections " + sections;
                case "listed" -> "listed " + stations;
                default -> kind;
            };
        }
    }

    /** {@code correct} is the headline result; {@code skippedAgrees} is null when the case states no skipped stops. */
    record Grade(boolean correct, String reason, Boolean skippedAgrees) {}

    static List<Case> load() {
        try (InputStream stream = NoticeReadingCases.class.getResourceAsStream(RESOURCE)) {
            if (stream == null) throw new IllegalStateException("Missing " + RESOURCE);
            List<Case> cases = new ArrayList<>();
            for (JsonNode node : JsonMapper.builder().build().readTree(stream)) cases.add(parse(node));
            return List.copyOf(cases);
        } catch (IOException exception) {
            throw new UncheckedIOException(exception);
        }
    }

    private static Case parse(JsonNode node) {
        List<Accept> accept = new ArrayList<>();
        for (JsonNode alternative : node.path("accept")) {
            List<Place> places = new ArrayList<>();
            for (JsonNode place : alternative.path("place")) places.add(place(place));
            accept.add(new Accept(strings(alternative.path("effect")), List.copyOf(places),
                alternative.has("replacement") ? strings(alternative.path("replacement")) : null));
        }
        return new Case(node.path("id").asText(), strings(node.path("lines")), node.path("title").asText(),
            node.path("description").asText(), strings(node.path("tagged")), List.copyOf(accept),
            node.has("skipped") ? strings(node.path("skipped")) : null,
            node.has("note") ? node.path("note").asText() : null,
            node.has("work") ? node.path("work").asText() : null, causes(node.path("cause")));
    }

    private static List<String> causes(JsonNode array) {
        List<String> causes = new ArrayList<>();
        array.forEach(value -> causes.add(value.isNull() ? null : value.asText()));
        return java.util.Collections.unmodifiableList(causes);
    }

    /** Whether a cause ({@code null} for none) is right: "correct", "missed" (one is stated), or "wrong". */
    static String gradeCause(Case notice, String cause) {
        if (cause == null) return notice.cause().contains(null) ? "correct" : "missed";
        return notice.cause().stream().anyMatch(label -> label != null && sameCause(label, cause)) ? "correct" : "wrong";
    }

    private static boolean sameCause(String left, String right) {
        return plainCause(left).equals(plainCause(right));
    }

    private static String plainCause(String label) {
        return label.toLowerCase(java.util.Locale.CANADA).replace('-', ' ').replaceAll("\\b(?:an?|the) ", "").replaceFirst("s$", "");
    }

    private static Place place(JsonNode node) {
        if (node.isString()) return new Place(node.asText(), List.of(), List.of());
        if (node.has("sections")) {
            List<List<String>> sections = new ArrayList<>();
            node.path("sections").forEach(pair -> sections.add(strings(pair)));
            return new Place("sections", List.copyOf(sections), List.of());
        }
        if (node.has("listed")) return new Place("listed", List.of(), strings(node.path("listed")));
        throw new IllegalArgumentException("Unknown place " + node);
    }

    private static List<String> strings(JsonNode array) {
        List<String> values = new ArrayList<>();
        array.forEach(value -> values.add(value.asText()));
        return List.copyOf(values);
    }

    static Grade grade(Case notice, RegionalAlertExtraction reading) {
        Boolean skipped = notice.skipped() == null ? null
            : Set.copyOf(notice.skipped()).equals(Set.copyOf(reading.skippedStations()));
        String closest = null;
        for (Accept accept : notice.accept()) {
            if (!accept.effects().contains(reading.effect())) {
                if (closest == null) closest = "effect " + reading.effect() + ", expected " + accept.effects();
                continue;
            }
            if (accept.places().stream().noneMatch(place -> matches(notice.lines(), place, reading))) {
                closest = "place " + place(reading) + ", expected " + accept.places();
                continue;
            }
            if (accept.replacements() != null && !"unknown".equals(reading.replacement())
                && !accept.replacements().contains(reading.replacement())) {
                closest = "replacement " + reading.replacement() + ", expected " + accept.replacements();
                continue;
            }
            return new Grade(true, null, skipped);
        }
        return new Grade(false, closest, skipped);
    }

    /** The notice as Metrolinx would publish it under one category: the REST record, then its GTFS-RT alert. */
    static RegionalAlertClassification classify(Case notice, Filing filing) {
        MetrolinxFeed feed = feed(notice, filing);
        List<RegionalAlertClassification> events = new MetrolinxAlertNormalizer(MAPPER,
            Clock.fixed(Instant.from(NOW), ZoneOffset.UTC)).classify(feed);
        if (events.size() != 1) throw new IllegalStateException(notice.id() + " is " + events.size() + " events");
        return events.getFirst();
    }

    /** The notice's two records, posted at noon on {@link #NOW}'s day and in effect from an hour before {@link #NOW}. */
    static MetrolinxFeed feed(Case notice, Filing filing) {
        boolean up = notice.lines().contains("regional-up");
        List<String> codes = notice.lines().stream().map(line -> line.substring("regional-".length()).toUpperCase())
            .map(code -> "KI".equals(code) ? "GT" : code).toList();
        Map<String, Object> rest = new LinkedHashMap<>();
        rest.put("Code", "M0000900001");
        rest.put("Lines", codes.stream().map(code -> Map.of("Code", code)).toList());
        rest.put("Stops", List.of());
        rest.put("Trips", List.of());
        rest.put("Category", filing.category());
        rest.put("SubCategory", filing.subcategory());
        rest.put("SubjectEnglish", notice.title());
        rest.put("BodyEnglish", notice.description());
        rest.put("PostedDateTime", "2026-12-03 12:00:00");
        Map<String, Object> gtfs = Map.of("id", "900001", "is_deleted", false, "alert", Map.of(
            "effect", filing.effect(), "cause", "UNKNOWN_CAUSE",
            "active_period", List.of(Map.of("start", NOW.minusHours(1).toEpochSecond(), "end", NOW.plusHours(8).toEpochSecond())),
            "informed_entity", codes.stream().map(code -> Map.of("route_id", code, "stop_id", "")).toList(),
            "header_text", translation(notice.title()), "description_text", translation(notice.description())));
        return new MetrolinxFeed(NOW, List.of(
            new MetrolinxFetchedRecord(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000900001", MAPPER.writeValueAsString(rest)),
            new MetrolinxFetchedRecord(up ? MetrolinxSourceSystem.UP_GTFS_ALERTS : MetrolinxSourceSystem.GO_GTFS_ALERTS,
                "900001", MAPPER.writeValueAsString(gtfs))), Map.of());
    }

    private static Map<String, Object> translation(String text) {
        return Map.of("translation", List.of(Map.of("text", text, "language", "en")));
    }

    /** Where a reading places the notice, as text for reports. */
    static String place(RegionalAlertExtraction reading) {
        return switch (reading.scope()) {
            case "segment-span" -> "sections " + RegionalSpans.pairs(reading.spans());
            case "listed-stations" -> "listed " + reading.listedStations();
            default -> reading.scope();
        };
    }

    private static boolean matches(List<String> lines, Place place, RegionalAlertExtraction reading) {
        boolean corridor = "corridor".equals(reading.scope())
            || "segment-span".equals(reading.scope()) && coversLine(lines, reading.spans());
        return switch (place.kind()) {
            case "any" -> true;
            case "none" -> "unknown".equals(reading.scope());
            case "corridor" -> corridor;
            case "not-corridor" -> !corridor;
            case "listed" -> "listed-stations".equals(reading.scope())
                && Set.copyOf(reading.listedStations()).equals(Set.copyOf(place.stations()));
            case "sections" -> "segment-span".equals(reading.scope())
                && RegionalAlertExtractionPolicy.sameSections(RegionalSpans.normalize(lines, place.sections()),
                    RegionalSpans.normalize(lines, RegionalSpans.pairs(reading.spans())));
            default -> throw new IllegalArgumentException("Unknown place " + place.kind());
        };
    }

    /** Whether closed sections run from one end of a line to the other, which the policy treats as the whole line. */
    static boolean coversLine(List<String> lines, List<String> span) {
        List<String> merged = RegionalSpans.normalize(lines, RegionalSpans.pairs(span));
        if (merged.size() != 2) return false;
        Set<String> ends = Set.copyOf(merged);
        return lines.stream().map(RegionalNetworkCatalog::route).flatMap(Optional::stream).anyMatch(route ->
            ends.equals(Set.of(route.stationIds().getFirst(), route.stationIds().getLast())));
    }
}
