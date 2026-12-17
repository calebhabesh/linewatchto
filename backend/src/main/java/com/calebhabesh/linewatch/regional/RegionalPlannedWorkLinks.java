package com.calebhabesh.linewatch.regional;

import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Links a day-of copy of planned work to the notice that announced it: the GO/UP counterpart of a TTC
 * standalone child linked to its parent by period ID, inferred because Metrolinx publishes no link.
 *
 * <p>Metrolinx reposts weekend work on the day under a new notice ID ("Today, service is adjusted due to
 * planned construction." beside "Oct. 31-Nov. 1: UP Express service adjustments"), often with a posted
 * period instead of the stated dates, so the consolidator keeps them apart. A closure in effect is such a
 * copy when it is planned work that was not announced ahead, and exactly one closure on its line that was
 * announced ahead overlaps it in time and contains its place (its segments, or its stations). The copy
 * stays a current closure, shown and matched as before; it is not listed as a planned advisory of its own,
 * and it links to the announced one, whose dates its card shows. Nothing is merged or hidden.</p>
 */
public final class RegionalPlannedWorkLinks {
    private RegionalPlannedWorkLinks() {}

    /** Day-of copy alert ID to the ID of the announced planned closure it repeats. */
    public static Map<String, String> dayOfCopies(List<RegionalNormalizedAlert> alerts) {
        Map<String, String> links = new LinkedHashMap<>();
        for (RegionalNormalizedAlert copy : alerts) {
            if (!"suspension".equals(copy.impactKind()) || copy.activePeriodStart() == null || !copy.plannedWork()
                || RegionalPlannedWork.announcedAhead(copy.publishedAt(), copy.activePeriodStart())) continue;
            List<RegionalNormalizedAlert> announced = alerts.stream()
                .filter(other -> !other.id().equals(copy.id()) && copy.lineId().equals(other.lineId()))
                .filter(other -> "suspension".equals(other.impactKind()) || "planned-closure".equals(other.impactKind()))
                .filter(other -> RegionalPlannedWork.announcedAhead(other.publishedAt(), other.activePeriodStart()))
                .filter(other -> overlapsInTime(copy, other) && containsPlace(other, copy))
                .toList();
            if (announced.size() == 1) links.put(copy.id(), announced.getFirst().id());
        }
        return links;
    }

    /**
     * A current closure worth a look in {@code /api/health/regional-ingestion}: one read as an incident
     * (a misread planned closure would lose its planned advisory), or a day-of copy and the notice it was
     * linked to. A new posting shape shows up here before riders see it.
     */
    public record ReviewNote(String alertId, String lineId, String outcome, String linkedTo) {
        public static final String INCIDENT_CLOSURE = "incident-closure";
        public static final String DAY_OF_COPY = "day-of-copy";
    }

    public static List<ReviewNote> review(List<RegionalNormalizedAlert> alerts) {
        Map<String, String> copies = dayOfCopies(alerts);
        List<ReviewNote> notes = new java.util.ArrayList<>();
        for (RegionalNormalizedAlert alert : alerts) {
            if (!"suspension".equals(alert.impactKind()) && !"planned-closure".equals(alert.impactKind())) continue;
            if (copies.containsKey(alert.id())) {
                notes.add(new ReviewNote(alert.id(), alert.lineId(), ReviewNote.DAY_OF_COPY, copies.get(alert.id())));
            } else if (!alert.plannedWork()) {
                notes.add(new ReviewNote(alert.id(), alert.lineId(), ReviewNote.INCIDENT_CLOSURE, null));
            }
        }
        return List.copyOf(notes);
    }

    private static boolean overlapsInTime(RegionalNormalizedAlert copy, RegionalNormalizedAlert announced) {
        return announced.activePeriodStart() != null && announced.activePeriodEnd() != null
            && copy.activePeriodStart().isBefore(announced.activePeriodEnd())
            && (copy.activePeriodEnd() == null || copy.activePeriodEnd().isAfter(announced.activePeriodStart()));
    }

    /**
     * The copy lists closed stations at its line's end, and its track follows from them. It is compared by those
     * stations: the track runs on to the first station served, past where "between Unionville and Old Elm" stops.
     */
    private static boolean closesStationsAtLineEnd(RegionalNormalizedAlert copy) {
        if (copy.stationIds() == null) return false;
        return RegionalNetworkCatalog.route(copy.lineId())
            .map(route -> RegionalSpans.segmentIds(route.id(), RegionalSpans.endSections(route, copy.stationIds())))
            .filter(segments -> !segments.isEmpty() && Set.copyOf(segments).equals(Set.copyOf(copy.affectedSegmentIds())))
            .isPresent();
    }

    private static boolean containsPlace(RegionalNormalizedAlert announced, RegionalNormalizedAlert copy) {
        List<String> copySegments = copy.affectedSegmentIds() == null ? List.of() : copy.affectedSegmentIds();
        List<String> announcedSegments = announced.affectedSegmentIds() == null ? List.of() : announced.affectedSegmentIds();
        if (!copySegments.isEmpty() && !closesStationsAtLineEnd(copy)) {
            return !announcedSegments.isEmpty() && announcedSegments.containsAll(copySegments);
        }
        if (copy.stationIds() == null || copy.stationIds().isEmpty()) return false;
        Set<String> covered = new HashSet<>(announced.stationIds() == null ? List.of() : announced.stationIds());
        Set<String> segmentIds = new HashSet<>(announcedSegments);
        RegionalNetworkCatalog.segments().stream()
            .filter(segment -> segmentIds.contains(segment.id()))
            .forEach(segment -> {
                covered.add(segment.stationAId());
                covered.add(segment.stationBId());
            });
        return covered.containsAll(copy.stationIds());
    }
}
