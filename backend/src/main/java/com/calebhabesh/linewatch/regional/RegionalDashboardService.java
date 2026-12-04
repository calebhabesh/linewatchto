package com.calebhabesh.linewatch.regional;

import com.calebhabesh.linewatch.alert.AlertDashboardService;
import com.calebhabesh.linewatch.dashboard.DashboardResponses;
import com.calebhabesh.linewatch.ingestion.IngestionRunSnapshot;
import com.calebhabesh.linewatch.map.MapResponses;
import com.calebhabesh.linewatch.performance.TtcPerformanceResponses;
import com.calebhabesh.linewatch.status.StatusResponses;
import java.time.Clock;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Service;

@Service
public class RegionalDashboardService {
    private static final String SOURCE = "Metrolinx Open API";
    private static final ZoneId TORONTO_ZONE = ZoneId.of("America/Toronto");
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("h:mm a", Locale.CANADA);
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("MMM d, uuuu", Locale.CANADA);
    private static final DateTimeFormatter WINDOW = DateTimeFormatter.ofPattern("EEE, MMM d · h:mm a", Locale.CANADA);
    private static final DateTimeFormatter SERVICE_DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.ENGLISH);
    private static final DateTimeFormatter WEEKDAY = DateTimeFormatter.ofPattern("EEE", Locale.ENGLISH);

    private final RegionalAlertStore alertStore;
    private final RegionalIngestionRunStore runStore;
    private final RegionalIngestionFreshness freshness;
    private final MetrolinxProperties properties;
    private final Clock clock;

    public RegionalDashboardService(
        RegionalAlertStore alertStore,
        RegionalIngestionRunStore runStore,
        RegionalIngestionFreshness freshness,
        MetrolinxProperties properties,
        Clock clock
    ) {
        this.alertStore = alertStore;
        this.runStore = runStore;
        this.freshness = freshness;
        this.properties = properties;
        this.clock = clock;
    }

    public DashboardResponses.DashboardResponse dashboard() {
        Optional<IngestionRunSnapshot> latestSuccessful = runStore.findLatestSuccessful();
        Optional<IngestionRunSnapshot> latestAttempt = runStore.findLatest();
        boolean fresh = freshness.remainingFreshness(latestSuccessful).isPresent();
        boolean alertCoverageIncomplete = latestSuccessful.stream()
            .flatMap(run -> runStore.findSourceStatuses(run.id()).stream())
            .anyMatch(source -> !source.complete() && (
                MetrolinxSourceSystem.GO_INFORMATION_ALERTS.equals(source.sourceSystem())
                    || MetrolinxSourceSystem.GO_GTFS_ALERTS.equals(source.sourceSystem())
            ));
        String availability = fresh && latestAttempt
            .filter(run -> "failed".equalsIgnoreCase(run.status()))
            .isPresent()
                ? "degraded"
                : fresh ? alertCoverageIncomplete ? "degraded" : "available" : "unavailable";
        List<RegionalNormalizedAlert> alerts = fresh ? alertStore.findActiveAlerts() : List.of();
        Map<String, String> dayOfCopies = RegionalPlannedWorkLinks.dayOfCopies(alerts);
        OffsetDateTime sourceUpdatedAt = latestSuccessful.map(IngestionRunSnapshot::sourceFeedUpdatedAt).orElse(null);
        return new DashboardResponses.DashboardResponse(
            RegionalNetworkCatalog.NETWORK_ID,
            availability,
            List.of(
                MetrolinxSourceSystem.GO_SERVICE_ALERTS,
                MetrolinxSourceSystem.GO_INFORMATION_ALERTS,
                MetrolinxSourceSystem.GO_MARKETING_ALERTS,
                MetrolinxSourceSystem.GO_GTFS_ALERTS,
                MetrolinxSourceSystem.UP_GTFS_ALERTS
            ),
            message(availability, latestSuccessful),
            map(alerts),
            status(alerts, sourceUpdatedAt, latestSuccessful.orElse(null), fresh, alertCoverageIncomplete),
            activeAlerts(alerts, dayOfCopies),
            delays(alerts),
            List.of(),
            plannedClosures(alerts, dayOfCopies),
            unavailablePerformance(),
            incidentDetails(alerts)
        );
    }

    private Map<String, DashboardResponses.IncidentDetails> incidentDetails(List<RegionalNormalizedAlert> alerts) {
        Map<String, DashboardResponses.IncidentDetails> details = new LinkedHashMap<>();
        Map<String, List<String>> skipped = alerts.stream().anyMatch(alert -> alert.replacementService() != null)
            ? alertStore.findReplacementSkippedStations() : Map.of();
        for (RegionalNormalizedAlert alert : alerts) {
            if ("advisory".equals(alert.impactKind())) continue;
            details.put(alert.id(), new DashboardResponses.IncidentDetails(
                alert.replacementService(), alert.maximumDelayMinutes(),
                alert.publishedAt(), RegionalStationSpan.coversWholeLine(alert),
                alert.replacementService() == null ? List.of()
                    : stationNamesInRouteOrder(alert.lineId(),
                        skipped.getOrDefault(alert.sourceSystem() + ":" + alert.sourceId(), List.of())),
                windowPrecision(alert)
            ));
        }
        return details;
    }

    private static String windowPrecision(RegionalNormalizedAlert alert) {
        if (alert.hasDateOnlyServiceWindow()) return DashboardResponses.IncidentDetails.SERVICE_DAYS;
        return alert.activePeriodStart() == null && alert.activePeriodEnd() == null
            ? null : DashboardResponses.IncidentDetails.SOURCE_PERIOD;
    }

    private static List<String> stationNamesInRouteOrder(String lineId, List<String> stationIds) {
        if (stationIds.isEmpty()) return List.of();
        return RegionalNetworkCatalog.route(lineId)
            .map(route -> route.stationIds().stream().filter(stationIds::contains)
                .map(stationId -> RegionalNetworkCatalog.station(stationId).map(station -> station.name()).orElse(stationId))
                .toList())
            .orElse(List.of());
    }

    public Optional<Duration> remainingFreshness() {
        return freshness.remainingFreshness(runStore.findLatestSuccessful());
    }

    public Optional<Duration> nextTransition() {
        return alertStore.nextTransition();
    }

    private MapResponses.MapResponse map(List<RegionalNormalizedAlert> alerts) {
        List<MapResponses.StationDto> stations = RegionalNetworkCatalog.stations().stream()
            .map(station -> new MapResponses.StationDto(station.id(), station.name(), 0, 0, station.interchange()))
            .toList();
        Map<String, List<RegionalNormalizedAlert>> alertsBySegment = new LinkedHashMap<>();
        for (RegionalNormalizedAlert alert : alerts) {
            if ("advisory".equals(alert.impactKind())) continue;
            for (String segmentId : alert.affectedSegmentIds()) {
                alertsBySegment.computeIfAbsent(segmentId, ignored -> new ArrayList<>()).add(alert);
            }
        }
        List<MapResponses.NetworkSegmentDto> segments = RegionalNetworkCatalog.segments().stream()
            .map(segment -> segment(segment, alertsBySegment.getOrDefault(segment.id(), List.of())))
            .toList();
        List<MapResponses.StationNodeImpactDto> stationImpacts = alerts.stream()
            .filter(alert -> !"advisory".equals(alert.impactKind())
                && !"planned-closure".equals(alert.impactKind()))
            .filter(alert -> !alert.stationIds().isEmpty() && alert.affectedSegmentIds().isEmpty())
            .flatMap(alert -> alert.stationIds().stream().map(stationId -> new MapResponses.StationNodeImpactDto(
                stationId, alert.impactKind(), alert.id(), alert.title()
            )))
            .toList();
        return new MapResponses.MapResponse(stations, segments, stationImpacts);
    }

    private MapResponses.NetworkSegmentDto segment(
        RegionalNetworkCatalog.Segment segment,
        List<RegionalNormalizedAlert> alerts
    ) {
        List<RegionalNormalizedAlert> ordered = alerts.stream()
            .sorted(Comparator.comparingInt(alert -> impactPriority(alert.impactKind())))
            .toList();
        RegionalNormalizedAlert primary = ordered.stream()
            .filter(alert -> !"planned-closure".equals(alert.impactKind()))
            .findFirst().orElse(null);
        List<MapResponses.SegmentImpactDto> impacts = ordered.stream()
            .map(alert -> new MapResponses.SegmentImpactDto(
                alert.impactKind(), alert.id(), "bidirectional", List.of(alert.id())
            ))
            .toList();
        return new MapResponses.NetworkSegmentDto(
            segment.id(), segment.lineId(), segment.label(), segment.stationAId(), segment.stationBId(),
            segment.stationAAnchorId(), segment.stationBAnchorId(), segment.guidePathId(), false, "", impacts,
            primary == null ? "clear" : overlay(primary.impactKind()),
            primary == null ? null : "bidirectional",
            primary == null ? List.of() : List.of(primary.id()),
            List.of(), primary == null ? null : primary.id()
        );
    }

    private StatusResponses.StatusResponse status(
        List<RegionalNormalizedAlert> alerts,
        OffsetDateTime sourceUpdatedAt,
        IngestionRunSnapshot latestRun,
        boolean fresh,
        boolean alertCoverageIncomplete
    ) {
        OffsetDateTime displayTime = sourceUpdatedAt == null ? OffsetDateTime.now(clock) : sourceUpdatedAt;
        var toronto = displayTime.atZoneSameInstant(TORONTO_ZONE);
        StatusResponses.GeneratedAtDto generated = fresh
            ? new StatusResponses.GeneratedAtDto(
                TIME.format(toronto), DATE.format(toronto), true,
                "succeeded " + relativeAge(latestRun == null ? null : latestRun.completedAt())
            )
            : new StatusResponses.GeneratedAtDto("Unavailable", "Regional source unavailable", false, "not configured or stale");
        List<StatusResponses.LineStatusDto> lines = RegionalNetworkCatalog.routes().stream()
            .map(route -> lineStatus(route, alerts, fresh, alertCoverageIncomplete))
            .toList();
        return new StatusResponses.StatusResponse(generated, lines);
    }

    private String relativeAge(OffsetDateTime timestamp) {
        if (timestamp == null) {
            return "recently";
        }
        long minutes = Math.max(0, Duration.between(timestamp, OffsetDateTime.now(clock)).toMinutes());
        if (minutes == 0) return "just now";
        if (minutes == 1) return "1 min ago";
        if (minutes < 60) return minutes + " min ago";
        long hours = minutes / 60;
        if (hours == 1) return "1 hr ago";
        if (hours < 24) return hours + " hr ago";
        long days = hours / 24;
        return days == 1 ? "1 day ago" : days + " days ago";
    }

    private StatusResponses.LineStatusDto lineStatus(
        RegionalNetworkCatalog.Route route,
        List<RegionalNormalizedAlert> alerts,
        boolean fresh,
        boolean alertCoverageIncomplete
    ) {
        if (!fresh) {
            return new StatusResponses.LineStatusDto(
                route.id(), route.number(), route.name(), route.displayName(), route.color(),
                "ready", "Data unavailable", "Metrolinx realtime data is disabled, unavailable, or stale.", "Not live", List.of()
            );
        }
        List<RegionalNormalizedAlert> lineAlerts = alerts.stream()
            .filter(alert -> route.id().equals(alert.lineId()))
            .sorted(Comparator.comparingInt(alert -> impactPriority(alert.impactKind())))
            .toList();
        // Advisories claim no impact, so they never set the line's status: it counts them as other
        // advisories, as a TTC line counts its Reduced Speed Zones, and the client never shows that
        // line as an all-clear.
        List<RegionalNormalizedAlert> advisories = lineAlerts.stream()
            .filter(alert -> "advisory".equals(alert.impactKind())).toList();
        int advisoryCount = advisories.size();
        List<StatusResponses.LineAdvisoryDto> listed = advisories.stream()
            .sorted(Comparator.comparing(RegionalNormalizedAlert::activePeriodStart,
                    Comparator.nullsFirst(Comparator.naturalOrder()))
                .thenComparing(RegionalNormalizedAlert::id))
            .map(alert -> new StatusResponses.LineAdvisoryDto(alert.id(), alert.title(), alert.description(),
                alert.activePeriodStart(), alert.activePeriodEnd(),
                alert.publishedAt() == null ? alert.sourceUpdatedAt() : alert.publishedAt()))
            .toList();
        lineAlerts = lineAlerts.stream().filter(alert -> !"advisory".equals(alert.impactKind())).toList();
        if (lineAlerts.isEmpty()) {
            if (alertCoverageIncomplete) {
                return new StatusResponses.LineStatusDto(
                    route.id(), route.number(), route.name(), route.displayName(), route.color(),
                    "ready", "Alert coverage incomplete",
                    "No confirmed current rail impact; a supplemental Metrolinx alert collection did not refresh.",
                    "Latest poll", listed
                );
            }
            return new StatusResponses.LineStatusDto(
                route.id(), route.number(), route.name(), route.displayName(), route.color(),
                "normal", "Normal", advisories.isEmpty()
                    ? "No current rail service impacts in the latest Metrolinx alert dataset."
                    : (advisoryCount == 1 ? advisories.getFirst().title() : advisoryCount + " Metrolinx advisories")
                        + " — service impact not verified; see Service Notices.",
                "Latest poll", listed
            );
        }
        RegionalNormalizedAlert primary = lineAlerts.getFirst();
        String state = switch (primary.impactKind()) {
            case "suspension" -> "suspension";
            case "planned-closure" -> "planned";
            default -> "delay";
        };
        String label = switch (primary.impactKind()) {
            case "suspension" -> "Service suspended";
            case "planned-closure" -> "Planned change";
            default -> "Service change";
        };
        String summary = lineAlerts.size() == 1 ? primary.title() : lineAlerts.size() + " Metrolinx service updates";
        return new StatusResponses.LineStatusDto(
            route.id(), route.number(), route.name(), route.displayName(), route.color(),
            state, label, summary, "Latest poll", listed
        );
    }

    /**
     * Current closures. Planned work in effect is shown as TTC shows a planned closure: severity
     * {@code planned}, sharing its id with the planned advisory it stays listed as, or, for a day-of copy
     * ({@link RegionalPlannedWorkLinks}), linked to the announced advisory as TTC links a standalone child.
     */
    private List<AlertDashboardService.ActiveAlertDto> activeAlerts(
        List<RegionalNormalizedAlert> alerts,
        Map<String, String> dayOfCopies
    ) {
        return alerts.stream().filter(alert -> "suspension".equals(alert.impactKind()))
            .map(alert -> {
                RegionalStationSpan.Span span = RegionalStationSpan.describe(alert);
                return new AlertDashboardService.ActiveAlertDto(
                    alert.id(), alert.lineId(), lineNumber(alert), alert.title(),
                    alert.plannedWork() ? "planned" : "suspension", location(alert),
                    span.displayDirection(), alert.description(), alert.activePeriodStart(), alert.sourceUpdatedAt(),
                    alert.affectedSegmentIds(), false, sourceLabel(alert), alert.cause(), null,
                    dayOfCopies.get(alert.id()), alert.title(), span.displayLocation()
                );
            }).toList();
    }

    private List<AlertDashboardService.DelayAlertDto> delays(List<RegionalNormalizedAlert> alerts) {
        return alerts.stream().filter(alert -> "delay".equals(alert.impactKind()))
            .map(alert -> {
                RegionalStationSpan.Span span = RegionalStationSpan.describe(alert);
                return new AlertDashboardService.DelayAlertDto(
                    alert.id(), alert.lineId(), lineNumber(alert), alert.title(), location(alert),
                    span.displayDirection(), alert.description(), alert.affectedSegmentIds(),
                    alert.activePeriodStart(), alert.sourceUpdatedAt(), sourceLabel(alert), alert.cause()
                ).withDisplayLocation(span.displayLocation());
            }).toList();
    }

    /**
     * Upcoming closures, and planned work in effect (the suspension it shows as links back to it). An
     * incident that closes service is a suspension only. Windows from dates a notice states are service
     * days: they are labelled by date, never by the midnight bounds they are stored with.
     */
    private List<AlertDashboardService.PlannedClosureDto> plannedClosures(
        List<RegionalNormalizedAlert> alerts,
        Map<String, String> dayOfCopies
    ) {
        OffsetDateTime now = OffsetDateTime.now(clock);
        return alerts.stream()
            .filter(alert -> "planned-closure".equals(alert.impactKind())
                || "suspension".equals(alert.impactKind()) && alert.plannedWork())
            // A day-of copy is the current presentation of the advisory that announced it.
            .filter(alert -> !dayOfCopies.containsKey(alert.id()))
            .map(alert -> plannedClosure(alert, alerts, dayOfCopies, now))
            .toList();
    }

    private AlertDashboardService.PlannedClosureDto plannedClosure(
        RegionalNormalizedAlert alert,
        List<RegionalNormalizedAlert> alerts,
        Map<String, String> dayOfCopies,
        OffsetDateTime now
    ) {
        RegionalStationSpan.Span span = RegionalStationSpan.describe(alert);
        OffsetDateTime start = alert.activePeriodStart();
        OffsetDateTime end = alert.activePeriodEnd();
        boolean activeNow = "suspension".equals(alert.impactKind());
        // A dated window that has not started is the advisory's next window, so cards show
        // "Next: Sat, Nov 14" rather than an incomplete schedule. Undated ones stay unknown.
        boolean upcoming = !activeNow && start != null && start.isAfter(now);
        String dates = serviceDays(alert);
        // Only a window that nothing else on the line follows may say regular service returns after it.
        OffsetDateTime serviceResumes = dates != null && !followedOnItsLine(alert, alerts, dayOfCopies) ? end : null;
        // A window that ends at a stated time ("until 12:00 on Dec. 1") names that time, not "All Day".
        boolean timedEnd = end != null && RegionalServiceDateFormatter.endTime(end) != null;
        String hours = dates == null ? null : timedEnd ? "Until " + RegionalServiceDateFormatter.clock(end) : "All Day";
        String windowLabel = dates == null ? null
            : dates + " · " + hours + (serviceResumes == null ? ""
                : " · Resumes " + WEEKDAY.format(serviceResumes.atZoneSameInstant(TORONTO_ZONE))
                    + (timedEnd ? " " + RegionalServiceDateFormatter.clock(serviceResumes) : ""));
        List<AlertDashboardService.PlannedClosureDto.ScheduledWindow> scheduledWindows = dates == null
            ? null
            : List.of(new AlertDashboardService.PlannedClosureDto.ScheduledWindow(start, end, null, null, "suspension"));
        return new AlertDashboardService.PlannedClosureDto(
            alert.id(), alert.lineId(), lineNumber(alert), alert.title(), dates == null ? window(alert) : dates + " · " + hours,
            location(alert),
            span.displayDirection(), alert.description(), start, alert.sourceUpdatedAt(),
            alert.affectedSegmentIds(), false, sourceLabel(alert), alert.cause(), null,
            activeNow, activeNow ? "active-now" : upcoming ? "upcoming" : "unknown", false,
            activeNow ? start : null, activeNow ? end : null, activeNow ? windowLabel : null,
            upcoming ? start : null, upcoming ? end : null, upcoming ? windowLabel : null,
            hours, dates, alert.title(), "bidirectional", alert.stationIds(),
            // Every GO/UP closure is a no-service notice; its effect is established.
            "suspension", span.displayLocation(), start != null && end != null ? 1 : null, serviceResumes
        ).withScheduledWindows(scheduledWindows);
    }

    /** "Sat, Nov 28 – Sun, Nov 29" for a window from dates the notice states, else null. */
    private static String serviceDays(RegionalNormalizedAlert alert) {
        if (!alert.hasDateOnlyServiceWindow()) return null;
        var first = alert.activePeriodStart().atZoneSameInstant(TORONTO_ZONE).toLocalDate();
        var last = RegionalServiceDateFormatter.lastServiceDay(alert.activePeriodEnd());
        if (last.isBefore(first)) return null;
        return first.equals(last) ? SERVICE_DAY.format(first)
            : SERVICE_DAY.format(first) + " – " + SERVICE_DAY.format(last);
    }

    /**
     * Whether another closure or delay on the alert's line is under way when its window ends, or starts on
     * the day service would return (Stouffville, Nov. 28-29, then Nov. 30-Dec. 1 from separate notices).
     * Its own day-of copies do not count: their posted period is not a service window.
     */
    private static boolean followedOnItsLine(
        RegionalNormalizedAlert alert,
        List<RegionalNormalizedAlert> alerts,
        Map<String, String> dayOfCopies
    ) {
        OffsetDateTime end = alert.activePeriodEnd();
        if (end == null) return true;
        OffsetDateTime returnDayEnds = end.atZoneSameInstant(TORONTO_ZONE).toLocalDate().plusDays(1)
            .atStartOfDay(TORONTO_ZONE).toOffsetDateTime();
        return alerts.stream()
            .filter(other -> other != alert && !other.id().equals(alert.id()))
            .filter(other -> !alert.id().equals(dayOfCopies.get(other.id())))
            .filter(other -> alert.lineId().equals(other.lineId()))
            .filter(other -> !"advisory".equals(other.impactKind()))
            .anyMatch(other -> (other.activePeriodStart() == null || other.activePeriodStart().isBefore(returnDayEnds))
                && (other.activePeriodEnd() == null || other.activePeriodEnd().isAfter(end)));
    }

    private String location(RegionalNormalizedAlert alert) {
        RegionalNetworkCatalog.Route route = RegionalNetworkCatalog.route(alert.lineId()).orElse(null);
        if (route == null) return "Regional line";
        if (alert.stationIds().isEmpty()) return route.displayName();
        String sections = alert.sectionsLabel((from, to) -> from + " ↔ " + to);
        if (sections != null) return sections;
        List<String> ordered = route.stationIds().stream().filter(alert.stationIds()::contains).toList();
        if (ordered.isEmpty()) return route.displayName();
        String first = RegionalNetworkCatalog.station(ordered.getFirst()).map(station -> station.name()).orElse(ordered.getFirst());
        if (ordered.size() == 1) return first;
        String last = RegionalNetworkCatalog.station(ordered.getLast()).map(station -> station.name()).orElse(ordered.getLast());
        // Source span text for push identity and matching. Riders see the direction-aware
        // displayLocation from RegionalStationSpan instead.
        return first + " ↔ " + last;
    }

    /** The window of an alert without stated service days; those name their days and hours instead. */
    private String window(RegionalNormalizedAlert alert) {
        if (alert.activePeriodStart() == null) return "Timing published by Metrolinx";
        String start = WINDOW.format(alert.activePeriodStart().atZoneSameInstant(TORONTO_ZONE));
        if (alert.activePeriodEnd() == null) return start;
        return start + " – " + WINDOW.format(alert.activePeriodEnd().atZoneSameInstant(TORONTO_ZONE));
    }

    private String lineNumber(RegionalNormalizedAlert alert) {
        return RegionalNetworkCatalog.route(alert.lineId()).map(RegionalNetworkCatalog.Route::number).orElse("");
    }

    private String sourceLabel(RegionalNormalizedAlert alert) {
        return MetrolinxSourceSystem.UP_GTFS_ALERTS.equals(alert.sourceSystem())
            ? "Metrolinx UP Express GTFS-RT"
            : SOURCE;
    }

    private String message(String availability, Optional<IngestionRunSnapshot> latestSuccessful) {
        if ("degraded".equals(availability)) {
            return "Some Metrolinx alert data did not refresh; LineWatchTO is retaining the last successful fresh snapshot where available.";
        }
        if ("available".equals(availability)) return "Fresh purpose-built GO and UP rail status derived from the Metrolinx Open API.";
        if (!properties.isEnabled()) return "Regional realtime ingestion is disabled; static catalog data is provided for interface use only.";
        if (!properties.isConfigured()) return "Regional realtime ingestion is enabled but the Metrolinx API key is not configured.";
        if (latestSuccessful.isEmpty()) return "Regional realtime ingestion has not completed successfully yet.";
        return "The latest successful regional ingestion is stale; live impacts are suppressed.";
    }

    private TtcPerformanceResponses.SnapshotResponse unavailablePerformance() {
        return new TtcPerformanceResponses.SnapshotResponse(
            "disabled", "Unavailable", "", "Regional performance unavailable", "Not available", null,
            false, "Regional reliability aggregation is not implemented.", List.of()
        );
    }

    private int impactPriority(String kind) {
        return switch (kind) {
            case "suspension" -> 0;
            case "delay" -> 1;
            case "planned-closure" -> 2;
            default -> 3;
        };
    }

    private String overlay(String kind) {
        return "suspension".equals(kind) ? "suspension" : "delay";
    }
}
