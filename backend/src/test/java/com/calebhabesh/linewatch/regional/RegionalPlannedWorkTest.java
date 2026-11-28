package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Closures rebuilt from published GO/UP notice text (titles, causes and posting times). */
class RegionalPlannedWorkTest {
    private static final OffsetDateTime SATURDAY = OffsetDateTime.parse("2026-11-28T00:00:00-05:00");

    @Test
    void aClosureAnnouncedAheadOfItsWindowIsPlannedWhateverItSays() {
        // "Nov. 28-29: Service adjustments" (Lakeshore East) was posted on Nov. 12.
        assertThat(closure("Nov. 28-29: Service adjustments",
            "There will be no GO train service on Lakeshore East. GO buses will replace trains.",
            "Construction", SATURDAY, OffsetDateTime.parse("2026-11-12T13:01:26-05:00")).plannedWork()).isTrue();
        // Announced ahead counts even without planned wording: riders saw it as a planned advisory.
        assertThat(closure("Service adjustments", "No train service between Union and Old Elm GO.",
            "Unknown cause", SATURDAY, SATURDAY.minusHours(2)).plannedWork()).isTrue();
    }

    @Test
    void dayOfRepostsOfPlannedWorkArePlanned() {
        OffsetDateTime posted = SATURDAY.plusMinutes(3);
        assertThat(closure("Today, service is adjusted due to planned construction.",
            "There is no UP Express train service.GO buses run direct between Union and Pearson.",
            "Unknown cause", SATURDAY, posted).plannedWork()).isTrue();
        assertThat(closure("Oct. 3-4: Service adjustments",
            "There are select GO buses running between Stratford or Kitchener GO and Mount Pleasant GO.",
            "Unknown cause", SATURDAY, posted).plannedWork()).isTrue();
        assertThat(closure("Stouffville line service adjustments",
            "Today, GO buses replace train service, on the Stouffville line.",
            "Construction", SATURDAY, posted).plannedWork()).isTrue();
        assertThat(closure("This weekend, service will be adjusted on Lakeshore West",
            "GO trains will run between Niagara Falls and Aldershot GO.",
            "Unknown cause", SATURDAY, null).plannedWork()).isTrue();
    }

    @Test
    void incidentsThatCloseServiceAreNotPlanned() {
        OffsetDateTime start = OffsetDateTime.parse("2026-09-03T17:51:00-04:00");
        assertThat(closure("Update 1 - Lakeshore West - Person struck by a train",
            "A person has been struck by a train west of Long Branch GO, and the area is now in the hands of "
                + "emergency services. There is no train service between Mimico GO and Port Credit GO.",
            "Unknown cause", start, start.plusMinutes(5)).plannedWork()).isFalse();
        assertThat(closure("Barrie - Signal issue", "There is a signal issue south of Rutherford GO.",
            "Unknown cause", start, start).plannedWork()).isFalse();
        assertThat(closure("Bloor station service suspension", "Trains are bypassing Bloor GO.",
            "Police activity", start, null).plannedWork()).isFalse();
    }

    @Test
    void unplannedRepairsAreNotPlannedEvenWithAConstructionCause() {
        // "planned" inside "Unplanned" is not planned wording.
        OffsetDateTime start = OffsetDateTime.parse("2026-11-13T08:18:00-05:00");
        assertThat(closure("Kitchener - Unplanned track repairs",
            "There is a track issue between Acton GO and Mount Pleasant GO. Repair personnel are working on it.",
            "Construction", start, start.plusMinutes(10)).plannedWork()).isFalse();
    }

    @Test
    void anAdvanceNoticeIsAtLeastAnHourAhead() {
        assertThat(RegionalPlannedWork.announcedAhead(SATURDAY.minusHours(1), SATURDAY)).isTrue();
        assertThat(RegionalPlannedWork.announcedAhead(SATURDAY.minusMinutes(59), SATURDAY)).isFalse();
        assertThat(RegionalPlannedWork.announcedAhead(null, SATURDAY)).isFalse();
        assertThat(RegionalPlannedWork.announcedAhead(SATURDAY, null)).isFalse();
    }

    private static RegionalNormalizedAlert closure(
        String title, String description, String cause, OffsetDateTime start, OffsetDateTime publishedAt
    ) {
        return new RegionalNormalizedAlert(
            "regional-test", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "T1", "regional-le", "suspension",
            title, description, cause, start, start == null ? null : start.plusDays(2), start, List.of(), List.of(),
            "source-active-period", "", null, null, publishedAt
        );
    }
}
