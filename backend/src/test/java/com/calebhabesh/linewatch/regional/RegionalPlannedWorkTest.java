package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.OffsetDateTime;
import org.junit.jupiter.api.Test;

/** Closures rebuilt from published GO/UP notice text (titles, causes and posting times). */
class RegionalPlannedWorkTest {
    private static final OffsetDateTime SATURDAY = OffsetDateTime.parse("2026-11-28T00:00:00-05:00");

    @Test
    void aClosureAnnouncedAheadOfItsWindowIsPlannedWhateverItSays() {
        // "Nov. 28-29: Service adjustments" (Lakeshore East) was posted on Nov. 12.
        assertThat(planned("Nov. 28-29: Service adjustments",
            "There will be no GO train service on Lakeshore East. GO buses will replace trains.",
            "Construction", SATURDAY, OffsetDateTime.parse("2026-11-12T13:01:26-05:00"))).isTrue();
        // Announced ahead counts even without planned wording: riders saw it as a planned advisory.
        assertThat(planned("Service adjustments", "No train service between Union and Old Elm GO.",
            "Unknown cause", SATURDAY, SATURDAY.minusHours(2))).isTrue();
    }

    @Test
    void dayOfRepostsOfPlannedWorkArePlanned() {
        OffsetDateTime posted = SATURDAY.plusMinutes(3);
        assertThat(planned("Today, service is adjusted due to planned construction.",
            "There is no UP Express train service.GO buses run direct between Union and Pearson.",
            "Unknown cause", SATURDAY, posted)).isTrue();
        assertThat(planned("Oct. 3-4: Service adjustments",
            "There are select GO buses running between Stratford or Kitchener GO and Mount Pleasant GO.",
            "Unknown cause", SATURDAY, posted)).isTrue();
        assertThat(planned("Stouffville line service adjustments",
            "Today, GO buses replace train service, on the Stouffville line.",
            "Construction", SATURDAY, posted)).isTrue();
        assertThat(planned("This weekend, service will be adjusted on Lakeshore West",
            "GO trains will run between Niagara Falls and Aldershot GO.",
            "Unknown cause", SATURDAY, null)).isTrue();
    }

    @Test
    void incidentsThatCloseServiceAreNotPlanned() {
        OffsetDateTime start = OffsetDateTime.parse("2026-09-03T17:51:00-04:00");
        assertThat(planned("Update 1 - Lakeshore West - Person struck by a train",
            "A person has been struck by a train west of Long Branch GO, and the area is now in the hands of "
                + "emergency services. There is no train service between Mimico GO and Port Credit GO.",
            "Unknown cause", start, start.plusMinutes(5))).isFalse();
        assertThat(planned("Barrie - Signal issue", "There is a signal issue south of Rutherford GO.",
            "Unknown cause", start, start)).isFalse();
        assertThat(planned("Bloor station service suspension", "Trains are bypassing Bloor GO.",
            "Police activity", start, null)).isFalse();
    }

    @Test
    void unplannedRepairsAreNotPlannedEvenWithAConstructionCause() {
        // "planned" inside "Unplanned" is not planned wording.
        OffsetDateTime start = OffsetDateTime.parse("2026-11-13T08:18:00-05:00");
        assertThat(planned("Kitchener - Unplanned track repairs",
            "There is a track issue between Acton GO and Mount Pleasant GO. Repair personnel are working on it.",
            "Construction", start, start.plusMinutes(10))).isFalse();
    }

    @Test
    void anAdvanceNoticeIsAtLeastAnHourAhead() {
        assertThat(RegionalPlannedWork.announcedAhead(SATURDAY.minusHours(1), SATURDAY)).isTrue();
        assertThat(RegionalPlannedWork.announcedAhead(SATURDAY.minusMinutes(59), SATURDAY)).isFalse();
        assertThat(RegionalPlannedWork.announcedAhead(null, SATURDAY)).isFalse();
        assertThat(RegionalPlannedWork.announcedAhead(SATURDAY, null)).isFalse();
    }

    private static boolean planned(
        String title, String description, String cause, OffsetDateTime start, OffsetDateTime publishedAt
    ) {
        return RegionalPlannedWork.planned(publishedAt, start, title, description, cause);
    }
}
