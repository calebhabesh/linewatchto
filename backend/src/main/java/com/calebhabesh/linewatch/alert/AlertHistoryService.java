package com.calebhabesh.linewatch.alert;

import com.calebhabesh.linewatch.alert.AlertDashboardService.PlannedClosureDto.ScheduledWindow;
import com.calebhabesh.linewatch.alert.AlertHistoryRepository.RegionalPlannedAlertMeta;
import com.calebhabesh.linewatch.alert.AlertHistoryResponses.AlertHistoryEventDto;
import com.calebhabesh.linewatch.alert.AlertHistoryResponses.AlertHistoryIncidentDto;
import com.calebhabesh.linewatch.alert.AlertHistoryResponses.AlertHistoryPlannedScheduleDto;
import com.calebhabesh.linewatch.alert.AlertHistoryResponses.AlertHistoryResponse;
import com.calebhabesh.linewatch.alert.AlertHistoryResponses.AlertHistoryStopDto;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryReadRepository;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryReadRepository.NoticeHistoryRow;
import com.calebhabesh.linewatch.regional.RegionalAdvisoryDelay;
import com.calebhabesh.linewatch.regional.RegionalPlannedWork;
import com.calebhabesh.linewatch.regional.RegionalServiceDateFormatter;
import com.calebhabesh.linewatch.regional.RegionalSurfaceServiceNoticeService;
import com.calebhabesh.linewatch.station.StationDisplayNameFormatter;
import com.calebhabesh.linewatch.regional.RegionalNetworkCatalog;
import com.calebhabesh.linewatch.ingestion.TtcSubwayClosureParser;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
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
import org.springframework.stereotype.Service;

/**
 * Alert History (plan 18 N4). {@code rail} lists rail alerts, plus GO/UP Service Notices about
 * trains; {@code surface} lists streetcar, bus and GO Bus notices; {@code all} lists both, newest
 * latest event first. A request without a mode ({@code alerts}) lists rail alerts only, as before
 * notices were recorded: a client that sends none can't tell a notice from an alert. Notices read
 * as notices: Notice Posted, Notice Updated and No Longer Listed, never Service restored.
 */
@Service
public class AlertHistoryService {
    public static final String MODE_RAIL = "rail";
    public static final String MODE_SURFACE = "surface";
    public static final String MODE_ALL = "all";
    /** No mode or an unknown one: rail alerts only, the response before plan 18. */
    public static final String MODE_ALERTS = "alerts";
    static final String KIND_ALERT = "alert";
    static final String KIND_NOTICE = "notice";
    /** A GO/UP notice whose place or time is unclear; Alert History lists it among the notices. */
    static final String ADVISORY = "advisory";
    static final String NO_LONGER_LISTED = "No Longer Listed";
    /** A rail alert that opens this soon after a GO/UP notice ended took it over (a late reading). */
    static final Duration FOLD_GAP = Duration.ofMinutes(10);

    private static final ZoneId TORONTO_ZONE = ZoneId.of("America/Toronto");
    private static final DateTimeFormatter SERVICE_DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.ENGLISH);
    private static final String TEXT_DATE_RANGE = "text-date-range";
    private static final int MAX_LIMIT = 5_000;
    private static final Pattern METROLINX_NUMBER = Pattern.compile("(?i)^M0*(\\d+)$");

    private final AlertHistoryRepository repository;
    private final NoticeHistoryReadRepository notices;
    private final Clock clock;
    private final TtcPlannedAdvisoryHistory plannedAdvisories;

    public AlertHistoryService(AlertHistoryRepository repository, NoticeHistoryReadRepository notices, Clock clock) {
        this.repository = repository;
        this.notices = notices;
        this.clock = clock;
        this.plannedAdvisories = new TtcPlannedAdvisoryHistory(repository);
    }

    public AlertHistoryResponse history(String requestedPeriod, Integer requestedLimit) {
        return history("ttc", requestedPeriod, requestedLimit);
    }

    public AlertHistoryResponse history(String requestedNetwork, String requestedPeriod, Integer requestedLimit) {
        return history(requestedNetwork, requestedPeriod, MODE_ALERTS, requestedLimit);
    }

    public AlertHistoryResponse history(
        String requestedNetwork,
        String requestedPeriod,
        String requestedMode,
        Integer requestedLimit
    ) {
        String network = normalizeNetwork(requestedNetwork);
        String period = normalizePeriod(requestedPeriod);
        String mode = normalizeMode(requestedMode);
        OffsetDateTime until = OffsetDateTime.now(clock).atZoneSameInstant(TORONTO_ZONE).toOffsetDateTime();
        OffsetDateTime since = switch (period) {
            case "7d" -> until.minusDays(7);
            case "30d" -> until.minusDays(30);
            default -> until.toLocalDate().atStartOfDay(TORONTO_ZONE).toOffsetDateTime();
        };
        int limit = normalizeLimit(requestedLimit);

        List<Listed> alerts = List.of();
        if (!MODE_SURFACE.equals(mode)) {
            alerts = "regional".equals(network)
                ? group(repository.findRegionalLifecycleRows(since, until, limit), network)
                : groupTtc(repository.findLifecycleRows(since, until, limit), since, until);
        }
        Set<String> noticeModes = switch (mode) {
            case MODE_ALL -> Set.of(MODE_RAIL, MODE_SURFACE);
            case MODE_ALERTS -> Set.of();
            default -> Set.of(mode);
        };
        List<Listed> recordedNotices = noticeModes.isEmpty()
            ? List.of()
            : groupNotices(notices.findOccurrenceRows(network, noticeModes, since, until, limit));
        if ("regional".equals(network) && !alerts.isEmpty()) {
            recordedNotices = withoutFolded(recordedNotices, alerts, until);
            alerts = withRegionalPlannedSchedules(foldedCopies(alerts, until));
        }

        List<Listed> merged = new ArrayList<>(alerts);
        merged.addAll(recordedNotices);
        // Stable, so each kind keeps its query's order on equal times and alerts come first.
        merged.sort(Comparator.comparing((Listed listed) -> listed.incident().latestEventAt()).reversed());
        List<AlertHistoryIncidentDto> incidents = merged.stream().limit(limit).map(Listed::incident).toList();
        return new AlertHistoryResponse(
            until, period, since, until, incidents, mode,
            notices.findRecordingStartedAt(network).orElse(null)
        );
    }

    static String normalizeNetwork(String network) {
        return "regional".equalsIgnoreCase(network) ? "regional" : "ttc";
    }

    /**
     * Missing or unknown modes are {@code alerts}: what clients that send no mode always saw. Those
     * clients would label a GO/UP train notice as an alert ("Cleared Alert"), so they never get one.
     */
    static String normalizeMode(String mode) {
        if (MODE_RAIL.equalsIgnoreCase(mode)) return MODE_RAIL;
        if (MODE_SURFACE.equalsIgnoreCase(mode)) return MODE_SURFACE;
        if (MODE_ALL.equalsIgnoreCase(mode)) return MODE_ALL;
        return MODE_ALERTS;
    }

    static String normalizePeriod(String period) {
        if ("7d".equalsIgnoreCase(period) || "week".equalsIgnoreCase(period)) {
            return "7d";
        }
        if ("30d".equalsIgnoreCase(period) || "month".equalsIgnoreCase(period)) {
            return "30d";
        }
        return "today";
    }

    static int normalizeLimit(Integer requestedLimit) {
        return Math.max(1, Math.min(requestedLimit == null ? MAX_LIMIT : requestedLimit, MAX_LIMIT));
    }

    private List<Listed> group(
        List<AlertHistoryRepository.AlertHistoryRow> rows,
        String network
    ) {
        Map<OccurrenceKey, List<AlertHistoryRepository.AlertHistoryRow>> byOccurrence = new LinkedHashMap<>();
        for (AlertHistoryRepository.AlertHistoryRow row : rows) {
            OccurrenceKey key = new OccurrenceKey(row.alertId(), row.occurrenceNumber());
            byOccurrence.computeIfAbsent(key, ignored -> new ArrayList<>()).add(row);
        }
        return byOccurrence.values().stream()
            .map(incidentRows -> {
                AlertHistoryIncidentDto incident = incident(incidentRows, network);
                OffsetDateTime start = incidentRows.getLast().snapshotTime();
                return new Listed(incident, start, metrolinxNumbers(List.of(incident.sourceId())), texts(incident));
            })
            .toList();
    }

    /** TTC rail alerts, each planned advisory told once ({@link TtcPlannedAdvisoryHistory}). */
    private List<Listed> groupTtc(
        List<AlertHistoryRepository.AlertHistoryRow> rows,
        OffsetDateTime since,
        OffsetDateTime until
    ) {
        return plannedAdvisories.incidents(rows, since, until,
                found -> group(found, "ttc").stream().map(Listed::incident).toList()).stream()
            .map(incident -> new Listed(incident, incident.events().getLast().happenedAt(), Set.of(), Set.of()))
            .toList();
    }

    private List<Listed> groupNotices(List<NoticeHistoryRow> rows) {
        Map<Long, List<NoticeHistoryRow>> byOccurrence = new LinkedHashMap<>();
        for (NoticeHistoryRow row : rows) {
            byOccurrence.computeIfAbsent(row.occurrenceId(), ignored -> new ArrayList<>()).add(row);
        }
        return byOccurrence.values().stream()
            .map(occurrence -> {
                AlertHistoryIncidentDto incident = noticeIncident(occurrence);
                return new Listed(incident, occurrence.getLast().happenedAt(),
                    metrolinxNumbers(occurrence.stream().map(NoticeHistoryRow::sourceId).toList()), texts(incident));
            })
            .toList();
    }

    /** Every title and text the incident has had, as copies compare them. */
    private static Set<String> texts(AlertHistoryIncidentDto incident) {
        return incident.events().stream()
            .map(event -> RegionalSurfaceServiceNoticeService.textKey(event.title(), event.description()))
            .filter(text -> !text.isBlank())
            .collect(java.util.stream.Collectors.toSet());
    }

    /**
     * A GO/UP notice that a listed rail alert tells is that alert told twice, and goes when the two
     * overlap or the alert opened within {@link #FOLD_GAP} of the notice's end:
     * <ul>
     *   <li>Any notice from the alert's Metrolinx notice: the record's own, which the panel drops once
     *       a (possibly late) reading yields a rail impact, and the ones for its timetable and
     *       unverified clauses ("Timetable adjustment — Dec. 5-6"), whose text the alert shows in
     *       full. JSON and GTFS-RT posts of one notice share its number ({@code M0000534503},
     *       {@code 534503}).</li>
     *   <li>A notice with the alert's title and text under another number, such as the GO Bus post
     *       of a weekend closure. Bus panels list it, so it stays where no alerts are listed.</li>
     * </ul>
     */
    private List<Listed> withoutFolded(List<Listed> recordedNotices, List<Listed> alerts, OffsetDateTime until) {
        return recordedNotices.stream()
            .filter(notice -> alerts.stream().noneMatch(alert ->
                (alert.metrolinxNumbers().stream().anyMatch(notice.metrolinxNumbers()::contains)
                    || alert.texts().stream().anyMatch(notice.texts()::contains))
                    && !notice.start().isAfter(alert.end(until))
                    && !alert.start().isAfter(notice.end(until).plus(FOLD_GAP))))
            .toList();
    }

    /**
     * GO/UP copies of one disruption, one card each ({@link RegionalAlertHistoryCopies}). Notices
     * were folded against every copy first. A card no reading could place is still a delay when its
     * words report one ({@link RegionalAdvisoryDelay}); it ends as No Longer Listed all the same.
     */
    private List<Listed> foldedCopies(List<Listed> alerts, OffsetDateTime until) {
        return RegionalAlertHistoryCopies.fold(alerts.stream().map(Listed::incident).toList(), until).stream()
            .map(incident -> ADVISORY.equals(incident.eventType()) && incident.events().stream().anyMatch(event ->
                RegionalAdvisoryDelay.reported(event.title(), event.description(), incident.lineId()))
                ? incident.withEventType("delay") : incident)
            .map(incident -> new Listed(incident, incident.events().getLast().happenedAt(),
                metrolinxNumbers(List.of(incident.sourceId())), texts(incident)))
            .toList();
    }

    /**
     * Enriches GO/UP planned closures in Alert History with their service-day schedule so cards can
     * show honest day-level progress without inventing clock precision or trusting posted periods.
     */
    private List<Listed> withRegionalPlannedSchedules(List<Listed> alerts) {
        List<String> candidateIds = alerts.stream()
            .map(Listed::incident)
            .filter(incident -> "planned-closure".equals(incident.eventType()) || "suspension".equals(incident.eventType()))
            .map(AlertHistoryIncidentDto::alertId)
            .filter(Objects::nonNull)
            .distinct()
            .toList();
        if (candidateIds.isEmpty()) {
            return alerts;
        }
        Map<String, RegionalPlannedAlertMeta> metaById = repository.findRegionalPlannedAlertMeta(candidateIds);
        if (metaById.isEmpty()) {
            return alerts;
        }
        Set<String> linesWithDatedWindows = new LinkedHashSet<>();
        for (RegionalPlannedAlertMeta meta : metaById.values()) {
            if (hasDatedRegionalWindow(meta) && meta.lineId() != null) {
                linesWithDatedWindows.add(meta.lineId());
            }
        }
        List<RegionalPlannedAlertMeta> activeLineDisruptions = linesWithDatedWindows.isEmpty()
            ? List.of()
            : repository.findActiveRegionalLineDisruptions(linesWithDatedWindows);

        return alerts.stream().map(listed -> {
            AlertHistoryIncidentDto incident = listed.incident();
            if (!"planned-closure".equals(incident.eventType()) && !"suspension".equals(incident.eventType())) {
                return listed;
            }
            RegionalPlannedAlertMeta meta = metaById.get(incident.alertId());
            boolean isPlanned = "planned-closure".equals(incident.eventType())
                || (meta != null && RegionalPlannedWork.planned(
                    meta.publishedAt(), meta.activePeriodStart(), meta.title(), meta.description(), meta.cause()));
            if (!isPlanned) {
                return listed;
            }
            AlertHistoryPlannedScheduleDto schedule = meta != null && hasDatedRegionalWindow(meta)
                ? regionalServiceDaySchedule(meta, activeLineDisruptions)
                : null;
            // A day-of copy with only a posted period keeps no schedule and stays a regular suspension card.
            if (schedule == null && !"planned-closure".equals(incident.eventType())) {
                return listed;
            }
            return new Listed(
                incident.withPlannedSchedule(Boolean.TRUE, schedule),
                listed.start(),
                listed.metrolinxNumbers(),
                listed.texts()
            );
        }).toList();
    }

    private static boolean hasDatedRegionalWindow(RegionalPlannedAlertMeta meta) {
        return TEXT_DATE_RANGE.equals(meta.activePeriodBasis())
            && meta.activePeriodStart() != null
            && meta.activePeriodEnd() != null
            && meta.activePeriodEnd().isAfter(meta.activePeriodStart());
    }

    private static AlertHistoryPlannedScheduleDto regionalServiceDaySchedule(
        RegionalPlannedAlertMeta meta,
        List<RegionalPlannedAlertMeta> activeLineDisruptions
    ) {
        OffsetDateTime start = meta.activePeriodStart();
        OffsetDateTime end = meta.activePeriodEnd();
        LocalDate first = start.atZoneSameInstant(TORONTO_ZONE).toLocalDate();
        LocalDate last = RegionalServiceDateFormatter.lastServiceDay(end);
        if (last.isBefore(first)) {
            return null;
        }
        String dates = first.equals(last)
            ? SERVICE_DAY.format(first)
            : SERVICE_DAY.format(first) + " – " + SERVICE_DAY.format(last);
        boolean timedEnd = RegionalServiceDateFormatter.endTime(end) != null;
        String hours = timedEnd ? "Until " + RegionalServiceDateFormatter.clock(end) : "All Day";
        OffsetDateTime lastWindowEnd = followedOnRegionalLine(meta, activeLineDisruptions) ? null : end;
        return new AlertHistoryPlannedScheduleDto(
            "service-days",
            false,
            "suspension",
            dates,
            hours,
            lastWindowEnd,
            List.of(new ScheduledWindow(start, end, null, null, "suspension"))
        );
    }

    private static boolean followedOnRegionalLine(
        RegionalPlannedAlertMeta meta,
        List<RegionalPlannedAlertMeta> activeLineDisruptions
    ) {
        OffsetDateTime end = meta.activePeriodEnd();
        if (end == null || meta.lineId() == null) return true;
        OffsetDateTime returnDayEnds = end.atZoneSameInstant(TORONTO_ZONE).toLocalDate().plusDays(1)
            .atStartOfDay(TORONTO_ZONE).toOffsetDateTime();
        return activeLineDisruptions.stream()
            .filter(other -> !meta.id().equals(other.id()) && meta.lineId().equals(other.lineId()))
            .filter(other -> !isLikelyDayOfCopyOf(other, meta))
            .anyMatch(other -> (other.activePeriodStart() == null || other.activePeriodStart().isBefore(returnDayEnds))
                && (other.activePeriodEnd() == null || other.activePeriodEnd().isAfter(end)));
    }

    private static boolean isLikelyDayOfCopyOf(RegionalPlannedAlertMeta other, RegionalPlannedAlertMeta announced) {
        return !TEXT_DATE_RANGE.equals(other.activePeriodBasis())
            && "suspension".equals(other.impactKind())
            && RegionalPlannedWork.planned(
                other.publishedAt(), other.activePeriodStart(), other.title(), other.description(), other.cause())
            && !RegionalPlannedWork.announcedAhead(other.publishedAt(), other.activePeriodStart())
            && other.activePeriodStart() != null
            && other.activePeriodStart().isBefore(announced.activePeriodEnd())
            && (other.activePeriodEnd() == null || other.activePeriodEnd().isAfter(announced.activePeriodStart()));
    }

    private AlertHistoryIncidentDto noticeIncident(List<NoticeHistoryRow> rows) {
        NoticeHistoryRow latest = rows.getFirst();
        NoticeHistoryRow opening = rows.getLast();
        boolean beforeHistory = rows.stream().anyMatch(NoticeHistoryRow::beforeHistory);
        OffsetDateTime firstSeenAt = beforeHistory || !"opened".equals(opening.state()) ? null : opening.happenedAt();
        OffsetDateTime lastUpdatedAt = rows.stream()
            .filter(row -> "updated".equals(row.state()))
            .map(NoticeHistoryRow::happenedAt)
            .max(OffsetDateTime::compareTo)
            .orElse(null);
        boolean cleared = "cleared".equals(latest.state());
        OffsetDateTime clearedAt = cleared ? latest.happenedAt() : null;
        Long durationMinutes = firstSeenAt != null && clearedAt != null
            ? Math.max(0, Duration.between(firstSeenAt, clearedAt).toMinutes())
            : null;
        return new AlertHistoryIncidentDto(
            "notice:" + latest.network() + ":" + latest.occurrenceId(),
            // The panel's current ID for the notice, which the View opens.
            latest.noticeKey(),
            latest.sourceId(),
            null,
            null,
            null,
            noticeEventType(latest.category()),
            latest.title(),
            latest.location(),
            noticeDirection(latest.direction()),
            noticeSourceLabel(latest.sourceSystem()),
            latest.cause(),
            cleared ? "cleared" : "active",
            latest.state(),
            latest.happenedAt(),
            firstSeenAt,
            lastUpdatedAt,
            clearedAt,
            durationMinutes,
            rows.stream().map(this::noticeEvent).toList(),
            List.of(),
            latest.mode(),
            KIND_NOTICE,
            latest.routeIds(),
            latest.stops().stream().map(stop -> new AlertHistoryStopDto(stop.stopId(), stop.stopName())).toList(),
            latest.routeType(),
            latest.category(),
            latest.timing(),
            latest.url(),
            beforeHistory
        );
    }

    private AlertHistoryEventDto noticeEvent(NoticeHistoryRow row) {
        return new AlertHistoryEventDto(
            row.id(),
            row.state(),
            noticeStateLabel(row.state(), row.beforeHistory()),
            row.happenedAt(),
            row.title(),
            row.description(),
            row.location(),
            noticeDirection(row.direction()),
            row.cause(),
            noticeSourceLabel(row.sourceSystem())
        );
    }

    /** Notice categories, kept apart from rail alert kinds ({@code delay}, {@code suspension}). */
    static String noticeEventType(String category) {
        String normalized = category == null ? "" : category.trim().toLowerCase(Locale.ROOT);
        return normalized.isEmpty() || KIND_NOTICE.equals(normalized) ? KIND_NOTICE : "notice-" + normalized;
    }

    static String noticeStateLabel(String state, boolean beforeHistory) {
        return switch (state == null ? "" : state) {
            case "opened" -> beforeHistory ? "Listed Before History Began" : "Notice Posted";
            case "updated" -> "Notice Updated";
            case "cleared" -> NO_LONGER_LISTED;
            default -> "Notice Event";
        };
    }

    private String noticeDirection(String direction) {
        return firstNonBlank(displayDirection(direction), direction);
    }

    private String noticeSourceLabel(String sourceSystem) {
        if (sourceSystem != null && sourceSystem.startsWith("metrolinx-")) return "Metrolinx Open API";
        if ("ttc-gtfs-rt".equals(sourceSystem)) return "TTC GTFS-RT";
        return "TTC Live Alerts";
    }

    static Set<String> metrolinxNumbers(List<String> sourceIds) {
        Set<String> numbers = new LinkedHashSet<>();
        for (String sourceId : sourceIds) {
            if (sourceId == null || sourceId.isBlank()) continue;
            Matcher matcher = METROLINX_NUMBER.matcher(sourceId.trim());
            numbers.add(matcher.matches() ? matcher.group(1) : sourceId.trim());
        }
        return numbers;
    }

    private AlertHistoryIncidentDto incident(
        List<AlertHistoryRepository.AlertHistoryRow> rows,
        String network
    ) {
        AlertHistoryRepository.AlertHistoryRow latest = rows.getFirst();
        RegionalNetworkCatalog.Route regionalRoute = "regional".equals(network)
            ? RegionalNetworkCatalog.route(latest.lineId()).orElse(null)
            : null;
        OffsetDateTime firstSeenAt = rows.stream()
            .filter(row -> "opened".equals(row.lifecycleState()))
            .map(AlertHistoryRepository.AlertHistoryRow::snapshotTime)
            .min(OffsetDateTime::compareTo)
            .orElse(null);
        OffsetDateTime lastUpdatedAt = rows.stream()
            .filter(row -> "updated".equals(row.lifecycleState()))
            .map(AlertHistoryRepository.AlertHistoryRow::snapshotTime)
            .max(OffsetDateTime::compareTo)
            .orElse(null);
        OffsetDateTime clearedAt = rows.stream()
            .filter(row -> "cleared".equals(row.lifecycleState()))
            .map(AlertHistoryRepository.AlertHistoryRow::snapshotTime)
            .max(OffsetDateTime::compareTo)
            .orElse(null);
        boolean cleared = "cleared".equals(latest.lifecycleState());
        Long durationMinutes = firstSeenAt != null && cleared && clearedAt != null
            ? Math.max(0, Duration.between(firstSeenAt, clearedAt).toMinutes())
            : null;

        List<AlertHistoryEventDto> events = rows.stream()
            .map(this::event)
            .toList();

        return new AlertHistoryIncidentDto(
            incidentId(latest.alertId(), rows),
            latest.alertId(),
            latest.sourceId(),
            latest.lineId(),
            regionalRoute == null ? latest.lineNumber() : regionalRoute.number(),
            regionalRoute == null ? latest.lineName() : regionalRoute.name(),
            eventType(rows),
            firstNonBlank(latest.title(), eventLabel(latest)),
            location(latest),
            displayDirection(latest.direction()),
            sourceLabel(latest.sourceAlertType()),
            cause(latest),
            cleared ? "cleared" : "active",
            latest.lifecycleState(),
            latest.snapshotTime(),
            firstSeenAt,
            lastUpdatedAt,
            clearedAt,
            durationMinutes,
            events,
            stationIds(latest),
            MODE_RAIL,
            KIND_ALERT,
            null,
            null,
            null,
            null,
            null,
            null,
            null
        );
    }

    private List<String> stationIds(AlertHistoryRepository.AlertHistoryRow row) {
        List<String> ids = new ArrayList<>();
        List<String> named = row.stationIds().isEmpty()
            ? java.util.Arrays.asList(row.startStationId(), row.endStationId())
            : row.stationIds();
        for (String id : named) {
            String normalized = firstNonBlank(id);
            if (normalized != null && !ids.contains(normalized)) {
                ids.add(normalized);
            }
        }
        return List.copyOf(ids);
    }

    private String incidentId(
        String alertId,
        List<AlertHistoryRepository.AlertHistoryRow> rows
    ) {
        // A GO/UP advisory's end row carries a negated id; the occurrence keeps its opening's.
        long firstSnapshotId = rows.stream()
            .map(AlertHistoryRepository.AlertHistoryRow::id)
            .filter(Objects::nonNull)
            .filter(id -> id > 0)
            .min(Long::compareTo)
            .orElse(0L);
        return alertId + ":occurrence:" + firstSnapshotId;
    }

    private AlertHistoryEventDto event(AlertHistoryRepository.AlertHistoryRow row) {
        return new AlertHistoryEventDto(
            row.id(),
            row.lifecycleState(),
            eventStateLabel(row),
            row.snapshotTime(),
            firstNonBlank(row.title(), eventLabel(row)),
            row.description(),
            location(row),
            displayDirection(row.direction()),
            cause(row),
            sourceLabel(row.sourceAlertType())
        );
    }

    /** The latest kind, or the disruption it was before what is left of it became an advisory. */
    private String eventType(List<AlertHistoryRepository.AlertHistoryRow> rows) {
        return rows.stream().map(this::eventType).filter(type -> !ADVISORY.equals(type)).findFirst().orElse(ADVISORY);
    }

    private String eventType(AlertHistoryRepository.AlertHistoryRow row) {
        return firstNonBlank(row.eventType(), row.impactKind(), "service-alert");
    }

    private String eventLabel(AlertHistoryRepository.AlertHistoryRow row) {
        String line = row.lineNumber() == null || row.lineNumber().isBlank()
            ? "TTC"
            : "Line " + row.lineNumber();
        return line + " " + canonicalEventTypeName(eventType(row));
    }

    private String canonicalEventTypeName(String eventType) {
        if (eventType == null) return "Alert";
        String label = AlertCategoryLabels.singular(eventType);
        return "Service Alert".equals(label) ? titleCase(eventType.replace("-", " ")) : label;
    }

    private String eventStateLabel(AlertHistoryRepository.AlertHistoryRow row) {
        String state = row.lifecycleState();
        return switch (state == null ? "" : state) {
            case "opened" -> "Alert opened";
            case "updated" -> "Alert updated";
            // An advisory never stopped service, so its end isn't a restoration.
            case "cleared" -> ADVISORY.equals(row.impactKind()) ? NO_LONGER_LISTED : "Service restored";
            default -> "Alert event";
        };
    }

    private String location(AlertHistoryRepository.AlertHistoryRow row) {
        String start = stationLabel(row.startStationId());
        String end = stationLabel(row.endStationId());
        if (start == null && end == null) {
            return "";
        }
        if (start == null) {
            return end;
        }
        if (end == null || start.equals(end)) {
            return start;
        }
        return start + " to " + end;
    }

    private String displayDirection(String direction) {
        return switch (normalize(direction)) {
            case "northbound" -> "Northbound";
            case "southbound" -> "Southbound";
            case "eastbound" -> "Eastbound";
            case "westbound" -> "Westbound";
            case "bidirectional" -> "Both Ways";
            default -> null;
        };
    }

    private String cause(AlertHistoryRepository.AlertHistoryRow row) {
        return firstNonBlank(titleCase(row.causeDescription()), titleCase(row.cause()));
    }

    private String sourceLabel(String sourceAlertType) {
        if (sourceAlertType != null && sourceAlertType.startsWith("metrolinx-")) {
            return "Metrolinx Open API";
        }
        if ("GTFS-RT".equalsIgnoreCase(sourceAlertType)) {
            return "TTC GTFS-RT";
        }
        if (TtcSubwayClosureParser.SOURCE_ALERT_TYPE.equalsIgnoreCase(sourceAlertType)) {
            return TtcSubwayClosureParser.SOURCE_ALERT_TYPE;
        }
        if ("Planned".equalsIgnoreCase(sourceAlertType)) {
            return "TTC Service Advisory";
        }
        return "TTC Live Alerts";
    }

    private String stationLabel(String stationId) {
        return StationDisplayNameFormatter.nullableFromStationId(stationId);
    }

    private String titleCase(String value) {
        String normalized = firstNonBlank(value);
        if (normalized == null) {
            return null;
        }
        StringBuilder result = new StringBuilder();
        for (String word : normalized.toLowerCase(Locale.ROOT).split("\\s+")) {
            if (word.isBlank()) {
                continue;
            }
            if (!result.isEmpty()) {
                result.append(' ');
            }
            result.append(word.substring(0, 1).toUpperCase(Locale.ROOT));
            if (word.length() > 1) {
                result.append(word.substring(1));
            }
        }
        return result.toString();
    }

    private String firstNonBlank(String... values) {
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                return value.trim();
            }
        }
        return null;
    }

    private String normalize(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
    }

    private record OccurrenceKey(String alertId, Long occurrenceNumber) {}

    /**
     * A listed incident with what the GO/UP fold compares: when it began and ended, its Metrolinx
     * notice numbers, and its titles and texts ({@link RegionalSurfaceServiceNoticeService#textKey}).
     */
    private record Listed(
        AlertHistoryIncidentDto incident,
        OffsetDateTime start,
        Set<String> metrolinxNumbers,
        Set<String> texts
    ) {
        OffsetDateTime end(OffsetDateTime until) {
            return incident.clearedAt() != null && "cleared".equals(incident.status()) ? incident.clearedAt() : until;
        }
    }
}
