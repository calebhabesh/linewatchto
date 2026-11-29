package com.calebhabesh.linewatch.commute;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.station.LineSegmentEntity;
import com.calebhabesh.linewatch.station.LineSegmentRepository;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class CommutePathServiceTest {
    static final int WEEKDAYS = 62;
    static final int EVERY_DAY = 127;
    private static final CommuteTripWindow WEEKDAY_MORNING = new CommuteTripWindow(WEEKDAYS, 7 * 60, 9 * 60);

    private final LineSegmentRepository lineSegmentRepository = mock(LineSegmentRepository.class);
    private final CommuteTravelTimeRepository travelTimeRepository = mock(CommuteTravelTimeRepository.class);
    private final CommutePathService service = new CommutePathService(lineSegmentRepository, travelTimeRepository);

    @Test
    void choosesLowerScheduledTimeInsteadOfFewestStops() {
        segments(
            segment("line-1-a-x", "line-1", "a", "x", 101),
            segment("line-1-x-b", "line-1", "x", "b", 102),
            segment("line-2-a-c", "line-2", "a", "c", 301),
            segment("line-2-c-d", "line-2", "c", "d", 302),
            segment("line-2-d-b", "line-2", "d", "b", 303)
        );
        timetable(List.of(), both("line-1", EVERY_DAY, 300, "a", 600, "x", 600, "b"),
            both("line-2", EVERY_DAY, 300, "a", 100, "c", 100, "d", 100, "b"));

        CommuteResponses.PathResponse path = service.path(new CommuteRouteRequest("a", "b", null, WEEKDAY_MORNING));

        assertThat(path.status()).isEqualTo("available");
        assertThat(path.stationIds()).containsExactly("a", "c", "d", "b");
        assertThat(path.timing().rideSeconds()).isEqualTo(300);
        // Trains every 5 minutes: a rider arriving at a random moment waits 2.5 minutes.
        assertThat(path.timing().waitSeconds()).isEqualTo(150);
        assertThat(path.timing().basis()).isEqualTo("trip-times");
        assertThat(path.timing().serviceIntervalSeconds()).isEqualTo(300);
        assertThat(path.estimatedTravelSeconds()).isEqualTo(450);
        assertThat(path.weightSource()).isEqualTo("gtfs-scheduled-median");
        assertThat(path.summary()).isEqualTo("Default scheduled route: 4 stations on Line 2, about 8 min");
    }

    @Test
    void timesTheRideFromTrainsScheduledInTheLegsTripTimes() {
        segments(segment("line-1-a-b", "line-1", "a", "b", 101));
        List<TtcTimetable.Trip> trips = new ArrayList<>();
        trips.addAll(trips("line-1", WEEKDAYS, 6 * 3600, 10 * 3600, 240, "a", 150, "b"));
        trips.addAll(trips("line-1", WEEKDAYS, 20 * 3600, 23 * 3600, 600, "a", 110, "b"));
        timetable(List.of(), trips);

        CommuteResponses.PathResponse morning = service.path(new CommuteRouteRequest("a", "b", null, WEEKDAY_MORNING));
        CommuteResponses.PathResponse evening = service.path(new CommuteRouteRequest(
            "a", "b", null, new CommuteTripWindow(WEEKDAYS, 20 * 60 + 30, 22 * 60 + 30)));

        assertThat(morning.timing().rideSeconds()).isEqualTo(150);
        assertThat(morning.timing().waitSeconds()).isEqualTo(120);
        assertThat(evening.timing().rideSeconds()).isEqualTo(110);
        assertThat(evening.timing().waitSeconds()).isEqualTo(300);
    }

    @Test
    void timesEachDirectionOfTravelFromItsOwnTrains() {
        segments(segment("line-1-a-b", "line-1", "a", "b", 101));
        List<TtcTimetable.Trip> trips = new ArrayList<>();
        trips.addAll(trips("line-1", EVERY_DAY, 6 * 3600, 23 * 3600, 300, "a", 100, "b"));
        trips.addAll(trips("line-1", EVERY_DAY, 6 * 3600, 23 * 3600, 300, "b", 140, "a"));
        timetable(List.of(), trips);

        assertThat(service.path(new CommuteRouteRequest("a", "b", null, WEEKDAY_MORNING)).timing().rideSeconds()).isEqualTo(100);
        assertThat(service.path(new CommuteRouteRequest("b", "a", null, WEEKDAY_MORNING)).timing().rideSeconds()).isEqualTo(140);
    }

    @Test
    void waitsOnlyForTrainsThatReachTheAlightingStation() {
        segments(
            segment("line-1-a-b", "line-1", "a", "b", 101),
            segment("line-1-b-c", "line-1", "b", "c", 102)
        );
        List<TtcTimetable.Trip> trips = new ArrayList<>();
        // Every other train short-turns at b.
        trips.addAll(trips("line-1", EVERY_DAY, 6 * 3600, 23 * 3600, 600, "a", 100, "b", 100, "c"));
        trips.addAll(trips("line-1", EVERY_DAY, 6 * 3600 + 300, 23 * 3600, 600, "a", 100, "b"));
        timetable(List.of(), trips);

        CommuteResponses.PathResponse toB = service.path(new CommuteRouteRequest("a", "b", null, WEEKDAY_MORNING));
        CommuteResponses.PathResponse toC = service.path(new CommuteRouteRequest("a", "c", null, WEEKDAY_MORNING));

        assertThat(toB.timing().waitSeconds()).isEqualTo(150);
        assertThat(toC.timing().waitSeconds()).isEqualTo(300);
        assertThat(toC.timing().serviceIntervalSeconds()).isEqualTo(600);
    }

    @Test
    void walksBetweenPlatformsAlongTheTtcPathwaysAndWaitsForTheConnectingTrain() {
        segments(
            segment("line-1-a-x", "line-1", "a", "x", 101),
            segment("line-2-x-b", "line-2", "x", "b", 301)
        );
        timetable(
            List.of(
                new TtcTimetable.PathwayLink("line-1:x", "node", 20, true),
                new TtcTimetable.PathwayLink("node", "line-2:x", 25, false)
            ),
            both("line-1", EVERY_DAY, 300, "a", 100, "x"),
            both("line-2", EVERY_DAY, 600, "x", 100, "b"));

        CommuteResponses.PathResponse path = service.path(new CommuteRouteRequest("a", "b", null, WEEKDAY_MORNING));

        assertThat(path.transferStationIds()).containsExactly("x");
        assertThat(path.transfers()).singleElement().satisfies(transfer -> {
            assertThat(transfer.walkSeconds()).isEqualTo(45);
            assertThat(transfer.walkSource()).isEqualTo("ttc-gtfs-pathways");
            assertThat(transfer.waitSeconds()).isEqualTo(300);
        });
        assertThat(path.timing().walkSeconds()).isEqualTo(45);
        assertThat(path.estimatedTravelSeconds()).isEqualTo(100 + 150 + 45 + 300 + 100);
    }

    @Test
    void aReviewedCorrectionReplacesAWrongFeedWalkAndOtherwiseFillsGaps() {
        segments(
            segment("line-1-a-x", "line-1", "a", "x", 101),
            segment("line-2-x-b", "line-2", "x", "b", 301),
            segment("line-1-x-y", "line-1", "x", "y", 102),
            segment("line-2-y-c", "line-2", "y", "c", 302)
        );
        CommuteTransferRules rules = new CommuteTransferRules(List.of(
            rule("*", "*", "*", 120, 0, false),
            rule("x", "line-1", "line-2", 30, 0, true),
            rule("y", "line-1", "line-2", 90, 0, false)
        ));
        CommutePathService ruled = new CommutePathService(lineSegmentRepository, travelTimeRepository, rules);
        timetable(
            List.of(new TtcTimetable.PathwayLink("line-1:x", "line-2:x", 131, true)),
            both("line-1", EVERY_DAY, 300, "a", 100, "x", 100, "y"),
            both("line-2", EVERY_DAY, 300, "x", 100, "b"),
            both("line-2", EVERY_DAY, 300, "y", 100, "c"));

        CommuteResponses.PathResponse corrected = ruled.path(new CommuteRouteRequest("a", "b", null, WEEKDAY_MORNING));
        CommuteResponses.PathResponse filled = ruled.path(new CommuteRouteRequest("a", "c", null, WEEKDAY_MORNING));

        assertThat(corrected.transfers()).singleElement().satisfies(transfer -> {
            assertThat(transfer.walkSeconds()).isEqualTo(30);
            assertThat(transfer.walkSource()).isEqualTo("reviewed-estimate");
        });
        assertThat(filled.transfers()).singleElement().satisfies(transfer -> {
            assertThat(transfer.stationId()).isEqualTo("y");
            assertThat(transfer.walkSeconds()).isEqualTo(90);
        });
    }

    @Test
    void aRoutePenaltySteersTheDefaultRouteWithoutAddingToItsTime() {
        // Line 2 meets Line 1 at p (one stop nearer) and q; a long passage at p.
        segments(
            segment("line-2-o-p", "line-2", "o", "p", 301),
            segment("line-2-p-q", "line-2", "p", "q", 302),
            segment("line-1-q-p", "line-1", "q", "p", 101),
            segment("line-1-p-d", "line-1", "p", "d", 102)
        );
        CommuteTransferRules rules = new CommuteTransferRules(List.of(
            rule("*", "*", "*", 30, 0, false),
            rule("p", "*", "*", 180, 180, false)
        ));
        CommutePathService ruled = new CommutePathService(lineSegmentRepository, travelTimeRepository, rules);
        timetable(List.of(), both("line-2", EVERY_DAY, 300, "o", 100, "p", 70, "q"),
            both("line-1", EVERY_DAY, 300, "q", 90, "p", 70, "d"));

        CommuteResponses.PathResponse byDefault = ruled.path(new CommuteRouteRequest("o", "d", null, WEEKDAY_MORNING));
        CommuteResponses.PathResponse viaP = ruled.path(new CommuteRouteRequest("o", "d", "p", WEEKDAY_MORNING));

        assertThat(byDefault.transferStationIds()).containsExactly("q");
        assertThat(byDefault.stationIds()).containsExactly("o", "p", "q", "p", "d");
        assertThat(viaP.transferStationIds()).containsExactly("p");
        assertThat(viaP.stationIds()).containsExactly("o", "p", "d");
        assertThat(viaP.viaStationId()).isEqualTo("p");
        // The penalty steered the default away from p, but p's time carries only its walk.
        assertThat(viaP.estimatedTravelSeconds()).isEqualTo(100 + 150 + 180 + 150 + 70);
        assertThat(viaP.estimatedTravelSeconds()).isLessThan(byDefault.estimatedTravelSeconds());
        assertThat(viaP.summary()).startsWith("Route via your chosen station: 3 stations on Lines 2 and 1");
        assertThat(byDefault.summary()).startsWith("Default scheduled route: 4 stations on Lines 2 and 1");
    }

    @Test
    void aSingleLineViaStationIsPassedThroughLikeRidingTheLoop() {
        // A U-shaped line from c to m through u, and a shortcut line between its arms.
        segments(
            segment("line-1-c-u", "line-1", "c", "u", 101),
            segment("line-1-u-m", "line-1", "u", "m", 102),
            segment("line-1-c-y", "line-1", "c", "y", 103),
            segment("line-1-m-g", "line-1", "m", "g", 104),
            segment("line-2-y-g", "line-2", "y", "g", 301)
        );
        timetable(List.of(),
            both("line-1", EVERY_DAY, 300, "y", 100, "c", 600, "u", 600, "m", 100, "g"),
            both("line-2", EVERY_DAY, 300, "y", 100, "g"));

        CommuteResponses.PathResponse byDefault = service.path(new CommuteRouteRequest("c", "m", null, WEEKDAY_MORNING));
        CommuteResponses.PathResponse viaU = service.path(new CommuteRouteRequest("c", "m", "u", WEEKDAY_MORNING));

        assertThat(byDefault.stationIds()).containsExactly("c", "y", "g", "m");
        assertThat(viaU.stationIds()).containsExactly("c", "u", "m");
        assertThat(viaU.transferStationIds()).isEmpty();
    }

    @Test
    void anInterchangeViaStationMeansChangingTrainsThere() {
        segments(
            segment("line-1-d-s", "line-1", "d", "s", 101),
            segment("line-1-s-g", "line-1", "s", "g", 102),
            segment("line-2-b-s", "line-2", "b", "s", 301),
            segment("line-2-s-g", "line-2", "s", "g", 302)
        );
        CommuteTransferRules rules = new CommuteTransferRules(List.of(
            rule("*", "*", "*", 30, 0, false),
            rule("s", "*", "*", 180, 600, false)
        ));
        CommutePathService ruled = new CommutePathService(lineSegmentRepository, travelTimeRepository, rules);
        timetable(List.of(), both("line-1", EVERY_DAY, 150, "d", 70, "s", 90, "g"),
            both("line-2", EVERY_DAY, 150, "b", 75, "s", 70, "g"));

        // Passing through s on the way to the transfer at g does not satisfy "via s".
        assertThat(ruled.path(new CommuteRouteRequest("d", "b", null, WEEKDAY_MORNING)).transferStationIds())
            .containsExactly("g");
        CommuteResponses.PathResponse viaS = ruled.path(new CommuteRouteRequest("d", "b", "s", WEEKDAY_MORNING));
        assertThat(viaS.transferStationIds()).containsExactly("s");
        assertThat(viaS.stationIds()).containsExactly("d", "s", "b");
    }

    @Test
    void anUnreachableViaStationLeavesTheLegUnrouted() {
        segments(
            segment("line-1-a-b", "line-1", "a", "b", 101),
            segment("line-4-x-y", "line-4", "x", "y", 401)
        );

        CommuteResponses.PathResponse path = service.path(new CommuteRouteRequest("a", "b", "x", WEEKDAY_MORNING));

        assertThat(path.status()).isEqualTo("unavailable");
        assertThat(path.summary()).isEqualTo("No route passes through the chosen station");
    }

    @Test
    void usesSeededAndTopologyWeightsWithoutAnActiveSchedule() {
        segments(
            segment("line-1-origin-transfer", "line-1", "origin", "transfer", 101),
            segment("line-1-transfer-destination", "line-1", "transfer", "destination", 102),
            segment("line-6-origin-lrt-stop", "line-6", "origin", "lrt-stop", 601),
            segment("line-6-lrt-stop-destination", "line-6", "lrt-stop", "destination", 602),
            segment("line-4-destination-far", "line-4", "destination", "far", 401)
        );
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of(
            "line-1-origin-transfer", seededFallback("line-1-origin-transfer", 115),
            "line-1-transfer-destination", seededFallback("line-1-transfer-destination", 115),
            "line-6-origin-lrt-stop", seededFallback("line-6-origin-lrt-stop", 190),
            "line-6-lrt-stop-destination", seededFallback("line-6-lrt-stop-destination", 190)
        ));

        CommuteResponses.PathResponse seeded = service.path("origin", "destination");
        CommuteResponses.PathResponse withTopology = service.path("origin", "far");

        assertThat(seeded.segmentIds()).containsExactly("line-1-origin-transfer", "line-1-transfer-destination");
        assertThat(seeded.estimatedTravelSeconds()).isEqualTo(230);
        assertThat(seeded.weightSource()).isEqualTo("seeded-fallback");
        assertThat(seeded.timing().basis()).isEqualTo("static");
        assertThat(seeded.timing().waitsIncluded()).isFalse();
        // No schedule gives waits; the transfer still walks (transfer-rules.csv TTC default).
        assertThat(withTopology.transfers()).singleElement().satisfies(transfer -> {
            assertThat(transfer.walkSeconds()).isEqualTo(120);
            assertThat(transfer.walkSource()).isEqualTo("reviewed-estimate");
        });
        assertThat(withTopology.estimatedTravelSeconds())
            .isEqualTo(230 + 120 + CommutePathService.FALLBACK_SEGMENT_SECONDS);
        assertThat(withTopology.weightSource()).isEqualTo("seeded-fallback");
    }

    @Test
    void fallsBackToAllDayTimesWhenNoTrainRunsInTheTripWindow() {
        segments(segment("line-1-a-b", "line-1", "a", "b", 101));
        timetable(List.of(), trips("line-1", WEEKDAYS, 6 * 3600, 10 * 3600, 300, "a", 150, "b"));

        CommuteResponses.PathResponse path = service.path(new CommuteRouteRequest(
            "a", "b", null, new CommuteTripWindow(WEEKDAYS, 2 * 60, 3 * 60)));

        assertThat(path.timing().rideSeconds()).isEqualTo(150);
        assertThat(path.timing().basis()).isEqualTo("all-day");
    }

    @Test
    void returnsUnavailablePathWhenStationsAreDisconnected() {
        segments(
            segment("line-1-finch-north-york-centre", "line-1", "finch", "north-york-centre", 101),
            segment("line-2-kipling-islington", "line-2", "kipling", "islington", 301)
        );

        CommuteResponses.PathResponse path = service.path("finch", "islington");

        assertThat(path.status()).isEqualTo("unavailable");
        assertThat(path.stationIds()).containsExactly("finch", "islington");
        assertThat(path.segmentIds()).isEmpty();
        assertThat(path.lineIds()).isEmpty();
        assertThat(path.transferStationIds()).isEmpty();
        assertThat(path.estimatedTravelSeconds()).isZero();
        assertThat(path.weightSource()).isEqualTo("unavailable");
        assertThat(path.summary()).isEqualTo("Route path unavailable");
    }

    @Test
    void reusesTheScheduleSnapshotAndCachedPathsForTheSameScheduleSignature() {
        segments(
            segment("line-1-a-b", "line-1", "a", "b", 101),
            segment("line-1-b-c", "line-1", "b", "c", 102)
        );
        timetable(List.of(), both("line-1", EVERY_DAY, 300, "a", 90, "b", 110, "c"));

        CommuteResponses.PathResponse outbound = service.path(new CommuteRouteRequest("a", "c", null, WEEKDAY_MORNING));
        CommuteResponses.PathResponse inbound = service.path(new CommuteRouteRequest("c", "a", null, WEEKDAY_MORNING));
        CommuteResponses.PathResponse again = service.path(new CommuteRouteRequest("a", "c", null, WEEKDAY_MORNING));

        assertThat(outbound.timing().rideSeconds()).isEqualTo(200);
        assertThat(inbound.timing().rideSeconds()).isEqualTo(200);
        assertThat(again).isSameAs(outbound);
        verify(travelTimeRepository, times(3)).activeScheduleSignature();
        verify(lineSegmentRepository, times(1)).findAllByOrderBySortOrderAsc();
        verify(travelTimeRepository, times(1)).loadActiveTimetable();
    }

    @Test
    void recordsLinkRelativeDirectionForEachPathSegmentHop() {
        segments(segment("line-1-lawrence-west-glencairn", "line-1", "lawrence-west", "glencairn", 109));

        CommuteResponses.PathResponse southbound = service.path("lawrence-west", "glencairn");
        CommuteResponses.PathResponse northbound = service.path("glencairn", "lawrence-west");

        assertThat(southbound.segmentHops()).singleElement().satisfies(hop -> {
            assertThat(hop.segmentId()).isEqualTo("line-1-lawrence-west-glencairn");
            assertThat(hop.fromStationId()).isEqualTo("lawrence-west");
            assertThat(hop.toStationId()).isEqualTo("glencairn");
            assertThat(hop.travelDirection()).isEqualTo("forward");
        });
        assertThat(northbound.segmentHops()).singleElement().satisfies(hop -> {
            assertThat(hop.fromStationId()).isEqualTo("glencairn");
            assertThat(hop.travelDirection()).isEqualTo("reverse");
        });
    }

    private void segments(LineSegmentEntity... segments) {
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(segments));
    }

    @SafeVarargs
    private void timetable(List<TtcTimetable.PathwayLink> pathways, List<TtcTimetable.Trip>... tripSets) {
        List<TtcTimetable.Trip> all = new ArrayList<>();
        for (List<TtcTimetable.Trip> set : tripSets) all.addAll(set);
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("import-1");
        when(travelTimeRepository.loadActiveTimetable()).thenReturn(TtcTimetable.of(all, pathways));
    }

    /** Trips both ways along the stations, all day: {@code "a", 100, "b", ...} (run seconds between). */
    static List<TtcTimetable.Trip> both(String lineId, int days, int headway, Object... stationsAndRuns) {
        List<TtcTimetable.Trip> trips = new ArrayList<>(trips(lineId, days, 5 * 3600, 25 * 3600, headway, stationsAndRuns));
        Object[] reversed = new Object[stationsAndRuns.length];
        for (int index = 0; index < stationsAndRuns.length; index++) {
            reversed[index] = stationsAndRuns[stationsAndRuns.length - 1 - index];
        }
        trips.addAll(trips(lineId, days, 5 * 3600, 25 * 3600, headway, reversed));
        return trips;
    }

    /** Trips from {@code first} to {@code last} departure every {@code headway} seconds; stop ids are "line:station". */
    static List<TtcTimetable.Trip> trips(String lineId, int days, int first, int last, int headway, Object... stationsAndRuns) {
        List<TtcTimetable.Trip> trips = new ArrayList<>();
        for (int departure = first; departure <= last; departure += headway) {
            List<TtcTimetable.StopTime> stops = new ArrayList<>();
            int time = departure;
            for (int index = 0; index < stationsAndRuns.length; index += 2) {
                String station = (String) stationsAndRuns[index];
                stops.add(new TtcTimetable.StopTime(station, lineId + ":" + station, time, time));
                if (index + 1 < stationsAndRuns.length) time += (Integer) stationsAndRuns[index + 1];
            }
            trips.add(new TtcTimetable.Trip(lineId + "-" + stationsAndRuns[0] + "-" + departure, lineId, days, stops));
        }
        return trips;
    }

    private static CommuteTransferRules.Rule rule(
        String station, String fromLine, String toLine, int walk, int penalty, boolean replacesFeed
    ) {
        return new CommuteTransferRules.Rule("ttc", station, fromLine, "*", toLine, "*", walk, penalty,
            replacesFeed, "reviewed-estimate", "test");
    }

    private CommuteTravelTimeRepository.SegmentTravelTime seededFallback(String segmentId, int seconds) {
        return new CommuteTravelTimeRepository.SegmentTravelTime(
            segmentId,
            seconds,
            0,
            CommuteTravelTimeRepository.SEEDED_FALLBACK_SOURCE
        );
    }

    private LineSegmentEntity segment(String id, String lineId, String stationAId, String stationBId, int sortOrder) {
        return new LineSegmentEntity(
            id,
            lineId,
            stationAId,
            stationBId,
            null,
            null,
            sortOrder,
            "southbound",
            null,
            false,
            null,
            null
        );
    }
}
