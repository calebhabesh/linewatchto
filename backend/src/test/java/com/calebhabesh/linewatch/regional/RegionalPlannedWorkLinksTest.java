package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Rebuilt from the Oct. 31-Nov. 1 UP Express weekend and its day-of reposts. */
class RegionalPlannedWorkLinksTest {
    private static final OffsetDateTime SATURDAY = OffsetDateTime.parse("2026-10-31T00:00:00-04:00");
    private static final OffsetDateTime MONDAY = OffsetDateTime.parse("2026-11-02T00:00:00-05:00");
    private static final List<String> UP_LINE = RegionalNetworkCatalog.segmentIds("regional-up", List.of());

    @Test
    void aDayOfRepostLinksToTheNoticeThatAnnouncedTheWork() {
        RegionalNormalizedAlert announced = announced("announced", UP_LINE, List.of());
        RegionalNormalizedAlert today = today("today", UP_LINE, List.of());

        assertThat(RegionalPlannedWorkLinks.dayOfCopies(List.of(announced, today)))
            .isEqualTo(Map.of("today", "announced"));
        assertThat(RegionalPlannedWorkLinks.review(List.of(announced, today))).singleElement().satisfies(note -> {
            assertThat(note.alertId()).isEqualTo("today");
            assertThat(note.outcome()).isEqualTo(RegionalPlannedWorkLinks.ReviewNote.DAY_OF_COPY);
            assertThat(note.linkedTo()).isEqualTo("announced");
        });
    }

    @Test
    void aRepostLinksWhileTheAnnouncedWindowIsStillAhead() {
        // "Starting Tonight, Service Will Be Adjusted On Lakeshore West" posted Friday evening.
        RegionalNormalizedAlert announced = new RegionalNormalizedAlert("announced", MetrolinxSourceSystem.GO_SERVICE_ALERTS,
            "A1", "regional-up", "planned-closure", "Oct. 31-Nov. 1: UP Express service adjustments",
            "GO buses replace UP Express trains.", "Construction", SATURDAY, MONDAY, SATURDAY, List.of(), UP_LINE,
            "text-date-range", "", "go-bus", null, SATURDAY.minusDays(11));
        OffsetDateTime friday = SATURDAY.minusHours(2);
        RegionalNormalizedAlert tonight = new RegionalNormalizedAlert("tonight", MetrolinxSourceSystem.UP_GTFS_ALERTS,
            "T1", "regional-up", "suspension", "Starting tonight, service will be adjusted due to planned construction.",
            "There is no UP Express train service.", "Construction", friday, SATURDAY.plusHours(22), friday, List.of(),
            UP_LINE, "source-active-period", "", "go-bus", null, friday.plusMinutes(3), true);

        assertThat(RegionalPlannedWorkLinks.dayOfCopies(List.of(announced, tonight)))
            .isEqualTo(Map.of("tonight", "announced"));
    }

    @Test
    void aStationListRepostLinksWhenItsStopsAreInsideTheAnnouncedSections() {
        List<String> section = List.of("union", "bloor");
        RegionalNormalizedAlert announced = announced("announced", RegionalSpans.segmentIds("regional-up", section), section);
        RegionalNormalizedAlert stations = today("stations", List.of(), List.of("bloor"));

        assertThat(RegionalPlannedWorkLinks.dayOfCopies(List.of(announced, stations)))
            .isEqualTo(Map.of("stations", "announced"));
    }

    @Test
    void aRepostIsNotLinkedWhenItReachesBeyondTheAnnouncedPlaceOrMatchesTwoNotices() {
        List<String> section = List.of("union", "bloor");
        RegionalNormalizedAlert partial = announced("partial", RegionalSpans.segmentIds("regional-up", section), section);
        assertThat(RegionalPlannedWorkLinks.dayOfCopies(List.of(partial, today("today", UP_LINE, List.of())))).isEmpty();

        RegionalNormalizedAlert first = announced("first", UP_LINE, List.of());
        RegionalNormalizedAlert second = announced("second", UP_LINE, List.of());
        assertThat(RegionalPlannedWorkLinks.dayOfCopies(List.of(first, second, today("today", UP_LINE, List.of()))))
            .isEmpty();
    }

    @Test
    void onlyAClosureThatWasNotAnnouncedAheadIsACopy() {
        RegionalNormalizedAlert announced = announced("announced", UP_LINE, List.of());
        // Both announced ahead: two advance notices are a consolidation question, not a day-of copy.
        assertThat(RegionalPlannedWorkLinks.dayOfCopies(List.of(announced, announced("other", UP_LINE, List.of()))))
            .isEmpty();
        // An incident during planned work is not its copy, and is listed for review.
        RegionalNormalizedAlert incident = new RegionalNormalizedAlert("incident", MetrolinxSourceSystem.GO_SERVICE_ALERTS,
            "I1", "regional-up", "suspension", "UP Express - Power outage", "There is no UP Express train service.",
            "Unknown cause", SATURDAY.plusHours(9), null, SATURDAY.plusHours(9), List.of(), UP_LINE,
            "source-active-period", "", null, null, SATURDAY.plusHours(9));
        assertThat(RegionalPlannedWorkLinks.dayOfCopies(List.of(announced, incident))).isEmpty();
        assertThat(RegionalPlannedWorkLinks.review(List.of(announced, incident))).singleElement().satisfies(note -> {
            assertThat(note.alertId()).isEqualTo("incident");
            assertThat(note.outcome()).isEqualTo(RegionalPlannedWorkLinks.ReviewNote.INCIDENT_CLOSURE);
        });
    }

    /** Its track runs to Mount Dennis, the first station served, past the end of the announced section. */
    @Test
    void aCopyListingTheClosedStationsAtALinesEndLinksByThoseStations() {
        List<String> section = List.of("weston", "pearson-airport");
        RegionalNormalizedAlert announced = announced("announced", RegionalSpans.segmentIds("regional-up", section), section);
        List<String> track = RegionalSpans.segmentIds("regional-up", List.of("mount-dennis", "pearson-airport"));
        assertThat(RegionalPlannedWorkLinks.dayOfCopies(List.of(announced, today("today", track, section))))
            .containsEntry("today", "announced");
        assertThat(RegionalPlannedWorkLinks.dayOfCopies(List.of(announced,
            today("today", track, List.of("mount-dennis", "pearson-airport"))))).isEmpty();
    }

    /** Planned work in effect, as the projection shows it: a suspension that is planned work. */
    private static RegionalNormalizedAlert announced(String id, List<String> segments, List<String> stations) {
        return new RegionalNormalizedAlert(id, MetrolinxSourceSystem.GO_SERVICE_ALERTS, id, "regional-up", "suspension",
            "Oct. 31-Nov. 1: UP Express service adjustments", "GO buses replace UP Express trains.", "Construction",
            SATURDAY, MONDAY, SATURDAY, stations, segments, "text-date-range", "", "go-bus", null,
            OffsetDateTime.parse("2026-10-20T13:00:00-04:00"), true);
    }

    private static RegionalNormalizedAlert today(String id, List<String> segments, List<String> stations) {
        OffsetDateTime posted = SATURDAY.plusHours(4).plusMinutes(21);
        return new RegionalNormalizedAlert(id, MetrolinxSourceSystem.UP_GTFS_ALERTS, id, "regional-up", "suspension",
            "Today, service is adjusted due to planned construction.",
            "There is no UP Express train service.GO buses run direct between Union and Pearson.", "Construction",
            posted, MONDAY.plusHours(20), posted, stations, segments, "source-active-period", "", "go-bus", null,
            posted.plusMinutes(3), true);
    }
}
