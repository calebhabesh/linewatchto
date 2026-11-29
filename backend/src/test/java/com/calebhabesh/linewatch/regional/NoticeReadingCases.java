package com.calebhabesh.linewatch.regional;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import tools.jackson.databind.JsonNode;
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
 * stands then; {@code skipped} stations are graded separately.
 */
final class NoticeReadingCases {
    static final String RESOURCE = "/regional/notice-reading-cases.json";

    private NoticeReadingCases() {}

    record Case(
        String id, List<String> lines, String title, String description, List<String> tagged,
        List<Accept> accept, List<String> skipped, String note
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
            node.has("note") ? node.path("note").asText() : null);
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
