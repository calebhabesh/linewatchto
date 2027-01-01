package com.calebhabesh.linewatch.regional;

import com.calebhabesh.linewatch.commute.CommuteImpactService;
import com.calebhabesh.linewatch.commute.CommuteResponses;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.function.Supplier;
import org.springframework.stereotype.Service;
import org.springframework.util.function.SingletonSupplier;

/** Matches only freshness-gated, dashboard-visible Metrolinx rail impacts. */
@Service
public class RegionalCommuteImpactService {
    private final RegionalAlertStore alertStore;
    private final RegionalIngestionFreshness freshness;
    private final CommuteImpactService estimateService;
    private final Clock clock;

    public RegionalCommuteImpactService(
        RegionalAlertStore alertStore,
        RegionalIngestionFreshness freshness,
        CommuteImpactService estimateService,
        Clock clock
    ) {
        this.alertStore = alertStore;
        this.freshness = freshness;
        this.estimateService = estimateService;
        this.clock = clock;
    }

    /** The active alerts; empty while the latest successful poll is missing or stale. */
    private Optional<List<RegionalNormalizedAlert>> freshAlerts() {
        return freshness.isFresh() ? Optional.of(alertStore.findActiveAlerts()) : Optional.empty();
    }

    /**
     * Matches for every path of one answer (a rider's whole commute list) against one read of the
     * alerts and their freshness, made when the first path needs it. Keep it for that answer only: it
     * never reads again.
     */
    public Function<CommuteResponses.PathResponse, CommuteResponses.ImpactResponse> forOneAnswer() {
        Supplier<Optional<List<RegionalNormalizedAlert>>> alerts = SingletonSupplier.of(this::freshAlerts);
        return path -> impactFor(path, alerts);
    }

    public CommuteResponses.ImpactResponse impactFor(CommuteResponses.PathResponse path) {
        return impactFor(path, this::freshAlerts);
    }

    private CommuteResponses.ImpactResponse impactFor(
        CommuteResponses.PathResponse path,
        Supplier<Optional<List<RegionalNormalizedAlert>>> freshAlerts
    ) {
        if (path == null || !path.available()) {
            return unavailable(path, "Route impacts are unavailable because no regional path could be computed.");
        }
        List<RegionalNormalizedAlert> alerts = freshAlerts.get().orElse(null);
        if (alerts == null) {
            return unavailable(path, "Regional alert matching is unavailable because the latest successful Metrolinx poll is missing or stale.");
        }
        Set<String> pathSegments = new LinkedHashSet<>(path.segmentIds());
        Set<String> pathStations = new LinkedHashSet<>(path.stationIds());
        Set<String> pathLines = new LinkedHashSet<>(path.lineIds());
        OffsetDateTime now = OffsetDateTime.now(clock);
        List<CommuteResponses.MatchedImpactResponse> matches = new ArrayList<>();
        Map<String, String> dayOfCopies = RegionalPlannedWorkLinks.dayOfCopies(alerts);

        for (RegionalNormalizedAlert alert : alerts) {
            if ("advisory".equals(alert.impactKind())) continue;
            if (!pathLines.contains(alert.lineId())) continue;
            List<String> matchedSegments = intersection(alert.affectedSegmentIds(), pathSegments);
            List<String> matchedStations = intersection(alert.stationIds(), pathStations);
            boolean routeWide = empty(alert.affectedSegmentIds()) && empty(alert.stationIds());
            if (!routeWide && matchedSegments.isEmpty() && matchedStations.isEmpty()) continue;

            boolean planned = "planned-closure".equals(alert.impactKind())
                && alert.activePeriodStart() != null && alert.activePeriodStart().isAfter(now);
            String severity = switch (alert.impactKind()) {
                case "suspension" -> "suspended";
                case "planned-closure" -> planned ? "planned" : "major";
                default -> "minor";
            };
            RegionalNetworkCatalog.Route route = RegionalNetworkCatalog.route(alert.lineId()).orElse(null);
            String lineNumber = route == null ? "" : route.number();
            String location = location(alert, routeWide);
            String closureDates = alert.hasDateOnlyServiceWindow()
                ? RegionalServiceDateFormatter.format(alert.activePeriodStart(), alert.activePeriodEnd())
                : null;
            matches.add(new CommuteResponses.MatchedImpactResponse(
                alert.id(), alert.impactKind(), planned ? "planned" : "current", severity,
                alert.title(), alert.lineId(), lineNumber, location, null, alert.description(), source(alert),
                matchedSegments, matchedStations, alert.activePeriodStart(), alert.sourceUpdatedAt(),
                planned ? "Upcoming" : "Now", planned ? "scheduled" : "active", alert.activePeriodStart(),
                null, closureDates, false, alert.title(), alert.cause(), false,
                alert.hasDateOnlyServiceWindow() ? alert.activePeriodEnd() : null,
                alert.residualDelays() ? "residual-delays" : null, null,
                alert.locationUnknown() ? RegionalStationSpan.EXACT_LOCATION_NOT_GIVEN : null
            ).withServiceWindows(planned ? serviceWindow(alert) : statedWindowInEffect(alert, alerts, dayOfCopies))
                .withLiveTiming(planned || !endsWithOneTrain(alert) ? null
                    : new CommuteResponses.LiveTiming(null, alert.activePeriodEnd()))
                .withLocationUnknown(alert.locationUnknown()));
        }
        matches.sort(Comparator.comparing(CommuteResponses.MatchedImpactResponse::kind)
            .thenComparing(CommuteResponses.MatchedImpactResponse::id));
        return estimateService.responseForMatches(path, matches);
    }

    /**
     * Matches one path against alerts the caller read, such as the read a push check shares between
     * accounts; empty means the latest successful poll was missing or stale.
     */
    public CommuteResponses.ImpactResponse impactForAlerts(
        CommuteResponses.PathResponse path,
        Supplier<Optional<List<RegionalNormalizedAlert>>> freshAlerts
    ) {
        return impactFor(path, freshAlerts);
    }

    private static CommuteResponses.ServiceWindows serviceWindow(RegionalNormalizedAlert alert) {
        return new CommuteResponses.ServiceWindows(List.of(new CommuteResponses.ServiceWindow(
            alert.activePeriodStart(), alert.activePeriodEnd(), alert.hasDateOnlyServiceWindow())), true);
    }

    /**
     * The days planned work in effect states, its own or those of the notice that announced it (a
     * day-of copy usually carries only a posted period). Null for incidents and for a posted period,
     * which rolls on and says nothing about when service returns.
     */
    private static CommuteResponses.ServiceWindows statedWindowInEffect(
        RegionalNormalizedAlert alert, List<RegionalNormalizedAlert> alerts, Map<String, String> dayOfCopies
    ) {
        if ("delay".equals(alert.impactKind()) && !alert.hasDateOnlyServiceWindow() || !alert.plannedWork()) return null;
        if (alert.hasDateOnlyServiceWindow()) return serviceWindow(alert);
        String announcedId = dayOfCopies.get(alert.id());
        return announcedId == null ? null : alerts.stream()
            .filter(other -> announcedId.equals(other.id()) && other.hasDateOnlyServiceWindow())
            .findFirst().map(RegionalCommuteImpactService::serviceWindow).orElse(null);
    }

    /** A notice about one late train, which is over at the latest when that train is in (tripEnd). */
    private static boolean endsWithOneTrain(RegionalNormalizedAlert alert) {
        return alert.activePeriodEnd() != null && !alert.hasDateOnlyServiceWindow()
            && MetrolinxAlertNormalizer.titleNamesTimedTrip(alert.title(), alert.lineId());
    }

    private CommuteResponses.ImpactResponse unavailable(CommuteResponses.PathResponse path, String detail) {
        int baseline = path == null ? 0 : Math.max(0, path.estimatedTravelSeconds());
        return new CommuteResponses.ImpactResponse(
            "unavailable", "unavailable", "Impact data unavailable", detail, List.of(),
            new CommuteResponses.TravelTimeEstimateResponse(
                baseline > 0 ? "standard" : "unavailable", baseline,
                baseline > 0 ? baseline : null, baseline > 0 ? baseline : null,
                baseline > 0 ? 0 : null, baseline > 0 ? 0 : null,
                baseline > 0 ? "low" : "none",
                baseline > 0
                    ? "Planning estimate only; current regional disruption data is unavailable."
                    : "Travel time estimate unavailable because no route path could be computed."
            )
        );
    }

    private String location(RegionalNormalizedAlert alert, boolean routeWide) {
        if (alert.locationUnknown()) return RegionalStationSpan.EXACT_LOCATION_NOT_GIVEN;
        if (routeWide) return RegionalNetworkCatalog.route(alert.lineId())
            .map(RegionalNetworkCatalog.Route::displayName).orElse("Regional line");
        if (alert.listsStationClosures()) return alert.stationListLabel();
        String sections = alert.sectionsLabel((from, to) -> from + " to " + to);
        if (sections != null) return sections;
        // Closed stations up to a line's end read as their stretch, not a chain of every stop.
        List<String> named = alert.stationIds().size() <= 2 ? alert.stationIds()
            : RegionalNetworkCatalog.route(alert.lineId())
                .map(route -> route.stationIds().stream().filter(alert.stationIds()::contains).toList())
                .filter(ordered -> ordered.size() > 2)
                .map(ordered -> List.of(ordered.getFirst(), ordered.getLast()))
                .orElse(alert.stationIds());
        List<String> names = named.stream()
            .map(id -> RegionalNetworkCatalog.station(id).map(station -> station.name()).orElse(id))
            .toList();
        return names.isEmpty() ? "Matched route segment" : String.join(" to ", names);
    }

    private String source(RegionalNormalizedAlert alert) {
        return MetrolinxSourceSystem.UP_GTFS_ALERTS.equals(alert.sourceSystem())
            ? "Metrolinx UP Express GTFS-RT" : "Metrolinx Open API";
    }

    private boolean empty(List<String> values) {
        return values == null || values.isEmpty();
    }

    private List<String> intersection(List<String> values, Set<String> pathValues) {
        if (empty(values)) return List.of();
        return values.stream().filter(pathValues::contains).distinct().toList();
    }
}
