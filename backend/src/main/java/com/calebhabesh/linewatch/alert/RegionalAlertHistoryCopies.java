package com.calebhabesh.linewatch.alert;

import com.calebhabesh.linewatch.alert.AlertHistoryResponses.AlertHistoryEventDto;
import com.calebhabesh.linewatch.alert.AlertHistoryResponses.AlertHistoryIncidentDto;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * GO/UP tells one disruption on a line several times, and Alert History showed each telling as its
 * own card (owner, 2026-12-03). Two records on one line are copies when they share a Metrolinx
 * notice number or a title and overlap, or one starts within {@link AlertHistoryService#FOLD_GAP}
 * of the other's end:
 * <ul>
 *   <li>One notice read as several records: an advisory per unclear clause ({@code -timing-unknown},
 *       {@code -unresolved-0}), an advisory until a later reading makes it a delay or closure, or a
 *       record renamed when the reading rules change ({@code -advisory}).</li>
 *   <li>Its text re-posted under a new number as the old one leaves the feed, or posted twice.</li>
 * </ul>
 * Each set of copies is one card: its most telling record (still listed, then a disruption over an
 * advisory, then the latest) with one lifecycle. The earliest opening opens it. A later copy's
 * opening is an update, because a re-post is not service restored and opened again. A card whose
 * last record is an advisory keeps the kind of disruption an earlier one was. Copies' rows
 * from one poll are one event, and the card ends when its last copy leaves. Follow-ups titled
 * "Update" or "Final", and the same title after a longer gap, stay their own cards.
 */
final class RegionalAlertHistoryCopies {
    /** What {@link AlertHistoryService} calls an alert's update. */
    private static final String UPDATED_LABEL = "Alert updated";

    /** Still listed first, then a disruption over an advisory, then the latest. */
    private static final Comparator<AlertHistoryIncidentDto> LEAD_ORDER = Comparator
        .comparing((AlertHistoryIncidentDto copy) -> !"active".equals(copy.status()))
        .thenComparing(copy -> AlertHistoryService.ADVISORY.equals(copy.eventType()))
        .thenComparing(AlertHistoryIncidentDto::latestEventAt, Comparator.nullsLast(Comparator.reverseOrder()));

    private RegionalAlertHistoryCopies() {}

    /** One card per set of copies, in the order each set's first record was listed. */
    static List<AlertHistoryIncidentDto> fold(List<AlertHistoryIncidentDto> alerts, OffsetDateTime until) {
        List<Window> windows = alerts.stream().map(alert -> Window.of(alert, until)).toList();
        int[] parent = new int[alerts.size()];
        for (int i = 0; i < parent.length; i++) parent[i] = i;
        for (int i = 0; i < parent.length; i++) {
            for (int j = i + 1; j < parent.length; j++) {
                if (windows.get(i).copies(windows.get(j))) parent[root(parent, j)] = root(parent, i);
            }
        }
        Map<Integer, List<AlertHistoryIncidentDto>> sets = new LinkedHashMap<>();
        for (int i = 0; i < parent.length; i++) {
            sets.computeIfAbsent(root(parent, i), ignored -> new ArrayList<>()).add(alerts.get(i));
        }
        return sets.values().stream().map(copies -> copies.size() == 1 ? copies.getFirst() : merged(copies)).toList();
    }

    private static int root(int[] parent, int index) {
        while (parent[index] != index) {
            parent[index] = parent[parent[index]];
            index = parent[index];
        }
        return index;
    }

    private static AlertHistoryIncidentDto merged(List<AlertHistoryIncidentDto> copies) {
        AlertHistoryIncidentDto lead = copies.stream().min(LEAD_ORDER).orElseThrow();
        List<Step> steps = new ArrayList<>();
        for (AlertHistoryIncidentDto copy : copies) {
            for (AlertHistoryEventDto event : copy.events()) steps.add(new Step(copy, event));
        }
        // Within one poll the lead's rows come first, so its reading is the one kept.
        steps.sort(Comparator.comparing((Step step) -> step.event().happenedAt())
            .thenComparing(step -> step.copy() != lead)
            .thenComparing(step -> step.event().id(), Comparator.nullsLast(Comparator.naturalOrder())));

        Set<AlertHistoryIncidentDto> listed = Collections.newSetFromMap(new IdentityHashMap<>());
        List<AlertHistoryEventDto> lifecycle = new ArrayList<>();
        AlertHistoryEventDto ending = null;
        for (Step step : steps) {
            AlertHistoryEventDto event = step.event();
            if ("cleared".equals(event.state())) {
                listed.remove(step.copy());
                // Only the last copy to leave ends the card; another may still follow within the gap.
                if (listed.isEmpty()) ending = event;
                continue;
            }
            listed.add(step.copy());
            ending = null;
            if (lifecycle.isEmpty()) {
                lifecycle.add(event);
            } else if (!event.happenedAt().equals(lifecycle.getLast().happenedAt())) {
                lifecycle.add(asUpdate(event));
            }
        }
        if (ending != null) lifecycle.add(ending);

        AlertHistoryEventDto first = lifecycle.getFirst();
        AlertHistoryEventDto latest = lifecycle.getLast();
        boolean cleared = ending != null;
        OffsetDateTime firstSeenAt = "opened".equals(first.state()) ? first.happenedAt() : null;
        OffsetDateTime lastUpdatedAt = lifecycle.stream()
            .filter(event -> "updated".equals(event.state()))
            .map(AlertHistoryEventDto::happenedAt)
            .max(OffsetDateTime::compareTo)
            .orElse(null);
        OffsetDateTime clearedAt = cleared ? ending.happenedAt() : null;
        Long durationMinutes = firstSeenAt != null && clearedAt != null
            ? Math.max(0, Duration.between(firstSeenAt, clearedAt).toMinutes())
            : null;
        return new AlertHistoryIncidentDto(
            lead.incidentId(),
            lead.alertId(),
            lead.sourceId(),
            lead.lineId(),
            lead.lineNumber(),
            lead.lineName(),
            copies.stream().sorted(LEAD_ORDER).map(AlertHistoryIncidentDto::eventType)
                .filter(type -> !AlertHistoryService.ADVISORY.equals(type)).findFirst().orElse(lead.eventType()),
            lead.title(),
            lead.location(),
            lead.displayDirection(),
            lead.source(),
            lead.cause(),
            cleared ? "cleared" : "active",
            latest.state(),
            latest.happenedAt(),
            firstSeenAt,
            lastUpdatedAt,
            clearedAt,
            durationMinutes,
            List.copyOf(lifecycle.reversed()),
            lead.stationIds(),
            lead.mode(),
            lead.kind(),
            lead.routeIds(),
            lead.stops(),
            lead.routeType(),
            lead.category(),
            lead.timing(),
            lead.url(),
            lead.beforeHistory()
        );
    }

    /** A copy opening while the card is listed: a new reading or a re-post, never a reopening. */
    private static AlertHistoryEventDto asUpdate(AlertHistoryEventDto event) {
        if ("updated".equals(event.state())) return event;
        return new AlertHistoryEventDto(
            event.id(),
            "updated",
            UPDATED_LABEL,
            event.happenedAt(),
            event.title(),
            event.description(),
            event.location(),
            event.displayDirection(),
            event.cause(),
            event.source()
        );
    }

    /** Titles compare without case, spacing, or which dash Metrolinx typed. */
    static String titleKey(String title) {
        if (title == null) return "";
        return title.trim().toLowerCase(Locale.CANADA)
            .replaceAll("\\s*[-\u2010-\u2015]\\s*", "-")
            .replaceAll("\\s+", " ");
    }

    private record Step(AlertHistoryIncidentDto copy, AlertHistoryEventDto event) {}

    private record Window(String lineId, Set<String> numbers, String title, OffsetDateTime start, OffsetDateTime end) {
        static Window of(AlertHistoryIncidentDto alert, OffsetDateTime until) {
            OffsetDateTime start = alert.events().stream()
                .map(AlertHistoryEventDto::happenedAt)
                .filter(Objects::nonNull)
                .min(OffsetDateTime::compareTo)
                .orElse(alert.latestEventAt());
            OffsetDateTime end = "cleared".equals(alert.status()) && alert.clearedAt() != null ? alert.clearedAt() : until;
            return new Window(alert.lineId(), AlertHistoryService.metrolinxNumbers(Arrays.asList(alert.sourceId())),
                titleKey(alert.title()), start, end);
        }

        boolean copies(Window other) {
            return lineId != null && lineId.equals(other.lineId)
                && (numbers.stream().anyMatch(other.numbers::contains) || (!title.isEmpty() && title.equals(other.title)))
                && !start.isAfter(other.end.plus(AlertHistoryService.FOLD_GAP))
                && !other.start.isAfter(end.plus(AlertHistoryService.FOLD_GAP));
        }
    }
}
