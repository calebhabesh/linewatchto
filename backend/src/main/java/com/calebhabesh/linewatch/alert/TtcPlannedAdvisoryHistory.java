package com.calebhabesh.linewatch.alert;

import com.calebhabesh.linewatch.alert.AlertActivePeriodRepository.AlertPeriod;
import com.calebhabesh.linewatch.alert.AlertDashboardService.PlannedClosureDto.ScheduledWindow;
import com.calebhabesh.linewatch.alert.AlertHistoryRepository.AlertHistoryRow;
import com.calebhabesh.linewatch.alert.AlertHistoryRepository.TtcPlannedAlertMeta;
import com.calebhabesh.linewatch.alert.AlertHistoryResponses.AlertHistoryClosureDto;
import com.calebhabesh.linewatch.alert.AlertHistoryResponses.AlertHistoryEventDto;
import com.calebhabesh.linewatch.alert.AlertHistoryResponses.AlertHistoryIncidentDto;
import com.calebhabesh.linewatch.alert.AlertHistoryResponses.AlertHistoryPlannedScheduleDto;
import com.calebhabesh.linewatch.ingestion.TtcServiceState;
import com.calebhabesh.linewatch.ingestion.TtcSubwayClosureParser;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;

/**
 * TTC planned work in Alert History, one record per advisory (owner, 2026-12-03), as the map keeps
 * one planned event per advisory. TTC tells an advisory several times:
 * <ul>
 *   <li>the advisory itself ("There will be no subway service ..., nightly ...");</li>
 *   <li>an alert for each closure night or weekend while it runs ("There is no subway service ...");</li>
 *   <li>a TTC.ca copy, listed whenever TTC Live Alerts doesn't have the advisory: before it is posted
 *       there, after a night's alert is removed, and in gaps in the feed.</li>
 * </ul>
 * The record is the advisory with its nights inside as closures. It is posted once, when first
 * listed, and no longer listed when its last telling leaves; between them one telling taking over
 * from another is no event. A night's alert ends when TTC removes it, usually while the subway is
 * shut for the night, so that is the closure's end and never service restored. The record has no
 * duration (its closures do), and once a closure has run it counts as a suspension too, or as
 * limited service.
 */
final class TtcPlannedAdvisoryHistory {
    static final String ADVISORY_TYPE = "planned-closure";
    static final String CLOSURE_STARTED = "closure-started";
    static final String CLOSURE_UPDATED = "closure-updated";
    static final String CLOSURE_ENDED = "closure-ended";

    private static final ZoneId TORONTO_ZONE = ZoneId.of("America/Toronto");
    private static final Duration MAX_SINGLE_CLOSURE_WINDOW = Duration.ofHours(18);
    private static final Duration MAX_PUBLICATION_START_SKEW = Duration.ofMinutes(5);

    private static final Comparator<AlertHistoryEventDto> NEWEST_FIRST = Comparator
        .comparing(AlertHistoryEventDto::happenedAt)
        .thenComparing(AlertHistoryEventDto::id)
        .reversed();

    private final AlertHistoryRepository repository;

    TtcPlannedAdvisoryHistory(AlertHistoryRepository repository) {
        this.repository = repository;
    }

    /**
     * The rows' incidents, planned ones told once per advisory. An advisory's whole story is read
     * whatever the period, and listed when any of it happened since {@code since}.
     */
    List<AlertHistoryIncidentDto> incidents(
        List<AlertHistoryRow> rows,
        OffsetDateTime since,
        OffsetDateTime until,
        Function<List<AlertHistoryRow>, List<AlertHistoryIncidentDto>> toIncidents
    ) {
        Set<String> planned = new LinkedHashSet<>();
        rows.stream().filter(row -> row.planned() || row.closureNight()).map(AlertHistoryRow::alertId).forEach(planned::add);
        if (planned.isEmpty()) {
            return toIncidents.apply(rows);
        }

        Map<String, String> advisoryIds = new LinkedHashMap<>();
        for (AlertHistoryRepository.PlannedTelling telling : repository.findPlannedTellings(planned)) {
            advisoryIds.put(telling.alertId(), telling.advisoryId());
        }
        planned.addAll(advisoryIds.keySet());
        planned.addAll(advisoryIds.values());
        List<AlertHistoryRow> plannedRows = repository.findLifecycleRowsForAlerts(planned, until);
        Set<String> nights = new HashSet<>();
        plannedRows.stream().filter(AlertHistoryRow::closureNight).map(AlertHistoryRow::alertId).forEach(nights::add);

        Map<String, List<Telling>> stories = new LinkedHashMap<>();
        for (AlertHistoryIncidentDto incident : toIncidents.apply(plannedRows)) {
            stories.computeIfAbsent(advisoryIds.getOrDefault(incident.alertId(), incident.alertId()), ignored -> new ArrayList<>())
                .add(Telling.of(incident, nights.contains(incident.alertId()), until));
        }

        Map<String, TtcPlannedAlertMeta> metaById = repository.findTtcPlannedAlertMeta(planned);
        Map<String, List<AlertPeriod>> periodsByAlertId = repository.findAlertPeriods(planned);

        List<AlertHistoryIncidentDto> incidents = new ArrayList<>(toIncidents.apply(
            rows.stream().filter(row -> !planned.contains(row.alertId())).toList()));
        stories.values().stream()
            .map(storyTellings -> story(storyTellings, metaById, periodsByAlertId, until))
            .filter(story -> story.events().stream().anyMatch(event -> !event.happenedAt().isBefore(since)))
            .forEach(incidents::add);
        return incidents;
    }

    private static AlertHistoryIncidentDto story(
        List<Telling> unordered,
        Map<String, TtcPlannedAlertMeta> metaById,
        Map<String, List<AlertPeriod>> periodsByAlertId,
        OffsetDateTime until
    ) {
        List<Telling> tellings = unordered.stream().sorted(Telling.ORDER).toList();
        List<Telling> nights = tellings.stream().filter(Telling::night).toList();
        List<AlertHistoryEventDto> events = new ArrayList<>(withoutUnchanged(tellings.stream()
            .filter(telling -> !telling.night())
            .flatMap(telling -> telling.incident().events().stream().map(event -> advisoryEvent(event, telling, tellings)))
            .filter(Objects::nonNull)
            .toList()));
        nights.forEach(night -> events.addAll(withoutUnchanged(
            night.incident().events().stream().map(event -> nightEvent(event, night)).toList())));
        events.sort(NEWEST_FIRST);

        AlertHistoryIncidentDto lead = tellings.stream().min(Telling.LEAD).orElseThrow().incident();
        boolean inEffect = nights.stream().anyMatch(Telling::listed);
        boolean listed = tellings.stream().anyMatch(Telling::listed);
        OffsetDateTime latest = events.getFirst().happenedAt();
        Set<String> alertIds = new LinkedHashSet<>();
        nights.stream().filter(Telling::listed).forEach(night -> alertIds.add(night.incident().alertId()));
        alertIds.add(lead.alertId());
        tellings.forEach(telling -> alertIds.add(telling.incident().alertId()));
        AlertHistoryPlannedScheduleDto schedule = buildPlannedSchedule(
            tellings, nights, lead, metaById, periodsByAlertId, until);

        return new AlertHistoryIncidentDto(
            lead.incidentId(), lead.alertId(), lead.sourceId(), lead.lineId(), lead.lineNumber(), lead.lineName(),
            ADVISORY_TYPE, lead.title(), lead.location(), lead.displayDirection(), lead.source(), lead.cause(),
            listed ? "active" : "cleared",
            !listed ? "cleared" : inEffect || events.size() == 1 ? "opened" : "updated",
            latest, events.getLast().happenedAt(),
            events.stream().filter(event -> "updated".equals(event.state()) || CLOSURE_UPDATED.equals(event.state()))
                .map(AlertHistoryEventDto::happenedAt).findFirst().orElse(null),
            listed ? null : latest,
            null,
            List.copyOf(events), lead.stationIds(), lead.mode(), lead.kind(),
            null, null, null, null, null, null, null,
            true,
            nights.stream().map(Telling::closureType).distinct().toList(),
            nights.stream().sorted(Comparator.comparing(Telling::start).reversed()).map(Telling::closure).toList(),
            List.copyOf(alertIds),
            schedule
        );
    }

    private static AlertHistoryPlannedScheduleDto buildPlannedSchedule(
        List<Telling> tellings,
        List<Telling> nights,
        AlertHistoryIncidentDto lead,
        Map<String, TtcPlannedAlertMeta> metaById,
        Map<String, List<AlertPeriod>> periodsByAlertId,
        OffsetDateTime until
    ) {
        TtcPlannedAlertMeta leadMeta = metaById.get(lead.alertId());
        String defaultEffect = resolveDefaultEffect(leadMeta, nights);

        Set<String> endedEarlySourceIds = new HashSet<>();
        Map<String, String> effectBySourceId = new LinkedHashMap<>();
        for (Telling night : nights) {
            TtcPlannedAlertMeta nightMeta = metaById.get(night.incident().alertId());
            String sourceId = nightMeta != null && nightMeta.sourceId() != null
                ? nightMeta.sourceId()
                : night.incident().sourceId();
            if (sourceId != null && !sourceId.isBlank()) {
                effectBySourceId.put(sourceId, night.closureType());
                boolean endedEarly = night.incident().events().stream()
                    .anyMatch(event -> TtcServiceState.hasEndedEarlyStatus(event.title()))
                    || (nightMeta != null && TtcServiceState.hasEndedEarlyStatus(nightMeta.title()));
                if (endedEarly) {
                    endedEarlySourceIds.add(sourceId);
                }
            }
        }

        List<CollectedWindow> collected = new ArrayList<>();
        // 1. Live Alerts advisory parent periods (highest fidelity).
        for (Telling telling : tellings) {
            if (telling.night() || telling.copy()) continue;
            addReliablePeriods(collected, telling, metaById.get(telling.incident().alertId()),
                periodsByAlertId.get(telling.incident().alertId()), defaultEffect, endedEarlySourceIds,
                effectBySourceId, false, null);
        }
        // 2. Child closure night alerts (recovers past nights dropped from parent, or standalone nights).
        for (Telling night : nights) {
            TtcPlannedAlertMeta nightMeta = metaById.get(night.incident().alertId());
            boolean endedEarly = night.incident().events().stream()
                .anyMatch(event -> TtcServiceState.hasEndedEarlyStatus(event.title()))
                || (nightMeta != null && TtcServiceState.hasEndedEarlyStatus(nightMeta.title()));
            List<AlertPeriod> nightPeriods = periodsByAlertId.get(night.incident().alertId());
            if (nightPeriods != null) {
                for (AlertPeriod period : nightPeriods) {
                    if (!isValidPeriod(period)) continue;
                    if (!overlapsAny(collected, period.startsAt(), period.endsAt())) {
                        collected.add(new CollectedWindow(period, endedEarly, night.closureType()));
                    }
                }
            }
        }
        // 3. TTC.ca copy periods: used when an advisory is only on TTC.ca, or to fill missing
        // nights that fall inside the Live Alerts advisory's own published nightly date range
        // (never importing superseded extra dates from an outdated TTC.ca copy).
        String leadText = String.join(" ",
            AlertDashboardService.nullToEmpty(lead.title()),
            AlertDashboardService.nullToEmpty(leadMeta == null ? null : leadMeta.description()),
            lead.events().stream().findFirst().map(AlertHistoryEventDto::description).orElse("")
        );
        Set<LocalDate> allowedCopyDates = null;
        boolean acceptCopyPeriods = collected.isEmpty();
        if (!acceptCopyPeriods) {
            List<AlertPeriod> livePeriods = collected.stream()
                .map(CollectedWindow::period)
                .sorted(Comparator.comparing(AlertPeriod::startsAt).thenComparing(AlertPeriod::endsAt))
                .toList();
            if (isNightly(leadText, livePeriods)) {
                List<LocalDate> liveStartDates = livePeriods.stream()
                    .map(p -> p.startsAt().atZoneSameInstant(TORONTO_ZONE).toLocalDate())
                    .distinct().sorted().toList();
                List<LocalDate> livePublished = TtcClosureProjector.publishedNightlyDateRange(
                    leadText, livePeriods.getLast().endsAt(), liveStartDates);
                if (!livePublished.isEmpty()) {
                    allowedCopyDates = new LinkedHashSet<>(livePublished);
                    acceptCopyPeriods = true;
                }
            }
        }
        if (acceptCopyPeriods) {
            for (Telling telling : tellings) {
                if (!telling.copy() || telling.night()) continue;
                addReliablePeriods(collected, telling, metaById.get(telling.incident().alertId()),
                    periodsByAlertId.get(telling.incident().alertId()), defaultEffect, endedEarlySourceIds,
                    effectBySourceId, true, allowedCopyDates);
            }
        }

        if (collected.isEmpty()) {
            return null;
        }
        collected.sort(Comparator.comparing((CollectedWindow w) -> w.period().startsAt())
            .thenComparing(w -> w.period().endsAt()));

        List<AlertPeriod> exactPeriods = collected.stream().map(CollectedWindow::period).toList();
        boolean nightly = isNightly(leadText, exactPeriods);
        List<LocalDate> startDates = exactPeriods.stream()
            .map(p -> p.startsAt().atZoneSameInstant(TORONTO_ZONE).toLocalDate())
            .distinct().sorted().toList();
        OffsetDateTime anchor = exactPeriods.getLast().endsAt();
        List<LocalDate> published = nightly
            ? TtcClosureProjector.publishedNightlyDateRange(leadText, anchor, startDates)
            : List.of();

        List<ScheduledWindow> windows = new ArrayList<>();
        Set<LocalDate> coveredStartDates = new LinkedHashSet<>();
        for (CollectedWindow item : collected) {
            AlertPeriod period = item.period();
            windows.add(new ScheduledWindow(
                period.startsAt(),
                period.endsAt(),
                null,
                item.endedEarly() ? Boolean.TRUE : null,
                item.serviceEffect()
            ));
            coveredStartDates.add(period.startsAt().atZoneSameInstant(TORONTO_ZONE).toLocalDate());
        }
        if (nightly && !published.isEmpty()) {
            for (LocalDate date : published) {
                if (!coveredStartDates.contains(date)) {
                    windows.add(new ScheduledWindow(
                        date.atStartOfDay(TORONTO_ZONE).toOffsetDateTime(),
                        date.plusDays(1).atStartOfDay(TORONTO_ZONE).toOffsetDateTime(),
                        Boolean.TRUE,
                        null,
                        defaultEffect
                    ));
                }
            }
            windows.sort(Comparator.comparing(ScheduledWindow::startsAt).thenComparing(ScheduledWindow::endsAt));
        }

        String windowHours = TtcClosureProjector.closureWindowHours(exactPeriods);
        String windowDates;
        if (nightly && !published.isEmpty()) {
            windowDates = TtcClosureProjector.summarizedDates(published, until);
        } else if (nightly) {
            windowDates = TtcClosureProjector.summarizedDates(startDates, until);
        } else {
            LocalDate firstDate = startDates.getFirst();
            LocalDate lastDate = exactPeriods.stream()
                .map(p -> TtcClosureProjector.lastServiceDate(p.endsAt()))
                .max(Comparator.naturalOrder())
                .filter(date -> !date.isBefore(firstDate))
                .orElse(firstDate);
            windowDates = firstDate.equals(lastDate)
                ? TtcClosureProjector.formattedClosureDate(firstDate, until)
                : TtcClosureProjector.formattedClosureDate(firstDate, until) + " – "
                    + TtcClosureProjector.formattedClosureDate(lastDate, until);
        }

        OffsetDateTime lastWindowEnd = exactPeriods.stream()
            .map(AlertPeriod::endsAt)
            .filter(Objects::nonNull)
            .max(Comparator.naturalOrder())
            .filter(end -> windowDates != null
                && windowDates.endsWith(TtcClosureProjector.formattedClosureDate(TtcClosureProjector.lastServiceDate(end), until)))
            .orElse(null);

        return new AlertHistoryPlannedScheduleDto(
            "exact",
            nightly,
            defaultEffect,
            windowDates,
            windowHours,
            lastWindowEnd,
            List.copyOf(windows)
        );
    }

    private static void addReliablePeriods(
        List<CollectedWindow> collected,
        Telling telling,
        TtcPlannedAlertMeta meta,
        List<AlertPeriod> periods,
        String defaultEffect,
        Set<String> endedEarlySourceIds,
        Map<String, String> effectBySourceId,
        boolean skipOverlapping,
        Set<LocalDate> allowedStartDates
    ) {
        if (periods == null || periods.isEmpty()) return;
        boolean hasChildPeriods = periods.stream().anyMatch(p -> !"parent".equalsIgnoreCase(p.sourcePeriodId()));
        List<AlertPeriod> usable = hasChildPeriods
            ? periods.stream().filter(p -> !"parent".equalsIgnoreCase(p.sourcePeriodId())).toList()
            : periods;
        for (AlertPeriod period : usable) {
            if (!isReliablePeriod(period, meta, telling)) continue;
            if (allowedStartDates != null
                && !allowedStartDates.contains(period.startsAt().atZoneSameInstant(TORONTO_ZONE).toLocalDate())) {
                continue;
            }
            if (skipOverlapping && overlapsAny(collected, period.startsAt(), period.endsAt())) continue;
            if (!skipOverlapping && overlapsAny(collected, period.startsAt(), period.endsAt())) continue;
            boolean endedEarly = !"parent".equalsIgnoreCase(period.sourcePeriodId())
                && endedEarlySourceIds.contains(period.sourcePeriodId());
            String effect = !"parent".equalsIgnoreCase(period.sourcePeriodId())
                ? effectBySourceId.getOrDefault(period.sourcePeriodId(), defaultEffect)
                : defaultEffect;
            collected.add(new CollectedWindow(period, endedEarly, effect));
        }
    }

    private static boolean isValidPeriod(AlertPeriod period) {
        return period != null && period.startsAt() != null && period.endsAt() != null
            && period.endsAt().isAfter(period.startsAt());
    }

    private static boolean isReliablePeriod(AlertPeriod period, TtcPlannedAlertMeta meta, Telling telling) {
        if (!isValidPeriod(period)) return false;
        if (period.sourceCurrentContinuous()) return true;
        if (!"parent".equalsIgnoreCase(period.sourcePeriodId())) return true;
        Duration length = Duration.between(period.startsAt(), period.endsAt());
        if (length.compareTo(MAX_SINGLE_CLOSURE_WINDOW) <= 0) return true;
        String text = String.join(" ",
            AlertDashboardService.nullToEmpty(telling.incident().title()),
            AlertDashboardService.nullToEmpty(meta == null ? null : meta.description())
        ).toLowerCase(Locale.ROOT);
        if (text.contains("nightly") || text.contains("closure windows") || text.contains("early access")) {
            return false;
        }
        OffsetDateTime updatedAt = meta == null ? null : meta.sourceUpdatedAt();
        return updatedAt != null && period.startsAt().isAfter(updatedAt.plus(MAX_PUBLICATION_START_SKEW));
    }

    private static boolean overlapsAny(List<CollectedWindow> existing, OffsetDateTime start, OffsetDateTime end) {
        for (CollectedWindow item : existing) {
            if (item.period().startsAt().isBefore(end) && start.isBefore(item.period().endsAt())) {
                return true;
            }
        }
        return false;
    }

    private static boolean isNightly(String text, List<AlertPeriod> periods) {
        String lower = TtcSubwayClosureParser.withoutMaintenanceBoilerplate(
            AlertDashboardService.nullToEmpty(text)).toLowerCase(Locale.ROOT);
        if (lower.contains("late opening")
            || lower.matches("(?s).*\\b(?:service|trains?)\\s+(?:(?:will\\s+)?start|starts?)\\s+(?:at|by)\\b.*")) {
            return false;
        }
        if (lower.contains("nightly") || lower.contains("each night") || lower.contains("every night")) {
            return true;
        }
        return periods.size() > 1;
    }

    private static String resolveDefaultEffect(TtcPlannedAlertMeta leadMeta, List<Telling> nights) {
        if (!nights.isEmpty() && nights.stream().allMatch(Telling::limited)) {
            return "limited-service";
        }
        if (leadMeta != null && "limited-service".equals(leadMeta.impactKind())
            && nights.stream().allMatch(Telling::limited)) {
            return "limited-service";
        }
        return "suspension";
    }

    private record CollectedWindow(AlertPeriod period, boolean endedEarly, String serviceEffect) {}

    /**
     * Without the updates that changed nothing a rider reads: TTC republishes an advisory each time a
     * night passes, to drop the night from its list.
     */
    private static List<AlertHistoryEventDto> withoutUnchanged(List<AlertHistoryEventDto> events) {
        List<AlertHistoryEventDto> kept = new ArrayList<>();
        for (AlertHistoryEventDto event : events.stream().sorted(NEWEST_FIRST.reversed()).toList()) {
            boolean update = "updated".equals(event.state()) || CLOSURE_UPDATED.equals(event.state());
            if (!update || kept.isEmpty() || !wording(event).equals(wording(kept.getLast()))) kept.add(event);
        }
        return kept;
    }

    private static List<String> wording(AlertHistoryEventDto event) {
        return Arrays.asList(event.title(), event.description(), event.location(), event.displayDirection(), event.cause());
    }

    /** An advisory's or TTC.ca copy's event; null when another telling already had the advisory listed. */
    private static AlertHistoryEventDto advisoryEvent(AlertHistoryEventDto event, Telling telling, List<Telling> tellings) {
        return switch (event.state()) {
            case "opened" -> {
                boolean first = tellings.stream().noneMatch(other -> !other.night() && other.startsBefore(telling));
                if (first || tellings.stream().noneMatch(other -> other.startsBefore(telling) && other.reaches(telling.start()))) {
                    yield relabel(event, "opened", "Advisory Posted");
                }
                // TTC Live Alerts taking over brings its own wording; the copy stepping in brings none.
                yield telling.copy() ? null : relabel(event, "updated", "Advisory Updated");
            }
            case "cleared" -> tellings.stream().anyMatch(other -> other.outlasts(telling)
                    && !other.start().isAfter(telling.end().plus(AlertHistoryRepository.STITCH_GAP)))
                ? null
                : relabel(event, "cleared", AlertHistoryService.NO_LONGER_LISTED);
            default -> relabel(event, "updated", "Advisory Updated");
        };
    }

    private static AlertHistoryEventDto nightEvent(AlertHistoryEventDto event, Telling night) {
        String what = night.limited() ? "Limited Service" : "Closure";
        return switch (event.state()) {
            case "opened" -> relabel(event, CLOSURE_STARTED, what + " Started");
            case "cleared" -> relabel(event, CLOSURE_ENDED, what + " Ended");
            default -> relabel(event, CLOSURE_UPDATED, what + " Updated");
        };
    }

    private static AlertHistoryEventDto relabel(AlertHistoryEventDto event, String state, String label) {
        return new AlertHistoryEventDto(event.id(), state, label, event.happenedAt(), event.title(),
            event.description(), event.location(), event.displayDirection(), event.cause(), event.source());
    }

    /** One alert's listing. {@code end} is now while it is listed. */
    private record Telling(AlertHistoryIncidentDto incident, boolean night, OffsetDateTime start, OffsetDateTime end) {
        /** Settles equal times: the advisory, then its nights, then TTC.ca's copy. */
        static final Comparator<Telling> ORDER = Comparator
            .comparing(Telling::copy).thenComparing(Telling::night)
            .thenComparing(Telling::start).thenComparing(telling -> telling.incident().alertId());

        /** Whose words the record uses: an advisory over a night, one still listed, TTC Live Alerts, the latest. */
        static final Comparator<Telling> LEAD = Comparator
            .comparing(Telling::night)
            .thenComparing(telling -> !telling.listed())
            .thenComparing(Telling::copy)
            .thenComparing(Telling::start, Comparator.reverseOrder());

        static Telling of(AlertHistoryIncidentDto incident, boolean night, OffsetDateTime until) {
            return new Telling(incident, night, incident.events().getLast().happenedAt(),
                "cleared".equals(incident.status()) ? incident.clearedAt() : until);
        }

        boolean listed() {
            return !"cleared".equals(incident.status());
        }

        boolean copy() {
            return TtcSubwayClosureParser.SOURCE_ALERT_TYPE.equals(incident.source());
        }

        boolean limited() {
            return "limited-service".equals(incident.eventType());
        }

        String closureType() {
            return limited() ? "limited-service" : "suspension";
        }

        boolean startsBefore(Telling other) {
            int order = start.compareTo(other.start);
            return order < 0 || order == 0 && ORDER.compare(this, other) < 0;
        }

        /** Listed at {@code at}, or left too shortly before to be a gap. */
        boolean reaches(OffsetDateTime at) {
            return !end.plus(AlertHistoryRepository.STITCH_GAP).isBefore(at);
        }

        boolean outlasts(Telling other) {
            int order = end.compareTo(other.end);
            return order > 0 || order == 0 && ORDER.compare(this, other) < 0;
        }

        AlertHistoryClosureDto closure() {
            return new AlertHistoryClosureDto(incident.alertId(), closureType(), start,
                listed() ? null : end, listed() ? null : incident.durationMinutes());
        }
    }
}
