package com.calebhabesh.linewatch.regional;

import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

@Component
public class MetrolinxAlertNormalizer {
    private static final ZoneId TORONTO_ZONE = ZoneId.of("America/Toronto");
    private static final DateTimeFormatter METROLINX_DATE_TIME =
        DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss", Locale.CANADA);
    private static final Set<String> GO_REST_SOURCES = Set.of(
        MetrolinxSourceSystem.GO_SERVICE_ALERTS,
        MetrolinxSourceSystem.GO_INFORMATION_ALERTS,
        MetrolinxSourceSystem.GO_MARKETING_ALERTS
    );
    /** Every line, for reading a title whose notice names no line. */
    static final List<String> ALL_LINES = RegionalNetworkCatalog.routes().stream()
        .map(RegionalNetworkCatalog.Route::id).toList();
    private static final Set<String> NO_SERVICE_EFFECTS = Set.of("NO_SERVICE", "STOP_CLOSED");
    private static final Set<String> DELAY_EFFECTS = Set.of(
        "SIGNIFICANT_DELAYS", "REDUCED_SERVICE"
    );
    private static final Set<String> MODIFIED_SERVICE_EFFECTS = Set.of(
        "MODIFIED_SERVICE", "DETOUR", "NO_EFFECT", "OTHER_EFFECT", "UNKNOWN_EFFECT"
    );
    private static final List<String> TRIP_CANCELLATION_PHRASES = List.of(
        "train cancellation", "train cancelled", "train canceled",
        "train has been cancelled", "train has been canceled",
        "trip cancelled", "trip canceled"
    );
    private static final List<String> SERVICE_ADJUSTMENT_PHRASES = List.of(
        "service adjusted", "service adjustment", "service change", "modified service",
        "modified trip", "schedule adjustment"
    );
    private static final List<String> PLANNED_PHRASES = List.of(
        "planned", "scheduled service change", "this weekend", "due to construction"
    );
    // Metrolinx closes an incident with a new notice titled "Final", "Final update", or
    // "... Resolved". Like TTC's ENDED EARLY, only that explicit title status can complete it,
    // and only when the body reports the resolution and no continuing impact.
    static final Pattern RESOLUTION_TITLE = Pattern.compile(
        "^\\s*final(?:\\s+update)?\\b|\\bresolved\\b|\\bservice (?:has )?resume[sd]\\b",
        Pattern.CASE_INSENSITIVE
    );
    /** "The signal issue is now resolved", "has been repaired"; never "until the investigation is completed". */
    private static final Pattern RESOLVED = Pattern.compile(
        "\\b(?:is|are|has|have)(?: now)?(?: been)?(?: fully)? (?:resolved|cleared|reopened|repaired|completed?|removed|restored|fixed)\\b");
    private static final Pattern UNTIL_CLAUSE = Pattern.compile("\\b(?:until|once|when|as soon as)\\b[^.;!?\\n]*");
    private static final List<String> RESOLUTION_PHRASES = List.of(
        "service has resumed", "have resumed", "trains are now running as scheduled",
        "running as scheduled", "back on schedule", "returning to regular speeds", "no further delays"
    );
    private static final List<String> RESIDUAL_PHRASES = List.of(
        "residual delay", "may be delays", "may be some delays", "minor delays",
        "return to regular service", "return to full service", "returning to full service",
        "cancellations are possible", "modifications are possible", "starting with the"
    );
    private static final List<String> CONTINUING_IMPACT_PHRASES = List.of(
        "is ongoing", "remains ongoing", "are ongoing", "continue to", "continues to", "bypass",
        "shuttle", "cancelled", "canceled", "not stopping", "will not stop", "no train service",
        "no service", "single track", "ended its trip", "will depart",
        "until further notice", "remain closed", "remains closed"
    );
    private static final Pattern REST_NUMERIC_ID = Pattern.compile("(?i)^M0*(\\d+)$");
    private static final Pattern NUMERIC_ID = Pattern.compile("^0*(\\d+)$");
    private static final Pattern BETWEEN_STATIONS = Pattern.compile("\\bbetween\\b");
    /** A timed trip, "Bramalea GO 07:26 - Union Station 08:05" or "the 5:15 p.m. train". */
    private static final Pattern NAMED_TRIP = Pattern.compile(
        "\\b\\d{1,2}:\\d{2}\\b[^.]{0,80}?[-–—][^.]{0,80}?\\b\\d{1,2}:\\d{2}\\b"
            + "|\\b\\d{1,2}:\\d{2}\\s*(?:[ap]\\.?\\s?m\\.?)?\\s+(?:train|trip|departure)\\b",
        Pattern.CASE_INSENSITIVE);
    private static final Pattern NAMES_TRAIN = Pattern.compile("\\btrains?\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern NAMES_BUS = Pattern.compile("\\bbus(?:es)?\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern MAXIMUM_DELAY = Pattern.compile(
        "(?:delays? (?:of )?(?:up to|approximately|about)|up to)\\s+(\\d{1,3})\\s+minutes?",
        Pattern.CASE_INSENSITIVE
    );
    private static final String CLOCK_GROUPS = "(\\d{1,2}):(\\d{2})(?:\\s*([ap])\\.?\\s?m\\b\\.?)?";
    /** A titled trip's clock times: "Union Station 22:34 - Kitchener GO 00:31", "Stratford GO 6:16 AM - ...". */
    private static final Pattern TRIP_TIMES = Pattern.compile(
        "(?<![\\d:])" + CLOCK_GROUPS + "\\s*[-–—]\\s*(\\D{1,80}?)(?<![\\d:])" + CLOCK_GROUPS,
        Pattern.CASE_INSENSITIVE);
    /**
     * A stated delay; a range counts its upper end: "delayed 47 minutes", "15 to 20 minutes", "1 hour".
     * Clock times are not amounts: Metrolinx writes "between 23:45 hrs until 02:30 hrs".
     */
    private static final Pattern DELAY_AMOUNT = Pattern.compile(
        "(?<![\\d:])(?:\\d{1,3}\\s*(?:to|-|–)\\s*)?(?<![\\d:])(\\d{1,3})\\s*(minutes?|mins?\\b|hours?|hrs?\\b)",
        Pattern.CASE_INSENSITIVE);
    /** Where a late train is: "delayed 47 minutes at Georgetown GO", "delayed 30 minutes from Stratford GO". */
    private static final Pattern DELAY_LOCATION = Pattern.compile(
        "\\b(?:at|from|near|approaching|departing|leaving)\\s+([^.;,]{1,60})", Pattern.CASE_INSENSITIVE);
    /** A sentence about where a late train is: "is delayed ... at", "will hold at", "on the move from". */
    private static final Pattern LATE_TRAIN_SENTENCE = Pattern.compile(
        "\\bdelay|\\bhold(?:s|ing)?\\b|\\bheld\\b|\\bon the move\\b", Pattern.CASE_INSENSITIVE);
    /** How long after a delayed trip's expected arrival its notice stays up. */
    private static final Duration TRIP_END_GRACE = Duration.ofMinutes(90);
    /** The most stated delay that can extend a trip's end; longer figures are not a train's delay. */
    private static final Duration LONGEST_TRIP_DELAY = Duration.ofHours(6);
    private static final Logger log = LoggerFactory.getLogger(MetrolinxAlertNormalizer.class);

    private final ObjectMapper objectMapper;
    private final Clock clock;
    private final Set<MetrolinxNoticeConsolidator.NearDuplicate> warnedNearDuplicates =
        java.util.concurrent.ConcurrentHashMap.newKeySet();
    private volatile List<PossibleDuplicate> possibleDuplicates = List.of();
    private volatile List<LineAttributionNote> crossPostNotes = List.of();
    private volatile List<LineAttributionNote> unconfirmedLineNotes = List.of();
    private volatile List<UnconfirmedEffect> unconfirmedEffects = List.of();
    private final Set<String> warnedCrossPosts = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final Set<String> warnedUnconfirmedLines = java.util.concurrent.ConcurrentHashMap.newKeySet();

    /**
     * Two events from the latest poll that may describe one rider event but stay separate (same line,
     * effect, and trips, overlapping windows and places). Distinct concurrent incidents can match, so
     * these are for review: a new Metrolinx republication shape shows up here before it shows up as
     * stacked alerts.
     */
    public record PossibleDuplicate(String firstEventId, String secondEventId, List<String> lineIds, String serviceEffect) {}

    /**
     * A current event shown only as a possible impact because its words state no plain effect: {@code effect} is
     * what its category or a reading claims ("unknown" when only its words hint), and {@code evidence} which of
     * them does. A new Metrolinx wording shows up here before {@link RegionalRailImpact} knows it.
     */
    public record UnconfirmedEffect(String eventId, String title, String effect, String evidence) {}

    /** The latest poll's events whose effect on trains no plain wording states; for review. */
    public List<UnconfirmedEffect> unconfirmedEffects() {
        return unconfirmedEffects;
    }

    public MetrolinxAlertNormalizer(Clock clock) {
        this(JsonMapper.builder().findAndAddModules().build(), clock);
    }

    @Autowired
    public MetrolinxAlertNormalizer(ObjectMapper objectMapper, Clock clock) {
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    public List<RegionalNormalizedAlert> normalize(MetrolinxFeed feed) {
        return normalize(feed, classify(feed));
    }

    public List<RegionalNormalizedAlert> normalize(
        MetrolinxFeed feed,
        List<RegionalAlertClassification> classifications
    ) {
        List<RegionalNormalizedAlert> alerts = new ArrayList<>();
        Map<String, LineAttributionNote> unconfirmed = new LinkedHashMap<>();
        for (RegionalAlertClassification classification : classifications) {
            Map<String, List<LineAdvisory>> advisoriesByLine = new LinkedHashMap<>();
            List<RegionalAlertClassification.Impact> impacts = classification.impacts().isEmpty()
                ? List.of(new RegionalAlertClassification.Impact("main", classification.serviceEffect(),
                    classification.scope(), classification.spanStationIds(), classification.activePeriodStart(),
                    classification.activePeriodEnd(), classification.activePeriodBasis(), "legacy", null))
                : classification.impacts();
            for (RegionalAlertClassification.Impact impact : impacts) {
                boolean ended = impact.endExclusive() != null && !impact.endExclusive().isAfter(OffsetDateTime.now(clock));
                if (dashboardImpactKind(impact) == null) continue;
                for (String lineId : classification.lineIds()) {
                    RegionalNetworkCatalog.Route route = RegionalNetworkCatalog.route(lineId).orElse(null);
                    if (route == null) continue;
                    RegionalAlertClassification.Impact lineImpact = impact;
                    // Backstop for line attribution: a notice that describes other lines never closes or
                    // delays this one; it stays visible as an advisory that says so.
                    String reason = "advisory".equals(dashboardImpactKind(impact)) ? null
                        : RegionalLineAttribution.unconfirmed(classification.title(), classification.description(), lineId);
                    if (reason != null) lineImpact = impact.withUncertainty(reason);
                    if (reason != null && !ended) {
                        unconfirmed.putIfAbsent(classification.canonicalEventId() + "/" + lineId,
                            note(classification, List.of(lineId), LineAttributionNote.UNCONFIRMED_LINE));
                    }
                    String impactKind = dashboardImpactKind(lineImpact);
                    List<String> scopedStations = scopedStations(classification, lineImpact, route);
                    if ("segment-span".equals(lineImpact.scope()) && !RegionalSpans.valid(scopedStations)) continue;
                    if ("listed-stations".equals(lineImpact.scope()) && scopedStations.isEmpty()) continue;
                    if ("advisory".equals(impactKind)) {
                        advisoriesByLine.computeIfAbsent(lineId, ignored -> new ArrayList<>())
                            .add(new LineAdvisory(lineImpact, scopedStations, ended));
                    } else if (!ended) {
                        alerts.add(normalized(classification, lineImpact, route, impactKind, scopedStations, feed.sourceUpdatedAt()));
                    }
                }
            }
            advisoriesByLine.forEach((lineId, advisories) -> {
                LineAdvisory advisory = oneAdvisory(advisories);
                if (advisory != null) {
                    alerts.add(normalized(classification, advisory.impact(), RegionalNetworkCatalog.route(lineId).orElseThrow(),
                        "advisory", advisory.stationIds(), feed.sourceUpdatedAt()));
                }
            });
        }
        unconfirmedLineNotes = List.copyOf(unconfirmed.values());
        unconfirmedEffects = classifications.stream().flatMap(event -> event.impacts().stream()
            .filter(impact -> RegionalAlertExtractionPolicy.UNCONFIRMED_EFFECT.equals(impact.id()))
            .filter(impact -> impact.endExclusive() == null || impact.endExclusive().isAfter(OffsetDateTime.now(clock)))
            .map(impact -> new UnconfirmedEffect(event.canonicalEventId(), event.title(), impact.serviceEffect(),
                impact.evidence()))).toList();
        warnedUnconfirmedLines.retainAll(unconfirmed.keySet());
        unconfirmed.forEach((key, note) -> {
            if (warnedUnconfirmedLines.add(key)) {
                log.warn("Metrolinx event {} is tagged {} but describes other lines; shown there as an advisory only",
                    note.eventId(), note.lineIds());
            }
        });
        return List.copyOf(alerts);
    }

    private record LineAdvisory(RegionalAlertClassification.Impact impact, List<String> stationIds, boolean ended) {}

    /**
     * One advisory per notice and line. An advisory repeats the notice's whole text, so one for each
     * date the text names reads as the same notice several times: the New Year's notices put four on
     * each line in Alert History. The one that stays spans the dates still to come, or has none when
     * part of the notice is undated, and keeps the place if the parts name one. Its ID depends on
     * every part, past ones too, so it does not change as the dates pass.
     */
    private static LineAdvisory oneAdvisory(List<LineAdvisory> advisories) {
        List<LineAdvisory> current = advisories.stream().filter(advisory -> !advisory.ended()).toList();
        if (current.isEmpty()) return null;
        if (advisories.size() == 1) return current.getFirst();
        RegionalAlertClassification.Impact first = current.getFirst().impact();
        List<LineAdvisory> placed = current.stream().filter(advisory -> !"unknown".equals(advisory.impact().scope())).toList();
        LineAdvisory place = !placed.isEmpty() && placed.stream().allMatch(advisory ->
            Objects.equals(advisory.impact().scope(), placed.getFirst().impact().scope())
                && advisory.stationIds().equals(placed.getFirst().stationIds())) ? placed.getFirst() : null;
        boolean dated = current.stream().allMatch(advisory ->
            advisory.impact().start() != null && advisory.impact().endExclusive() != null);
        String uncertainty = current.stream().map(advisory -> advisory.impact().uncertainty())
            .filter(value -> value != null && !value.isBlank()).distinct()
            .collect(java.util.stream.Collectors.joining(". "));
        return new LineAdvisory(new RegionalAlertClassification.Impact("advisory", first.serviceEffect(),
            place == null ? "unknown" : place.impact().scope(), place == null ? List.of() : place.impact().stationIds(),
            dated ? current.stream().map(advisory -> advisory.impact().start()).min(OffsetDateTime::compareTo).orElseThrow() : null,
            dated ? current.stream().map(advisory -> advisory.impact().endExclusive()).max(OffsetDateTime::compareTo).orElseThrow() : null,
            dated ? first.basis() : "unknown", first.evidence(), uncertainty.isEmpty() ? null : uncertainty),
            place == null ? List.of() : place.stationIds(), false);
    }

    /**
     * An event from the latest poll whose lines differ from Metrolinx's line tags, for review. See
     * {@link RegionalLineAttribution}: a new cross-posting shape shows up here before riders see it.
     *
     * @param lineIds the lines the event is shown on (for {@link #UNCONFIRMED_LINE}, the line it was not drawn on)
     * @param outcome what happened to it; {@code foldedInto} names the line notice that absorbed it
     */
    public record LineAttributionNote(
        String eventId, List<String> taggedLineIds, List<String> lineIds, String outcome, String foldedInto
    ) {
        /** A cross-post folded into the notice its line publishes itself. */
        public static final String FOLDED = "cross-post-folded";
        /** A cross-post shown on lines that have no notice of their own for that time. */
        public static final String SHOWN = "cross-post-shown";
        /** Tagged lines the notice does not describe were left out. */
        public static final String AUDIENCE_DROPPED = "audience-lines-dropped";
        /** A closure or delay not drawn on a tagged line, because the notice describes other lines. */
        public static final String UNCONFIRMED_LINE = "unconfirmed-line";
    }

    private static LineAttributionNote note(RegionalAlertClassification event, List<String> lineIds, String outcome) {
        return new LineAttributionNote(event.canonicalEventId(), event.lineAttribution().taggedLineIds(),
            lineIds, outcome, null);
    }

    /** The latest poll's events whose lines differ from their tags; see {@link LineAttributionNote}. */
    public List<LineAttributionNote> lineAttribution() {
        List<LineAttributionNote> notes = new ArrayList<>(crossPostNotes);
        notes.addAll(unconfirmedLineNotes);
        return List.copyOf(notes);
    }

    private List<LineAttributionNote> crossPostNotes(
        List<RegionalAlertClassification> classified, MetrolinxNoticeConsolidator.Result result
    ) {
        Map<String, String> crossPostLeads = new LinkedHashMap<>();
        result.merges().stream()
            .filter(merge -> merge.reason() == MetrolinxNoticeConsolidator.MergeReason.CROSS_POSTED)
            .forEach(merge -> crossPostLeads.put(merge.absorbedEventId(), merge.leadEventId()));
        Map<String, RegionalAlertClassification> survivors = new LinkedHashMap<>();
        result.events().forEach(event -> survivors.put(event.canonicalEventId(), event));
        List<LineAttributionNote> notes = new ArrayList<>();
        // A copy merged into another notice for another reason (a republication) is noted with that notice.
        for (RegionalAlertClassification event : classified) {
            if (event.lineAttribution().audienceLineIds().isEmpty()) continue;
            String lead = crossPostLeads.get(event.canonicalEventId());
            RegionalAlertClassification survivor = survivors.get(event.canonicalEventId());
            if (lead != null) {
                notes.add(new LineAttributionNote(event.canonicalEventId(), event.lineAttribution().taggedLineIds(),
                    event.lineIds(), LineAttributionNote.FOLDED, lead));
            } else if (survivor != null) {
                notes.add(note(survivor, survivor.lineIds(),
                    survivor.crossPost() ? LineAttributionNote.SHOWN : LineAttributionNote.AUDIENCE_DROPPED));
            }
        }
        return List.copyOf(notes);
    }

    /** Returns all deterministically bucketed rail events, including conservative non-dashboard buckets. */
    public List<RegionalAlertClassification> classify(MetrolinxFeed feed) {
        Consolidation consolidation = consolidation(feed);
        MetrolinxNoticeConsolidator.Result result = consolidation.result();
        for (MetrolinxNoticeConsolidator.Merge merge : result.merges()) {
            log.debug("Metrolinx event {} consolidated into {} ({})",
                merge.absorbedEventId(), merge.leadEventId(), merge.reason());
        }
        crossPostNotes = crossPostNotes(consolidation.classified(), result);
        warnedCrossPosts.retainAll(crossPostNotes.stream().map(LineAttributionNote::eventId).toList());
        for (LineAttributionNote note : crossPostNotes) {
            if (LineAttributionNote.SHOWN.equals(note.outcome()) && warnedCrossPosts.add(note.eventId())) {
                log.info("Metrolinx event {} is tagged {} but describes {}, which publish no notice of their own "
                    + "for that time; shown on {}", note.eventId(), note.taggedLineIds(), note.lineIds(), note.lineIds());
            }
        }
        return result.events();
    }

    /** Classifies each notice and consolidates notices describing the same rider event. */
    MetrolinxNoticeConsolidator.Result consolidate(MetrolinxFeed feed) {
        return consolidation(feed).result();
    }

    private record Consolidation(List<RegionalAlertClassification> classified, MetrolinxNoticeConsolidator.Result result) {}

    private Consolidation consolidation(MetrolinxFeed feed) {
        Map<String, List<Evidence>> grouped = new LinkedHashMap<>();
        for (MetrolinxFetchedRecord record : feed.records()) {
            Evidence evidence = evidence(record);
            if (evidence == null) continue;
            grouped.computeIfAbsent(evidence.canonicalEventId(), ignored -> new ArrayList<>()).add(evidence);
        }
        Set<String> bannerEventIds = grouped.entrySet().stream()
            .filter(entry -> entry.getValue().stream().anyMatch(MetrolinxAlertNormalizer::bannerEvidence))
            .map(Map.Entry::getKey)
            .collect(java.util.stream.Collectors.toSet());
        List<RegionalAlertClassification> classified = grouped.values().stream()
            .map(this::classifyEvent)
            .filter(event -> !event.lineIds().isEmpty()
                || cancelsTrainWithoutRoute(event, grouped.get(event.canonicalEventId())))
            .toList();
        return new Consolidation(classified, MetrolinxNoticeConsolidator.consolidate(
            classified,
            bannerEventIds,
            eventIds -> classifyEvent(eventIds.stream().flatMap(eventId -> grouped.get(eventId).stream()).toList())
        ));
    }

    /**
     * The poll's final events: folds those that model readings made alike, then reviews what is still
     * listed separately. The review runs after the readings because riders see their result; before,
     * it missed two UP Express notices that only a reading made the same delay (Dec. 3).
     */
    public List<RegionalAlertClassification> settle(MetrolinxFeed feed, List<RegionalAlertClassification> read) {
        Set<String> bannerEventIds = feed.records().stream()
            .map(this::evidence)
            .filter(evidence -> evidence != null && bannerEvidence(evidence))
            .map(Evidence::canonicalEventId)
            .collect(java.util.stream.Collectors.toSet());
        MetrolinxNoticeConsolidator.Result result = MetrolinxNoticeConsolidator.consolidateRead(read, bannerEventIds);
        for (MetrolinxNoticeConsolidator.Merge merge : result.merges()) {
            log.debug("Metrolinx event {} consolidated into {} after readings ({})",
                merge.absorbedEventId(), merge.leadEventId(), merge.reason());
        }
        warnNearDuplicates(result);
        return result.events();
    }

    /** Possible duplicates among the latest poll's events; see {@link PossibleDuplicate}. */
    public List<PossibleDuplicate> possibleDuplicates() {
        return possibleDuplicates;
    }

    /**
     * Records the poll's possible duplicates and warns once per pair while it stays in the feed, so a
     * new republication shape gets noticed.
     */
    private void warnNearDuplicates(MetrolinxNoticeConsolidator.Result result) {
        Map<String, RegionalAlertClassification> events = new LinkedHashMap<>();
        result.events().forEach(event -> events.put(event.canonicalEventId(), event));
        possibleDuplicates = result.nearDuplicates().stream().map(pair -> {
            RegionalAlertClassification first = events.get(pair.firstEventId());
            RegionalAlertClassification second = events.get(pair.secondEventId());
            return new PossibleDuplicate(pair.firstEventId(), pair.secondEventId(),
                first.lineIds().stream().filter(second.lineIds()::contains).toList(), first.serviceEffect());
        }).toList();
        warnedNearDuplicates.retainAll(result.nearDuplicates());
        for (MetrolinxNoticeConsolidator.NearDuplicate pair : result.nearDuplicates()) {
            if (!warnedNearDuplicates.add(pair)) continue;
            RegionalAlertClassification first = events.get(pair.firstEventId());
            RegionalAlertClassification second = events.get(pair.secondEventId());
            log.warn("Metrolinx events {} and {} look like one rider event but stay separate "
                    + "(lines {} and {}, effect {}): \"{}\" / \"{}\"",
                pair.firstEventId(), pair.secondEventId(), first.lineIds(), second.lineIds(),
                first.serviceEffect(), first.title(), second.title());
        }
    }

    /**
     * A cancelled train whose notice names no route, rail or bus. Other notices without a line are dropped, since
     * nothing says where to draw them, but this one is a train's: {@link RegionalTripChangeService} finds the trip
     * its title names, or lists it without a line. Metrolinx also strips a notice's tags as it withdraws it.
     */
    private static boolean cancelsTrainWithoutRoute(RegionalAlertClassification event, List<Evidence> evidence) {
        return "trip-cancellation".equals(event.serviceEffect())
            && evidence.stream().noneMatch(value -> value.namesRoute()
                || NAMES_BUS.matcher(value.title() + " " + value.subcategory()).find())
            && evidence.stream().anyMatch(value ->
                NAMES_TRAIN.matcher(value.title() + " " + value.subcategory() + " " + value.description()).find());
    }

    private static boolean bannerEvidence(Evidence evidence) {
        return "top red banner".equals(evidence.subcategory().strip().toLowerCase(Locale.CANADA));
    }

    private String riderDescription(String title, Evidence evidence) {
        return withoutRepeatedTitle(title, trimRiderBoilerplate(evidence.description()));
    }

    /** Some notices open their body with the title again ("Oct. 24-25: Service adjustments GO trains..."). */
    private static String withoutRepeatedTitle(String title, String description) {
        String heading = title == null ? "" : title.strip();
        if (heading.isEmpty() || description == null || description.strip().length() <= heading.length()
            || !description.strip().regionMatches(true, 0, heading, 0, heading.length())) {
            return description;
        }
        String body = description.strip().substring(heading.length()).replaceFirst("^[\\s:.\\-–—]+", "");
        return body.isBlank() ? description : body;
    }

    private Evidence evidence(MetrolinxFetchedRecord record) {
        if (GO_REST_SOURCES.contains(record.sourceSystem())) return restEvidence(record);
        if (MetrolinxSourceSystem.GO_GTFS_ALERTS.equals(record.sourceSystem())) return gtfsEvidence(record, false);
        if (MetrolinxSourceSystem.UP_GTFS_ALERTS.equals(record.sourceSystem())) return gtfsEvidence(record, true);
        return null;
    }

    private Evidence restEvidence(MetrolinxFetchedRecord record) {
        JsonNode message = parse(record.rawPayload());
        List<String> lineIds = values(message.path("Lines"), "Code").stream()
            .map(RegionalNetworkCatalog::lineIdForSourceCode)
            .flatMap(java.util.Optional::stream)
            .distinct()
            .toList();
        List<String> stationIds = values(message.path("Stops"), "Code").stream()
            .map(RegionalNetworkCatalog::stationIdForStopCode)
            .flatMap(java.util.Optional::stream)
            .distinct()
            .toList();
        String title = text(message, "SubjectEnglish");
        String description = text(message, "BodyEnglish");
        // Information/E-Ticket records can omit Lines while naming the corridor in
        // the subject. Resolve that rail identity before classify() filters unmapped rows.
        // Explicit bus or unrecognized route tags must never become rail alerts.
        if (values(message.path("Lines"), "Code").isEmpty() && !stationIds.isEmpty()) {
            String subject = title.toLowerCase(Locale.CANADA);
            List<String> namedLines = RegionalNetworkCatalog.routes().stream()
                .filter(route -> subject.contains(route.name().toLowerCase(Locale.CANADA) + " line")
                    || ("UP".equals(route.number()) && subject.contains("up express")))
                .filter(route -> route.stationIds().containsAll(stationIds))
                .map(RegionalNetworkCatalog.Route::id).toList();
            if (!namedLines.isEmpty()) {
                lineIds = namedLines;
            } else {
                List<String> candidates = RegionalNetworkCatalog.routes().stream()
                    .filter(route -> route.stationIds().containsAll(stationIds))
                    .map(RegionalNetworkCatalog.Route::id).toList();
                if (candidates.size() == 1) lineIds = candidates;
            }
        }
        String category = text(message, "Category");
        String subcategory = text(message, "SubCategory");
        List<String> tripNumbers = values(message.path("Trips"), "TripNumber").stream()
            .filter(value -> !value.isBlank())
            .distinct()
            .toList();
        return new Evidence(
            canonicalEventId(record, lineIds.equals(List.of("regional-up"))),
            record, !values(message.path("Lines"), "Code").isEmpty(), lineIds, stationIds, tripNumbers,
            title, description, category, subcategory, "", "",
            null, null, parseMetrolinxDateTime(text(message, "PostedDateTime")), List.of()
        );
    }

    private Evidence gtfsEvidence(MetrolinxFetchedRecord record, boolean upExpress) {
        JsonNode entity = parse(record.rawPayload());
        JsonNode alert = entity.path("alert");
        if (entity.path("is_deleted").asBoolean(false) || !alert.isObject()) return null;
        List<JsonNode> informedEntities = elements(alert.path("informed_entity"));
        List<String> lineIds = upExpress
            ? List.of("regional-up")
            : informedEntities.stream()
                .map(node -> lineIdFromGtfsRoute(text(node, "route_id")))
                .filter(java.util.Objects::nonNull)
                .distinct()
                .toList();
        List<String> stationIds = informedEntities.stream()
            .map(node -> text(node, "stop_id"))
            .map(RegionalNetworkCatalog::stationIdForStopCode)
            .flatMap(java.util.Optional::stream)
            .distinct()
            .toList();
        List<JsonNode> periods = elements(alert.path("active_period"));
        OffsetDateTime startsAt = periods.stream().map(period -> epoch(period.get("start")))
            .filter(java.util.Objects::nonNull).min(OffsetDateTime::compareTo).orElse(null);
        OffsetDateTime endsAt = periods.stream().map(period -> epoch(period.get("end")))
            .filter(java.util.Objects::nonNull).max(OffsetDateTime::compareTo).orElse(null);
        return new Evidence(
            canonicalEventId(record, upExpress), record,
            upExpress || informedEntities.stream().anyMatch(node -> !text(node, "route_id").isBlank()),
            lineIds, stationIds, List.of(),
            translation(alert.path("header_text"), ""), translation(alert.path("description_text"), ""),
            "", "", text(alert, "effect").toUpperCase(Locale.CANADA),
            text(alert, "cause").toUpperCase(Locale.CANADA), startsAt, endsAt, null,
            periods.stream().map(period -> new RegionalAlertTextDateParser.DateRange(
                epoch(period.get("start")), epoch(period.get("end")), 0, 0))
                .filter(period -> period.start() != null && period.endExclusive() != null
                    && period.endExclusive().isAfter(period.start())).toList()
        );
    }

    private RegionalAlertClassification classifyEvent(List<Evidence> evidence) {
        List<Evidence> ordered = evidence.stream().sorted(Comparator.comparingInt(this::sourcePriority)).toList();
        Evidence primary = ordered.getFirst();
        String title = firstValue(ordered, Evidence::title, "Regional service update");
        String description = withoutRepeatedTitle(title,
            trimRiderBoilerplate(firstValue(ordered, Evidence::description, title)));
        // Tags say whose riders see the notice; its own words say which lines it is about.
        RegionalLineAttribution.Attributed attributed = RegionalLineAttribution.attribute(
            ordered.stream().flatMap(value -> value.lineIds().stream()).distinct().toList(), title, description);
        List<String> lineIds = attributed.lineIds();
        List<String> tripNumbers = ordered.stream().flatMap(value -> value.tripNumbers().stream()).distinct().toList();
        List<String> structuredStations = ordered.stream().flatMap(value -> value.stationIds().stream()).distinct().toList();
        OffsetDateTime sourceStartsAt = ordered.stream().map(Evidence::startsAt).filter(java.util.Objects::nonNull)
            .min(OffsetDateTime::compareTo).orElse(null);
        OffsetDateTime sourceEndsAt = ordered.stream().map(Evidence::endsAt).filter(java.util.Objects::nonNull)
            .max(OffsetDateTime::compareTo).orElse(null);
        OffsetDateTime publishedAt = ordered.stream().map(Evidence::publishedAt).filter(java.util.Objects::nonNull)
            .min(OffsetDateTime::compareTo).orElse(null);
        String searchable = ordered.stream()
            .map(value -> String.join(" ", value.category(), value.subcategory(), value.effect(), value.cause(),
                value.title(), trimRiderBoilerplate(value.description())))
            .reduce("", (left, right) -> left + " " + right)
            .toLowerCase(Locale.CANADA);
        List<RegionalAlertTextDateParser.DateRange> titleDates = RegionalAlertTextDateParser.ranges(title, publishedAt);
        List<RegionalAlertTextDateParser.DateRange> bodyDates = RegionalAlertTextDateParser.ranges(description, publishedAt);
        if (titleDates.isEmpty()) {
            // No stated date: "This weekend, GO buses replace UP Express trains" names the weekend it was
            // posted in. Without this the window started at posting (Friday 3:01 AM, while UP ran).
            List<RegionalAlertTextDateParser.DateRange> titleWeekend =
                RegionalAlertTextDateParser.thisWeekend(title, publishedAt);
            // Weekdays the body dates after the title's weekend are separate clauses, not the notice's
            // window: "... adjustments this weekend." adding "On Monday, Nov. 30 and Tuesday, Dec.1, train
            // service will be adjusted on the Stouffville line" closed Lakeshore East and Stouffville on
            // that Monday instead of the weekend. Body dates on or before a weekend still date it.
            if (!titleWeekend.isEmpty() && (bodyDates.isEmpty() || laterWeekdays(bodyDates, titleWeekend.getFirst()))) {
                titleDates = titleWeekend;
            } else if (bodyDates.isEmpty()) {
                bodyDates = RegionalAlertTextDateParser.thisWeekend(description, publishedAt);
            }
        }
        RegionalAlertTextDateParser.DateRange textDateRange = !titleDates.isEmpty() ? titleDates.getFirst()
            : bodyDates.size() == 1 ? bodyDates.getFirst() : null;
        // "Nov. 30-Dec. 1: Service adjustments" with "On Monday, Nov. 30 until 12:00 on Dec. 1": trains
        // return at noon on the last day, not the next morning.
        OffsetDateTime statedEnd = RegionalAlertTextDateParser.statedEnd(description, textDateRange);
        if (statedEnd != null) {
            var ended = new RegionalAlertTextDateParser.DateRange(textDateRange.start(), statedEnd,
                textDateRange.from(), textDateRange.to());
            if (!titleDates.isEmpty()) {
                titleDates = java.util.stream.Stream.concat(java.util.stream.Stream.of(ended), titleDates.stream().skip(1)).toList();
            } else {
                bodyDates = List.of(ended);
            }
            textDateRange = ended;
        }
        boolean textOverridesSourcePeriod = textDateRange != null;
        OffsetDateTime startsAt = textOverridesSourcePeriod ? textDateRange.start() : sourceStartsAt;
        OffsetDateTime endsAt = textOverridesSourcePeriod ? textDateRange.endExclusive() : sourceEndsAt;
        String activePeriodBasis = textOverridesSourcePeriod ? "text-date-range"
            : sourceStartsAt != null || sourceEndsAt != null ? "source-active-period" : "unknown";
        Set<String> effects = ordered.stream().map(Evidence::effect).filter(value -> !value.isBlank()).collect(
            java.util.stream.Collectors.toCollection(LinkedHashSet::new));
        // Metrolinx also files line closures under "Train Cancellation" ("There will be no UP Express
        // train service"). The category identifies a trip only when the notice lists or names one.
        boolean reinstated = RegionalRailImpact.reinstatesTrip(title);
        boolean structuredTripCancellation = !reinstated && ordered.stream().anyMatch(value ->
            "train cancellation".equals(value.subcategory().trim().toLowerCase(Locale.CANADA))
        ) && (!tripNumbers.isEmpty() || NAMED_TRIP.matcher(title + " " + description).find());

        boolean scheduleAnnouncement = !structuredTripCancellation
            && RegionalScheduleAnnouncement.matches(title, description);
        // An elevator, washroom, or parking notice is never a closure, a delay, or an advisory on the line,
        // whatever its words or a model reading of them look like.
        boolean stationFacility = !structuredTripCancellation && !scheduleAnnouncement
            && ordered.stream().anyMatch(value -> RegionalStationFacility.describes(
                value.category(), value.subcategory(), title, description));
        String serviceEffect = scheduleAnnouncement || stationFacility ? "service-adjustment"
            : filedEffect(searchable, effects, ordered, structuredTripCancellation);
        // A reinstated train runs, though its "Train Cancellation" filing says otherwise.
        if (reinstated && "trip-cancellation".equals(serviceEffect)) serviceEffect = "service-adjustment";
        // Whatever the category, the effect is the one the words plainly state. A cancelled trip's notice is
        // about that trip, though it may say the next train is late.
        RegionalRailImpact.Stated stated = scheduleAnnouncement || stationFacility
            || "trip-cancellation".equals(serviceEffect)
                && (structuredTripCancellation || namesOneTrip(title, tripNumbers, lineIds.isEmpty() ? ALL_LINES : lineIds))
            ? null : RegionalRailImpact.stated(title, description);
        // Trains that pass a station close it and not the stretch its shuttle buses cover.
        List<String> notServed = stated != RegionalRailImpact.Stated.SKIPPED ? List.of()
            : RegionalReadingEvidence.stationsNotServed(title, description, lineIds, structuredStations);
        if (stated == RegionalRailImpact.Stated.SKIPPED && notServed.isEmpty()) stated = RegionalRailImpact.Stated.POSSIBLE;
        // Words that only hint at an impact, or a category claiming one the words do not state, show as a
        // possible impact: a new wording must not disappear, nor a wrong category be drawn.
        String filedEffect = serviceEffect;
        boolean unconfirmed = stated == RegionalRailImpact.Stated.POSSIBLE
            || stated == RegionalRailImpact.Stated.UNSTATED && RegionalRailImpact.severity(serviceEffect) > 0;
        // Added trains filed under "Train Delay" are a service adjustment, as retimings are.
        if (Set.of("delay", "unknown").contains(serviceEffect)
            && RegionalScheduleAnnouncement.addsServiceOnly(title, description)) {
            serviceEffect = "service-adjustment";
            unconfirmed = false;
        } else if (stated != null) {
            serviceEffect = stated.hold(serviceEffect);
        }
        if (!scheduleAnnouncement && !stationFacility && !"trip-cancellation".equals(serviceEffect)) {
            String resolution = resolutionEffect(title, description);
            if (resolution != null) {
                serviceEffect = resolution;
                unconfirmed = false;
            }
        }
        // A notice that says only where trains still run closes the rest of its line even when it never
        // says "no service": "GO trains will run between Guelph Central GO and Union Station" with GO
        // buses beyond Guelph Central (Dec. 12-13), or Stouffville trains turning back at Scarborough.
        // Trains that stop short of Union, buses, or "only" make it a closure; "trains will run between
        // Union and Aurora" alone may describe a timetable.
        RegionalRunningSections.Reading running = scheduleAnnouncement || stationFacility || "trip-cancellation".equals(serviceEffect)
            ? RegionalRunningSections.Reading.NONE : RegionalRunningSections.read(description, lineIds);
        if (running.clean() && !running.closed().isEmpty()
            && Set.of("service-adjustment", "delay", "unknown").contains(serviceEffect)
            && (running.only() || replacementService(searchable) != null
                || RegionalNetworkCatalog.route(lineIds.getFirst()).map(running::closesUnion).orElse(false))) {
            serviceEffect = "no-service";
            notServed = List.of();
            unconfirmed = false;
        }
        // A delay or closure of one timed trip ends with that trip. Metrolinx leaves such notices in
        // the feed with a rolling end ("Final - Train moving ..." stayed up 25 hours after the train
        // arrived), so the trip's own end bounds the window unless the notice states its dates.
        OffsetDateTime tripEnd = !textOverridesSourcePeriod
            && (unconfirmed || RegionalRailImpact.severity(serviceEffect) > 0)
            ? tripEnd(title, description, lineIds, earliest(publishedAt, sourceStartsAt)) : null;
        if (tripEnd != null && (endsAt == null || tripEnd.isBefore(endsAt))) endsAt = tripEnd;
        else tripEnd = null;
        String operatingChange = "trip-cancellation".equals(serviceEffect)
            ? "cancelled-trip"
            : searchable.contains("reduced speed") ? "reduced-speed" : null;
        String timing = startsAt == null
            ? (containsAny(searchable, PLANNED_PHRASES) ? "planned" : "unknown")
            : (startsAt.isAfter(OffsetDateTime.now(clock)) ? "planned"
                : endsAt != null && !endsAt.isAfter(OffsetDateTime.now(clock)) ? "ended" : "current");
        String cause = classifiedCause(searchable, ordered);
        String replacementService = stationFacility ? null : replacementService(searchable);
        Integer maximumDelayMinutes = maximumDelay(searchable);
        List<String> disruptedSpan = disruptedSpanStations(description, lineIds);
        // A one-train delay names its trip's terminals ("Stratford GO 6:16 AM - Union Station 8:47 AM");
        // they are where the trip runs, not where it is late, so they never bound its span.
        boolean oneTripDelay = "delay".equals(serviceEffect) && namesOneTrip(title, tripNumbers, lineIds);
        String lowerDescription = description.toLowerCase(Locale.CANADA);
        boolean continuingServiceClause = running.present()
            || lowerDescription.contains("trains run")
            || lowerDescription.contains("trains will run")
            || lowerDescription.contains("trains operate")
            || lowerDescription.contains("service continues");
        // "Trains will run between X and Y" in a closure notice closes the rest of the line. When the
        // running clause's ends are unclear the classifier claims no place, and a model reading decides.
        List<String> outsideRunning = "no-service".equals(serviceEffect) && running.clean()
            && disruptedSpan.isEmpty() ? running.closed() : List.of();
        List<String> spanStations = scheduleAnnouncement || stationFacility || "trip-cancellation".equals(serviceEffect)
            || !notServed.isEmpty() ? List.of()
            : !disruptedSpan.isEmpty() ? disruptedSpan
                : !outsideRunning.isEmpty() ? outsideRunning
                : "no-service".equals(serviceEffect) && continuingServiceClause ? List.of()
                    : spanStations(searchable, lineIds, !oneTripDelay);
        String scope = scheduleAnnouncement ? "corridor"
            : stationFacility ? (structuredStations.isEmpty() ? "unknown" : "listed-stations")
            : !notServed.isEmpty() ? "listed-stations"
            : scope(searchable, serviceEffect, lineIds, structuredStations, spanStations);
        if ("no-service".equals(serviceEffect) && continuingServiceClause
            && disruptedSpan.isEmpty() && outsideRunning.isEmpty() && notServed.isEmpty()) scope = "unknown";
        // One late train's remaining stops are a stretch of its line, not separate station problems.
        List<String> tripSpan = oneTripDelay && ("listed-stations".equals(scope) || "unknown".equals(scope))
            ? tripDelaySpan(title, description, lineIds, structuredStations) : List.of();
        if (!tripSpan.isEmpty()) {
            spanStations = tripSpan;
            scope = "segment-span";
        }
        Map<String, String> stationRoles = stationRoles(
            searchable, lineIds, serviceEffect, scope, replacementService, structuredStations
        );

        Map<String, List<String>> fieldSources = new LinkedHashMap<>();
        addSources(fieldSources, "lineIds", ordered, value -> !value.lineIds().isEmpty());
        addSources(fieldSources, "tripNumbers", ordered, value -> !value.tripNumbers().isEmpty());
        addSources(fieldSources, "stationIds", ordered, value -> !value.stationIds().isEmpty());
        if (textOverridesSourcePeriod) {
            addSources(fieldSources, "serviceDateRange", ordered,
                value -> value.title().equals(title) || riderDescription(title, value).equals(description));
        } else {
            addSources(fieldSources, "activePeriod", ordered,
                value -> value.startsAt() != null || value.endsAt() != null);
        }
        addSources(fieldSources, "title", ordered, value -> !value.title().isBlank() && value.title().equals(title));
        addSources(fieldSources, "description", ordered, value -> !value.description().isBlank() && riderDescription(title, value).equals(description));
        addSources(fieldSources, "classification", ordered, value -> true);
        if (scheduleAnnouncement) addSources(fieldSources, TIMETABLE_FIELD, ordered, value -> true);
        if (stationFacility) addSources(fieldSources, STATION_FACILITY_FIELD, ordered, value -> true);
        if (!tripSpan.isEmpty()) addSources(fieldSources, TRIP_SPAN_FIELD, ordered,
            value -> !value.stationIds().isEmpty() || structuredStations.isEmpty());
        if (tripEnd != null) addSources(fieldSources, "tripEnd", ordered, value -> value.title().equals(title));
        if (!outsideRunning.isEmpty() && outsideRunning.equals(spanStations)) {
            // Sections stated by the notice's running section; a model reading does not move them.
            addSources(fieldSources, RUNNING_SECTION_FIELD, ordered,
                value -> riderDescription(title, value).equals(description));
        }

        // The stations the notice says trains do not serve; a model reading does not move them.
        if (!notServed.isEmpty()) addSources(fieldSources, NOT_SERVED_FIELD, ordered, value -> true);

        List<RegionalAlertClassification.Impact> impacts = impacts(
            title, description, serviceEffect, scope, spanStations, notServed.isEmpty() ? structuredStations : notServed,
            startsAt, endsAt, activePeriodBasis, titleDates, bodyDates, ordered, publishedAt
        );
        if (tripEnd != null) impacts = endingBy(impacts, tripEnd);
        if (unconfirmed) {
            impacts = RegionalAlertExtractionPolicy.withUnconfirmedEffect(impacts,
                RegionalRailImpact.severity(filedEffect) > 0 ? filedEffect : "unknown", startsAt, endsAt,
                activePeriodBasis, stated == RegionalRailImpact.Stated.UNSTATED ? "source category" : "notice wording");
        }
        return new RegionalAlertClassification(
            primary.canonicalEventId(),
            ordered.stream().map(value -> new RegionalAlertClassification.SourceReference(
                value.record().sourceSystem(), value.record().sourceId())).toList(),
            lineIds, tripNumbers, timing, serviceEffect, operatingChange, scope, cause, replacementService,
            maximumDelayMinutes, title, description, startsAt, endsAt, activePeriodBasis,
            sourceStartsAt, sourceEndsAt, publishedAt,
            structuredStations, spanStations, Map.copyOf(stationRoles), Map.copyOf(fieldSources),
            primary.record().rawPayload(), impacts, attributed.attribution()
        );
    }

    /** Every date starts once the weekend has ended and covers only weekdays. */
    private static boolean laterWeekdays(
        List<RegionalAlertTextDateParser.DateRange> dates, RegionalAlertTextDateParser.DateRange weekend
    ) {
        return dates.stream().allMatch(date -> !date.start().isBefore(weekend.endExclusive())
            && date.start().atZoneSameInstant(TORONTO_ZONE).toLocalDate()
                .datesUntil(date.endExclusive().atZoneSameInstant(TORONTO_ZONE).toLocalDate())
                .noneMatch(day -> day.getDayOfWeek().getValue() >= 6));
    }

    /** fieldSources key marking a span drawn from one late trip's listed stops. */
    static final String TRIP_SPAN_FIELD = "tripSpan";

    /**
     * fieldSources key marking a timetable announcement ({@link RegionalScheduleAnnouncement}): a
     * Service Notice by rule, whatever Metrolinx's delay category or a model reading says.
     */
    static final String TIMETABLE_FIELD = "timetableAnnouncement";

    /**
     * fieldSources key marking a notice about a station's facilities ({@link RegionalStationFacility}): no
     * closure, delay, or advisory by rule, so it is not sent to the model and no reading changes it.
     */
    static final String STATION_FACILITY_FIELD = "stationFacility";

    /** A notice about one train: one listed trip number, or none and a timed trip in the title. */
    static boolean namesOneTrip(String title, List<String> tripNumbers, List<String> lineIds) {
        return tripNumbers.size() == 1 || tripNumbers.isEmpty() && titledTrip(title, lineIds) != null;
    }

    /** Whether the title names one timed trip, so the notice's end is bounded by that train's arrival (tripEnd). */
    static boolean titleNamesTimedTrip(String title, String lineId) {
        return title != null && lineId != null && titledTrip(title, List.of(lineId)) != null;
    }

    /** A trip named by its ends and their clock times, as titles name one: "Bramalea GO 06:56 - Union Station 07:35". */
    record TitledTrip(String fromStationId, LocalTime departs, String toStationId, LocalTime arrives) {}

    /**
     * The trip the title names on the line: the station just before its departure time and the one before its
     * arrival time. Null when the title names no timed trip or either end is not one of the line's stations.
     */
    static TitledTrip titledTripEnds(String title, String lineId) {
        if (title == null || lineId == null) return null;
        List<String> lineIds = List.of(lineId);
        Matcher trip = titledTrip(title, lineIds);
        if (trip == null) return null;
        List<String> origins = mentionedStations(title.substring(0, trip.start()), lineIds);
        LocalTime departs = clockTime(trip.group(1), trip.group(2), trip.group(3));
        LocalTime arrives = clockTime(trip.group(5), trip.group(6), trip.group(7));
        if (origins.isEmpty() || departs == null || arrives == null) return null;
        String from = origins.getLast();
        String to = mentionedStations(trip.group(4), lineIds).getFirst();
        return from.equals(to) ? null : new TitledTrip(from, departs, to, arrives);
    }

    /** The title's timed trip, whose destination station follows the departure time; null if none. */
    private static Matcher titledTrip(String title, List<String> lineIds) {
        Matcher trip = TRIP_TIMES.matcher(title);
        while (trip.find()) {
            // "9:00 PM - 11:00 PM" is a time window, not a trip: a trip names its destination.
            if (!mentionedStations(trip.group(4), lineIds).isEmpty()) return trip;
        }
        return null;
    }

    /**
     * A one-trip delay notice lists the stops the late train still has to serve ("Stops": Acton, Guelph
     * Central, Kitchener) and says where it is held ("delayed 47 minutes at Georgetown GO"). Together
     * they bound the stretch of line that train covers late: Georgetown to Kitchener. Without listed
     * stops, the stretch runs from where it is held to the titled trip's destination. Empty unless the
     * notice is on one line, every listed stop is on it, and at least two stations bound the stretch.
     */
    private List<String> tripDelaySpan(
        String title, String description, List<String> lineIds, List<String> structuredStations
    ) {
        if (lineIds.size() != 1) return List.of();
        RegionalNetworkCatalog.Route route = RegionalNetworkCatalog.route(lineIds.getFirst()).orElse(null);
        if (route == null || !route.stationIds().containsAll(structuredStations)) return List.of();
        Set<String> stations = new LinkedHashSet<>(structuredStations);
        for (String sentence : description.split("[.;\\n]")) {
            if (!LATE_TRAIN_SENTENCE.matcher(sentence).find()) continue;
            Matcher location = DELAY_LOCATION.matcher(sentence);
            String held = null;
            while (held == null && location.find()) {
                List<String> named = mentionedStations(location.group(1), lineIds);
                if (!named.isEmpty()) held = named.getFirst();
            }
            if (held != null) {
                stations.add(held);
                break;
            }
        }
        if (structuredStations.isEmpty() && stations.size() == 1) {
            Matcher trip = titledTrip(title, lineIds);
            if (trip != null) stations.add(mentionedStations(trip.group(4), lineIds).getFirst());
        }
        if (stations.size() < 2) return List.of();
        List<Integer> indexes = stations.stream().map(route.stationIds()::indexOf).sorted().toList();
        return List.of(route.stationIds().get(indexes.getFirst()), route.stationIds().get(indexes.getLast()));
    }

    /**
     * When the title names one timed trip, the end of the run of that trip that had not finished when
     * the notice appeared: its scheduled arrival, plus the largest delay the notice states, plus a
     * grace period. Null when the title names no timed trip or nothing dates the notice.
     */
    private static OffsetDateTime tripEnd(
        String title, String description, List<String> lineIds, OffsetDateTime noticedAt
    ) {
        if (noticedAt == null) return null;
        Matcher trip = titledTrip(title, lineIds);
        if (trip == null) return null;
        LocalTime departure = clockTime(trip.group(1), trip.group(2), trip.group(3));
        LocalTime arrival = clockTime(trip.group(5), trip.group(6), trip.group(7));
        if (departure == null || arrival == null) return null;
        Duration allowance = statedDelay(title + ". " + description).plus(TRIP_END_GRACE);
        LocalDate noticed = noticedAt.atZoneSameInstant(TORONTO_ZONE).toLocalDate();
        for (int days = -1; days <= 1; days++) {
            LocalDate departs = noticed.plusDays(days);
            LocalDate arrives = arrival.isBefore(departure) ? departs.plusDays(1) : departs;
            OffsetDateTime end = arrival.atDate(arrives).atZone(TORONTO_ZONE).plus(allowance).toOffsetDateTime();
            if (end.isAfter(noticedAt)) return end;
        }
        return null;
    }

    private static LocalTime clockTime(String hours, String minutes, String meridiem) {
        int hour = Integer.parseInt(hours);
        int minute = Integer.parseInt(minutes);
        if (meridiem != null) {
            if (hour < 1 || hour > 12) return null;
            hour = hour % 12 + ("p".equalsIgnoreCase(meridiem) ? 12 : 0);
        }
        return hour > 23 || minute > 59 ? null : LocalTime.of(hour, minute);
    }

    private static Duration statedDelay(String text) {
        Matcher amount = DELAY_AMOUNT.matcher(text);
        Duration longest = Duration.ZERO;
        while (amount.find()) {
            long value = Long.parseLong(amount.group(1));
            Duration delay = amount.group(2).toLowerCase(Locale.CANADA).startsWith("h")
                ? Duration.ofHours(value) : Duration.ofMinutes(value);
            if (delay.compareTo(longest) > 0) longest = delay;
        }
        return longest.compareTo(LONGEST_TRIP_DELAY) > 0 ? LONGEST_TRIP_DELAY : longest;
    }

    private static OffsetDateTime earliest(OffsetDateTime first, OffsetDateTime second) {
        if (first == null) return second;
        return second == null || first.isBefore(second) ? first : second;
    }

    /** Impacts ending no later than {@code end}; one starting after it is dropped. */
    private static List<RegionalAlertClassification.Impact> endingBy(
        List<RegionalAlertClassification.Impact> impacts, OffsetDateTime end
    ) {
        return impacts.stream()
            .filter(impact -> impact.start() == null || impact.start().isBefore(end))
            .map(impact -> impact.endExclusive() != null && !impact.endExclusive().isAfter(end) ? impact
                : new RegionalAlertClassification.Impact(impact.id(), impact.serviceEffect(), impact.scope(),
                    impact.stationIds(), impact.start(), end, impact.basis(), impact.evidence(), impact.uncertainty()))
            .toList();
    }

    /**
     * The effect Metrolinx filed the notice under, before its words are read. A category or GTFS-RT effect
     * is a claim about the notice, often a wrong one; {@link RegionalRailImpact#stated} has the last word.
     */
    private String filedEffect(
        String searchable, Set<String> effects, List<Evidence> evidence, boolean structuredTripCancellation
    ) {
        // The rider-alert category identifies a single scheduled trip even if a correlated
        // GTFS alert uses the broader NO_SERVICE effect for that same train.
        if (structuredTripCancellation) return "trip-cancellation";
        if (effects.stream().anyMatch(NO_SERVICE_EFFECTS::contains)) return "no-service";
        if (containsAny(searchable, TRIP_CANCELLATION_PHRASES)) return "trip-cancellation";
        if (effects.stream().anyMatch(DELAY_EFFECTS::contains) || evidence.stream().anyMatch(value ->
            (value.category() + " " + value.subcategory()).toLowerCase(Locale.CANADA).contains("delay"))) {
            return "delay";
        }
        return effects.stream().anyMatch(MODIFIED_SERVICE_EFFECTS::contains)
            || containsAny(searchable, SERVICE_ADJUSTMENT_PHRASES) ? "service-adjustment" : "unknown";
    }

    /**
     * A resolution notice reports that an incident ended; it is not itself a disruption.
     * Returns service-resumed, service-recovering when residual effects are possible, or null.
     */
    private String resolutionEffect(String title, String description) {
        if (!RESOLUTION_TITLE.matcher(title).find()) return null;
        String body = description.toLowerCase(Locale.CANADA);
        boolean resolved = containsAny(body, RESOLUTION_PHRASES)
            || RESOLVED.matcher(UNTIL_CLAUSE.matcher(body).replaceAll(" ")).find();
        if (!resolved || containsAny(body, CONTINUING_IMPACT_PHRASES)) return null;
        // The title still names what is over ("Final - Milton - Trains bypassing Lisgar GO").
        return switch (RegionalRailImpact.stated("", description)) {
            case SUSPENDED, SKIPPED -> null;
            // "Expect delays as we work to get back to our regular schedule."
            case LATE -> "service-recovering";
            default -> containsAny(body, RESIDUAL_PHRASES) ? "service-recovering" : "service-resumed";
        };
    }

    private String scope(
        String searchable,
        String serviceEffect,
        List<String> lineIds,
        List<String> structuredStations,
        List<String> spanStations
    ) {
        if ("trip-cancellation".equals(serviceEffect)) return "scheduled-trip";
        boolean corridorLanguage = searchable.contains("entire corridor")
            || searchable.contains("across the corridor")
            || searchable.contains("full route")
            || searchable.matches("(?s).*no (?:go )?train service on (?:the )?.+ line.*")
            || searchable.matches("(?s).*no (?:go )?train service (?:across|along) (?:the )?.+ line.*")
            || namesWholeRouteClosure(searchable, lineIds)
            || spansFullRoute(lineIds, spanStations);
        if (corridorLanguage) return "corridor";
        if (RegionalSpans.valid(spanStations)) return "segment-span";
        if (!structuredStations.isEmpty()) return "listed-stations";
        if ("delay".equals(serviceEffect) && searchable.contains("corridor")) return "corridor";
        return "unknown";
    }

    /** "No GO train service on Lakeshore East" names the route without the word "line". */
    private boolean namesWholeRouteClosure(String searchable, List<String> lineIds) {
        return lineIds.stream()
            .map(RegionalNetworkCatalog::route)
            .flatMap(java.util.Optional::stream)
            .map(route -> Pattern.quote(route.name().toLowerCase(Locale.CANADA)))
            .anyMatch(name -> searchable.matches("(?s).*no (?:go )?train service on (?:the )?" + name + "\\b.*"));
    }

    private boolean spansFullRoute(List<String> lineIds, List<String> spanStations) {
        if (spanStations.size() != 2) return false;
        Set<String> endpoints = Set.copyOf(spanStations);
        return lineIds.stream()
            .map(RegionalNetworkCatalog::route)
            .flatMap(java.util.Optional::stream)
            .anyMatch(route -> endpoints.equals(Set.of(route.stationIds().getFirst(), route.stationIds().getLast())));
    }

    /**
     * @param fromMentions when no clause states the span, bound it by the first and last stations the
     *     notice mentions; off for one-train delays, whose mentions are mostly the trip's terminals
     */
    private List<String> spanStations(String searchable, List<String> lineIds, boolean fromMentions) {
        if (!(searchable.contains(" between ") || searchable.contains(" from "))) return List.of();
        // The clause that states the span ("between X and Y") names its endpoints. Stations named
        // elsewhere, such as stops a replacement bus skips, must not stretch or shrink the span.
        for (String clause : searchable.split("[.;\\n]")) {
            int marker = clause.indexOf(" between ");
            if (marker < 0) marker = clause.indexOf(" from ");
            if (marker < 0) continue;
            List<String> named = mentionedStations(clause.substring(marker), lineIds);
            if (named.size() >= 2) return List.of(named.getFirst(), named.get(1));
        }
        if (!fromMentions) return List.of();
        Set<String> skipped = Set.copyOf(skippedStations(searchable, lineIds));
        List<String> mentioned = new ArrayList<>();
        for (String lineId : lineIds) {
            RegionalNetworkCatalog.Route route = RegionalNetworkCatalog.route(lineId).orElse(null);
            if (route == null) continue;
            route.stationIds().stream()
                .sorted(Comparator.comparingInt(String::length).reversed())
                .filter(stationId -> stationMentioned(searchable, stationId))
                .filter(stationId -> !skipped.contains(stationId))
                .sorted(Comparator.comparingInt(stationId -> stationMentionIndex(searchable, stationId)))
                .forEach(stationId -> {
                    if (!mentioned.contains(stationId)) mentioned.add(stationId);
                });
        }
        return mentioned.size() >= 2 ? List.of(mentioned.getFirst(), mentioned.getLast()) : List.of();
    }

    /** Every section a "no service between X and Y" clause closes, as span pairs. */
    private List<String> disruptedSpanStations(String description, List<String> lineIds) {
        List<List<String>> sections = new ArrayList<>();
        for (String clause : description.toLowerCase(Locale.CANADA).split("[.;\\n]")) {
            if (!(clause.contains("no service") || clause.contains("no go train service")
                || clause.contains("no train service") || clause.contains("closed between"))) continue;
            // A positive-service clause can mention the same endpoints. Only bind stations
            // in the clause that states the disruption.
            if (clause.contains("trains run") || clause.contains("trains operate")) continue;
            List<String> mentioned = mentionedStations(clause, lineIds);
            if (mentioned.size() < 2) continue;
            List<String> section = List.of(mentioned.getFirst(), mentioned.get(1));
            // Both ends must lie on one of the notice's lines, or the pair names no section.
            if (RegionalSpans.route(lineIds, section).isPresent() && !sections.contains(section)) sections.add(section);
        }
        return RegionalSpans.normalize(lineIds, sections);
    }

    /** fieldSources key marking sections derived from where the notice says trains still run. */
    static final String RUNNING_SECTION_FIELD = "runningSection";
    /** fieldSources key marking a closure at the stations the notice says trains pass without stopping. */
    static final String NOT_SERVED_FIELD = "stationsNotServed";

    static List<String> mentionedStations(String clause, List<String> lineIds) {
        List<String> mentioned = new ArrayList<>();
        for (String lineId : lineIds) {
            RegionalNetworkCatalog.route(lineId).ifPresent(route -> route.stationIds().stream()
                .filter(stationId -> stationMentioned(clause, stationId))
                .forEach(stationId -> {
                    if (!mentioned.contains(stationId)) mentioned.add(stationId);
                }));
        }
        mentioned.sort(Comparator.comparingInt(stationId -> stationMentionIndex(clause, stationId)));
        return mentioned;
    }

    private List<RegionalAlertClassification.Impact> impacts(
        String title, String description, String serviceEffect, String scope,
        List<String> spanStations, List<String> structuredStations,
        OffsetDateTime startsAt, OffsetDateTime endsAt, String basis,
        List<RegionalAlertTextDateParser.DateRange> titleDates,
        List<RegionalAlertTextDateParser.DateRange> bodyDates,
        List<Evidence> evidence, OffsetDateTime publishedAt
    ) {
        List<RegionalAlertClassification.Impact> result = new ArrayList<>();
        List<RegionalAlertTextDateParser.DateRange> windows = new ArrayList<>();
        if (!titleDates.isEmpty()) windows.add(titleDates.getFirst());
        else if (bodyDates.size() == 1) windows.add(bodyDates.getFirst());
        else if (!bodyDates.isEmpty() && bodyDates.stream().allMatch(range ->
            range.start().equals(bodyDates.getFirst().start())
                && range.endExclusive().equals(bodyDates.getFirst().endExclusive()))) windows.add(bodyDates.getFirst());
        if (windows.isEmpty() && bodyDates.isEmpty() && "source-active-period".equals(basis)) {
            evidence.stream().flatMap(item -> item.periods().stream()).distinct()
                .sorted(Comparator.comparing(RegionalAlertTextDateParser.DateRange::start))
                .forEach(windows::add);
        }
        if (windows.isEmpty() && bodyDates.isEmpty() && startsAt != null && endsAt != null) {
            windows.add(new RegionalAlertTextDateParser.DateRange(startsAt, endsAt, 0, 0));
        }
        List<String> stations = "segment-span".equals(scope) ? spanStations : structuredStations;
        int index = 0;
        for (var window : windows) {
            result.add(new RegionalAlertClassification.Impact(
                "window-" + index++, serviceEffect, scope, stations, window.start(),
                window.endExclusive(), basis, "explicit service window", null
            ));
        }
        if (windows.isEmpty() && bodyDates.isEmpty() && (startsAt != null || endsAt != null)
            && ("no-service".equals(serviceEffect) || "delay".equals(serviceEffect))) {
            result.add(new RegionalAlertClassification.Impact("partial-window", serviceEffect,
                scope, stations, startsAt, endsAt, basis, "partial source period",
                startsAt == null ? "Start timing not verified" : "End timing not verified"));
        }
        if (result.isEmpty() && ("no-service".equals(serviceEffect) || "delay".equals(serviceEffect))) {
            result.add(new RegionalAlertClassification.Impact("timing-unknown", serviceEffect,
                scope, stations, null, null, "unknown", "notice wording", "Timing not verified"));
        }
        // The relative phrase identifies a possible earlier effect, but contains no hour.
        if (description.toLowerCase(Locale.CANADA).matches("(?s).*\\blate[ -]evening tonight\\b.*")) {
            var publicationDate = publishedAt == null ? null
                : publishedAt.atZoneSameInstant(TORONTO_ZONE).toLocalDate();
            result.add(new RegionalAlertClassification.Impact("late-evening", serviceEffect,
                scope, stations, null, publicationDate == null ? null
                    : publicationDate.plusDays(1).atStartOfDay(TORONTO_ZONE).toOffsetDateTime(),
                "relative-imprecise", "late-evening tonight",
                publishedAt == null ? "Publication time unavailable; timing uncertain"
                    : "Earlier start on " + publicationDate + "; exact time unknown"));
        }
        // A separate timetable clause is retained as linked classification evidence. It
        // remains a Service Notice and cannot extend the closure or create an overlay.
        for (var date : bodyDates) {
            // Whole days: a window that ends at a stated time still covers its last day's date.
            boolean covered = windows.stream().anyMatch(window -> !date.start().isBefore(window.start())
                && !date.endExclusive().isAfter(RegionalAlertTextDateParser.lastServiceDay(window.endExclusive())
                    .plusDays(1).atStartOfDay(TORONTO_ZONE).toOffsetDateTime()));
            if (covered) continue;
            String nearby = description.substring(Math.max(0, date.from() - 70),
                Math.min(description.length(), date.to() + 110)).toLowerCase(Locale.CANADA);
            if (nearby.matches("(?s).*(?:schedule|timetable|adjust|resume|return).*")) {
                result.add(new RegionalAlertClassification.Impact("timetable-" + index++,
                    "service-adjustment", "corridor", List.of(), date.start(), date.endExclusive(),
                    "text-date-range", "timetable clause", null));
            } else {
                result.add(new RegionalAlertClassification.Impact("unresolved-" + index++,
                    serviceEffect, "unknown", List.of(), date.start(), date.endExclusive(),
                    "text-date-range", "unbound date clause", "Scope and effect uncertain"));
            }
        }
        return List.copyOf(result);
    }

    private static boolean stationMentioned(String searchable, String stationId) {
        String name = RegionalNetworkCatalog.station(stationId).map(station -> station.name()).orElse(stationId);
        return stationPhraseIndex(searchable, name) >= 0
            || stationPhraseIndex(searchable, stationId.replace('-', ' ')) >= 0;
    }

    private static int stationMentionIndex(String searchable, String stationId) {
        String name = RegionalNetworkCatalog.station(stationId).map(station -> station.name()).orElse(stationId);
        int nameIndex = stationPhraseIndex(searchable, name);
        int idIndex = stationPhraseIndex(searchable, stationId.replace('-', ' '));
        if (nameIndex < 0) return idIndex;
        return idIndex < 0 ? nameIndex : Math.min(nameIndex, idIndex);
    }

    private static int stationPhraseIndex(String searchable, String phrase) {
        if (searchable == null || phrase == null || phrase.isBlank()) return -1;
        Matcher matcher = Pattern.compile(
            "(?<![\\p{L}\\p{N}])" + Pattern.quote(phrase.trim()) + "(?![\\p{L}\\p{N}])",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE
        ).matcher(searchable);
        return matcher.find() ? matcher.start() : -1;
    }

    private RegionalNormalizedAlert normalized(
        RegionalAlertClassification classification,
        RegionalAlertClassification.Impact impact,
        RegionalNetworkCatalog.Route route,
        String impactKind,
        List<String> stationIds,
        OffsetDateTime sourceUpdatedAt
    ) {
        RegionalAlertClassification.SourceReference primary = classification.sources().getFirst();
        String title = EnglishClockTextFormatter.toTwelveHourClock(classification.title().trim());
        String description = EnglishClockTextFormatter.toTwelveHourClock(classification.description().trim());
        String cause = firstNonBlank(humanize(classification.cause()), "Metrolinx service update");
        // Provenance is decided here, once, and stored as the kind: every other feature reads the kind.
        String kind = "suspension".equals(impactKind) && RegionalPlannedWork.planned(
            classification.publishedAt(), impact.start(), title, description, cause) ? "planned-closure" : impactKind;
        return new RegionalNormalizedAlert(
            "regional-" + safeId(classification.canonicalEventId()) + "-" + route.number().toLowerCase(Locale.CANADA)
                + ("window-0".equals(impact.id()) ? "" : "-" + impact.id()),
            primary.sourceSystem(), primary.sourceId(), route.id(), kind,
            title,
            "advisory".equals(impactKind)
                ? firstNonBlank(impact.uncertainty(), "service-recovering".equals(impact.serviceEffect())
                    ? "Residual delays possible" : "Service timing or scope unverified")
                    + ". " + description
                : description,
            cause,
            impact.start(), impact.endExclusive(), sourceUpdatedAt,
            "segment-span".equals(impact.scope()) ? List.copyOf(new LinkedHashSet<>(stationIds)) : stationIds,
            "advisory".equals(impactKind) || "unknown".equals(impact.scope()) ? List.of()
                // No service at a line's end, whoever placed it, also closes the track to the first station still
                // served. The alert keeps naming only the closed stations: that station has trains.
                : stationOnly(classification, impact, stationIds) ? "no-service".equals(impact.serviceEffect())
                    ? RegionalSpans.segmentIds(route.id(), RegionalSpans.endSections(route, stationIds)) : List.of()
                : "segment-span".equals(impact.scope()) ? RegionalSpans.segmentIds(route.id(), stationIds)
                : RegionalNetworkCatalog.segmentIds(route.id(), stationIds),
            impact.basis(),
            classification.primaryRawPayload(), classification.replacementService(),
            classification.maximumDelayMinutes(), classification.publishedAt()
        );
    }

    /**
     * Listed stops are closures at those stations ("No GO Transit service at this station"), so
     * the track between them stays open. Two stops with "between" wording still bound a span.
     */
    private static boolean stationOnly(
        RegionalAlertClassification classification,
        RegionalAlertClassification.Impact impact,
        List<String> stationIds
    ) {
        if (!"listed-stations".equals(impact.scope())) return false;
        String text = (classification.title() + " " + classification.description()).toLowerCase(Locale.CANADA);
        return !(stationIds.size() == 2 && BETWEEN_STATIONS.matcher(text).find());
    }

    private List<String> scopedStations(
        RegionalAlertClassification classification,
        RegionalAlertClassification.Impact impact,
        RegionalNetworkCatalog.Route route
    ) {
        if ("segment-span".equals(impact.scope())) {
            // Keep each section whose ends lie on this route, as span pairs.
            return RegionalSpans.flatten(RegionalSpans.pairs(impact.stationIds()).stream()
                .filter(route.stationIds()::containsAll).toList());
        }
        List<String> candidates = "listed-stations".equals(impact.scope()) ? impact.stationIds() : List.of();
        return List.copyOf(new LinkedHashSet<>(candidates.stream().filter(route.stationIds()::contains).toList()));
    }

    private Map<String, String> stationRoles(
        String searchable,
        List<String> lineIds,
        String serviceEffect,
        String scope,
        String replacementService,
        List<String> structuredStations
    ) {
        Map<String, String> roles = new LinkedHashMap<>();
        String structuredRole = "corridor".equals(scope) && "no-service".equals(serviceEffect)
            && replacementService != null ? "replacement-served" : "affected";
        structuredStations.forEach(stationId -> roles.put(stationId, structuredRole));
        if (replacementService == null) return roles;
        skippedStations(searchable, lineIds).forEach(stationId -> roles.put(stationId, "replacement-excluded"));
        return roles;
    }

    private static final List<String> SKIPPED_STOP_MARKERS = List.of(
        "not serve", "not stop", "not stopping", "except", "bypass"
    );

    /** Stations named after "will not stop at", "does not serve", "except" or "bypass" in a sentence. */
    static List<String> skippedStations(String searchable, List<String> lineIds) {
        List<String> skipped = new ArrayList<>();
        for (String clause : searchable.toLowerCase(Locale.CANADA).split("[.;\\n]")) {
            int marker = SKIPPED_STOP_MARKERS.stream().mapToInt(clause::indexOf)
                .filter(index -> index >= 0).min().orElse(-1);
            if (marker < 0) continue;
            mentionedStations(clause.substring(marker), lineIds).stream()
                .filter(stationId -> !skipped.contains(stationId))
                .forEach(skipped::add);
        }
        return List.copyOf(skipped);
    }

    private String dashboardImpactKind(RegionalAlertClassification.Impact impact) {
        if ("service-adjustment".equals(impact.serviceEffect())
            || "trip-cancellation".equals(impact.serviceEffect())
            || "service-resumed".equals(impact.serviceEffect())) return null;
        // Residual effects are possible but unverified: caution without an overlay, commute impact, or push.
        if ("service-recovering".equals(impact.serviceEffect())) return "advisory";
        if (impact.uncertainty() != null || "unknown".equals(impact.scope())) return "advisory";
        // An incident until normalization finds it is planned work (RegionalPlannedWork).
        if ("no-service".equals(impact.serviceEffect())) return "suspension";
        if ("delay".equals(impact.serviceEffect())) return "delay";
        return null;
    }

    private String canonicalEventId(MetrolinxFetchedRecord record, boolean upExpress) {
        Matcher rest = REST_NUMERIC_ID.matcher(record.sourceId());
        Matcher numeric = NUMERIC_ID.matcher(record.sourceId());
        String id;
        if (rest.matches()) id = rest.group(1);
        else if ((MetrolinxSourceSystem.GO_GTFS_ALERTS.equals(record.sourceSystem())
            || MetrolinxSourceSystem.UP_GTFS_ALERTS.equals(record.sourceSystem())) && numeric.matches()) {
            id = numeric.group(1);
        }
        else id = sourceAbbreviation(record.sourceSystem()) + "-" + safeId(record.sourceId());
        return (upExpress ? "up-" : "go-") + id;
    }

    private int sourcePriority(Evidence evidence) {
        return switch (evidence.record().sourceSystem()) {
            case MetrolinxSourceSystem.GO_SERVICE_ALERTS -> 0;
            case MetrolinxSourceSystem.GO_INFORMATION_ALERTS -> 1;
            case MetrolinxSourceSystem.GO_MARKETING_ALERTS -> 2;
            case MetrolinxSourceSystem.GO_GTFS_ALERTS, MetrolinxSourceSystem.UP_GTFS_ALERTS -> 3;
            default -> 0;
        };
    }

    private String sourceCause(List<Evidence> evidence) {
        return evidence.stream().map(Evidence::cause).filter(value -> !value.isBlank())
            .map(this::humanize).findFirst()
            .orElseGet(() -> evidence.stream().map(Evidence::subcategory).filter(value -> !value.isBlank())
                .findFirst().orElse(""));
    }

    private String classifiedCause(String searchable, List<Evidence> evidence) {
        if (searchable.contains("crew constraint")) return "crew constraints";
        if (searchable.contains("operational issue")) return "operational issue";
        if (searchable.contains("track condition")) return "track conditions";
        if (searchable.contains("construction")
            || evidence.stream().anyMatch(value -> "CONSTRUCTION".equals(value.cause()))) {
            return "construction";
        }
        return sourceCause(evidence);
    }

    private String trimRiderBoilerplate(String value) {
        if (value == null || value.isBlank()) return value == null ? "" : value.trim();
        String lower = value.toLowerCase(Locale.CANADA);
        int cutoff = lower.indexOf("subscribe to on the go alerts");
        if (cutoff < 0) cutoff = lower.indexOf("sign up for on the go alerts");
        return (cutoff < 0 ? value : value.substring(0, cutoff)).trim();
    }

    private String replacementService(String searchable) {
        if (searchable.contains("go buses replace") || searchable.contains("go bus service will replace")
            || searchable.contains("go buses will replace") || searchable.contains("go buses will run")
            || searchable.contains("go buses will serve")
            // "There will be select GO buses running between Stratford or Kitchener GO and ..."
            || searchable.contains("go buses running between") || searchable.contains("go buses are running")
            // "GO buses will depart Unionville GO running direct to Hwy 407 Bus Terminal"
            || searchable.contains("go buses will depart")) return "go-bus";
        if (searchable.contains("buses replace trains") || searchable.contains("bus service replaces train")) return "bus";
        return null;
    }

    private Integer maximumDelay(String searchable) {
        Matcher matcher = MAXIMUM_DELAY.matcher(searchable);
        return matcher.find() ? Integer.valueOf(matcher.group(1)) : null;
    }

    private String lineIdFromGtfsRoute(String routeId) {
        if (routeId == null || routeId.isBlank()) return null;
        String[] candidates = routeId.trim().toUpperCase(Locale.CANADA).split("[-_:]");
        for (int index = candidates.length - 1; index >= 0; index--) {
            String lineId = RegionalNetworkCatalog.lineIdForSourceCode(candidates[index]).orElse(null);
            if (lineId != null) return lineId;
        }
        return RegionalNetworkCatalog.lineIdForSourceCode(routeId).orElse(null);
    }

    private void addSources(
        Map<String, List<String>> target,
        String field,
        List<Evidence> evidence,
        java.util.function.Predicate<Evidence> predicate
    ) {
        List<String> sources = evidence.stream().filter(predicate)
            .map(value -> value.record().sourceSystem() + ":" + value.record().sourceId()).toList();
        if (!sources.isEmpty()) target.put(field, sources);
    }

    private String firstValue(
        List<Evidence> evidence,
        java.util.function.Function<Evidence, String> getter,
        String fallback
    ) {
        return evidence.stream().map(getter).filter(value -> value != null && !value.isBlank()).findFirst().orElse(fallback);
    }

    private boolean containsAny(String searchable, List<String> phrases) {
        return phrases.stream().anyMatch(searchable::contains);
    }

    private JsonNode parse(String rawPayload) {
        try {
            return objectMapper.readTree(rawPayload);
        } catch (Exception exception) {
            throw new IllegalArgumentException("Unable to parse Metrolinx alert record", exception);
        }
    }

    private List<String> values(JsonNode array, String field) {
        return elements(array).stream().map(node -> text(node, field)).filter(value -> !value.isBlank()).toList();
    }

    private List<JsonNode> elements(JsonNode array) {
        if (array == null || !array.isArray()) return List.of();
        List<JsonNode> values = new ArrayList<>();
        array.forEach(values::add);
        return List.copyOf(values);
    }

    private String translation(JsonNode translatedString, String fallback) {
        List<JsonNode> translations = elements(translatedString.path("translation"));
        return translations.stream().filter(node -> "en".equalsIgnoreCase(text(node, "language")))
            .map(node -> text(node, "text")).filter(value -> !value.isBlank()).findFirst()
            .orElseGet(() -> translations.stream().map(node -> text(node, "text"))
                .filter(value -> !value.isBlank()).findFirst().orElse(fallback));
    }

    private OffsetDateTime parseMetrolinxDateTime(String value) {
        if (value == null || value.isBlank()) return null;
        try {
            LocalDateTime local = LocalDateTime.parse(value.trim(), METROLINX_DATE_TIME);
            List<ZoneOffset> offsets = TORONTO_ZONE.getRules().getValidOffsets(local);
            return offsets.size() == 1 ? OffsetDateTime.of(local, offsets.getFirst()) : null;
        } catch (DateTimeParseException ignored) {
            return null;
        }
    }

    private OffsetDateTime epoch(JsonNode value) {
        if (value == null || value.isNull() || !value.canConvertToLong()) return null;
        long seconds = value.asLong();
        return seconds <= 0 ? null : OffsetDateTime.ofInstant(Instant.ofEpochSecond(seconds), ZoneOffset.UTC);
    }

    private String text(JsonNode node, String field) {
        JsonNode value = node == null ? null : node.get(field);
        return value == null || value.isNull() ? "" : value.asText("").trim();
    }

    private String humanize(String value) {
        if (value == null || value.isBlank()) return "";
        String lower = value.toLowerCase(Locale.CANADA).replace('_', ' ');
        return Character.toUpperCase(lower.charAt(0)) + lower.substring(1);
    }

    private String firstNonBlank(String first, String fallback) {
        return first == null || first.isBlank() ? fallback : first;
    }

    private String sourceAbbreviation(String sourceSystem) {
        return switch (sourceSystem) {
            case MetrolinxSourceSystem.GO_SERVICE_ALERTS -> "service";
            case MetrolinxSourceSystem.GO_INFORMATION_ALERTS -> "information";
            case MetrolinxSourceSystem.GO_MARKETING_ALERTS -> "marketing";
            case MetrolinxSourceSystem.GO_GTFS_ALERTS -> "gtfs";
            case MetrolinxSourceSystem.UP_GTFS_ALERTS -> "gtfs";
            default -> "source";
        };
    }

    private String safeId(String sourceId) {
        String sanitized = sourceId == null ? "unknown" : sourceId.replaceAll("[^A-Za-z0-9_-]", "-");
        return sanitized.isBlank() ? "unknown" : sanitized;
    }

    private record Evidence(
        String canonicalEventId,
        MetrolinxFetchedRecord record,
        boolean namesRoute,
        List<String> lineIds,
        List<String> stationIds,
        List<String> tripNumbers,
        String title,
        String description,
        String category,
        String subcategory,
        String effect,
        String cause,
        OffsetDateTime startsAt,
        OffsetDateTime endsAt,
        OffsetDateTime publishedAt,
        List<RegionalAlertTextDateParser.DateRange> periods
    ) {}
}
