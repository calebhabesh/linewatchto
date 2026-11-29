package com.calebhabesh.linewatch.regional;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import tools.jackson.databind.JsonNode;

/**
 * A model's reading of one Metrolinx notice, after validation against the network catalog.
 * Every station is a catalog ID on the notice's lines; free text never reaches riders.
 *
 * <p>When a closure notice says only where trains still run, the model reports those running
 * sections and the closed sections are worked out here, as the rest of the line: models read
 * "GO trains will run between Guelph Central GO and Union Station" reliably but did not reliably
 * close everything beyond it (Kitchener to Stratford, leaving Guelph Central to Kitchener open).
 */
record RegionalAlertExtraction(
    String effect,
    String scope,
    /** Closed sections for a segment span, as consecutive station pairs (see {@link RegionalSpans}). */
    List<String> spans,
    List<String> listedStations,
    String replacement,
    List<String> skippedStations,
    String statedWindow,
    String confidence,
    /** Where the notice says trains still run, as consecutive station pairs; empty when it does not say. */
    List<String> runningSections
) {
    static final Set<String> EFFECTS = Set.of("no-service", "delay", "service-adjustment", "trip-cancellation",
        "service-resumed", "service-recovering", "unknown");
    static final Set<String> SCOPES = Set.of("corridor", "segment-span", "listed-stations", "unknown");
    static final Set<String> REPLACEMENTS = Set.of("go-bus", "bus", "none", "unknown");
    static final Set<String> CONFIDENCES = Set.of("high", "medium", "low");

    RegionalAlertExtraction {
        spans = spans == null ? List.of() : List.copyOf(spans);
        listedStations = listedStations == null ? List.of() : List.copyOf(listedStations);
        skippedStations = skippedStations == null ? List.of() : List.copyOf(skippedStations);
        runningSections = runningSections == null ? List.of() : List.copyOf(runningSections);
    }

    RegionalAlertExtraction(String effect, String scope, List<String> spans, List<String> listedStations,
        String replacement, List<String> skippedStations, String statedWindow, String confidence) {
        this(effect, scope, spans, listedStations, replacement, skippedStations, statedWindow, confidence, List.of());
    }

    /** Whether the closed sections were worked out from where the notice says trains still run. */
    boolean closedFromRunningSections() {
        return "no-service".equals(effect) && "segment-span".equals(scope) && !runningSections.isEmpty();
    }

    boolean highConfidence() {
        return "high".equals(confidence);
    }

    /** Span pairs for a segment span, or an empty list. */
    List<String> span() {
        return "segment-span".equals(scope) ? spans : List.of();
    }

    /** The classification's replacement-service value for this reading. */
    String replacementService() {
        return "go-bus".equals(replacement) || "bus".equals(replacement) ? replacement : null;
    }

    record Validation(RegionalAlertExtraction extraction, String rejection) {
        boolean valid() { return extraction != null; }
    }

    /** Checks a structured model reply against the notice's lines. Rejections carry a short safe code. */
    static Validation validate(JsonNode reply, RegionalAlertExtractionInput input) {
        if (reply == null || !reply.isObject()) return reject("not-an-object");
        List<String> candidates = input.candidateStationIds();
        String effect = enumValue(reply, "effect", EFFECTS);
        String scope = enumValue(reply, "scope", SCOPES);
        String replacement = enumValue(reply, "replacement", REPLACEMENTS);
        String confidence = enumValue(reply, "confidence", CONFIDENCES);
        if (effect == null) return reject("effect");
        if (scope == null) return reject("scope");
        if (replacement == null) replacement = "unknown";
        if (confidence == null) return reject("confidence");
        List<List<String>> sections = sections(reply.path("spans"), reply);
        List<List<String>> running = sections(reply.path("runningSections"), null);
        if (running == null) return reject("running-missing-end");
        if (sections == null) {
            if ("segment-span".equals(scope) && running.isEmpty()) return reject("span-missing");
            sections = List.of();
        }
        List<String> listed = stations(reply, "listedStations");
        List<String> skipped = stations(reply, "skippedStations");
        List<String> mentioned = new ArrayList<>(RegionalSpans.flatten(sections));
        mentioned.addAll(RegionalSpans.flatten(running));
        mentioned.addAll(listed);
        mentioned.addAll(skipped);
        for (String stationId : mentioned) {
            if (!candidates.contains(stationId)) return reject("unknown-station");
        }
        for (List<String> section : running) {
            if (section.getFirst().equals(section.getLast())) return reject("running-single-station");
            if (RegionalSpans.route(input.lineIds(), section).isEmpty()) return reject("running-off-line");
        }
        // A closure that says where trains still run closes the rest of its one line.
        RegionalNetworkCatalog.Route line = input.lineIds().size() == 1
            ? RegionalNetworkCatalog.route(input.lineIds().getFirst()).orElse(null) : null;
        List<String> outside = "no-service".equals(effect) && !running.isEmpty() && line != null
            ? RegionalSpans.outside(line, running) : List.of();
        if (!outside.isEmpty()) {
            scope = "segment-span";
            sections = RegionalSpans.pairs(outside);
        } else if ("segment-span".equals(scope) && sections.isEmpty() && !running.isEmpty()) {
            // Running sections that close nothing say where trains run, not where they do not.
            scope = "unknown";
        }
        List<String> span = List.of();
        switch (scope) {
            case "segment-span" -> {
                if (sections.isEmpty()) return reject("span-missing");
                for (List<String> section : sections) {
                    if (section.getFirst().equals(section.getLast())) return reject("span-single-station");
                    if (RegionalSpans.route(input.lineIds(), section).isEmpty()) return reject("span-off-line");
                }
                span = RegionalSpans.normalize(input.lineIds(), sections);
                listed = List.of();
            }
            case "listed-stations" -> {
                if (listed.isEmpty()) return reject("listed-missing");
            }
            default -> listed = List.of();
        }
        List<String> endpoints = span;
        skipped = skipped.stream().filter(stationId -> !endpoints.contains(stationId)).toList();
        String window = reply.path("statedWindow").isString() ? reply.path("statedWindow").asString().strip() : null;
        if (window != null && (window.isEmpty() || window.length() > 200)) window = null;
        List<String> runningPairs = line == null ? RegionalSpans.flatten(running)
            : RegionalSpans.flatten(running.stream().map(section -> inRouteOrder(line, section)).toList());
        return new Validation(new RegionalAlertExtraction(effect, scope, span, listed, replacement,
            skipped, window, confidence, outside.isEmpty() ? List.of() : runningPairs), null);
    }

    private static List<String> inRouteOrder(RegionalNetworkCatalog.Route route, List<String> section) {
        return route.stationIds().indexOf(section.getFirst()) <= route.stationIds().indexOf(section.getLast())
            ? section : List.of(section.getLast(), section.getFirst());
    }

    /**
     * A list of sections as [{from, to}], or for closed sections the earlier single
     * {@code spanFrom}/{@code spanTo} pair of {@code legacy}. Null when a section is missing an end.
     */
    private static List<List<String>> sections(JsonNode spans, JsonNode legacy) {
        List<List<String>> sections = new ArrayList<>();
        if (spans.isArray()) {
            for (JsonNode section : spans) {
                String from = station(section, "from");
                String to = station(section, "to");
                if (from == null || to == null) return null;
                List<String> pair = List.of(from, to);
                if (!sections.contains(pair)) sections.add(pair);
            }
            return List.copyOf(sections);
        }
        if (legacy == null) return List.of();
        String from = station(legacy, "spanFrom");
        String to = station(legacy, "spanTo");
        if (from == null && to == null) return List.of();
        if (from == null || to == null) return null;
        return List.of(List.of(from, to));
    }

    private static Validation reject(String reason) {
        return new Validation(null, reason);
    }

    private static String enumValue(JsonNode reply, String field, Set<String> allowed) {
        JsonNode value = reply.path(field);
        if (!value.isString()) return null;
        String normalized = value.asString().strip().toLowerCase(Locale.ROOT);
        return allowed.contains(normalized) ? normalized : null;
    }

    private static String station(JsonNode reply, String field) {
        JsonNode value = reply.path(field);
        if (!value.isString() || value.asString().isBlank()) return null;
        return value.asString().strip().toLowerCase(Locale.ROOT);
    }

    private static List<String> stations(JsonNode reply, String field) {
        List<String> stations = new ArrayList<>();
        JsonNode values = reply.path(field);
        if (!values.isArray()) return List.of();
        for (JsonNode value : values) {
            if (!value.isString() || value.asString().isBlank()) continue;
            String stationId = value.asString().strip().toLowerCase(Locale.ROOT);
            if (!stations.contains(stationId)) stations.add(stationId);
        }
        return List.copyOf(stations);
    }

}
