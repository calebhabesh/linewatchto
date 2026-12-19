package com.calebhabesh.linewatch.regional;

import com.calebhabesh.linewatch.arrival.schedule.GtfsServiceTime;
import com.calebhabesh.linewatch.regional.RegionalGtfsScheduleRepository.MatchedDeparture;
import com.calebhabesh.linewatch.regional.RegionalGtfsScheduleRepository.TimedLeg;
import com.calebhabesh.linewatch.regional.RegionalAlertStore.StoredClassification;
import com.calebhabesh.linewatch.regional.RegionalTripChangeOperationalRepository.OperationalRecord;
import com.calebhabesh.linewatch.regional.RegionalTripChangeResponses.AffectedStop;
import com.calebhabesh.linewatch.regional.RegionalTripChangeResponses.TripChange;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import com.calebhabesh.linewatch.station.StationResponses;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RegionalTripChangeService {
    private static final String SOURCE = "Metrolinx GO trip-change feeds";
    /** The line of a cancellation whose notice names none and whose trip no schedule gives. */
    private static final String NO_LINE = "";
    private static final ZoneId TORONTO = ZoneId.of("America/Toronto");
    private static final Duration PAST_TOLERANCE = Duration.ofHours(1);
    /** How far ahead feed changes are listed and cancellations pushed; a rider notice's next train is listed at any distance. */
    private static final Duration FUTURE_HORIZON = Duration.ofHours(48);
    /** The most stated days of one notice looked up in the timetable, from yesterday on; a later poll reads the rest. */
    private static final int STATED_DAYS = 14;
    /** GO's timetable runs its last trains past 24:00 of the day before (to 29:26 in Dec. 2026); its first leave at 04:34. */
    private static final LocalTime AFTER_MIDNIGHT_UNTIL = LocalTime.of(6, 0);
    // Push planners call get() per account and commute leg; share one computation across a job run.
    private static final Duration CURRENT_CHANGES_TTL = Duration.ofSeconds(30);

    private final RegionalTripChangeOperationalRepository operationalRepository;
    private final RegionalAlertStore alertStore;
    private final RegionalGtfsScheduleRepository scheduleRepository;
    private final RegionalIngestionFreshness freshness;
    private final RegionalTrainCancellationHistoryStore cancellationHistoryStore;
    private final ObjectMapper objectMapper;
    private final Clock clock;
    private final MetrolinxProperties properties;
    private CachedChanges cachedChanges;

    public RegionalTripChangeService(
        RegionalTripChangeOperationalRepository operationalRepository,
        RegionalAlertStore alertStore,
        RegionalGtfsScheduleRepository scheduleRepository,
        RegionalIngestionFreshness freshness,
        RegionalTrainCancellationHistoryStore cancellationHistoryStore,
        ObjectMapper objectMapper,
        Clock clock,
        MetrolinxProperties properties
    ) {
        this.operationalRepository = operationalRepository;
        this.alertStore = alertStore;
        this.scheduleRepository = scheduleRepository;
        this.freshness = freshness;
        this.cancellationHistoryStore = cancellationHistoryStore;
        this.objectMapper = objectMapper;
        this.clock = clock;
        this.properties = properties;
    }

    public RegionalTripChangeResponses.Response get(String stationId, String query, Integer limit) {
        OffsetDateTime now = OffsetDateTime.now(clock);
        if (!freshness.isFresh()) {
            return new RegionalTripChangeResponses.Response(now, false, SOURCE, null, 0, List.of());
        }

        CurrentChanges current = cachedCurrentChanges(now);
        Map<String, Accumulator> changes = current.changes();
        List<OperationalRecord> records = current.records();
        List<StoredClassification> cancellationNotices = current.cancellationNotices();

        String stationFilter = normalize(stationId);
        String search = normalize(query);
        int resultLimit = limit == null ? 100 : Math.max(0, Math.min(limit, 250));
        List<TripChange> matching = changes.values().stream()
            .map(Accumulator::response)
            .filter(change -> stationFilter.isBlank() || change.affectedStops().stream()
                .anyMatch(stop -> normalize(stop.stationId()).equals(stationFilter)))
            .filter(change -> search.isBlank() || searchable(change).contains(search))
            .filter(change -> inDisplayWindow(change, now))
            .sorted(Comparator.comparing(TripChange::scheduledStartAt, Comparator.nullsLast(Comparator.naturalOrder()))
                .thenComparing(TripChange::tripNumber))
            .toList();
        List<TripChange> visible = matching.stream()
            .limit(resultLimit)
            .toList();
        OffsetDateTime operationalUpdatedAt = records.stream().map(OperationalRecord::lastSeenAt)
            .filter(java.util.Objects::nonNull).max(OffsetDateTime::compareTo).orElse(null);
        OffsetDateTime noticeUpdatedAt = cancellationNotices.stream().map(StoredClassification::lastSeenAt)
            .filter(java.util.Objects::nonNull).max(OffsetDateTime::compareTo).orElse(null);
        OffsetDateTime updatedAt = latest(operationalUpdatedAt, noticeUpdatedAt);
        return new RegionalTripChangeResponses.Response(now, true, SOURCE, updatedAt, matching.size(), visible);
    }

    @Transactional
    public void recordCurrentCancellations() {
        OffsetDateTime now = OffsetDateTime.now(clock);
        List<TripChange> cancellations = currentChanges(now).changes().values().stream()
            .map(Accumulator::response)
            .filter(change -> "cancellation".equals(change.kind()))
            // Cancellation history counts trains by line.
            .filter(change -> !NO_LINE.equals(change.lineId()))
            .toList();
        cancellationHistoryStore.record(cancellations, now);
    }

    private synchronized CurrentChanges cachedCurrentChanges(OffsetDateTime now) {
        CachedChanges cached = cachedChanges;
        if (cached != null && !now.isBefore(cached.computedAt())
            && now.isBefore(cached.computedAt().plus(CURRENT_CHANGES_TTL))) {
            return cached.changes();
        }
        return currentChanges(now);
    }

    private CurrentChanges currentChanges(OffsetDateTime now) {
        List<OperationalRecord> records = operationalRepository.findActiveRecords(now.minus(properties.getMaxDashboardAge()));
        List<StoredClassification> cancellationNotices = alertStore.findActiveClassifications(
            "trip-cancellation", now.minus(properties.getMaxDashboardAge())
        );
        // First pass records every schedule identity, so the schedule is fetched in one query per service date.
        ScheduleLookup requests = new ScheduleLookup();
        collectCandidates(records, cancellationNotices, now, requests);
        ScheduleLookup schedules = requests.resolve(scheduleRepository);
        Map<String, Accumulator> changes = new LinkedHashMap<>();
        collectCandidates(records, cancellationNotices, now, schedules)
            .forEach(candidate -> merge(changes, candidate));
        suppressChangesDuplicatedByCancellation(changes);
        CurrentChanges current = new CurrentChanges(changes, records, cancellationNotices);
        // Ingestion recomputes here after new feed data lands, which also refreshes what get() serves.
        synchronized (this) {
            cachedChanges = new CachedChanges(now, current);
        }
        return current;
    }

    private List<Candidate> collectCandidates(
        List<OperationalRecord> records,
        List<StoredClassification> cancellationNotices,
        OffsetDateTime now,
        ScheduleLookup schedules
    ) {
        List<Candidate> candidates = new ArrayList<>();
        for (OperationalRecord record : records) {
            candidates.addAll(parse(record, now, schedules));
        }
        for (StoredClassification notice : cancellationNotices) {
            candidates.addAll(parseCancellationNotice(notice, now, schedules));
        }
        return candidates;
    }

    private List<Candidate> parseCancellationNotice(
        StoredClassification stored,
        OffsetDateTime now,
        ScheduleLookup schedules
    ) {
        RegionalAlertClassification classification = stored.classification();
        List<String> identities = classification.tripNumbers().isEmpty()
            ? List.of(classification.canonicalEventId())
            : classification.tripNumbers();
        // A notice naming no line is listed without one when no trip matches it: its line is not ours to guess.
        List<String> lineIds = classification.lineIds().isEmpty() ? List.of(NO_LINE) : classification.lineIds();
        List<Candidate> candidates = new ArrayList<>();
        for (String identity : identities) {
            List<CancelledTrain> trains = cancelledTrains(classification, identity, now, schedules);
            for (CancelledTrain train : trains) {
                MatchedDeparture first = train.schedule().getFirst();
                MatchedDeparture last = train.schedule().getLast();
                String destination = RegionalNetworkCatalog.station(last.stationId())
                    .map(StationResponses.StationSummaryResponse::name)
                    .orElseGet(() -> cleanDestination(first.direction()));
                candidates.add(new Candidate(
                    "cancellation", first.tripId(), firstNonBlank(first.tripShortName(), train.tripNumber()),
                    first.lineId(), destination, first.serviceDate(), scheduledAt(first), stored.lastSeenAt(),
                    true, classification.title(), classification.description(), cause(classification),
                    classification.sources().stream().map(RegionalAlertClassification.SourceReference::sourceSystem)
                        .distinct().toList(),
                    scheduleStops(train.schedule(), "cancellation")
                ));
            }
            if (!trains.isEmpty()) continue;
            for (String lineId : lineIds) {
                String destination = sourceDestination(classification, lineId);
                candidates.add(new Candidate(
                    "cancellation", "notice-" + classification.canonicalEventId() + "-" + identity, identity,
                    lineId, destination, noticedAt(classification, now).toLocalDate(), null, stored.lastSeenAt(), false,
                    classification.title(), classification.description(), cause(classification),
                    classification.sources().stream().map(RegionalAlertClassification.SourceReference::sourceSystem)
                        .distinct().toList(),
                    sourceStops(classification, lineId)
                ));
            }
        }
        return List.copyOf(candidates);
    }

    /**
     * The scheduled trains one notice cancels under one trip number, or under its title: one for each day it
     * states ("Dec. 18-19"). Its next train counts however far ahead it runs, so a notice posted days early is
     * listed at once, and its later ones only once they are near.
     */
    private List<CancelledTrain> cancelledTrains(
        RegionalAlertClassification classification,
        String identity,
        OffsetDateTime now,
        ScheduleLookup schedules
    ) {
        List<CancelledTrain> trains = new ArrayList<>();
        boolean nextListed = false;
        for (ZonedDateTime day : statedDays(classification, now)) {
            List<MatchedDeparture> schedule = schedules.confidentSchedule(identity, day.toLocalDate());
            String tripNumber = identity;
            if (!onItsLine(schedule, classification) && classification.tripNumbers().size() <= 1) {
                schedule = titledSchedule(classification, day, schedules);
                if (!schedule.isEmpty()) tripNumber = schedule.getFirst().tripId();
            }
            if (!onItsLine(schedule, classification)) continue;
            if (nextListed && !isNear(scheduledAt(schedule.getFirst()), now)) break;
            trains.add(new CancelledTrain(schedule, tripNumber));
            nextListed |= !isGone(scheduledAt(schedule.getLast()), now);
        }
        return trains;
    }

    /** The trip runs on the notice's line; a notice naming none has the line its trip runs on. */
    private static boolean onItsLine(List<MatchedDeparture> schedule, RegionalAlertClassification classification) {
        return !schedule.isEmpty()
            && (classification.lineIds().isEmpty() || classification.lineIds().contains(schedule.getFirst().lineId()));
    }

    /** The days the notice's text states, from yesterday on (its last trains run past midnight), else when it was posted. */
    private List<ZonedDateTime> statedDays(RegionalAlertClassification classification, OffsetDateTime now) {
        ZonedDateTime noticed = noticedAt(classification, now);
        OffsetDateTime end = classification.activePeriodEnd();
        if (!"text-date-range".equals(classification.activePeriodBasis()) || end == null) return List.of(noticed);
        LocalDate yesterday = now.atZoneSameInstant(TORONTO).toLocalDate().minusDays(1);
        LocalDate last = end.atZoneSameInstant(TORONTO).minusNanos(1).toLocalDate();
        LocalDate first = noticed.toLocalDate();
        if (first.isBefore(yesterday)) first = last.isBefore(yesterday) ? last : yesterday;
        if (!first.isBefore(last)) return List.of(first.atStartOfDay(TORONTO));
        return first.datesUntil(last.plusDays(1)).limit(STATED_DAYS).map(day -> day.atStartOfDay(TORONTO)).toList();
    }

    /**
     * The one trip the title names by its ends and times ("Train cancelled - Whitby GO 07:46 - Union Station
     * 08:47"), for a notice whose trip number the schedule does not know or that lists none: Metrolinx's GTFS-RT
     * copies list none. A time before 6 AM may be the timetable's day before, past 24:00: last night's train
     * for a notice posted in the morning, tonight's for one posted later. A notice naming no line is read on every
     * line. Nothing when no trip or several run it.
     */
    private List<MatchedDeparture> titledSchedule(
        RegionalAlertClassification classification,
        ZonedDateTime noticed,
        ScheduleLookup schedules
    ) {
        LocalDate day = noticed.toLocalDate();
        List<String> lineIds = classification.lineIds().isEmpty()
            ? MetrolinxAlertNormalizer.ALL_LINES : classification.lineIds();
        Map<String, List<MatchedDeparture>> trips = new LinkedHashMap<>();
        for (String lineId : lineIds) {
            MetrolinxAlertNormalizer.TitledTrip titled = MetrolinxAlertNormalizer.titledTripEnds(classification.title(), lineId);
            if (titled == null) continue;
            trips.putAll(running(lineId, titled, day, day, schedules));
            if (titled.departs().isBefore(AFTER_MIDNIGHT_UNTIL)) {
                LocalDate timetableDay = noticed.getHour() < 12 ? day.minusDays(1) : day;
                trips.putAll(running(lineId, titled, timetableDay, timetableDay.plusDays(1), schedules));
            }
        }
        return trips.size() == 1 ? List.copyOf(trips.values().iterator().next()) : List.of();
    }

    /** The trips of one timetable day that run the titled leg, leaving on the given calendar day, by trip. */
    private Map<String, List<MatchedDeparture>> running(
        String lineId,
        MetrolinxAlertNormalizer.TitledTrip titled,
        LocalDate timetableDay,
        LocalDate leavesOn,
        ScheduleLookup schedules
    ) {
        ZonedDateTime leaves = titled.departs().atDate(leavesOn).atZone(TORONTO);
        ZonedDateTime arrives = titled.arrives()
            .atDate(titled.arrives().isAfter(titled.departs()) ? leavesOn : leavesOn.plusDays(1)).atZone(TORONTO);
        TimedLeg leg = new TimedLeg(lineId, titled.fromStationId(), GtfsServiceTime.secondsAt(timetableDay, leaves.toInstant()),
            titled.toStationId(), GtfsServiceTime.secondsAt(timetableDay, arrives.toInstant()));
        Map<String, List<MatchedDeparture>> trips = new LinkedHashMap<>();
        for (MatchedDeparture row : schedules.running(leg, timetableDay)) {
            trips.computeIfAbsent(row.serviceDate() + ":" + row.tripId(), ignored -> new ArrayList<>()).add(row);
        }
        return trips;
    }

    private List<Candidate> parse(OperationalRecord record, OffsetDateTime now, ScheduleLookup schedules) {
        try {
            JsonNode payload = objectMapper.readTree(record.rawPayload());
            if (MetrolinxSourceSystem.GO_GTFS_TRIP_UPDATES.equals(record.sourceSystem())) {
                return parseTripUpdate(record, payload, now, schedules);
            }
            if (MetrolinxSourceSystem.GO_TRAIN_EXCEPTIONS.equals(record.sourceSystem())) {
                return parseTrainException(record, payload, now, schedules);
            }
        } catch (Exception ignored) {
            // Operational rows that cannot be interpreted remain available for backend audit only.
        }
        return List.of();
    }

    private List<Candidate> parseTripUpdate(
        OperationalRecord record,
        JsonNode entity,
        OffsetDateTime now,
        ScheduleLookup schedules
    ) {
        JsonNode update = entity.path("trip_update");
        JsonNode trip = update.path("trip");
        String tripId = text(trip, "trip_id");
        LocalDate serviceDate = serviceDate(text(trip, "start_date"), now);
        List<MatchedDeparture> schedule = schedules.confidentSchedule(tripId, serviceDate);
        if (schedule.isEmpty()) return List.of();

        List<Candidate> result = new ArrayList<>();
        String relationship = text(trip, "schedule_relationship").toUpperCase(Locale.CANADA);
        if (Set.of("CANCELED", "CANCELLED", "DELETED").contains(relationship)) {
            result.add(candidate("cancellation", record, schedule, scheduleStops(schedule, "cancellation")));
        }

        List<AffectedStop> skipped = new ArrayList<>();
        List<AffectedStop> added = new ArrayList<>();
        for (JsonNode stopUpdate : elements(update.path("stop_time_update"))) {
            String stopRelationship = text(stopUpdate, "schedule_relationship").toUpperCase(Locale.CANADA);
            Integer sequence = integer(stopUpdate.get("stop_sequence"));
            if ("SKIPPED".equals(stopRelationship)) {
                schedule.stream().filter(row -> sequence != null && sequence.equals(row.stopSequence()))
                    .findFirst().map(row -> affected(row, "skipped-stop")).ifPresent(skipped::add);
            } else if (Set.of("UNSCHEDULED", "ADDED").contains(stopRelationship)) {
                mappedAddedStop(stopUpdate, schedule, serviceDate).ifPresent(added::add);
            }
        }
        if (!skipped.isEmpty()) result.add(candidate("skipped-stop", record, schedule, skipped));
        if (!added.isEmpty()) result.add(candidate("added-stop", record, schedule, added));
        return result;
    }

    private List<Candidate> parseTrainException(
        OperationalRecord record,
        JsonNode trip,
        OffsetDateTime now,
        ScheduleLookup schedules
    ) {
        String tripNumber = firstNonBlank(text(trip, "TripNumber"), record.sourceId());
        LocalDate serviceDate = serviceDate(firstNonBlank(
            text(trip, "ServiceDate"), firstNonBlank(text(trip, "TripDate"), text(trip, "StartDate"))
        ), now);
        List<MatchedDeparture> schedule = schedules.confidentSchedule(tripNumber, serviceDate);
        if (schedule.isEmpty()) return List.of();
        List<Candidate> result = new ArrayList<>();
        if (bool(trip, "IsCancelled") || bool(trip, "TripCancelled")) {
            result.add(candidate("cancellation", record, schedule, scheduleStops(schedule, "cancellation")));
        }

        List<AffectedStop> skipped = new ArrayList<>();
        List<AffectedStop> added = new ArrayList<>();
        for (JsonNode stop : exceptionStops(trip)) {
            String code = firstNonBlank(text(stop, "StopCode"), text(stop, "Code"));
            RegionalNetworkCatalog.stationIdForStopCode(code).ifPresent(stationId -> {
                schedule.stream().filter(row -> row.stationId().equals(stationId)).findFirst().ifPresent(row -> {
                    if (bool(stop, "IsCancelled") || bool(stop, "IsSkipped")) {
                        skipped.add(affected(row, "skipped-stop"));
                    }
                });
                if (bool(stop, "IsAdded") || bool(stop, "IsAdditional")) {
                    RegionalNetworkCatalog.station(stationId).ifPresent(station -> added.add(new AffectedStop(
                        station.id(), station.name(), "added-stop", null, ""
                    )));
                }
            });
        }
        if (!skipped.isEmpty()) result.add(candidate("skipped-stop", record, schedule, skipped));
        if (!added.isEmpty()) result.add(candidate("added-stop", record, schedule, added));
        return result;
    }


    private Candidate candidate(
        String kind,
        OperationalRecord record,
        List<MatchedDeparture> schedule,
        List<AffectedStop> affectedStops
    ) {
        MatchedDeparture first = schedule.getFirst();
        MatchedDeparture last = schedule.getLast();
        String destination = RegionalNetworkCatalog.station(last.stationId())
            .map(StationResponses.StationSummaryResponse::name)
            .orElseGet(() -> cleanDestination(first.direction()));
        return new Candidate(
            kind, first.tripId(), firstNonBlank(first.tripShortName(), first.tripId()), first.lineId(),
            destination, first.serviceDate(), scheduledAt(schedule.getFirst()), record.lastSeenAt(),
            true, "", "", "", List.of(record.sourceSystem()), affectedStops
        );
    }

    private List<AffectedStop> sourceStops(RegionalAlertClassification classification, String lineId) {
        RegionalNetworkCatalog.Route route = RegionalNetworkCatalog.route(lineId).orElse(null);
        return classification.stationIds().stream()
            .filter(stationId -> route == null || route.stationIds().contains(stationId))
            .distinct()
            .map(stationId -> new AffectedStop(
                stationId,
                RegionalNetworkCatalog.station(stationId).map(StationResponses.StationSummaryResponse::name).orElse(stationId),
                "cancellation",
                null,
                ""
            ))
            .toList();
    }

    private String sourceDestination(RegionalAlertClassification classification, String lineId) {
        List<AffectedStop> stops = sourceStops(classification, lineId);
        return stops.isEmpty() ? "" : cleanDestination(stops.getLast().stationName());
    }

    private List<AffectedStop> scheduleStops(List<MatchedDeparture> schedule, String kind) {
        return schedule.stream().map(row -> affected(row, kind)).toList();
    }

    private AffectedStop affected(MatchedDeparture row, String kind) {
        String name = RegionalNetworkCatalog.station(row.stationId()).map(station -> station.name())
            .orElse(row.stationId());
        return new AffectedStop(row.stationId(), name, kind, scheduledAt(row), row.platform());
    }

    private java.util.Optional<AffectedStop> mappedAddedStop(
        JsonNode stopUpdate,
        List<MatchedDeparture> schedule,
        LocalDate serviceDate
    ) {
        String stopCode = text(stopUpdate, "stop_id");
        return RegionalNetworkCatalog.stationIdForStopCode(stopCode).flatMap(RegionalNetworkCatalog::station)
            .map(station -> new AffectedStop(
                station.id(), station.name(), "added-stop", eventTime(stopUpdate), ""
            ));
    }

    private OffsetDateTime eventTime(JsonNode stopUpdate) {
        for (String eventName : List.of("departure", "arrival")) {
            JsonNode event = stopUpdate.path(eventName);
            JsonNode epoch = event.get("time");
            if (epoch != null && epoch.canConvertToLong() && epoch.asLong() > 0) {
                return OffsetDateTime.ofInstant(Instant.ofEpochSecond(epoch.asLong()), ZoneOffset.UTC);
            }
        }
        return null;
    }

    private OffsetDateTime scheduledAt(MatchedDeparture row) {
        return GtfsServiceTime.at(row.serviceDate(), row.departureSeconds());
    }

    private void merge(Map<String, Accumulator> changes, Candidate candidate) {
        String key = candidate.serviceDate() + ":" + candidate.tripId() + ":" + candidate.kind();
        changes.computeIfAbsent(key, ignored -> new Accumulator(candidate)).merge(candidate);
    }

    private void suppressChangesDuplicatedByCancellation(Map<String, Accumulator> changes) {
        Set<String> cancelledTrips = new LinkedHashSet<>();
        changes.values().stream().filter(value -> "cancellation".equals(value.kind))
            .forEach(value -> cancelledTrips.add(value.serviceDate + ":" + value.tripId));
        changes.entrySet().removeIf(entry -> {
            Accumulator value = entry.getValue();
            return !"cancellation".equals(value.kind)
                && cancelledTrips.contains(value.serviceDate + ":" + value.tripId);
        });
    }

    private boolean inDisplayWindow(TripChange change, OffsetDateTime now) {
        if (!change.scheduleMatched()) return true;
        OffsetDateTime first = change.affectedStops().stream().map(AffectedStop::scheduledAt)
            .filter(java.util.Objects::nonNull).min(OffsetDateTime::compareTo).orElse(change.scheduledStartAt());
        OffsetDateTime last = change.affectedStops().stream().map(AffectedStop::scheduledAt)
            .filter(java.util.Objects::nonNull).max(OffsetDateTime::compareTo).orElse(change.scheduledStartAt());
        return first != null && last != null && !isGone(last, now) && (isNear(first, now) || hasRiderNotice(change));
    }

    /** A rider notice names the train, so the change is news however far ahead the train runs. */
    private static boolean hasRiderNotice(TripChange change) {
        return change.sourceSystems().stream().anyMatch(source -> !MetrolinxSourceSystem.isOperational(source));
    }

    /**
     * Whether a change may be pushed yet: a train days away is listed, but a push now would read as today's, and
     * commute schedules match its weekday, not its date. An unmatched notice has no time to wait for.
     */
    public static boolean isNearEnoughToPush(TripChange change, Instant now) {
        return change.scheduledStartAt() == null || isNear(change.scheduledStartAt(), now.atOffset(ZoneOffset.UTC));
    }

    private static boolean isNear(OffsetDateTime departs, OffsetDateTime now) {
        return departs.isBefore(now.plus(FUTURE_HORIZON));
    }

    private static boolean isGone(OffsetDateTime arrives, OffsetDateTime now) {
        return !arrives.isAfter(now.minus(PAST_TOLERANCE));
    }

    /** When the notice took effect, or else was posted, in Toronto. */
    private ZonedDateTime noticedAt(RegionalAlertClassification classification, OffsetDateTime now) {
        OffsetDateTime source = classification.activePeriodStart() != null
            ? classification.activePeriodStart()
            : classification.publishedAt();
        return (source == null ? now : source).atZoneSameInstant(TORONTO);
    }

    private OffsetDateTime latest(OffsetDateTime first, OffsetDateTime second) {
        if (first == null) return second;
        if (second == null) return first;
        return first.isAfter(second) ? first : second;
    }

    private String searchable(TripChange change) {
        List<String> values = new ArrayList<>(List.of(
            change.tripId(), change.tripNumber(), change.lineId(), change.lineNumber(),
            change.lineName(), change.destination(), change.kind()
        ));
        change.affectedStops().forEach(stop -> {
            values.add(stop.stationId());
            values.add(stop.stationName());
        });
        return normalize(String.join(" ", values));
    }

    private List<JsonNode> exceptionStops(JsonNode trip) {
        JsonNode direct = trip.path("Stop");
        if (direct.isMissingNode() || direct.isNull()) direct = trip.path("Stops").path("Stop");
        return elements(direct);
    }

    private List<JsonNode> elements(JsonNode value) {
        if (value == null || value.isMissingNode() || value.isNull()) return List.of();
        if (!value.isArray()) return List.of(value);
        List<JsonNode> result = new ArrayList<>();
        value.forEach(result::add);
        return result;
    }

    private LocalDate serviceDate(String value, OffsetDateTime now) {
        if (value != null && !value.isBlank()) {
            String candidate = value.trim();
            for (DateTimeFormatter format : List.of(DateTimeFormatter.BASIC_ISO_DATE, DateTimeFormatter.ISO_LOCAL_DATE)) {
                try {
                    return LocalDate.parse(candidate, format);
                } catch (DateTimeParseException ignored) {
                    // Try the next source format.
                }
            }
            if (candidate.length() >= 10) {
                try {
                    return LocalDate.parse(candidate.substring(0, 10), DateTimeFormatter.ISO_LOCAL_DATE);
                } catch (DateTimeParseException ignored) {
                    // Fall through to the current Toronto service date.
                }
            }
        }
        return now.atZoneSameInstant(TORONTO).toLocalDate();
    }

    private boolean bool(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value != null && (value.asBoolean(false) || "true".equalsIgnoreCase(value.asText("")));
    }

    private Integer integer(JsonNode value) {
        return value != null && value.canConvertToInt() ? value.asInt() : null;
    }

    private String text(JsonNode node, String field) {
        JsonNode value = node == null ? null : node.get(field);
        return value == null || value.isNull() ? "" : value.asText("").trim();
    }

    private String firstNonBlank(String first, String fallback) {
        return first == null || first.isBlank() ? fallback == null ? "" : fallback : first;
    }

    private String normalize(String value) {
        return value == null ? "" : value.toLowerCase(Locale.CANADA).trim();
    }

    private String cleanDestination(String raw) {
        if (raw == null || raw.isBlank()) return "";
        String cleaned = raw.replaceAll("(?i)^[A-Za-z]{1,4}\\s*-\\s*", "").trim();
        for (StationResponses.StationSummaryResponse station : RegionalNetworkCatalog.stations()) {
            if (station.name().equalsIgnoreCase(cleaned)
                || cleaned.equalsIgnoreCase(station.name() + " GO")
                || cleaned.equalsIgnoreCase(station.name() + " Station")
                || cleaned.equalsIgnoreCase(station.name() + " Station GO")
                || cleaned.equalsIgnoreCase(station.name() + " GO Station")) {
                return station.name();
            }
        }
        return cleaned.replaceAll("(?i)\\s+(GO(\\s+Station|\\s+Centre)?|Station)$", "").trim();
    }

    /** Why the trip changed, or blank: "Train Cancellation" is what happened, not a cause. */
    private static String cause(RegionalAlertClassification classification) {
        String cause = classification.riderCause();
        return RegionalStatedCause.UNKNOWN.equals(cause) ? "" : cause;
    }

    private record Candidate(
        String kind,
        String tripId,
        String tripNumber,
        String lineId,
        String destination,
        LocalDate serviceDate,
        OffsetDateTime scheduledStartAt,
        OffsetDateTime updatedAt,
        boolean scheduleMatched,
        String title,
        String description,
        String cause,
        List<String> sourceSystems,
        List<AffectedStop> affectedStops
    ) {}

    /** One train a notice cancels: its schedule rows, and the number the notice or else the timetable gives it. */
    private record CancelledTrain(List<MatchedDeparture> schedule, String tripNumber) {}

    private record CachedChanges(OffsetDateTime computedAt, CurrentChanges changes) {}

    /**
     * Records requested identities and titled legs while unresolved; answers from one batched query per date
     * and kind once resolved.
     */
    private static final class ScheduleLookup {
        private final Map<LocalDate, Set<String>> requested = new LinkedHashMap<>();
        private final Map<LocalDate, Set<TimedLeg>> requestedLegs = new LinkedHashMap<>();
        private final Map<LocalDate, Map<String, List<MatchedDeparture>>> resolved;
        private final Map<LocalDate, Map<TimedLeg, List<MatchedDeparture>>> resolvedLegs;

        ScheduleLookup() {
            this.resolved = null;
            this.resolvedLegs = null;
        }

        private ScheduleLookup(
            Map<LocalDate, Map<String, List<MatchedDeparture>>> resolved,
            Map<LocalDate, Map<TimedLeg, List<MatchedDeparture>>> resolvedLegs
        ) {
            this.resolved = resolved;
            this.resolvedLegs = resolvedLegs;
        }

        List<MatchedDeparture> confidentSchedule(String identity, LocalDate serviceDate) {
            if (identity == null || identity.isBlank() || serviceDate == null) return List.of();
            if (resolved == null) {
                requested.computeIfAbsent(serviceDate, ignored -> new LinkedHashSet<>()).add(identity);
                return List.of();
            }
            List<MatchedDeparture> rows = resolved.getOrDefault(serviceDate, Map.of()).getOrDefault(identity, List.of());
            return rows.stream().map(MatchedDeparture::tripId).distinct().count() == 1 ? rows : List.of();
        }

        /** The rows of every trip running the leg on the date, several trips' when several do. */
        List<MatchedDeparture> running(TimedLeg leg, LocalDate serviceDate) {
            if (resolvedLegs == null) {
                requestedLegs.computeIfAbsent(serviceDate, ignored -> new LinkedHashSet<>()).add(leg);
                return List.of();
            }
            return resolvedLegs.getOrDefault(serviceDate, Map.of()).getOrDefault(leg, List.of());
        }

        ScheduleLookup resolve(RegionalGtfsScheduleRepository repository) {
            Map<LocalDate, Map<String, List<MatchedDeparture>>> result = new LinkedHashMap<>();
            requested.forEach((date, identities) -> result.put(date, repository.findActiveTrips(identities, date)));
            Map<LocalDate, Map<TimedLeg, List<MatchedDeparture>>> legs = new LinkedHashMap<>();
            requestedLegs.forEach((date, wanted) -> legs.put(date, repository.findActiveTripsRunning(wanted, date)));
            return new ScheduleLookup(result, legs);
        }
    }

    private record CurrentChanges(
        Map<String, Accumulator> changes,
        List<OperationalRecord> records,
        List<StoredClassification> cancellationNotices
    ) {}

    private static final class Accumulator {
        private final String kind;
        private final String tripId;
        private final String tripNumber;
        private final String lineId;
        private final String destination;
        private final LocalDate serviceDate;
        private final OffsetDateTime scheduledStartAt;
        private boolean scheduleMatched;
        private String title;
        private String description;
        private String cause;
        private OffsetDateTime updatedAt;
        private final Set<String> sourceSystems = new LinkedHashSet<>();
        private final Map<String, AffectedStop> affectedStops = new LinkedHashMap<>();

        private Accumulator(Candidate candidate) {
            kind = candidate.kind();
            tripId = candidate.tripId();
            tripNumber = candidate.tripNumber();
            lineId = candidate.lineId();
            destination = candidate.destination();
            serviceDate = candidate.serviceDate();
            scheduledStartAt = candidate.scheduledStartAt();
            scheduleMatched = candidate.scheduleMatched();
            title = candidate.title();
            description = candidate.description();
            cause = candidate.cause();
            merge(candidate);
        }

        private void merge(Candidate candidate) {
            sourceSystems.addAll(candidate.sourceSystems());
            scheduleMatched = scheduleMatched || candidate.scheduleMatched();
            if (title.isBlank() && !candidate.title().isBlank()) title = candidate.title();
            if (description.isBlank() && !candidate.description().isBlank()) description = candidate.description();
            if (cause.isBlank() && !candidate.cause().isBlank()) cause = candidate.cause();
            if (updatedAt == null || candidate.updatedAt() != null && candidate.updatedAt().isAfter(updatedAt)) {
                updatedAt = candidate.updatedAt();
            }
            candidate.affectedStops().forEach(stop -> affectedStops.putIfAbsent(
                stop.stationId() + ":" + stop.kind(), stop
            ));
        }

        private TripChange response() {
            RegionalNetworkCatalog.Route route = RegionalNetworkCatalog.route(lineId).orElse(null);
            String number = route == null ? "GO" : route.number();
            String name = route == null ? "GO Train" : route.name();
            return new TripChange(
                "regional-trip-change-" + serviceDate + "-" + tripId.replaceAll("[^A-Za-z0-9_-]", "-") + "-" + kind,
                kind, tripId, tripNumber, lineId, number, name, destination, serviceDate,
                scheduledStartAt, updatedAt, scheduleMatched, title, description, cause,
                List.copyOf(sourceSystems), List.copyOf(affectedStops.values())
            );
        }
    }
}
