package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;

/** What riders are shown of a stored GO/UP closure before, during and after its window. */
class RegionalAlertProjectionTest {
    private static final OffsetDateTime START = OffsetDateTime.parse("2026-12-15T15:00:00-05:00");
    private static final OffsetDateTime END = START.plusHours(6);
    private static final List<String> UP_LINE = RegionalNetworkCatalog.segmentIds("regional-up", List.of());

    @Test
    void plannedWorkIsUpcomingThenASuspensionThatStaysPlannedWork() {
        RegionalNormalizedAlert planned = closure("planned-closure", START);

        assertThat(RegionalAlertProjection.at(planned, START.minusHours(1).toInstant())).isSameAs(planned);
        RegionalNormalizedAlert inEffect = RegionalAlertProjection.at(planned, START.plusMinutes(1).toInstant());
        assertThat(inEffect.impactKind()).isEqualTo("suspension");
        assertThat(inEffect.plannedWork()).isTrue();
        assertThat(inEffect.affectedSegmentIds()).isEqualTo(UP_LINE);
        assertThat(RegionalAlertProjection.at(planned, END.toInstant())).isNull();
    }

    /** Decision 6: an incident announced before it starts is never an upcoming Planned Closure. */
    @Test
    void anIncidentClosureIsAnAdvisoryUntilItStarts() {
        RegionalNormalizedAlert incident = closure("suspension", START);
        assertThat(incident.plannedWork()).isFalse();

        RegionalNormalizedAlert before = RegionalAlertProjection.at(incident, START.minusMinutes(30).toInstant());
        assertThat(before.impactKind()).isEqualTo("advisory");
        assertThat(before.activePeriodStart()).isEqualTo(START);
        assertThat(before.affectedSegmentIds()).isEmpty();
        assertThat(before.plannedWork()).isFalse();
        assertThat(RegionalAlertProjection.at(incident, START.plusMinutes(1).toInstant())).isSameAs(incident);
    }

    @Test
    void aDelayIsHiddenUntilItStartsAndAnythingWithoutAStartIsAnAdvisory() {
        assertThat(RegionalAlertProjection.at(closure("delay", START), START.minusMinutes(1).toInstant())).isNull();
        Instant now = START.toInstant();
        assertThat(RegionalAlertProjection.at(closure("suspension", null), now).impactKind()).isEqualTo("advisory");
        assertThat(RegionalAlertProjection.at(closure("planned-closure", null), now).impactKind()).isEqualTo("advisory");
    }

    private static RegionalNormalizedAlert closure(String kind, OffsetDateTime start) {
        return new RegionalNormalizedAlert("regional-up-536659-up", MetrolinxSourceSystem.UP_GTFS_ALERTS, "536659",
            "regional-up", kind, "UP Express service modified",
            "UP Express service is not running to or from Union Station due to unplanned track work.",
            "Metrolinx service update", start, END, START, List.of(), UP_LINE, "source-active-period", "", null, null,
            START.minusMinutes(5));
    }
}
