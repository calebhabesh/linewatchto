package com.calebhabesh.linewatch.ingestion;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

@Component
public class TtcAlertNormalizer {
    private static final Set<String> RAPID_TRANSIT_TYPES =
        Set.of("subway", "lrt", "rapid transit");
    private static final Set<String> ACCESSIBILITY_TYPES = Set.of("elevator", "escalator");
    private static final Map<String, String> LINE_IDS = Map.of(
        "1", "line-1",
        "2", "line-2",
        "4", "line-4",
        "5", "line-5",
        "6", "line-6"
    );
    private static final Pattern ACCESSIBILITY_STATION =
        Pattern.compile("^\\s*([^:]+):\\s+.+$");
    private static final Pattern DEGRADED_SERVICE_TEXT =
        Pattern.compile("\\b(?:delays?|slowdowns?)\\b");
    private static final Pattern CURRENT_CONTINUOUS_CLOSURE_TEXT = Pattern.compile(
        "\\bthere (?:is|are) no (?:subway|lrt|train )?service\\b"
            + "|\\b(?:subway|lrt) service (?:is|remains) "
            + "(?:suspended|closed|not running)\\b"
    );
    private static final Pattern FUTURE_OR_RECURRING_CLOSURE_TEXT = Pattern.compile(
        "\\bthere will be\\b|\\bwill be no\\b|\\bwill start\\b|\\bstarting\\b"
            + "|\\bnightly\\b|\\bclosure windows?\\b|\\bearly access\\b"
    );
    private static final Duration MAX_RECURRING_CLOSURE_WINDOW = Duration.ofHours(18);

    private final StationAliasResolver stationAliasResolver;
    private final AlertDirectionParser directionParser;
    private final GtfsRtRapidTransitStationResolver gtfsRtStationResolver;
    private final TtcLateOpeningWindowResolver lateOpeningWindowResolver;

    @Autowired
    public TtcAlertNormalizer(
        StationAliasResolver stationAliasResolver,
        AlertDirectionParser directionParser,
        GtfsRtRapidTransitStationResolver gtfsRtStationResolver,
        TtcLateOpeningWindowResolver lateOpeningWindowResolver
    ) {
        this.stationAliasResolver = stationAliasResolver;
        this.directionParser = directionParser;
        this.gtfsRtStationResolver = gtfsRtStationResolver;
        this.lateOpeningWindowResolver = lateOpeningWindowResolver;
    }

    TtcAlertNormalizer(
        StationAliasResolver stationAliasResolver,
        AlertDirectionParser directionParser,
        GtfsRtRapidTransitStationResolver gtfsRtStationResolver
    ) {
        this(
            stationAliasResolver,
            directionParser,
            gtfsRtStationResolver,
            TtcLateOpeningWindowResolver.fallbackOnly()
        );
    }

    public NormalizationResult<NormalizedRouteAlert> normalizeRoute(TtcFetchedRecord fetched) {
        if (fetched == null || fetched.record() == null) {
            return NormalizationResult.unmatched();
        }

        TtcAlertRecord record = fetched.record();
        String routeType = lowercase(record.routeType());
        if (!RAPID_TRANSIT_TYPES.contains(routeType)) {
            return NormalizationResult.ignored();
        }

        String route = trimmed(record.route());
        if (isBlank(record.id()) || route == null || !LINE_IDS.containsKey(route)) {
            return NormalizationResult.unmatched();
        }

        String lineId = LINE_IDS.get(route);
        RouteStations stations = resolveRouteStations(record, lineId);
        Classification classification = classifyRoute(record);
        if (classification == null) {
            return NormalizationResult.unmatched();
        }

        List<NormalizedAlertPeriod> periods = normalizePeriods(record);
        OffsetDateTime activePeriodStart = activePeriodStart(record);
        OffsetDateTime activePeriodEnd = activePeriodEnd(record);
        TtcLateOpeningWindowResolver.Resolution lateOpeningResolution =
            lateOpeningWindowResolver.resolve(
                record,
                lineId,
                stations.stationIds(),
                periods,
                activePeriodStart,
                activePeriodEnd
            );
        periods = lateOpeningResolution.periods();
        activePeriodStart = lateOpeningResolution.activePeriodStart();
        activePeriodEnd = lateOpeningResolution.activePeriodEnd();
        String title = requiredTitle(record, "TTC service alert");
        String description = nullToEmpty(record.description());
        AlertDirection direction = directionParser.parse(
            record.direction(),
            record.title(),
            record.headerText(),
            record.description()
        );
        String fingerprint = fingerprint(
            classification,
            record,
            lineId,
            stations.stationIds(),
            periods,
            title,
            description,
            direction
        );
        NormalizedRouteAlert projection = new NormalizedRouteAlert(
            "ttc-route-" + record.id(),
            record.id(),
            lineId,
            classification.type(),
            classification.severity(),
            title,
            description,
            record.alertType(),
            record.effect(),
            record.effectDesc(),
            direction,
            record.cause(),
            record.causeDescription(),
            record.targetRemoval(),
            classification.impactKind(),
            record.rszLength(),
            record.distance(),
            record.trackPercent(),
            record.reducedSpeed(),
            record.averageSpeed(),
            stations.startStationId(),
            stations.endStationId(),
            activePeriodStart,
            activePeriodEnd,
            sourceTime(record, record.lastUpdated()),
            record.shuttleType(),
            record.shuttleStart(),
            record.shuttleEnd(),
            fetched.rawPayload(),
            stations.stationIds(),
            periods,
            fingerprint,
            TtcAlertTitles.fullTitle(title, record.headerText())
        );

        return stations.unresolved()
            ? NormalizationResult.matchedWithUnresolved(projection)
            : NormalizationResult.matched(projection);
    }

    public NormalizationResult<NormalizedAccessibilityOutage> normalizeAccessibility(
        TtcFetchedRecord fetched
    ) {
        if (fetched == null || fetched.record() == null) {
            return NormalizationResult.unmatched();
        }

        TtcAlertRecord record = fetched.record();
        String assetType = lowercase(record.routeType());
        if (!ACCESSIBILITY_TYPES.contains(assetType)) {
            return NormalizationResult.ignored();
        }
        if (isBlank(record.id())) {
            return NormalizationResult.unmatched();
        }

        Matcher matcher = ACCESSIBILITY_STATION.matcher(nullToEmpty(record.headerText()));
        if (!matcher.matches()) {
            return NormalizationResult.unmatched();
        }
        Optional<String> stationId = stationAliasResolver.resolve(matcher.group(1));
        if (stationId.isEmpty()) {
            return NormalizationResult.unmatched();
        }

        String cause = record.causeDescription() != null && !record.causeDescription().isBlank()
            ? record.causeDescription()
            : "Technical issue";

        return NormalizationResult.matched(new NormalizedAccessibilityOutage(
            "ttc-accessibility-" + record.id(),
            record.id(),
            assetType,
            requiredTitle(record, "TTC accessibility outage"),
            nullToEmpty(record.description()),
            record.effect(),
            record.effectDesc(),
            cause,
            activePeriodStart(record),
            activePeriodEnd(record),
            sourceTime(record, record.lastUpdated()),
            fetched.rawPayload(),
            List.of(stationId.orElseThrow())
        ));
    }

    private Classification classifyRoute(TtcAlertRecord record) {
        boolean limitedWording = TtcLimitedService.hasWording(record.title(), record.description(), record.headerText(), record.effectDesc());
        if (limitedWording) {
            if (TtcServiceState.hasEndedEarlyStatus(record.title())) {
                boolean planned = isPlannedClosure(record);
                return new Classification(planned ? "planned-closure" : "active-alert", planned ? "planned" : "delay", AlertImpactKind.LIMITED_SERVICE);
            }
            if (!TtcLimitedService.isAffirmative(record.title(), record.description(), record.headerText(), record.effectDesc())
                || isRestoration(record) || !supportsLimitedService(record)) {
                return null;
            }
            boolean planned = isPlannedClosure(record);
            if (!planned && TtcLimitedService.isFuture(record.title(), record.description(), record.headerText())) {
                return null;
            }
            return new Classification(planned ? "planned-closure" : "active-alert",
                planned ? "planned" : "delay", AlertImpactKind.LIMITED_SERVICE);
        }
        if (isPlannedClosure(record)) {
            return new Classification(
                "planned-closure",
                "planned",
                AlertImpactKind.PLANNED_CLOSURE
            );
        }

        if (isSuspension(record)) {
            return new Classification("active-alert", "suspension", AlertImpactKind.SUSPENSION);
        }

        if (isReducedSpeedZone(record)) {
            return new Classification("active-alert", "delay", AlertImpactKind.REDUCED_SPEED_ZONE);
        }

        if (isDegradedService(record)) {
            return new Classification("active-alert", "delay", AlertImpactKind.DELAY);
        }

        return null;
    }

    private boolean supportsLimitedService(TtcAlertRecord record) {
        // Only the generic cause is overridden. Contradictory structured effects
        // remain unmatched until a provider-specific precedence rule is verified.
        String effect = lowercase(record.effect());
        return (effect.isBlank() || Set.of("limited_service", "reduced_service", "significant_delays", "delays",
            "moderate_delays", "minor_delays", "unknown_effect").contains(effect))
            && !equalsIgnoreCase(record.effectDesc(), "Reduced Speed Zone");
    }

    private boolean isReducedSpeedZone(TtcAlertRecord record) {
        return equalsIgnoreCase(record.effectDesc(), "Reduced Speed Zone")
            || (isDegradedService(record) && hasRszMetadata(record));
    }

    private boolean isDegradedService(TtcAlertRecord record) {
        if (TtcServiceState.isRestoration(
            record.effect(),
            null,
            record.title(),
            record.description(),
            record.effectDesc()
        )) {
            return false;
        }
        if (equalsIgnoreCase(record.effect(), "SIGNIFICANT_DELAYS")
            || equalsIgnoreCase(record.effect(), "DELAYS")
            || equalsIgnoreCase(record.effect(), "MODERATE_DELAYS")
            || equalsIgnoreCase(record.effect(), "MINOR_DELAYS")
            || equalsIgnoreCase(record.effectDesc(), "Delay")
            || equalsIgnoreCase(record.effectDesc(), "Delays")) {
            return true;
        }
        String text = sourceText(record);
        return DEGRADED_SERVICE_TEXT.matcher(text).find();
    }

    private boolean hasRszMetadata(TtcAlertRecord record) {
        return hasText(record.rszLength())
            || hasText(record.distance())
            || hasText(record.trackPercent())
            || hasText(record.reducedSpeed())
            || hasText(record.averageSpeed());
    }

    private boolean isPlannedClosure(TtcAlertRecord record) {
        boolean websiteAdvisory = equalsIgnoreCase(
            record.alertType(),
            TtcSubwayClosureParser.SOURCE_ALERT_TYPE
        );
        if (websiteAdvisory && isRestoration(record)) {
            return false;
        }
        boolean hasChildPeriods = record.childAlerts() != null && !record.childAlerts().isEmpty();
        boolean plannedClosureEvidence = (!websiteAdvisory && hasChildPeriods)
            || hasPlannedClosureEvidence(record)
            || (equalsIgnoreCase(record.cause(), "MAINTENANCE") && hasClosureText(record));
        return (equalsIgnoreCase(record.alertType(), "Planned")
            || websiteAdvisory
            || isGtfsRt(record))
            && !hasOperationalIncidentCause(record)
            && plannedClosureEvidence
            && (equalsIgnoreCase(record.effect(), "NO_SERVICE") || hasClosureText(record)
                || TtcLimitedService.isAffirmative(record.title(), record.description(), record.headerText(), record.effectDesc()));
    }

    private boolean isSuspension(TtcAlertRecord record) {
        return !isRestoration(record)
            && (equalsIgnoreCase(record.effect(), "NO_SERVICE") || hasClosureText(record));
    }

    private boolean isRestoration(TtcAlertRecord record) {
        return TtcServiceState.isRestoration(
            record.effect(),
            null,
            record.title(),
            record.description(),
            record.effectDesc()
        );
    }

    private boolean hasPlannedClosureEvidence(TtcAlertRecord record) {
        String text = sourceText(record);
        return text.contains("planned track work")
            || text.contains("planned closure")
            || text.contains("subway closure")
            || text.contains("lrt closure")
            || text.contains("early access")
            || text.contains("nightly")
            || text.contains("weekend closure");
    }

    private boolean hasOperationalIncidentCause(TtcAlertRecord record) {
        String text = sourceText(record);
        return text.contains("medical emergency")
            || text.contains("medical_emergency")
            || text.contains("security incident")
            || text.contains("security_incident")
            || text.contains("police")
            || text.contains("fire")
            || text.contains("collision")
            || text.contains("unauthorized")
            || text.contains("trespasser");
    }

    private boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private boolean hasClosureText(TtcAlertRecord record) {
        String text = String.join(" ", nullToEmpty(record.title()), nullToEmpty(record.description()),
            nullToEmpty(record.headerText()), nullToEmpty(record.effectDesc())).toLowerCase(Locale.ROOT);
        return text.contains("closure")
            || text.contains("no service")
            || text.contains("no subway service")
            || text.contains("no lrt service");
    }

    private String sourceText(TtcAlertRecord record) {
        return String.join(" ",
            nullToEmpty(record.title()),
            nullToEmpty(record.description()),
            nullToEmpty(record.headerText()),
            nullToEmpty(record.effectDesc()),
            nullToEmpty(record.cause()),
            nullToEmpty(record.causeDescription())
        ).toLowerCase(Locale.ROOT);
    }

    private ResolvedStation resolveStation(String stationName) {
        if (isBlank(stationName)) {
            return new ResolvedStation(Optional.empty(), false);
        }

        Optional<String> stationId = stationAliasResolver.resolve(stationName);
        return new ResolvedStation(stationId, stationId.isEmpty());
    }

    private RouteStations resolveRouteStations(TtcAlertRecord record, String lineId) {
        if (isGtfsRt(record)) {
            GtfsRtRapidTransitStationResolver.Resolution resolution =
                gtfsRtStationResolver.resolve(
                    lineId,
                    record.stopIDList() == null ? List.of() : record.stopIDList(),
                    sourceText(record)
                );
            return new RouteStations(
                resolution.startStationId(),
                resolution.endStationId(),
                resolution.stationIds(),
                resolution.unresolved()
            );
        }

        ResolvedStation startStation = resolveStation(record.stopStart());
        ResolvedStation endStation = resolveStation(record.stopEnd());
        ResolvedStations stations = resolveStations(
            record.stopIDList(),
            startStation,
            endStation
        );
        return new RouteStations(
            startStation.stationId().orElse(null),
            endStation.stationId().orElse(null),
            stations.stationIds(),
            startStation.unresolved() || endStation.unresolved() || stations.unresolved()
        );
    }

    private ResolvedStations resolveStations(
        List<String> stationNames,
        ResolvedStation startStation,
        ResolvedStation endStation
    ) {
        if (stationNames == null || stationNames.isEmpty()) {
            Set<String> routeBounds = new LinkedHashSet<>();
            startStation.stationId().ifPresent(routeBounds::add);
            endStation.stationId().ifPresent(routeBounds::add);
            return new ResolvedStations(List.copyOf(routeBounds), false);
        }

        Set<String> stationIds = new LinkedHashSet<>();
        boolean unresolved = false;
        for (String stationName : stationNames) {
            ResolvedStation station = resolveStation(stationName);
            station.stationId().ifPresent(stationIds::add);
            unresolved |= station.unresolved();
        }
        return new ResolvedStations(List.copyOf(stationIds), unresolved);
    }

    private List<NormalizedAlertPeriod> normalizePeriods(TtcAlertRecord record) {
        if (record.childAlerts() == null || record.childAlerts().isEmpty()) {
            return List.of(new NormalizedAlertPeriod(
                "parent",
                activePeriodStart(record),
                activePeriodEnd(record),
                0,
                isExplicitCurrentContinuousClosure(record)
            ));
        }

        List<NormalizedAlertPeriod> periods = new ArrayList<>();
        for (int index = 0; index < record.childAlerts().size(); index++) {
            TtcAlertChildPeriod child = record.childAlerts().get(index);
            if (child != null) {
                periods.add(new NormalizedAlertPeriod(
                    isBlank(child.id()) ? "child-" + index : child.id(),
                    sourceTime(record, child.startTime()),
                    sourceTime(record, child.endTime()),
                    index
                ));
            }
        }
        return stabilizeRecurringClosurePeriods(record, periods);
    }

    private boolean isExplicitCurrentContinuousClosure(TtcAlertRecord record) {
        if (!isPlannedClosure(record)
            || !equalsIgnoreCase(record.effect(), "NO_SERVICE")
            || !containsIgnoreCase(record.activePeriodGroup(), "Current")
            || record.activePeriod() == null
            || record.activePeriod().start() == null
            || record.activePeriod().end() == null
            || !record.activePeriod().end().isAfter(record.activePeriod().start())) {
            return false;
        }

        String text = sourceText(record);
        boolean currentOperationalEvidence = CURRENT_CONTINUOUS_CLOSURE_TEXT.matcher(text).find()
            || equalsIgnoreCase(record.shuttleType(), "Running");
        return currentOperationalEvidence
            && !FUTURE_OR_RECURRING_CLOSURE_TEXT.matcher(text).find();
    }

    private boolean containsIgnoreCase(List<String> values, String expected) {
        return values != null && values.stream()
            .anyMatch(value -> equalsIgnoreCase(value, expected));
    }

    private List<NormalizedAlertPeriod> stabilizeRecurringClosurePeriods(
        TtcAlertRecord record,
        List<NormalizedAlertPeriod> periods
    ) {
        if (!isRecurringPlannedClosure(record) || periods.isEmpty()) {
            return List.copyOf(periods);
        }

        return periods.stream()
            .map(this::collapseRecurringClosureExpiryEnvelope)
            .toList();
    }

    private NormalizedAlertPeriod collapseRecurringClosureExpiryEnvelope(
        NormalizedAlertPeriod period
    ) {
        if (period.startsAt() == null || period.endsAt() == null) {
            return period;
        }

        OffsetDateTime canonicalEnd = period.endsAt();
        // TTC recurring child rows can use the following day's removal envelope while
        // retaining the nightly start date. Peel off those envelope days so dashboard
        // gating uses the authored nightly occurrence rather than a 24+ hour span.
        while (Duration.between(period.startsAt(), canonicalEnd)
            .compareTo(MAX_RECURRING_CLOSURE_WINDOW) > 0) {
            OffsetDateTime previousDay = canonicalEnd.minusDays(1);
            if (!previousDay.isAfter(period.startsAt())) {
                break;
            }
            canonicalEnd = previousDay;
        }
        return canonicalEnd.equals(period.endsAt())
            ? period
            : new NormalizedAlertPeriod(
                period.sourcePeriodId(),
                period.startsAt(),
                canonicalEnd,
                period.sortOrder(),
                period.sourceCurrentContinuous()
            );
    }

    private boolean isRecurringPlannedClosure(TtcAlertRecord record) {
        if (!isPlannedClosure(record)) {
            return false;
        }
        String text = sourceText(record);
        return text.contains("nightly")
            || text.contains("closure windows")
            || text.contains("early access");
    }

    private OffsetDateTime sourceTime(TtcAlertRecord record, OffsetDateTime value) {
        if (isGtfsRt(record)) {
            OffsetDateTime normalized = TtcAlertTimes.nullIfSentinel(value);
            return normalized == null
                ? null
                : normalized.withOffsetSameInstant(ZoneOffset.UTC);
        }
        return TtcAlertTimes.sourceWallTimeToInstant(value);
    }

    private OffsetDateTime activePeriodStart(TtcAlertRecord record) {
        return record.activePeriod() == null
            ? null
            : sourceTime(record, record.activePeriod().start());
    }

    private OffsetDateTime activePeriodEnd(TtcAlertRecord record) {
        return record.activePeriod() == null
            ? null
            : sourceTime(record, record.activePeriod().end());
    }

    private boolean isGtfsRt(TtcAlertRecord record) {
        return equalsIgnoreCase(record.alertType(), "GTFS-RT");
    }

    private String fingerprint(
        Classification classification,
        TtcAlertRecord record,
        String lineId,
        List<String> stationIds,
        List<NormalizedAlertPeriod> periods,
        String title,
        String description,
        AlertDirection direction
    ) {
        return AlertFingerprint.sha256(String.join("|",
            classification.type(),
            classification.severity(),
            classification.impactKind().wireValue(),
            title,
            description,
            lineId,
            direction.wireValue(),
            String.join(",", stationIds),
            periods.toString(),
            nullToEmpty(record.shuttleType()),
            nullToEmpty(record.shuttleStart()),
            nullToEmpty(record.shuttleEnd()),
            nullToEmpty(record.targetRemoval()),
            nullToEmpty(record.rszLength()),
            nullToEmpty(record.distance()),
            nullToEmpty(record.trackPercent()),
            nullToEmpty(record.reducedSpeed()),
            nullToEmpty(record.averageSpeed())
        ));
    }

    private String lowercase(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
    }

    private String trimmed(String value) {
        return value == null ? null : value.trim();
    }

    private boolean equalsIgnoreCase(String value, String expected) {
        return value != null && value.trim().equalsIgnoreCase(expected);
    }

    private boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    private String nullToEmpty(String value) {
        return value == null ? "" : value;
    }

    private String requiredTitle(TtcAlertRecord record, String fallback) {
        if (!isBlank(record.title())) {
            return record.title();
        }
        return isBlank(record.headerText()) ? fallback : record.headerText();
    }

    private record Classification(String type, String severity, AlertImpactKind impactKind) {}

    private record ResolvedStation(Optional<String> stationId, boolean unresolved) {}

    private record ResolvedStations(List<String> stationIds, boolean unresolved) {}

    private record RouteStations(
        String startStationId,
        String endStationId,
        List<String> stationIds,
        boolean unresolved
    ) {}
}
