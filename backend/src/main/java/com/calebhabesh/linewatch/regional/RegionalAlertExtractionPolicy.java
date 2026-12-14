package com.calebhabesh.linewatch.regional;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * Compares a model reading with the deterministic classification and, in primary mode, lets a
 * confident reading classify the notice. The reading supplies the effect, scope, stations,
 * replacement and skipped stops; dates, timing, delay minutes and rider text stay deterministic
 * because the model does not produce them. The deterministic classification stands when there is
 * no high-confidence reading, when Metrolinx's structure already decides the event (structured
 * trip cancellations, explicit resolution notices, timetable announcements, station facility notices),
 * when the reading cannot say what happened, when it would turn a closure into a service adjustment or a
 * one-train notice into a whole-line one or a closure, when it would close other sections than a running
 * section the classifier read cleanly from the notice's own words, or when it claims a closure or a delay
 * the notice's words do not state ({@link RegionalRailImpact}). Each high-confidence reading a rule overrules is reported ({@link Overruled}) so
 * the disagreement can be reviewed. A reading never changes which lines the event is on;
 * {@link RegionalLineAttribution} decides that.
 */
final class RegionalAlertExtractionPolicy {
    /** Deterministic effects that come from Metrolinx structure or an explicit title status. */
    private static final Set<String> STRUCTURAL_EFFECTS = Set.of("trip-cancellation", "service-resumed", "service-recovering");
    /** Reading effects the model may decide on its own. */
    private static final Set<String> READING_EFFECTS = Set.of("no-service", "delay", "service-adjustment");
    static final String EXCLUDED_ROLE = "replacement-excluded";
    /** fieldSources key naming the model and prompt whose reading changed the classification. */
    static final String MODEL_READING_FIELD = "modelReading";

    private RegionalAlertExtractionPolicy() {}

    /** The deterministic answer to the questions a reading answers, for storage and comparison. */
    record Reading(
        String effect, String scope, List<String> span, List<String> listed,
        String replacement, List<String> skipped
    ) {
        static Reading of(RegionalAlertClassification classification) {
            List<String> skipped = classification.stationRoles() == null ? List.of()
                : classification.stationRoles().entrySet().stream()
                    .filter(entry -> EXCLUDED_ROLE.equals(entry.getValue()))
                    .map(Map.Entry::getKey).sorted().toList();
            return new Reading(classification.serviceEffect(), classification.scope(),
                "segment-span".equals(classification.scope()) ? classification.spanStationIds() : List.of(),
                "listed-stations".equals(classification.scope()) ? classification.stationIds() : List.of(),
                classification.replacementService() == null ? "none" : classification.replacementService(),
                skipped);
        }

        static Reading of(RegionalAlertExtraction extraction) {
            String replacement = extraction.replacementService() == null ? "none" : extraction.replacementService();
            return new Reading(extraction.effect(), extraction.scope(), extraction.span(),
                extraction.listedStations(), replacement, extraction.skippedStations().stream().sorted().toList());
        }
    }

    /** Human-readable differences, empty when the reading agrees with the deterministic classification. */
    static List<String> differences(Reading deterministic, RegionalAlertExtraction extraction) {
        Reading model = Reading.of(extraction);
        List<String> differences = new ArrayList<>();
        if (!Objects.equals(deterministic.effect(), model.effect())) {
            differences.add("effect: " + deterministic.effect() + " vs " + model.effect());
        }
        if (!Objects.equals(deterministic.scope(), model.scope())) {
            differences.add("scope: " + deterministic.scope() + " vs " + model.scope());
        }
        if ("segment-span".equals(deterministic.scope()) && "segment-span".equals(model.scope())
            && !sameSections(deterministic.span(), model.span())) {
            differences.add("span: " + String.join("-", deterministic.span()) + " vs " + String.join("-", model.span()));
        }
        if ("listed-stations".equals(deterministic.scope()) && "listed-stations".equals(model.scope())
            && !Set.copyOf(deterministic.listed()).equals(Set.copyOf(model.listed()))) {
            differences.add("listed: " + deterministic.listed() + " vs " + model.listed());
        }
        if (!"unknown".equals(extraction.replacement()) && !Objects.equals(deterministic.replacement(), model.replacement())) {
            differences.add("replacement: " + deterministic.replacement() + " vs " + model.replacement());
        }
        if (!deterministic.skipped().equals(model.skipped())) {
            differences.add("skipped: " + deterministic.skipped() + " vs " + model.skipped());
        }
        return List.copyOf(differences);
    }

    /**
     * A high-confidence reading a rule set aside: {@code rule} names the rule, {@code kept} and
     * {@code reading} the classification's answer and the reading's.
     */
    record Overruled(String rule, String kept, String reading) {
        static final String CLOSURE_KEPT = "closure-kept";
        static final String ONE_TRAIN = "one-train";
        static final String RUNNING_SECTION = "running-section";
        static final String EFFECT_UNSTATED = "effect-unstated";
        static final String WHOLE_LINE_UNSTATED = "whole-line-unstated";
    }

    /** The classification to use, and the rule that set the reading aside, if one did. */
    record Refinement(RegionalAlertClassification classification, Overruled overruled) {
        /** Whether the reading classified the event; an unstated effect at most adds an advisory. */
        boolean applied(RegionalAlertClassification deterministic) {
            return classification != deterministic
                && (overruled == null || !Overruled.EFFECT_UNSTATED.equals(overruled.rule()));
        }
    }

    /**
     * Classifies the event from a validated reading where the rules allow, or returns the
     * deterministic classification unchanged. {@code provenance} names the model and prompt version.
     */
    static RegionalAlertClassification refine(
        RegionalAlertClassification classification,
        RegionalAlertExtraction extraction,
        String provenance
    ) {
        return decide(classification, extraction, provenance).classification();
    }

    static Refinement decide(
        RegionalAlertClassification classification,
        RegionalAlertExtraction extraction,
        String provenance
    ) {
        Refinement unchanged = new Refinement(classification, null);
        if (extraction == null || !extraction.highConfidence()) return unchanged;
        if (STRUCTURAL_EFFECTS.contains(classification.serviceEffect())) return unchanged;
        // A timetable announcement is a Service Notice by rule. A reading of "Saturday schedule ... no GO
        // train service on Richmond Hill or Milton lines" as a closure would close the line it was posted on.
        if (timetableAnnouncement(classification)) return unchanged;
        if (stationFacility(classification)) return unchanged;
        if (!READING_EFFECTS.contains(extraction.effect())) return unchanged;
        // Service adjustments are not drawn, so a reading that turns a stated closure into one would
        // hide it. Nov. 14-15: "GO trains will run between Mount Pleasant and Mount Dennis GO ... no GO
        // Transit service at Bloor GO" was read as a Bloor service adjustment and the Kitchener
        // closure vanished. Readings may still move a closure's place or call it a delay.
        if ("no-service".equals(classification.serviceEffect()) && "service-adjustment".equals(extraction.effect())) {
            return new Refinement(classification,
                new Overruled(Overruled.CLOSURE_KEPT, "no-service", "service-adjustment"));
        }
        // A notice about one train cannot affect every train on the line: "Train moving - Union Station
        // 22:34 - Kitchener GO 00:26" was read as a whole-line delay and drawn over the entire line. Nor
        // can it close the line where that train no longer goes: "Train trip modified - Union Station 22:34 -
        // Kitchener GO 00:26 ... will end at Guelph GO" was read as no service between Guelph and Kitchener.
        if (MetrolinxAlertNormalizer.namesOneTrip(classification.title(), classification.tripNumbers(),
            classification.lineIds())) {
            if ("corridor".equals(extraction.scope()) && !"corridor".equals(classification.scope())) {
                return new Refinement(classification, new Overruled(Overruled.ONE_TRAIN, classification.scope(), "corridor"));
            }
            if ("no-service".equals(extraction.effect()) && !"no-service".equals(classification.serviceEffect())) {
                return new Refinement(classification,
                    new Overruled(Overruled.ONE_TRAIN, classification.serviceEffect(), "no-service"));
            }
        }

        // A reading may place or name a disruption the classifier missed, never invent one: its closure or
        // delay must be in the notice's words. Confidence is no evidence; "Elevator out of service" at Port
        // Credit was read as no train service with buses replacing trains, at high confidence (Dec. 14).
        // Checked here and not only when a reply arrives, so stored readings are held to it too.
        if (!extraction.effect().equals(classification.serviceEffect()) && !extraction.closedFromRunningSections()
            && !RegionalRailImpact.states(extraction.effect(), classification.title(), classification.description())) {
            return new Refinement(unconfirmed(classification, extraction, provenance),
                new Overruled(Overruled.EFFECT_UNSTATED, classification.serviceEffect(), extraction.effect()));
        }

        String effect = extraction.effect();
        String scope = extraction.scope();
        List<String> span;
        List<String> scopeStations;
        Overruled overruled = null;
        // Nor may it widen one: closing a whole line takes a sentence that says the line is closed. Otherwise
        // the closure stays where the classifier placed it, or is an advisory if that is nowhere.
        if ("no-service".equals(effect) && "corridor".equals(scope) && !"corridor".equals(classification.scope())
            && !fromRunningSection(classification) && !RegionalReadingEvidence.closesWholeLine(
                classification.title(), classification.description(), classification.lineIds())) {
            overruled = new Overruled(Overruled.WHOLE_LINE_UNSTATED, classification.scope(), "corridor");
            scope = "unknown";
        }
        // Sections the classifier read cleanly from "trains will run between X and Y" are the notice's
        // own words carried to the line's ends, so a closure reading keeps them. Readings disagreed
        // with them where the notice was plain: Nov. 14-15 "between Mount Pleasant and Mount Dennis GO"
        // got three high-confidence readings (a Bloor closure, a service adjustment, and sections ending
        // at the bus stops Georgetown and Kitchener). A running clause the classifier cannot read
        // cleanly ("Old Elm/Mount Joy" before the fix) leaves it no section, so the reading decides.
        if ("no-service".equals(effect) && fromRunningSection(classification)) {
            scope = classification.scope();
            span = classification.spanStationIds();
            scopeStations = span;
            String reading = place(extraction);
            if (reading != null && !("segment-span".equals(extraction.scope()) && sameSections(extraction.span(), span))) {
                overruled = new Overruled(Overruled.RUNNING_SECTION, String.join("-", span), reading);
            }
        } else switch (scope) {
            case "segment-span" -> {
                span = extraction.span();
                if (spansFullLine(classification.lineIds(), span)) {
                    scope = "corridor";
                    scopeStations = classification.stationIds();
                } else {
                    scopeStations = span;
                }
            }
            case "corridor" -> {
                span = lineEnds(classification.lineIds());
                scopeStations = classification.stationIds();
            }
            case "listed-stations" -> {
                span = List.of();
                scopeStations = extraction.listedStations();
            }
            default -> {
                // A reading that cannot say where keeps the classifier's place, if it found one.
                scope = classification.scope();
                span = "segment-span".equals(scope) ? classification.spanStationIds() : List.of();
                scopeStations = "segment-span".equals(scope) ? span : classification.stationIds();
            }
        }

        // "MiWay #23 provides accessible service" is a bus riders may take, not one replacing trains.
        boolean replacementStated = extraction.replacementService() == null
            || RegionalRailImpact.statesReplacementBuses(classification.title(), classification.description());
        String replacement = "unknown".equals(extraction.replacement()) || !replacementStated
            ? classification.replacementService() : extraction.replacementService();
        Map<String, String> roles = new LinkedHashMap<>();
        if (classification.stationRoles() != null) {
            classification.stationRoles().forEach((stationId, role) -> {
                if (!EXCLUDED_ROLE.equals(role)) roles.put(stationId, role);
            });
        }
        if (replacement != null) extraction.skippedStations().forEach(stationId -> roles.put(stationId, EXCLUDED_ROLE));

        boolean changed = !effect.equals(classification.serviceEffect()) || !scope.equals(classification.scope())
            || !span.equals(classification.spanStationIds())
            || !Objects.equals(replacement, classification.replacementService())
            || !roles.equals(classification.stationRoles());
        if (!changed) return new Refinement(classification, overruled);

        List<RegionalAlertClassification.Impact> impacts = new ArrayList<>();
        boolean primaryImpact = false;
        for (RegionalAlertClassification.Impact impact : classification.impacts()) {
            boolean primary = !impact.id().startsWith("timetable-") && !impact.id().startsWith("unresolved-")
                && Objects.equals(impact.scope(), classification.scope());
            if (!primary) {
                impacts.add(impact);
                continue;
            }
            primaryImpact = true;
            impacts.add(new RegionalAlertClassification.Impact(impact.id(), effect, scope, scopeStations,
                impact.start(), impact.endExclusive(), impact.basis(), impact.evidence(), impact.uncertainty()));
        }
        if (!primaryImpact && ("no-service".equals(effect) || "delay".equals(effect))) {
            // Mirrors the deterministic rules: a disruption without a stated window is an advisory.
            impacts.add(new RegionalAlertClassification.Impact("timing-unknown", effect, scope, scopeStations,
                null, null, "unknown", "notice wording", "Timing not verified"));
        }

        Map<String, List<String>> fieldSources = new LinkedHashMap<>(classification.fieldSources() == null
            ? Map.of() : classification.fieldSources());
        fieldSources.put(MODEL_READING_FIELD, List.of(provenance));

        return new Refinement(new RegionalAlertClassification(classification.canonicalEventId(), classification.sources(),
            classification.lineIds(), classification.tripNumbers(), classification.timing(), effect,
            classification.operatingChange(), scope, classification.cause(), replacement,
            classification.maximumDelayMinutes(), classification.title(), classification.description(),
            classification.activePeriodStart(), classification.activePeriodEnd(), classification.activePeriodBasis(),
            classification.sourceActivePeriodStart(), classification.sourceActivePeriodEnd(),
            classification.publishedAt(), classification.stationIds(), List.copyOf(span), Map.copyOf(roles),
            Map.copyOf(fieldSources), classification.primaryRawPayload(), impacts, classification.lineAttribution()),
            overruled);
    }

    /**
     * The classifier's answer, plus an advisory when it shows riders nothing. The wording check can miss
     * a new way of saying trains stopped, so a confident reading of one is neither drawn as a closure nor
     * dropped: the notice shows as a possible impact, without an overlay, commute impact, or push.
     */
    private static RegionalAlertClassification unconfirmed(
        RegionalAlertClassification classification, RegionalAlertExtraction extraction, String provenance
    ) {
        if (Set.of("no-service", "delay").contains(classification.serviceEffect())) return classification;
        List<RegionalAlertClassification.Impact> impacts = new ArrayList<>(classification.impacts());
        impacts.add(new RegionalAlertClassification.Impact("unconfirmed-effect", extraction.effect(), "unknown",
            List.of(), classification.activePeriodStart(), classification.activePeriodEnd(),
            classification.activePeriodBasis(), "model reading", "Effect on train service not confirmed"));
        Map<String, List<String>> fieldSources = new LinkedHashMap<>(classification.fieldSources() == null
            ? Map.of() : classification.fieldSources());
        fieldSources.put(MODEL_READING_FIELD, List.of(provenance));
        return new RegionalAlertClassification(classification.canonicalEventId(), classification.sources(),
            classification.lineIds(), classification.tripNumbers(), classification.timing(), classification.serviceEffect(),
            classification.operatingChange(), classification.scope(), classification.cause(), classification.replacementService(),
            classification.maximumDelayMinutes(), classification.title(), classification.description(),
            classification.activePeriodStart(), classification.activePeriodEnd(), classification.activePeriodBasis(),
            classification.sourceActivePeriodStart(), classification.sourceActivePeriodEnd(),
            classification.publishedAt(), classification.stationIds(), classification.spanStationIds(),
            classification.stationRoles(), Map.copyOf(fieldSources), classification.primaryRawPayload(), impacts,
            classification.lineAttribution());
    }

    /** Where a reading places the event, as text for review, or null when it cannot say. */
    private static String place(RegionalAlertExtraction extraction) {
        return switch (extraction.scope()) {
            case "segment-span" -> String.join("-", extraction.span());
            case "listed-stations" -> "listed " + String.join(", ", extraction.listedStations());
            case "corridor" -> "whole line";
            default -> null;
        };
    }

    private static boolean timetableAnnouncement(RegionalAlertClassification classification) {
        return classification.fieldSources() != null
            && classification.fieldSources().containsKey(MetrolinxAlertNormalizer.TIMETABLE_FIELD);
    }

    private static boolean stationFacility(RegionalAlertClassification classification) {
        return classification.fieldSources() != null
            && classification.fieldSources().containsKey(MetrolinxAlertNormalizer.STATION_FACILITY_FIELD);
    }

    private static boolean fromRunningSection(RegionalAlertClassification classification) {
        return "segment-span".equals(classification.scope()) && classification.fieldSources() != null
            && classification.fieldSources().containsKey(MetrolinxAlertNormalizer.RUNNING_SECTION_FIELD);
    }

    /** Equal closed sections, ignoring the order of sections and of each section's ends. */
    static boolean sameSections(List<String> left, List<String> right) {
        return sectionSet(left).equals(sectionSet(right));
    }

    private static Set<Set<String>> sectionSet(List<String> span) {
        List<List<String>> pairs = RegionalSpans.pairs(span);
        if (pairs.isEmpty()) return Set.of(Set.copyOf(span));
        Set<Set<String>> sections = new LinkedHashSet<>();
        pairs.forEach(pair -> sections.add(Set.copyOf(pair)));
        return sections;
    }

    private static boolean spansFullLine(List<String> lineIds, List<String> span) {
        if (span.size() != 2) return false;
        Set<String> endpoints = new LinkedHashSet<>(span);
        return lineIds.stream().map(RegionalNetworkCatalog::route).flatMap(java.util.Optional::stream)
            .anyMatch(route -> endpoints.equals(Set.of(route.stationIds().getFirst(), route.stationIds().getLast())));
    }

    private static List<String> lineEnds(List<String> lineIds) {
        if (lineIds.size() != 1) return List.of();
        return RegionalNetworkCatalog.route(lineIds.getFirst())
            .map(route -> List.of(route.stationIds().getFirst(), route.stationIds().getLast()))
            .orElse(List.of());
    }
}
