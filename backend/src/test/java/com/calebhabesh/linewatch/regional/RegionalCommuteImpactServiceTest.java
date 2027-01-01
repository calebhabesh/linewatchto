package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.alert.AlertDashboardService;
import com.calebhabesh.linewatch.commute.CommuteImpactService;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.Test;

class RegionalCommuteImpactServiceTest {
    private final RegionalAlertStore alertStore = mock(RegionalAlertStore.class);
    private final RegionalIngestionFreshness freshness = mock(RegionalIngestionFreshness.class);
    private final Clock clock = Clock.fixed(Instant.parse("2026-07-28T14:00:00Z"), ZoneOffset.UTC);
    private final RegionalCommuteImpactService service = new RegionalCommuteImpactService(
        alertStore,
        freshness,
        new CommuteImpactService(mock(AlertDashboardService.class)),
        clock
    );
    private final RegionalCommutePathService pathService = new RegionalCommutePathService();

    @Test
    void matchesFreshSegmentAndRouteWideAlertsOnRegionalPath() {
        var path = pathService.path("bloor", "stratford");
        String segment = "segment-ki-guelph-central-kitchener";
        when(freshness.isFresh()).thenReturn(true);
        when(alertStore.findActiveAlerts()).thenReturn(List.of(
            alert("segment-delay", "delay", List.of("guelph-central", "kitchener"), List.of(segment)),
            alert("corridor-delay", "delay", List.of(), List.of()),
            new RegionalNormalizedAlert(
                "other-line", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "other-line", "regional-le", "delay",
                "Other corridor", "Not relevant", null, OffsetDateTime.parse("2026-07-28T13:00:00Z"), null,
                OffsetDateTime.parse("2026-07-28T13:30:00Z"), List.of(), List.of(), ""
            )
        ));

        var impact = service.impactFor(path);

        assertThat(impact.status()).isEqualTo("affected");
        assertThat(impact.matchedImpacts()).extracting(match -> match.id())
            .containsExactly("corridor-delay", "segment-delay");
        assertThat(impact.matchedImpacts().get(1).matchedSegmentIds()).containsExactly(segment);
        assertThat(impact.matchedImpacts().getFirst().location()).isEqualTo("Kitchener Line");
        assertThat(impact.travelTimeEstimate().status()).isEqualTo("estimated");
    }

    @Test
    void namesListedStationClosuresAsAStationList() {
        when(freshness.isFresh()).thenReturn(true);
        when(alertStore.findActiveAlerts()).thenReturn(List.of(
            alert("station-closures", "planned-closure", List.of("kitchener", "guelph-central"), List.of())
        ));

        assertThat(service.impactFor(pathService.path("bloor", "stratford")).matchedImpacts())
            .singleElement()
            .satisfies(match -> assertThat(match.location()).isEqualTo("Guelph Central & Kitchener"));
    }

    /** The track runs to Acton, the first station served: riders to Acton keep their trains. */
    @Test
    void closedStationsUpToALinesEndAffectOnlyTripsIntoThatStretch() {
        when(freshness.isFresh()).thenReturn(true);
        List<String> closed = List.of("guelph-central", "kitchener", "stratford");
        RegionalNetworkCatalog.Route kitchener = RegionalNetworkCatalog.route("regional-ki").orElseThrow();
        when(alertStore.findActiveAlerts()).thenReturn(List.of(alert("line-end", "suspension", closed,
            RegionalSpans.segmentIds("regional-ki", RegionalSpans.endSections(kitchener, closed)))));

        assertThat(service.impactFor(pathService.path("bloor", "acton")).matchedImpacts()).isEmpty();
        assertThat(service.impactFor(pathService.path("bloor", "stratford")).matchedImpacts())
            .singleElement()
            .satisfies(match -> assertThat(match.location()).isEqualTo("Guelph Central to Stratford"));
    }

    @Test
    void suppressesRegionalImpactsWhenLatestSuccessfulPollIsNotFresh() {
        when(freshness.isFresh()).thenReturn(false);

        var impact = service.impactFor(pathService.path("bloor", "stratford"));

        assertThat(impact.status()).isEqualTo("unavailable");
        assertThat(impact.matchedImpacts()).isEmpty();
        assertThat(impact.detail()).contains("missing or stale");
        assertThat(impact.travelTimeEstimate().confidence()).isEqualTo("low");
    }

    @Test
    void reportsTimetableTimedRegionalPathsAsTypicalCommutes() {
        when(freshness.isFresh()).thenReturn(true);
        when(alertStore.findActiveAlerts()).thenReturn(List.of());
        RegionalGtfsScheduleRepository repository = mock(RegionalGtfsScheduleRepository.class);
        when(repository.activeImportSignature()).thenReturn("go:1:100");
        when(repository.loadActiveSchedule()).thenReturn(new RegionalSchedule(
            "go:1:100", RegionalTimetable.of(List.of(), List.of(), List.of()), List.of(
            new RegionalGtfsScheduleRepository.StationPairTime("regional-lw", "union", "exhibition", 480, 10),
            new RegionalGtfsScheduleRepository.StationPairTime("regional-lw", "exhibition", "mimico", 420, 10)
        ), List.of()));
        RegionalCommutePathService scheduledPaths = new RegionalCommutePathService(
            new RegionalActiveSchedule(repository, java.time.Clock.systemUTC(), Runnable::run));

        var scheduled = service.impactFor(scheduledPaths.path("union", "mimico")).travelTimeEstimate();
        var partlyScheduled = service.impactFor(scheduledPaths.path("union", "long-branch")).travelTimeEstimate();

        assertThat(scheduled.status()).isEqualTo("standard");
        assertThat(scheduled.confidence()).isEqualTo("high");
        assertThat(scheduled.summary()).isEqualTo("Typical commute: about 15 min. No extra time estimated.");
        assertThat(partlyScheduled.confidence()).isEqualTo("low");
        assertThat(partlyScheduled.summary()).startsWith("Planning estimate:");
    }

    @Test
    void carriesDateOnlyServiceWindowIntoTheNotificationSeam() {
        var path = pathService.path("allandale-waterfront", "union");
        when(freshness.isFresh()).thenReturn(true);
        when(alertStore.findActiveAlerts()).thenReturn(List.of(new RegionalNormalizedAlert(
            "regional-go-123-br", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M00123", "regional-br",
            "planned-closure", "Aug. 15–16 closure", "No GO train service on the Barrie line.",
            "construction", OffsetDateTime.parse("2026-08-15T00:00:00-04:00"),
            OffsetDateTime.parse("2026-08-17T00:00:00-04:00"),
            OffsetDateTime.parse("2026-08-07T12:00:00-04:00"), List.of(), List.of(),
            "text-date-range", "{}"
        )));

        var match = service.impactFor(path).matchedImpacts().getFirst();

        assertThat(match.closureDates()).isEqualTo("Aug 15–16");
        assertThat(match.notificationServiceEndAt())
            .isEqualTo(OffsetDateTime.parse("2026-08-17T00:00:00-04:00"));
    }

    @Test
    void workInEffectCarriesTheDaysItsNoticeOrTheOneThatAnnouncedItStatesAndIncidentsNone() {
        // Tue Jul 28, 10:00 AM: planned closures in effect are shown as suspensions that are planned work.
        when(freshness.isFresh()).thenReturn(true);
        String segment = "segment-ki-guelph-central-kitchener";
        RegionalNormalizedAlert announced = inEffect("announced", true, "Jul. 27-28: Service adjustments", "construction",
            "2026-07-27T00:00:00-04:00", "2026-07-29T00:00:00-04:00", "2026-07-20T12:00:00-04:00", "text-date-range", segment);
        RegionalNormalizedAlert dayOfCopy = inEffect("copy", true, "Today, service is adjusted due to planned construction.", "construction",
            "2026-07-28T06:00:00-04:00", "2026-07-29T02:00:00-04:00", "2026-07-28T06:00:00-04:00", "source-active-period", segment);
        RegionalNormalizedAlert incident = inEffect("incident", false, "Kitchener - Person struck by a train", null,
            "2026-07-28T09:00:00-04:00", "2026-07-29T05:00:00-04:00", "2026-07-28T09:00:00-04:00", "source-active-period", segment);
        when(alertStore.findActiveAlerts()).thenReturn(List.of(announced, dayOfCopy, incident));

        var matches = service.impactFor(pathService.path("bloor", "stratford")).matchedImpacts();

        assertThat(matches).filteredOn(match -> !"incident".equals(match.id())).hasSize(2).allSatisfy(match -> {
            assertThat(match.status()).isEqualTo("current");
            assertThat(match.serviceWindows().windows()).singleElement().satisfies(window -> {
                assertThat(window.datesOnly()).isTrue();
                assertThat(window.endsAt()).isEqualTo(OffsetDateTime.parse("2026-07-29T00:00:00-04:00"));
            });
        });
        // A posted period rolls on: it never says when an incident ends.
        assertThat(matches).filteredOn(match -> "incident".equals(match.id())).singleElement().satisfies(match -> {
            assertThat(match.serviceWindows()).isNull();
            assertThat(match.liveTiming()).isNull();
        });
    }

    @Test
    void aNoticeAboutOneTimedTrainIsOverWhenThatTrainIsIn() {
        when(freshness.isFresh()).thenReturn(true);
        String segment = "segment-ki-guelph-central-kitchener";
        when(alertStore.findActiveAlerts()).thenReturn(List.of(
            delay("one-train", "Train delay - Union Station 8:34 AM - Kitchener GO 10:31 AM", segment),
            delay("line", "Kitchener line - Signal issue", segment)));

        var matches = service.impactFor(pathService.path("bloor", "stratford")).matchedImpacts();

        assertThat(matches).filteredOn(match -> "one-train".equals(match.id())).singleElement().satisfies(match ->
            assertThat(match.liveTiming().endsBy()).isEqualTo(OffsetDateTime.parse("2026-07-28T12:01:00-04:00")));
        assertThat(matches).filteredOn(match -> "line".equals(match.id())).singleElement().satisfies(match ->
            assertThat(match.liveTiming()).isNull());
    }

    @Test
    void unplacedAndResidualDelaysMatchCommuteWithMissingLocationAndFlagForNoPush() {
        var path = pathService.path("bloor", "stratford");
        when(freshness.isFresh()).thenReturn(true);
        OffsetDateTime start = OffsetDateTime.parse("2026-07-28T13:00:00Z");
        when(alertStore.findActiveAlerts()).thenReturn(List.of(
            new RegionalNormalizedAlert(
                "unplaced-delay", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M1", "regional-ki", "delay",
                "Kitchener - Signal issue", "Expect delays up to 15 minutes west of Guelph GO.", "Signal issue",
                start, null, start, List.of(), List.of(), "source-active-period", "", null, 15, start,
                false, false, true
            ),
            new RegionalNormalizedAlert(
                "residual-delay", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M2", "regional-ki", "delay",
                "Final - Kitchener - Signal issue", "Service has resumed with residual delays.", "Signal issue",
                start, null, start, List.of(), List.of(), "source-active-period", "", null, null, start,
                false, true, true
            )
        ));

        var matches = service.impactFor(path).matchedImpacts();

        assertThat(matches).hasSize(2);
        assertThat(matches).filteredOn(match -> "unplaced-delay".equals(match.id())).singleElement().satisfies(match -> {
            assertThat(match.location()).isEqualTo("Exact location not given");
            assertThat(match.displayLocation()).isEqualTo("Exact location not given");
            assertThat(match.locationUnknown()).isTrue();
            assertThat(match.serviceEffect()).isNull();
        });
        assertThat(matches).filteredOn(match -> "residual-delay".equals(match.id())).singleElement().satisfies(match -> {
            assertThat(match.location()).isEqualTo("Exact location not given");
            assertThat(match.displayLocation()).isEqualTo("Exact location not given");
            assertThat(match.locationUnknown()).isTrue();
            assertThat(match.serviceEffect()).isEqualTo("residual-delays");
        });
    }

    private static RegionalNormalizedAlert delay(String id, String title, String segment) {
        return new RegionalNormalizedAlert(
            id, MetrolinxSourceSystem.GO_SERVICE_ALERTS, id, "regional-ki", "delay", title, "Delayed.", null,
            OffsetDateTime.parse("2026-07-28T09:00:00-04:00"), OffsetDateTime.parse("2026-07-28T12:01:00-04:00"),
            OffsetDateTime.parse("2026-07-28T09:00:00-04:00"), List.of("guelph-central", "kitchener"), List.of(segment), "");
    }

    private static RegionalNormalizedAlert inEffect(
        String id, boolean plannedWork, String title, String cause, String start, String end, String publishedAt,
        String basis, String segment
    ) {
        return new RegionalNormalizedAlert(
            id, MetrolinxSourceSystem.GO_SERVICE_ALERTS, id, "regional-ki", "suspension", title, "No trains.", cause,
            OffsetDateTime.parse(start), OffsetDateTime.parse(end), OffsetDateTime.parse(publishedAt),
            List.of("guelph-central", "kitchener"), List.of(segment), basis, "{}", null, null, OffsetDateTime.parse(publishedAt),
            plannedWork);
    }

    private RegionalNormalizedAlert alert(String id, String kind, List<String> stationIds, List<String> segments) {
        return new RegionalNormalizedAlert(
            id, MetrolinxSourceSystem.GO_SERVICE_ALERTS, id, "regional-ki", kind,
            "Kitchener corridor delay", "A regional delay", null,
            OffsetDateTime.parse("2026-07-28T13:00:00Z"), null,
            OffsetDateTime.parse("2026-07-28T13:30:00Z"), stationIds, segments, ""
        );
    }
}
