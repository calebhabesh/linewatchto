package com.calebhabesh.linewatch.regional;

import com.calebhabesh.linewatch.arrival.schedule.GtfsServiceTime;
import com.calebhabesh.linewatch.commute.CommuteResponses;
import com.calebhabesh.linewatch.regional.RegionalGtfsScheduleRepository.StationService;
import com.calebhabesh.linewatch.status.StatusResponses;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.Set;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * Which days the GO and UP lines run, from the published timetable: Milton and Richmond Hill have no trains
 * on weekends, on holidays, or on a weekday run to a holiday timetable (Mon, Dec 28, 2026), so no rule by
 * weekday would do. This is what is planned, never a disruption: it sets no status, impact, or push.
 *
 * <p>Nothing is said of a day the timetable does not cover. An import that runs out would otherwise read as
 * every line having the day off, so an agency's lines have no trains only on a day another of its lines runs.
 */
@Service
public class RegionalServiceDays {
    private static final Logger log = LoggerFactory.getLogger(RegionalServiceDays.class);
    private static final ZoneId TORONTO = ZoneId.of("America/Toronto");
    /** The last trains arrive before 2 AM and the first leave before 5 AM. */
    private static final int DAY_STARTS_AT_HOUR = 3;
    /** How far ahead the next day with trains is looked for. */
    private static final int LOOKAHEAD_DAYS = 21;
    /** Weekend days ahead the timetable must cover: more than the rest of this weekend and the next. */
    private static final int MIN_WEEKEND_DAYS = 4;
    static final int MIDDAY_FROM_SECONDS = 10 * 3600 + 1800;
    static final int MIDDAY_TO_SECONDS = 14 * 3600 + 1800;
    /** A station has rush hour trains only if the last one home is before this: Old Elm's run to 11 PM. */
    private static final int EVENING_FROM_SECONDS = 21 * 3600;
    /** A station has fewer trains with under this many a way, and at most 60% of its line's busiest station. */
    static final int FEWER_TRAINS_UNDER = 10;
    private static final int FEWER_TRAINS_MAX_PERCENT = 60;
    private static final String UNION = "union";

    private record Snapshot(
        String signature,
        List<StationService> stationServices,
        List<RegionalTimetable.ServiceCalendar> calendars,
        Map<LocalDate, Map<String, Integer>> exceptions,
        Map<LocalDate, Day> days
    ) {
        /** A day's trains, worked out once. Few days are asked for: today, the lookahead, and riders' next trips. */
        Day day(LocalDate date) {
            Day known = days.get(date);
            if (known != null) return known;
            Set<String> active = RegionalTimetable.activeServices(
                date, calendars, exceptions.getOrDefault(date, Map.of()));
            Day day = new Day(stationServices.stream().filter(row -> active.contains(row.serviceKey())).toList());
            days.put(date, day);
            return day;
        }
    }

    /** The trains of one service day. */
    private record Day(List<StationService> trains, Set<String> lineIds, Set<String> agencies, Set<String> stops) {
        Day(List<StationService> trains) {
            this(
                trains,
                trains.stream().map(StationService::lineId).collect(Collectors.toUnmodifiableSet()),
                trains.stream().map(row -> agency(row.lineId())).collect(Collectors.toUnmodifiableSet()),
                trains.stream().map(row -> stop(row.lineId(), row.stationId())).collect(Collectors.toUnmodifiableSet())
            );
        }

        boolean serves(String lineId, String stationId) {
            return stops.contains(stop(lineId, stationId));
        }

        /** Into Union in the morning and out in the afternoon, with nothing in the middle of the day. */
        boolean rushHourOnly(String lineId) {
            return rushHourOnly(trains.stream().filter(row -> row.lineId().equals(lineId)).toList());
        }

        private static boolean rushHourOnly(List<StationService> line) {
            return line.stream().anyMatch(StationService::towardUnion)
                && line.stream().anyMatch(row -> !row.towardUnion())
                && line.stream().allMatch(row -> !row.midday()
                    && (row.towardUnion() ? row.lastSeconds() < MIDDAY_FROM_SECONDS : row.firstSeconds() > MIDDAY_TO_SECONDS));
        }

        /**
         * Stations far quieter than the rest of their line today, in the line's order: past Aurora, Mount Joy,
         * and West Harbour. A line quiet from end to end has none, and Union is never one.
         */
        List<StatusResponses.StationWithFewerTrainsDto> fewerTrains(RegionalNetworkCatalog.Route route, LocalDate date) {
            Map<String, List<StationService>> byStation = trains.stream()
                .filter(row -> row.lineId().equals(route.id()))
                .collect(Collectors.groupingBy(StationService::stationId));
            int busiest = byStation.values().stream().mapToInt(Day::busierWay).max().orElse(0);
            List<StatusResponses.StationWithFewerTrainsDto> fewer = new ArrayList<>();
            for (String stationId : route.stationIds()) {
                List<StationService> rows = byStation.get(stationId);
                if (rows == null || UNION.equals(stationId)) continue;
                int most = busierWay(rows);
                if (most >= FEWER_TRAINS_UNDER || most * 100 > busiest * FEWER_TRAINS_MAX_PERCENT) continue;
                // One train a way is told by its count: "rush hour" would promise a choice of trains.
                boolean rushHourOnly = most > 1 && rushHourOnly(rows)
                    && rows.stream().allMatch(row -> row.lastSeconds() < EVENING_FROM_SECONDS);
                fewer.add(new StatusResponses.StationWithFewerTrainsDto(
                    stationId, trains(rows, true), trains(rows, false), rushHourOnly,
                    lastAt(rows, true, date), lastAt(rows, false, date)));
            }
            return List.copyOf(fewer);
        }

        private static int busierWay(List<StationService> rows) {
            return Math.max(trains(rows, true), trains(rows, false));
        }

        private static OffsetDateTime lastAt(List<StationService> rows, boolean towardUnion, LocalDate date) {
            OptionalInt last = rows.stream().filter(row -> row.towardUnion() == towardUnion)
                .mapToInt(StationService::lastSeconds).max();
            return last.isEmpty() ? null
                : GtfsServiceTime.at(date, last.getAsInt());
        }

        private static int trains(List<StationService> rows, boolean towardUnion) {
            return rows.stream().filter(row -> row.towardUnion() == towardUnion).mapToInt(StationService::trains).sum();
        }
    }

    private final RegionalGtfsScheduleRepository repository;
    private final Clock clock;
    private volatile Snapshot snapshot;

    @Autowired
    public RegionalServiceDays(RegionalGtfsScheduleRepository repository, Clock clock) {
        this.repository = repository;
        this.clock = clock;
    }

    /** The service day a moment falls in: trains after midnight belong to the day before. */
    public static LocalDate serviceDate(Instant moment) {
        return moment.atZone(TORONTO).minusHours(DAY_STARTS_AT_HOUR).toLocalDate();
    }

    /** Today's plan for each line the timetable covers. Empty when there is none to go by. */
    public Map<String, StatusResponses.LineScheduleDto> today() {
        Snapshot current = currentSnapshot();
        if (current == null) return Map.of();
        LocalDate today = serviceDate(clock.instant());
        Day day = current.day(today);
        Map<String, StatusResponses.LineScheduleDto> schedules = new LinkedHashMap<>();
        for (RegionalNetworkCatalog.Route route : RegionalNetworkCatalog.routes()) {
            String lineId = route.id();
            if (!day.agencies().contains(agency(lineId))) continue;
            boolean runs = day.lineIds().contains(lineId);
            if (!runs) {
                // A line the timetable never lists is unknown, not off for the day.
                if (current.stationServices().stream().noneMatch(row -> row.lineId().equals(lineId))) continue;
                schedules.put(lineId, new StatusResponses.LineScheduleDto(
                    today, false, nextDate(current, today, next -> next.lineIds().contains(lineId)),
                    noWeekendService(current, today, lineId, next -> next.lineIds().contains(lineId)), false, List.of(), List.of()));
                continue;
            }
            List<StatusResponses.StationWithoutTrainsDto> skipped = new ArrayList<>();
            for (String stationId : route.stationIds()) {
                if (day.serves(lineId, stationId)) continue;
                // As above: a station no coming day serves is not one with the day off.
                LocalDate next = nextDate(current, today, later -> later.serves(lineId, stationId));
                if (next != null) skipped.add(new StatusResponses.StationWithoutTrainsDto(stationId, next,
                    noWeekendService(current, today, lineId, later -> later.serves(lineId, stationId))));
            }
            schedules.put(lineId, new StatusResponses.LineScheduleDto(
                today, true, null, false, day.rushHourOnly(lineId), List.copyOf(skipped),
                day.fewerTrains(route, today)));
        }
        return schedules;
    }

    /**
     * Set when a route has no trains at all on a service date. Each stretch on one line needs trains at both
     * its ends that day, on that line or another serving both; only whole days are judged, not hours.
     */
    public Optional<CommuteResponses.NoTrainsResponse> withoutTrains(CommuteResponses.PathResponse path, LocalDate date) {
        if (path == null || !path.available() || path.segmentHops() == null || path.segmentHops().isEmpty()) {
            return Optional.empty();
        }
        Snapshot current = currentSnapshot();
        if (current == null) return Optional.empty();
        List<CommuteResponses.PathSegmentHopResponse> stretches = stretches(path.segmentHops());
        Day day = current.day(date);
        boolean covered = stretches.stream().allMatch(stretch -> day.agencies().contains(agency(stretch.lineId())));
        if (!covered || runs(day, stretches)) return Optional.empty();
        LocalDate next = nextDate(current, date, later -> runs(later, stretches));
        // Never running in the coming weeks is a route the timetable does not describe, not a day off.
        return next == null ? Optional.empty() : Optional.of(new CommuteResponses.NoTrainsResponse(date, next));
    }

    private static boolean runs(Day day, List<CommuteResponses.PathSegmentHopResponse> stretches) {
        return stretches.stream().allMatch(stretch -> day.lineIds().stream().anyMatch(lineId ->
            day.serves(lineId, stretch.fromStationId()) && day.serves(lineId, stretch.toStationId())));
    }

    /** The route's hops joined into one per line ridden. */
    static List<CommuteResponses.PathSegmentHopResponse> stretches(
        List<CommuteResponses.PathSegmentHopResponse> hops
    ) {
        List<CommuteResponses.PathSegmentHopResponse> stretches = new ArrayList<>();
        for (CommuteResponses.PathSegmentHopResponse hop : hops) {
            CommuteResponses.PathSegmentHopResponse last = stretches.isEmpty() ? null : stretches.getLast();
            if (last != null && last.lineId().equals(hop.lineId())) {
                stretches.set(stretches.size() - 1, new CommuteResponses.PathSegmentHopResponse(
                    last.segmentId(), last.lineId(), last.fromStationId(), hop.toStationId(), last.travelDirection()));
            } else {
                stretches.add(hop);
            }
        }
        return stretches;
    }

    private static LocalDate nextDate(Snapshot current, LocalDate after, Predicate<Day> hasTrains) {
        for (int ahead = 1; ahead <= LOOKAHEAD_DAYS; ahead++) {
            LocalDate date = after.plusDays(ahead);
            if (hasTrains.test(current.day(date))) return date;
        }
        return null;
    }

    /**
     * Whether a weekend day without trains is the usual pattern: none run on the coming weekends either. A
     * weekend closed for track work is followed by one with trains, and too little timetable claims nothing.
     */
    private static boolean noWeekendService(Snapshot current, LocalDate today, String lineId, Predicate<Day> hasTrains) {
        if (!weekend(today)) return false;
        List<Day> weekends = today.plusDays(1).datesUntil(today.plusDays(LOOKAHEAD_DAYS + 1))
            .filter(RegionalServiceDays::weekend)
            .map(current::day)
            .filter(day -> day.agencies().contains(agency(lineId)))
            .toList();
        return weekends.size() >= MIN_WEEKEND_DAYS && weekends.stream().noneMatch(hasTrains);
    }

    private static boolean weekend(LocalDate date) {
        return date.getDayOfWeek() == DayOfWeek.SATURDAY || date.getDayOfWeek() == DayOfWeek.SUNDAY;
    }

    /** GO and UP publish separate timetables, which end on different days. */
    private static String agency(String lineId) {
        return "regional-up".equals(lineId) ? "up" : "go";
    }

    private static String stop(String lineId, String stationId) {
        return lineId + "|" + stationId;
    }

    /** The active imports, read again when one changes. Null without a timetable or when it cannot be read. */
    private Snapshot currentSnapshot() {
        Snapshot cached = snapshot;
        try {
            String signature = repository.activeImportSignature();
            if (signature == null || signature.isEmpty()) return null;
            if (cached != null && signature.equals(cached.signature())) return cached;
            synchronized (this) {
                cached = snapshot;
                if (cached != null && signature.equals(cached.signature())) return cached;
                Map<LocalDate, Map<String, Integer>> exceptions = new HashMap<>();
                for (RegionalTimetable.ServiceException exception : repository.activeExceptions()) {
                    exceptions.computeIfAbsent(exception.date(), ignored -> new HashMap<>())
                        .put(exception.serviceKey(), exception.type());
                }
                Snapshot next = new Snapshot(signature,
                    repository.stationServices(MIDDAY_FROM_SECONDS, MIDDAY_TO_SECONDS),
                    repository.activeCalendars(), exceptions, new java.util.concurrent.ConcurrentHashMap<>());
                snapshot = next;
                return next;
            }
        } catch (RuntimeException failure) {
            log.warn("Regional service days unavailable: {}", failure.getClass().getSimpleName());
            return null;
        }
    }
}
