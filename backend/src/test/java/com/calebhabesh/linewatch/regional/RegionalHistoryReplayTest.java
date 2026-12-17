package com.calebhabesh.linewatch.regional;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Replays production's GO/UP notice history through today's classification, stored model readings,
 * normalization and projection, and writes what each tick would draw. Run it at HEAD and again with a
 * change, then compare the two outputs: the change should alter only the events it means to. Opt-in, so
 * CI never needs production data:
 *
 * <pre>
 * mvn -f backend/pom.xml -Dtest=RegionalHistoryReplayTest -Dsurefire.failIfNoSpecifiedTests=false \
 *     -Dregional.replay.export=&lt;export dir&gt; [-Dregional.replay.label=head] \
 *     [-Dregional.replay.baseline=target/regional-replay/head.jsonl] test
 * </pre>
 *
 * <p>Optional: {@code regional.replay.from} and {@code .to} (a Toronto date such as {@code 2026-12-15}, or
 * an ISO instant), {@code .step} (default {@code PT30M}), {@code .readings=false} (classifier only), and
 * {@code .out} (default {@code target/regional-replay}). Output: {@code <label>.jsonl}, one line per
 * alert per unbroken run of identical state, and {@code <label>.md}, a summary that, with a baseline,
 * lists every alert whose rows changed, before and after.
 *
 * <p><b>Modes.</b> Each tick runs three times: {@code both} (every listed record), {@code gtfs-missing}
 * (no GO or UP GTFS-RT alerts) and {@code service-missing} (no GO service alerts). Metrolinx drops one
 * feed's copy of a notice for minutes at a time (Dec. 15: the GO GTFS-RT feed alternated 61 and 64
 * records), so an event must look the same from either copy. Each tick passes through
 * {@link RegionalSourcePresence} with the copies production would have stored from the tick before: a
 * withdrawn record stands in while another copy of its event is listed, or for 5 minutes after its last
 * sighting. In the missing modes the dropped feed's copies count as missing for longer than that hold, so
 * they stand in only beside a listed copy, under the event the {@code both} run gave them at that tick.
 *
 * <p><b>What a row says.</b> {@code kind} is the stored impact kind (Alert History, reliability and
 * notice links read it), {@code shown} what the live projection makes of it at that tick ({@code hidden}
 * when it projects nothing), {@code plannedWork} whether it is planned work ({@link RegionalPlannedWork}, which
 * the stored kind follows since plan 20 G1), and {@code rules}
 * which rule decided: the stated effect class ({@link RegionalRailImpact#stated}), the classifier's rule
 * fields ({@code runningSection}, {@code stationsNotServed}, {@code tripSpan}, {@code modelReading} ...),
 * which feeds gave the window, and what became of the model reading ({@code applied}, {@code overruled:<rule>},
 * {@code not-confident}, {@code kept}, or {@code unread}: readings had begun but none is stored for the
 * text today's code would send, because production never read it or because the classifier now sends
 * different text; production would read it anew).
 *
 * <p><b>Limits.</b> {@code metrolinx_alert_source_records} keeps each record's last payload and its first
 * and last sighting, so a record is taken as listed throughout that interval with its final text: edits
 * under one source ID and brief drops inside the interval are not replayed (the missing-feed modes stand
 * in for drops). Inactive records older than retention are gone. A reading is used at a tick only once it
 * had completed, and only under the model and prompt version that had last completed a reading by then,
 * which is what production read from.
 *
 * <p><b>Export.</b> Raw provider payloads never enter Git: export to a private scratch directory, read-only.
 * Run each query through production's PostgreSQL container ({@code docs/production-vps.md}) over
 * {@code ssh vps}, with SQL on stdin and stdout to the file:
 * {@code docker exec -i linewatchto-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -q -At
 * -v ON_ERROR_STOP=1'}, starting with {@code set default_transaction_read_only = on;}.
 *
 * <pre>
 * -- source-records.jsonl
 * select json_build_object('sourceSystem', source_system, 'sourceId', source_id, 'payload', payload,
 *     'firstSeenAt', first_seen_at, 'lastSeenAt', last_seen_at)
 * from metrolinx_alert_source_records order by first_seen_at, source_system, source_id;
 *
 * -- readings.jsonl
 * select json_build_object('inputHash', input_hash, 'model', model, 'promptVersion', prompt_version,
 *     'input', input, 'result', result, 'completedAt', completed_at)
 * from regional_alert_extractions where status = 'succeeded' order by completed_at;
 * </pre>
 *
 * Lines that are not JSON objects (a stray {@code SET}) are skipped.
 */
@EnabledIfSystemProperty(named = "regional.replay.export", matches = ".+")
class RegionalHistoryReplayTest {
    private static final ObjectMapper MAPPER = JsonMapper.builder().findAndAddModules().build();
    private static final ZoneId TORONTO = ZoneId.of("America/Toronto");
    private static final List<String> RULE_FIELDS = List.of(
        MetrolinxAlertNormalizer.RUNNING_SECTION_FIELD, MetrolinxAlertNormalizer.NOT_SERVED_FIELD,
        MetrolinxAlertNormalizer.TRIP_SPAN_FIELD, "tripEnd", MetrolinxAlertNormalizer.TIMETABLE_FIELD,
        MetrolinxAlertNormalizer.STATION_FACILITY_FIELD, RegionalAlertExtractionPolicy.MODEL_READING_FIELD);
    private static final Set<String> GTFS_ALERTS = Set.of(MetrolinxSourceSystem.GO_GTFS_ALERTS, MetrolinxSourceSystem.UP_GTFS_ALERTS);
    private static final Set<String> SERVICE_ALERTS = Set.of(MetrolinxSourceSystem.GO_SERVICE_ALERTS);

    record Mode(String name, Predicate<String> keeps) {}
    static final List<Mode> MODES = List.of(
        new Mode("both", system -> true),
        new Mode("gtfs-missing", system -> !GTFS_ALERTS.contains(system)),
        new Mode("service-missing", system -> !SERVICE_ALERTS.contains(system)));

    record SourceRecord(MetrolinxFetchedRecord record, Instant firstSeen, Instant lastSeen) {
        boolean listedAt(Instant at) {
            return !firstSeen.isAfter(at) && !lastSeen.isBefore(at);
        }
    }

    record StoredReading(String inputHash, String model, String promptVersion, Instant completedAt, JsonNode result) {}

    @Test
    void replaysProductionHistory() throws IOException {
        Path export = Path.of(System.getProperty("regional.replay.export"));
        List<SourceRecord> records = loadRecords(export.resolve("source-records.jsonl"));
        Readings readings = Boolean.parseBoolean(System.getProperty("regional.replay.readings", "true"))
            ? new Readings(loadReadings(export.resolve("readings.jsonl"))) : new Readings(List.of());
        Duration step = Duration.parse(System.getProperty("regional.replay.step", "PT30M"));
        Instant first = records.stream().map(SourceRecord::firstSeen).min(Comparator.naturalOrder()).orElseThrow();
        Instant last = records.stream().map(SourceRecord::lastSeen).max(Comparator.naturalOrder()).orElseThrow();
        Instant from = align(bound("regional.replay.from", first, false), step);
        Instant to = bound("regional.replay.to", last, true);
        String label = System.getProperty("regional.replay.label", "head");
        Path out = Path.of(System.getProperty("regional.replay.out", "target/regional-replay"));
        Files.createDirectories(out);

        List<ObjectNode> rows = new ArrayList<>();
        Map<String, Set<String>> unread = new TreeMap<>();
        Map<String, SourceRecord> byKey = new LinkedHashMap<>();
        records.forEach(record -> byKey.put(RegionalSourcePresence.key(record.record()), record));
        // Each record's event in the both-feeds run, by tick: a dropped feed's copy had been classified with
        // its siblings before it went missing.
        Map<Instant, Map<String, String>> bothEvents = new LinkedHashMap<>();
        Map<String, Map<String, Integer>> standIns = new TreeMap<>();
        for (Mode mode : MODES) {
            MutableClock clock = new MutableClock(from);
            MetrolinxAlertNormalizer normalizer = new MetrolinxAlertNormalizer(MAPPER, clock);
            Map<String, Run> open = new LinkedHashMap<>();
            // The stored copies production would keep between polls (RegionalSourcePresence).
            Map<String, RegionalSourcePresence.StoredCopy> stored = new LinkedHashMap<>();
            for (Instant at = from; !at.isAfter(to); at = at.plus(step)) {
                clock.set(at);
                Instant tick = at;
                OffsetDateTime now = tick.atOffset(ZoneOffset.UTC);
                List<SourceRecord> current = records.stream().filter(record -> record.listedAt(tick)).toList();
                List<MetrolinxFetchedRecord> listed = current.stream()
                    .filter(record -> mode.keeps().test(record.record().sourceSystem()))
                    .map(SourceRecord::record).toList();
                // A dropped feed's copy has been missing longer than the hold: it stands in only beside a listed copy.
                Map<String, RegionalSourcePresence.StoredCopy> known = new LinkedHashMap<>(stored);
                Map<String, String> before = bothEvents.getOrDefault(tick, Map.of());
                for (SourceRecord record : current) {
                    if (mode.keeps().test(record.record().sourceSystem())) continue;
                    String key = RegionalSourcePresence.key(record.record());
                    if (before.containsKey(key)) known.put(key, new RegionalSourcePresence.StoredCopy(record.record(),
                        before.get(key), now.minus(RegionalSourcePresence.HOLD).minusMinutes(2)));
                }
                RegionalSourcePresence.Assembled assembled = RegionalSourcePresence.assemble(
                    feed(now, listed), List.copyOf(known.values()), now, normalizer::classify);
                assembled.held().forEach(held -> standIns.computeIfAbsent(mode.name(), key -> new TreeMap<>())
                    .merge(held.reason(), 1, Integer::sum));
                Map<String, RegionalSourcePresence.StoredCopy> next = new LinkedHashMap<>();
                Map<String, String> events = new LinkedHashMap<>();
                for (RegionalAlertClassification event : assembled.classifications()) {
                    for (RegionalAlertClassification.SourceReference source : event.sources()) {
                        SourceRecord record = byKey.get(source.key());
                        if (record == null) continue;
                        events.put(source.key(), event.canonicalEventId());
                        RegionalSourcePresence.StoredCopy was = known.get(source.key());
                        boolean listedNow = listed.contains(record.record());
                        OffsetDateTime lastSeen = listedNow || was == null ? record.lastSeen().atOffset(ZoneOffset.UTC)
                            : was.lastSeenAt();
                        next.put(source.key(), new RegionalSourcePresence.StoredCopy(record.record(),
                            event.canonicalEventId(), lastSeen));
                    }
                }
                stored = next;
                if ("both".equals(mode.name())) bothEvents.put(tick, events);
                Map<String, ObjectNode> drawn = assembled.feed().records().isEmpty() ? Map.of()
                    : draw(normalizer, readings, assembled, tick, unread, mode.name());
                for (var iterator = open.entrySet().iterator(); iterator.hasNext(); ) {
                    var entry = iterator.next();
                    if (!drawn.containsKey(entry.getKey())) {
                        rows.add(entry.getValue().row(mode.name(), entry.getKey()));
                        iterator.remove();
                    }
                }
                for (var entry : drawn.entrySet()) {
                    Run run = open.get(entry.getKey());
                    if (run != null && run.state().equals(entry.getValue())) {
                        open.put(entry.getKey(), new Run(run.from(), tick, run.state()));
                    } else {
                        if (run != null) rows.add(run.row(mode.name(), entry.getKey()));
                        open.put(entry.getKey(), new Run(tick, tick, entry.getValue()));
                    }
                }
            }
            open.forEach((id, run) -> rows.add(run.row(mode.name(), id)));
        }
        rows.sort(Comparator.comparing((ObjectNode row) -> MODES.stream().map(Mode::name).toList().indexOf(row.path("mode").asText()))
            .thenComparing(row -> row.path("from").asText()).thenComparing(row -> row.path("id").asText()));
        List<String> lines = rows.stream().map(MAPPER::writeValueAsString).toList();
        Files.write(out.resolve(label + ".jsonl"), lines);

        StringBuilder report = new StringBuilder("# Regional history replay: " + label + "\n\n")
            .append("Ticks every ").append(step).append(" from ").append(from).append(" to ").append(to)
            .append("; ").append(records.size()).append(" source records, ").append(readings.size()).append(" stored readings.\n\n");
        for (Mode mode : MODES) {
            List<ObjectNode> own = rows.stream().filter(row -> mode.name().equals(row.path("mode").asText())).toList();
            report.append("- ").append(mode.name()).append(": ").append(own.size()).append(" rows, ")
                .append(own.stream().map(row -> row.path("id").asText()).distinct().count()).append(" alerts; ")
                .append(unread.getOrDefault(mode.name(), Set.of()).size()).append(" events unread since readings began")
                .append(unread.getOrDefault(mode.name(), Set.of()).isEmpty() ? "" : " (" + String.join(", ", unread.get(mode.name())) + ")")
                .append("; stand-ins by reason (record ticks) ").append(standIns.getOrDefault(mode.name(), Map.of()))
                .append("\n");
        }
        String baseline = System.getProperty("regional.replay.baseline", "");
        if (!baseline.isBlank()) report.append(compare(Files.readAllLines(Path.of(baseline)), lines));
        Files.writeString(out.resolve(label + ".md"), report);
        System.out.println(report);
    }

    /** What one tick draws: the stored alert and its projection, by alert ID. */
    private static MetrolinxFeed feed(OffsetDateTime now, List<MetrolinxFetchedRecord> listed) {
        return new MetrolinxFeed(now, listed, MetrolinxSourceSystem.descriptors().stream()
            .filter(descriptor -> !descriptor.operational())
            .collect(Collectors.toMap(MetrolinxSourceSystem.Descriptor::sourceSystem, descriptor -> true)));
    }

    private static Map<String, ObjectNode> draw(
        MetrolinxAlertNormalizer normalizer, Readings readings, RegionalSourcePresence.Assembled assembled,
        Instant at, Map<String, Set<String>> unread, String mode
    ) {
        MetrolinxFeed feed = assembled.feed();
        Map<String, String> readingOutcome = new LinkedHashMap<>();
        List<RegionalAlertClassification> refined = new ArrayList<>();
        for (RegionalAlertClassification classification : assembled.classifications()) {
            if (!RegionalAlertExtractionService.eligible(classification)) {
                refined.add(classification);
                continue;
            }
            RegionalAlertExtractionInput input = RegionalAlertExtractionInput.of(classification);
            StoredReading stored = readings.at(input.contentHash(), at);
            RegionalAlertExtraction extraction = stored == null ? null
                : RegionalAlertExtraction.validate(stored.result(), input).extraction();
            if (extraction == null) {
                if (readings.startedBy(at)) {
                    unread.computeIfAbsent(mode, key -> new TreeSet<>()).add(classification.canonicalEventId());
                    readingOutcome.put(classification.canonicalEventId(), "unread");
                }
                refined.add(classification);
                continue;
            }
            RegionalAlertExtractionPolicy.Refinement refinement = RegionalAlertExtractionPolicy.decide(classification,
                extraction, stored.model() + "@" + stored.promptVersion());
            readingOutcome.put(classification.canonicalEventId(), refinement.applied(classification) ? "applied"
                : !extraction.highConfidence() ? "not-confident"
                : refinement.overruled() != null ? "overruled:" + refinement.overruled().rule() : "kept");
            refined.add(refinement.classification());
        }
        Map<String, ObjectNode> drawn = new TreeMap<>();
        for (RegionalAlertClassification event : normalizer.settle(feed, refined)) {
            for (RegionalNormalizedAlert alert : normalizer.normalize(feed, List.of(event))) {
                RegionalNormalizedAlert shown = RegionalAlertProjection.at(alert, at);
                ObjectNode state = MAPPER.createObjectNode();
                state.put("event", event.canonicalEventId());
                state.put("line", alert.lineId());
                state.put("title", alert.title());
                state.put("kind", alert.impactKind());
                state.put("shown", shown == null ? "hidden" : shown.impactKind());
                state.put("plannedWork", alert.plannedWork());
                state.put("scope", event.scope());
                state.set("stations", MAPPER.valueToTree(alert.stationIds()));
                state.set("segments", MAPPER.valueToTree(alert.affectedSegmentIds()));
                state.put("windowStart", text(alert.activePeriodStart()));
                state.put("windowEnd", text(alert.activePeriodEnd()));
                state.put("basis", alert.activePeriodBasis());
                ObjectNode rules = state.putObject("rules");
                rules.put("stated", RegionalRailImpact.stated(event.title(), event.description()).name());
                Map<String, List<String>> fields = event.fieldSources() == null ? Map.of() : event.fieldSources();
                rules.set("fields", MAPPER.valueToTree(RULE_FIELDS.stream().filter(fields::containsKey).toList()));
                rules.set("windowFrom", MAPPER.valueToTree(feedsOf(fields.getOrDefault("activePeriod",
                    fields.getOrDefault("serviceDateRange", List.of())))));
                rules.put("reading", readingOutcome.get(event.canonicalEventId()));
                drawn.put(alert.id(), state);
            }
        }
        return drawn;
    }

    /** Field sources are {@code <system>:<id>} keys; which feeds they came from. */
    private static List<String> feedsOf(List<String> sources) {
        return sources.stream().map(source -> source.substring(0, Math.max(0, source.lastIndexOf(':'))))
            .distinct().sorted().toList();
    }

    /** One alert's unbroken run of identical state, from its first tick to its last. */
    private record Run(Instant from, Instant to, ObjectNode state) {
        ObjectNode row(String mode, String id) {
            ObjectNode row = MAPPER.createObjectNode();
            row.put("mode", mode);
            row.put("id", id);
            row.put("from", from.toString());
            row.put("to", to.toString());
            row.setAll(state);
            return row;
        }
    }

    /** Every alert whose rows differ from the baseline's, with both versions. */
    private static String compare(List<String> before, List<String> after) {
        Map<String, List<String>> was = byAlert(before);
        Map<String, List<String>> now = byAlert(after);
        Set<String> keys = new TreeSet<>(was.keySet());
        keys.addAll(now.keySet());
        StringBuilder diff = new StringBuilder();
        int changed = 0;
        for (String key : keys) {
            List<String> a = was.getOrDefault(key, List.of());
            List<String> b = now.getOrDefault(key, List.of());
            if (a.equals(b)) continue;
            changed++;
            diff.append("\n## ").append(key).append("\n\n");
            List<String> removed = new ArrayList<>(a.stream().filter(row -> !b.contains(row)).toList());
            List<String> added = new ArrayList<>(b.stream().filter(row -> !a.contains(row)).toList());
            // A row over the same ticks that changed: name only the fields that differ.
            for (String row : List.copyOf(removed)) {
                JsonNode old = MAPPER.readTree(row);
                String match = added.stream().filter(candidate -> sameTicks(old, MAPPER.readTree(candidate))).findFirst().orElse(null);
                if (match == null) continue;
                JsonNode changedRow = MAPPER.readTree(match);
                diff.append("- ").append(old.path("from").asText()).append(" to ").append(old.path("to").asText()).append(":");
                old.propertyNames().forEach(field -> {
                    if (!old.path(field).equals(changedRow.path(field))) {
                        diff.append(" ").append(field).append(" `").append(old.path(field)).append("` → `")
                            .append(changedRow.path(field)).append("`;");
                    }
                });
                diff.append("\n");
                removed.remove(row);
                added.remove(match);
            }
            removed.forEach(row -> diff.append("- before: `").append(row).append("`\n"));
            added.forEach(row -> diff.append("- after: `").append(row).append("`\n"));
        }
        return "\nCompared with the baseline: " + changed + " alerts changed (by mode).\n" + diff;
    }

    private static boolean sameTicks(JsonNode a, JsonNode b) {
        return a.path("from").equals(b.path("from")) && a.path("to").equals(b.path("to"));
    }

    private static Map<String, List<String>> byAlert(List<String> lines) {
        Map<String, List<String>> rows = new TreeMap<>();
        for (String line : lines) {
            if (line.isBlank()) continue;
            JsonNode row = MAPPER.readTree(line);
            rows.computeIfAbsent(row.path("mode").asText() + " " + row.path("id").asText(), key -> new ArrayList<>()).add(line);
        }
        return rows;
    }

    private static List<SourceRecord> loadRecords(Path file) throws IOException {
        List<String> order = MetrolinxSourceSystem.descriptors().stream().map(MetrolinxSourceSystem.Descriptor::sourceSystem).toList();
        List<SourceRecord> records = new ArrayList<>();
        for (JsonNode row : objects(file)) {
            records.add(new SourceRecord(new MetrolinxFetchedRecord(row.path("sourceSystem").asText(),
                row.path("sourceId").asText(), MAPPER.writeValueAsString(row.path("payload"))),
                instant(row.path("firstSeenAt")), instant(row.path("lastSeenAt"))));
        }
        // Each poll lists the feeds in fetch order.
        records.sort(Comparator.comparing((SourceRecord record) -> order.indexOf(record.record().sourceSystem()))
            .thenComparing(record -> record.record().sourceId()));
        return List.copyOf(records);
    }

    private static List<StoredReading> loadReadings(Path file) throws IOException {
        List<StoredReading> readings = new ArrayList<>();
        for (JsonNode row : objects(file)) {
            readings.add(new StoredReading(row.path("inputHash").asText(), row.path("model").asText(),
                row.path("promptVersion").asText(), instant(row.path("completedAt")), row.path("result")));
        }
        return readings;
    }

    /** Stored readings by input hash, as production would have found them at a given time. */
    private static final class Readings {
        private final List<StoredReading> all;
        private final Map<String, List<StoredReading>> byHash = new LinkedHashMap<>();

        Readings(List<StoredReading> all) {
            this.all = all.stream().sorted(Comparator.comparing(StoredReading::completedAt)).toList();
            this.all.forEach(reading -> byHash.computeIfAbsent(reading.inputHash(), key -> new ArrayList<>()).add(reading));
        }

        int size() {
            return all.size();
        }

        /** Whether production was reading notices by then. */
        boolean startedBy(Instant at) {
            return !all.isEmpty() && !all.getFirst().completedAt().isAfter(at);
        }

        /** The reading production used: completed by then, under the model and prompt that last completed one. */
        StoredReading at(String hash, Instant at) {
            StoredReading latest = null;
            for (StoredReading reading : all) {
                if (reading.completedAt().isAfter(at)) break;
                latest = reading;
            }
            if (latest == null) return null;
            StoredReading current = latest;
            StoredReading found = null;
            for (StoredReading reading : byHash.getOrDefault(hash, List.of())) {
                if (reading.completedAt().isAfter(at)) break;
                if (reading.model().equals(current.model()) && reading.promptVersion().equals(current.promptVersion())) found = reading;
            }
            return found;
        }
    }

    private static List<JsonNode> objects(Path file) throws IOException {
        List<JsonNode> rows = new ArrayList<>();
        for (String line : Files.readAllLines(file)) {
            if (line.startsWith("{")) rows.add(MAPPER.readTree(line));
        }
        return rows;
    }

    private static Instant instant(JsonNode value) {
        return OffsetDateTime.parse(value.asText()).toInstant();
    }

    private static String text(OffsetDateTime value) {
        return value == null ? null : value.toInstant().toString();
    }

    private static Instant bound(String property, Instant fallback, boolean end) {
        String value = System.getProperty(property, "");
        if (value.isBlank()) return fallback;
        if (value.length() == 10) {
            LocalDate date = LocalDate.parse(value);
            return (end ? date.plusDays(1) : date).atStartOfDay(TORONTO).toInstant().minusSeconds(end ? 1 : 0);
        }
        return Instant.parse(value);
    }

    private static Instant align(Instant instant, Duration step) {
        long seconds = step.toSeconds();
        return Instant.ofEpochSecond(Math.floorDiv(instant.getEpochSecond(), seconds) * seconds);
    }

    private static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        void set(Instant instant) {
            now = instant;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
