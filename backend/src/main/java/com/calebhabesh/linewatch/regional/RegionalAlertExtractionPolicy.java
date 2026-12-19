package com.calebhabesh.linewatch.regional;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * Compares a model reading with the deterministic classification and, in primary mode, lets a confident
 * reading place the event. The notice's words decide its effect ({@link RegionalRailImpact}); a reading
 * supplies the scope, stations, replacement and skipped stops, and settles the effect only where the words
 * leave it open: it may find the closure or delay they hint at, never invent, lower, or dismiss one. Dates,
 * timing, delay minutes and rider text stay deterministic because the model does not produce them.
 *
 * <p>The classification stands when there is no high-confidence reading or Metrolinx's structure already
 * decides the event (structured trip cancellations, explicit resolution notices, timetable announcements,
 * station facility notices). It also keeps its place where the words state one: a running section read
 * cleanly, the stations trains pass, or a whole line only where a sentence closes it. A reading narrows the
 * classifier's place only where the words bound the smaller one. Each high-confidence
 * reading a rule overrules is reported ({@link Overruled}) so the disagreement can be reviewed. A reading
 * never changes which lines the event is on; {@link RegionalLineAttribution} decides that.
 */
final class RegionalAlertExtractionPolicy {
    /** Deterministic effects that come from Metrolinx structure or an explicit title status. */
    private static final Set<String> STRUCTURAL_EFFECTS = Set.of("trip-cancellation", "service-resumed", "service-recovering");
    /** Reading effects the model may decide on its own. */
    private static final Set<String> READING_EFFECTS = Set.of("no-service", "delay", "service-adjustment");
    static final String EXCLUDED_ROLE = "replacement-excluded";
    /** fieldSources key naming the model and prompt whose reading changed the classification. */
    static final String MODEL_READING_FIELD = "modelReading";
    /** Impact id of the advisory for an effect no one could confirm. */
    static final String UNCONFIRMED_EFFECT = "unconfirmed-effect";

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
        static final String DELAY_KEPT = "delay-kept";
        static final String IMPACT_POSSIBLE = "impact-possible";
        static final String NOT_SERVED = "stations-not-served";
        static final String ONE_TRAIN = "one-train";
        static final String RUNNING_SECTION = "running-section";
        static final String EFFECT_UNSTATED = "effect-unstated";
        static final String WHOLE_LINE_UNSTATED = "whole-line-unstated";
        static final String PLACE_UNBOUNDED = "place-unbounded";
    }

    /** The classification to use, and the rule that set the reading aside, if one did. */
    record Refinement(RegionalAlertClassification classification, Overruled overruled) {
        /** Whether the reading classified the event; an unstated effect at most adds an effect-unstated notice. */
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
        // Service adjustments are not drawn, so a reading that turns a closure or delay into one would hide
        // it: "GO trains will run between Mount Pleasant and Mount Dennis GO ... no GO Transit service at
        // Bloor GO" was read as a Bloor service adjustment and the Kitchener closure vanished (Nov. 14-15);
        // "Eastbound trains are bypassing Lisgar GO and Meadowvale GO" was read as one too (Nov. 24). The
        // classifier claims either only where the words plainly say so, so no reading lowers it.
        if (RegionalRailImpact.severity(extraction.effect()) < RegionalRailImpact.severity(classification.serviceEffect())) {
            return new Refinement(classification, new Overruled("no-service".equals(classification.serviceEffect())
                ? Overruled.CLOSURE_KEPT : Overruled.DELAY_KEPT, classification.serviceEffect(), extraction.effect()));
        }
        // Nor does one settle that a hinted impact is none: "All trains travelling northbound will proceed as
        // far as Maple GO" hints at a closure, and a reading may find it but not dismiss it.
        if ("service-adjustment".equals(extraction.effect()) && unconfirmed(classification)) {
            return new Refinement(classification,
                new Overruled(Overruled.IMPACT_POSSIBLE, "possible impact", extraction.effect()));
        }
        // Named trips changing, with none said to be late, is an adjustment however a reading puts it.
        RegionalRailImpact.Stated stated = RegionalRailImpact.stated(classification.title(), classification.description());
        if (stated == RegionalRailImpact.Stated.TRIPS && RegionalRailImpact.severity(extraction.effect()) > 0) {
            return new Refinement(classification,
                new Overruled(Overruled.ONE_TRAIN, classification.serviceEffect(), extraction.effect()));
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
        // the closure stays where the classifier placed it, or reads "Exact location not given" if that is nowhere.
        if ("no-service".equals(effect) && "corridor".equals(scope) && !"corridor".equals(classification.scope())
            && !fromRunningSection(classification) && !notServed(classification) && !RegionalReadingEvidence.closesWholeLine(
                classification.title(), classification.description(), classification.lineIds())) {
            overruled = new Overruled(Overruled.WHOLE_LINE_UNSTATED, classification.scope(), "corridor");
            scope = "unknown";
        }
        boolean wholeLineUnstated = overruled != null;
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
        } else if (notServed(classification)) {
            // Likewise the stations it says trains pass: "GO trains will be unable to service Langstaff GO", with
            // shuttle buses from Richmond Hill, closes Langstaff and not the line between them.
            scope = classification.scope();
            span = List.of();
            scopeStations = classification.impacts().stream().filter(impact -> "listed-stations".equals(impact.scope()))
                .map(RegionalAlertClassification.Impact::stationIds).findFirst().orElse(classification.stationIds());
            String reading = place(extraction);
            if (reading != null && !Set.copyOf(extraction.listedStations()).equals(Set.copyOf(scopeStations))) {
                overruled = new Overruled(Overruled.NOT_SERVED, String.join(", ", scopeStations), reading);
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
        // Nor may it narrow one, which lowers the effect for every rider outside the smaller place, unless the
        // words bound it: where trains still run, a closure "between X and Y", or the stations trains pass. On
        // Dec. 15 "UP Express service is not running to or from Union Station", with buses only between Malton
        // and Pearson, was read as no service at Union alone, and Bloor, Weston and Pearson riders had no trains.
        // Only where both agree on the effect: a delay's place says nothing of where a closure the reading found
        // is. Nor for one late train, whose trip's ends are not where it is late.
        boolean oneLateTrain = "delay".equals(effect) && MetrolinxAlertNormalizer.namesOneTrip(classification.title(),
            classification.tripNumbers(), classification.lineIds());
        if (!wholeLineUnstated && !oneLateTrain && effect.equals(classification.serviceEffect()) && narrows(classification, scope, span, scopeStations)
            && !boundedByWords(classification, extraction, scope, span, scopeStations)) {
            overruled = new Overruled(Overruled.PLACE_UNBOUNDED, place(classification), place(extraction));
            scope = classification.scope();
            span = classification.spanStationIds();
            scopeStations = "segment-span".equals(scope) ? span : classification.stationIds();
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
            || !roles.equals(classification.stationRoles())
            || unconfirmed(classification);
        if (!changed) return new Refinement(classification, overruled);

        List<RegionalAlertClassification.Impact> impacts = new ArrayList<>();
        boolean primaryImpact = false;
        for (RegionalAlertClassification.Impact impact : classification.impacts()) {
            // This reading is the confirmation the advisory was waiting for.
            if (UNCONFIRMED_EFFECT.equals(impact.id())) continue;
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
        OffsetDateTime effectiveStart = classification.activePeriodStart();
        String effectiveBasis = classification.activePeriodBasis();
        if (!primaryImpact && ("no-service".equals(effect) || "delay".equals(effect))) {
            boolean hasTextDates = "text-date-range".equals(classification.activePeriodBasis());
            OffsetDateTime liveStart = effectiveStart != null ? effectiveStart : classification.publishedAt();
            if (liveStart != null && MetrolinxAlertNormalizer.liveIncident(effect, hasTextDates,
                classification.publishedAt(), classification.title(), classification.description(),
                classification.cause())) {
                effectiveBasis = effectiveStart != null ? effectiveBasis : "source-published";
                effectiveStart = liveStart;
                impacts.add(new RegionalAlertClassification.Impact("window-0", effect, scope, scopeStations,
                    liveStart, classification.activePeriodEnd(), effectiveBasis, "live incident window", null));
            } else {
                // Mirrors the deterministic rules: a disruption without a stated window is not drawn.
                impacts.add(new RegionalAlertClassification.Impact("timing-unknown", effect, scope, scopeStations,
                    null, null, "unknown", "notice wording", "Timing not verified"));
            }
        }

        Map<String, List<String>> fieldSources = new LinkedHashMap<>(classification.fieldSources() == null
            ? Map.of() : classification.fieldSources());
        fieldSources.put(MODEL_READING_FIELD, List.of(provenance));

        return new Refinement(new RegionalAlertClassification(classification.canonicalEventId(), classification.sources(),
            classification.lineIds(), classification.tripNumbers(), classification.timing(), effect,
            classification.operatingChange(), scope, classification.cause(), replacement,
            classification.maximumDelayMinutes(), classification.title(), classification.description(),
            effectiveStart, classification.activePeriodEnd(), effectiveBasis,
            classification.sourceActivePeriodStart(), classification.sourceActivePeriodEnd(),
            classification.publishedAt(), classification.stationIds(), List.copyOf(span), Map.copyOf(roles),
            Map.copyOf(fieldSources), classification.primaryRawPayload(), impacts, classification.lineAttribution(),
            classification.statedCause()), overruled);
    }

    /**
     * The classifier's answer, plus an unconfirmed-effect impact when it shows riders nothing. The wording
     * check can miss a new way of saying trains stopped, so a confident reading of one is neither drawn as a
     * closure nor dropped: the notice leads Service Notices, without status, overlay, commute impact, or push.
     */
    private static RegionalAlertClassification unconfirmed(
        RegionalAlertClassification classification, RegionalAlertExtraction extraction, String provenance
    ) {
        if (Set.of("no-service", "delay").contains(classification.serviceEffect())) return classification;
        List<RegionalAlertClassification.Impact> impacts = withUnconfirmedEffect(classification.impacts(),
            extraction.effect(), classification.activePeriodStart(), classification.activePeriodEnd(),
            classification.activePeriodBasis(), "model reading");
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
            classification.lineAttribution(), classification.statedCause());
    }

    /** Whether the event shows only that an effect on trains is possible. */
    static boolean unconfirmed(RegionalAlertClassification classification) {
        return classification.impacts().stream().anyMatch(impact -> UNCONFIRMED_EFFECT.equals(impact.id()));
    }

    private static boolean notServed(RegionalAlertClassification classification) {
        return classification.fieldSources() != null
            && classification.fieldSources().containsKey(MetrolinxAlertNormalizer.NOT_SERVED_FIELD);
    }

    /** The impacts and one advisory, placed nowhere, saying the effect on trains is not confirmed. */
    static List<RegionalAlertClassification.Impact> withUnconfirmedEffect(
        List<RegionalAlertClassification.Impact> impacts, String effect, OffsetDateTime start, OffsetDateTime end,
        String basis, String evidence
    ) {
        List<RegionalAlertClassification.Impact> all = new ArrayList<>(impacts);
        all.removeIf(impact -> UNCONFIRMED_EFFECT.equals(impact.id()));
        all.add(new RegionalAlertClassification.Impact(UNCONFIRMED_EFFECT, effect, "unknown", List.of(), start, end,
            basis, evidence, "Effect on train service not confirmed"));
        return List.copyOf(all);
    }

    /** Whether {@code after} draws less of the line than {@code before}: a station or section left out. */
    static boolean narrower(RegionalAlertClassification before, RegionalAlertClassification after) {
        List<String> stations = "segment-span".equals(after.scope()) ? after.spanStationIds()
            : after.impacts().stream().filter(impact -> after.scope().equals(impact.scope()))
                .map(RegionalAlertClassification.Impact::stationIds).findFirst().orElse(after.stationIds());
        return narrows(before, after.scope(), after.spanStationIds(), stations);
    }

    /**
     * Whether the reading's place leaves out a station or section the classifier's place covers. A classifier that
     * placed nothing leaves the reading free; rings at stations leave the track between them open, so they never
     * cover a section.
     */
    private static boolean narrows(
        RegionalAlertClassification classification, String scope, List<String> span, List<String> scopeStations
    ) {
        Coverage before = Coverage.of(classification.lineIds(), classification.scope(), classification.spanStationIds(),
            "segment-span".equals(classification.scope()) ? classification.spanStationIds() : classification.stationIds());
        if (before.stations().isEmpty()) return false;
        Coverage after = Coverage.of(classification.lineIds(), scope, span, scopeStations);
        return !after.stations().containsAll(before.stations()) || !after.segments().containsAll(before.segments());
    }

    /** The words that bound a smaller place: running sections, a "between" clause for each section, or passed stations. */
    private static boolean boundedByWords(
        RegionalAlertClassification classification, RegionalAlertExtraction extraction,
        String scope, List<String> span, List<String> scopeStations
    ) {
        String title = classification.title();
        String description = classification.description();
        return switch (scope) {
            case "segment-span" -> extraction.closedFromRunningSections()
                || RegionalReadingEvidence.boundsSections(title, description, classification.lineIds(), extraction.effect(), span);
            case "listed-stations" -> !scopeStations.isEmpty() && RegionalReadingEvidence.stationsNotServed(title, description,
                classification.lineIds(), classification.stationIds()).containsAll(scopeStations);
            default -> false;
        };
    }

    /** The stations and line segments a place covers; empty for no place. */
    private record Coverage(Set<String> stations, Set<String> segments) {
        static Coverage of(List<String> lineIds, String scope, List<String> span, List<String> stationIds) {
            Set<String> stations = new LinkedHashSet<>();
            Set<String> segments = new LinkedHashSet<>();
            for (String lineId : lineIds) {
                RegionalNetworkCatalog.Route route = RegionalNetworkCatalog.route(lineId).orElse(null);
                if (route == null) continue;
                switch (scope) {
                    case "corridor" -> {
                        stations.addAll(route.stationIds());
                        segments.addAll(RegionalNetworkCatalog.segmentIds(lineId, List.of()));
                    }
                    case "segment-span" -> {
                        List<String> onLine = RegionalSpans.flatten(RegionalSpans.pairs(span).stream()
                            .filter(route.stationIds()::containsAll).toList());
                        stations.addAll(RegionalSpans.stationsWithin(route, onLine));
                        segments.addAll(RegionalSpans.segmentIds(lineId, onLine));
                    }
                    case "listed-stations" -> stationIds.stream().filter(route.stationIds()::contains).forEach(stations::add);
                    default -> { }
                }
            }
            return new Coverage(stations, segments);
        }
    }

    /** Where the classifier placed the event, as text for review. */
    private static String place(RegionalAlertClassification classification) {
        return switch (classification.scope()) {
            case "segment-span" -> String.join("-", classification.spanStationIds());
            case "listed-stations" -> "listed " + String.join(", ", classification.stationIds());
            case "corridor" -> "whole line";
            default -> classification.scope();
        };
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
