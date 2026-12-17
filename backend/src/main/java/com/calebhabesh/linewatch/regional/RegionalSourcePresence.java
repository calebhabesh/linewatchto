package com.calebhabesh.linewatch.regional;

import java.time.Clock;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Which rider-alert records a poll treats as listed (plan 20, decision 4). A notice one feed drops stands in
 * with its last payload while another feed lists the same notice (the same notice number, in the same stored
 * event), so the event keeps the window or posting time only that copy carries. Metrolinx drops one feed's
 * copy for minutes at a time (Dec. 15: GO GTFS-RT alternated 61 and 64 records), and without the stand-in the
 * Kitchener delay lost its window and flapped to an advisory. When no record of an event (republications and
 * folded notices included) is listed, the event is held until its newest record was last seen {@link #HOLD}
 * ago (two missed 2-minute polls), unless it or a listed notice on its lines reports a resolution, which ends
 * it at once.
 *
 * <p>A withdrawn notice never stands in for a later one folded with it: the 2026-12-16 replay showed
 * such stand-ins lasting weeks, and on Sept. 26 one kept drawing a withdrawn Stouffville line notice's
 * sections for two days beside the station list Metrolinx still listed.
 *
 * <p>{@code metrolinx_alert_source_records.active} keeps meaning "listed in the last complete poll". A copy
 * standing in keeps its {@code canonical_event_id}; every other unlisted record loses it when the poll is
 * applied ({@link RegionalAlertStore#releaseAbsentCopies}), so readers decide presence from the stored rows
 * ({@link RegionalAlertStore#PRESENT}). TTC's partial-response hold is separate and unchanged.
 */
@Component
public class RegionalSourcePresence {
    private static final Logger log = LoggerFactory.getLogger(RegionalSourcePresence.class);
    public static final Duration HOLD = Duration.ofMinutes(5);
    public static final String COPY_LISTED = "copy-listed";
    public static final String HELD = "hold";
    private static final Set<String> RESOLUTION_EFFECTS = Set.of("service-resumed", "service-recovering");
    private static final Pattern NOTICE_NUMBER = Pattern.compile("^(?:M|m)?0*(\\d+)$");

    /** A stored record with a current event: its last payload, event and last sighting. */
    public record StoredCopy(MetrolinxFetchedRecord record, String eventId, OffsetDateTime lastSeenAt) {
        String key() {
            return RegionalSourcePresence.key(record);
        }
    }

    /**
     * An unlisted record standing in for itself this poll: {@code copy-listed} while another feed lists its
     * notice, {@code hold} while nothing of its event is listed and the newest record was seen within {@link #HOLD}.
     */
    public record HeldRecord(String eventId, String sourceSystem, String sourceId, String reason, OffsetDateTime lastSeenAt) {}

    /** The poll's feed with its stand-ins, that feed's classification, and what stands in. */
    public record Assembled(MetrolinxFeed feed, List<RegionalAlertClassification> classifications, List<HeldRecord> held) {}

    private final RegionalAlertStore store;
    private final Clock clock;
    private volatile List<HeldRecord> heldRecords = List.of();

    public RegionalSourcePresence(RegionalAlertStore store, Clock clock) {
        this.store = store;
        this.clock = clock;
    }

    /** Adds the stored copies that stand in this poll to the polled feed, and classifies the result. */
    public Assembled assemble(MetrolinxFeed polled, Function<MetrolinxFeed, List<RegionalAlertClassification>> classify) {
        OffsetDateTime now = OffsetDateTime.now(clock);
        Assembled assembled = assemble(polled, store.findCurrentCopies(now.minus(HOLD)), now, classify);
        logNew(assembled.held(), heldRecords);
        heldRecords = assembled.held();
        return assembled;
    }

    /** Logs each stand-in when it starts: health lists only the latest poll's, and most last a poll or two. */
    private static void logNew(List<HeldRecord> held, List<HeldRecord> before) {
        Set<String> known = before.stream().map(RegionalSourcePresence::standIn).collect(Collectors.toSet());
        held.stream().filter(record -> !known.contains(standIn(record))).forEach(record ->
            log.info("Metrolinx record {}:{} is unlisted and stands in for event {} ({}), last seen {}",
                record.sourceSystem(), record.sourceId(), record.eventId(), record.reason(), record.lastSeenAt()));
    }

    private static String standIn(HeldRecord record) {
        return record.sourceSystem() + ":" + record.sourceId() + ":" + record.reason();
    }

    /** The latest poll's stand-ins, for health ({@code heldRecords}). */
    public List<HeldRecord> heldRecords() {
        return heldRecords;
    }

    /**
     * The pure decision, also run by the history replay. {@code known} holds every stored record with a current
     * event, listed this poll or not. A stand-in survives only inside an event a listed record is also in, or,
     * when nothing of its event is listed, inside its own held event; one that classification puts anywhere
     * else is dropped and the feed classified again.
     */
    public static Assembled assemble(
        MetrolinxFeed polled, List<StoredCopy> known, OffsetDateTime now,
        Function<MetrolinxFeed, List<RegionalAlertClassification>> classify
    ) {
        Set<String> listed = polled.records().stream().map(RegionalSourcePresence::key).collect(Collectors.toSet());
        Set<String> listedEvents = known.stream().filter(copy -> listed.contains(copy.key()))
            .map(StoredCopy::eventId).collect(Collectors.toSet());
        Set<String> listedNotices = polled.records().stream().map(RegionalSourcePresence::notice).collect(Collectors.toSet());
        // A notice another feed lists stands in whatever else is listed; otherwise an event none of whose
        // records is listed is held while its newest record is recent.
        Map<String, StoredCopy> candidates = new LinkedHashMap<>();
        Set<String> copyListed = new HashSet<>();
        Map<String, List<StoredCopy>> unlisted = new LinkedHashMap<>();
        for (StoredCopy copy : known) {
            if (listed.contains(copy.key()) || copy.eventId() == null
                || MetrolinxSourceSystem.isOperational(copy.record().sourceSystem())) continue;
            if (listedNotices.contains(notice(copy.record()))) {
                candidates.putIfAbsent(copy.key(), copy);
                copyListed.add(copy.key());
            } else if (!listedEvents.contains(copy.eventId())) {
                unlisted.computeIfAbsent(copy.eventId(), ignored -> new ArrayList<>()).add(copy);
            }
        }
        unlisted.forEach((eventId, copies) -> {
            OffsetDateTime newest = copies.stream().map(StoredCopy::lastSeenAt).filter(Objects::nonNull)
                .max(Comparator.naturalOrder()).orElse(null);
            if (newest != null && newest.plus(HOLD).isAfter(now)) {
                copies.forEach(copy -> candidates.putIfAbsent(copy.key(), copy));
            }
        });
        if (candidates.isEmpty()) return new Assembled(polled, classify.apply(polled), List.of());

        while (true) {
            MetrolinxFeed feed = withRecords(polled, candidates.values());
            List<RegionalAlertClassification> classifications = classify.apply(feed);
            Map<String, RegionalAlertClassification> eventBySource = new LinkedHashMap<>();
            classifications.forEach(event -> event.sources().forEach(source -> eventBySource.putIfAbsent(source.key(), event)));
            Set<String> resolvedLines = classifications.stream()
                .filter(event -> RESOLUTION_EFFECTS.contains(event.serviceEffect()) && hasListed(event, listed))
                .flatMap(event -> event.lineIds().stream()).collect(Collectors.toSet());
            List<HeldRecord> held = new ArrayList<>();
            Set<String> dropped = new HashSet<>();
            for (StoredCopy copy : candidates.values()) {
                RegionalAlertClassification event = eventBySource.get(copy.key());
                boolean withListed = event != null && hasListed(event, listed);
                boolean keep = event != null && (withListed || !copyListed.contains(copy.key())
                    && !RESOLUTION_EFFECTS.contains(event.serviceEffect())
                    && event.lineIds().stream().noneMatch(resolvedLines::contains));
                if (!keep) {
                    dropped.add(copy.key());
                    continue;
                }
                held.add(new HeldRecord(event.canonicalEventId(), copy.record().sourceSystem(), copy.record().sourceId(),
                    withListed ? COPY_LISTED : HELD, copy.lastSeenAt()));
            }
            if (dropped.isEmpty()) return new Assembled(feed, classifications, List.copyOf(held));
            candidates.keySet().removeAll(dropped);
            if (candidates.isEmpty()) return new Assembled(polled, classify.apply(polled), List.of());
        }
    }

    private static boolean hasListed(RegionalAlertClassification event, Set<String> listed) {
        return event.sources().stream().anyMatch(source -> listed.contains(source.key()));
    }

    private static MetrolinxFeed withRecords(MetrolinxFeed polled, java.util.Collection<StoredCopy> standIns) {
        List<MetrolinxFetchedRecord> records = new ArrayList<>(polled.records());
        standIns.forEach(copy -> records.add(copy.record()));
        return new MetrolinxFeed(polled.sourceUpdatedAt(), List.copyOf(records), polled.completeSources(),
            polled.sourceUpdatedAts());
    }

    static String key(MetrolinxFetchedRecord record) {
        return record.sourceSystem() + ":" + record.sourceId();
    }

    /**
     * The Metrolinx notice a record publishes: its number, the same in every feed ({@code M0000536649} in the
     * service alerts is {@code 536649} in GTFS-RT), as {@link MetrolinxAlertNormalizer} groups a notice's
     * copies; a record with another kind of ID is its own notice.
     */
    static String notice(MetrolinxFetchedRecord record) {
        Matcher number = NOTICE_NUMBER.matcher(record.sourceId());
        return number.matches() ? number.group(1) : key(record);
    }
}
