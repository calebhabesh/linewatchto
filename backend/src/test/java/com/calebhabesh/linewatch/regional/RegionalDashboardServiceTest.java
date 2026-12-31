package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.dashboard.DashboardResponses;
import com.calebhabesh.linewatch.ingestion.IngestionRunSnapshot;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class RegionalDashboardServiceTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-07-28T18:15:00Z"), ZoneOffset.UTC);
    private final RegionalAlertStore alertStore = mock(RegionalAlertStore.class);
    private final RegionalIngestionRunStore runStore = mock(RegionalIngestionRunStore.class);
    private final RegionalIngestionFreshness freshness = mock(RegionalIngestionFreshness.class);
    private final MetrolinxProperties properties = new MetrolinxProperties();
    private RegionalDashboardService service;

    @BeforeEach
    void setUp() {
        properties.setEnabled(true);
        properties.setApiKey("configured-test-key");
        service = new RegionalDashboardService(alertStore, runStore, freshness, properties, CLOCK);
        when(runStore.findLatest()).thenReturn(Optional.of(successfulRun()));
        when(runStore.findLatestSuccessful()).thenReturn(Optional.of(successfulRun()));
    }

    @Test
    void stationClosuresRingEachListedStationWithoutClosingTheTrackBetween() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        when(alertStore.findActiveAlerts()).thenReturn(List.of(new RegionalNormalizedAlert(
            "regional-go-stations-lw", MetrolinxSourceSystem.GO_INFORMATION_ALERTS, "M1", "regional-lw",
            "suspension", "Station closures", "There is no GO train service at this station.", "Construction",
            OffsetDateTime.parse("2026-07-28T17:00:00Z"), null, OffsetDateTime.parse("2026-07-28T18:12:00Z"),
            List.of("clarkson", "oakville", "burlington"), List.of(), ""
        )));

        var dashboard = service.dashboard();

        assertThat(dashboard.activeAlerts()).singleElement().satisfies(alert -> {
            assertThat(alert.displayLocation()).isEqualTo("Clarkson, Oakville & Burlington");
            assertThat(alert.affectedSegmentIds()).isEmpty();
        });
        assertThat(dashboard.map().stationNodeImpacts())
            .extracting(com.calebhabesh.linewatch.map.MapResponses.StationNodeImpactDto::stationId)
            .containsExactly("clarkson", "oakville", "burlington");
        assertThat(dashboard.map().segments()).allSatisfy(segment -> assertThat(segment.impacts()).isEmpty());
    }

    @Test
    void theTimetablesPlanGoesWithEachLineWithoutChangingItsStatus() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        when(alertStore.findActiveAlerts()).thenReturn(List.of());
        RegionalServiceDays serviceDays = mock(RegionalServiceDays.class);
        java.time.LocalDate today = java.time.LocalDate.of(2026, 7, 28);
        var off = new com.calebhabesh.linewatch.status.StatusResponses.LineScheduleDto(
            today, false, today.plusDays(1), false, false, List.of(), List.of());
        when(serviceDays.today()).thenReturn(java.util.Map.of("regional-mi", off));
        RegionalDashboardService scheduled =
            new RegionalDashboardService(alertStore, runStore, freshness, properties, serviceDays, CLOCK);

        assertThat(scheduled.dashboard().status().lines()).allSatisfy(line -> {
            assertThat(line.status()).isEqualTo("normal");
            assertThat(line.schedule()).isEqualTo(line.id().equals("regional-mi") ? off : null);
        });

        // A stale source claims nothing, the timetable included.
        when(freshness.remainingFreshness(any())).thenReturn(Optional.empty());
        assertThat(scheduled.dashboard().status().lines()).allSatisfy(line -> assertThat(line.schedule()).isNull());
    }

    @Test
    void generalLocationsUseFullLineNamesWithoutInventingStationBounds() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        when(alertStore.findActiveAlerts()).thenReturn(RegionalNetworkCatalog.routes().stream()
            .map(route -> new RegionalNormalizedAlert(
                "general-" + route.number(), MetrolinxSourceSystem.GO_SERVICE_ALERTS, route.number(),
                route.id(), "suspension", "Service suspended", "Source rail alert", "Construction",
                OffsetDateTime.parse("2026-07-28T17:00:00Z"), null,
                OffsetDateTime.parse("2026-07-28T18:12:00Z"), List.of(), List.of(), ""
            )).toList());

        var dashboard = service.dashboard();
        assertThat(dashboard.activeAlerts()).hasSize(8).allSatisfy(alert -> {
            var route = RegionalNetworkCatalog.route(alert.lineId()).orElseThrow();
            String expected = "UP".equals(route.number()) ? "UP Express" : route.name() + " Line";
            assertThat(alert.location()).isEqualTo(expected);
            assertThat(alert.affectedSegmentIds()).isEmpty();
        });
        assertThat(dashboard.status().lines()).allSatisfy(line -> {
            String expected = "UP".equals(line.number()) ? "UP Express" : line.name() + " Line";
            assertThat(line.route()).isEqualTo(expected);
        });
    }

    @Test
    void exposesPublishedRiderDetailsWithoutInventingRecoveryTimes() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        OffsetDateTime end = OffsetDateTime.parse("2026-07-28T20:00:00Z");
        when(alertStore.findActiveAlerts()).thenReturn(List.of(new RegionalNormalizedAlert(
            "rider-details", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M1", "regional-ki", "delay",
            "Delay", "Reported delays", "Signal Problems", OffsetDateTime.parse("2026-07-28T17:00:00Z"), end,
            OffsetDateTime.parse("2026-07-28T18:12:00Z"), List.of("bloor"), List.of(),
            "source-active-period", "private source payload", "go-bus", 20, OffsetDateTime.parse("2026-07-27T15:00:00Z")
        )));
        var dashboard = service.dashboard();
        assertThat(dashboard.incidentDetails().get("rider-details"))
            .isEqualTo(new DashboardResponses.IncidentDetails("go-bus", 20, OffsetDateTime.parse("2026-07-27T15:00:00Z"),
                false, List.of(), DashboardResponses.IncidentDetails.SOURCE_PERIOD));
        assertThat(dashboard.delays().getFirst().cause()).isEqualTo("Signal Problems");
        assertThat(dashboard.delays().getFirst().location()).isEqualTo("Bloor");
        assertThat(dashboard.delays().getFirst().updatedAt()).isEqualTo(OffsetDateTime.parse("2026-07-28T18:12:00Z"));
        when(freshness.remainingFreshness(any())).thenReturn(Optional.empty());
        assertThat(service.dashboard().incidentDetails()).isEmpty();
    }

    @Test
    void namesAWholeLineClosuresTerminalsAndTheStopsItsBusesSkip() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        OffsetDateTime start = OffsetDateTime.parse("2026-07-28T17:00:00Z");
        when(alertStore.findActiveAlerts()).thenReturn(List.of(new RegionalNormalizedAlert(
            "up-closure", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M2", "regional-up", "planned-closure",
            "Weekend service adjustments", "GO buses replace UP Express trains.", "Construction", start,
            start.plusDays(2), OffsetDateTime.parse("2026-07-28T18:12:00Z"), List.of(),
            RegionalNetworkCatalog.segmentIds("regional-up", List.of()), "text-date-range", "", "go-bus", null, start
        )));
        when(alertStore.findReplacementSkippedStations()).thenReturn(java.util.Map.of(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS + ":M2", List.of("weston", "bloor", "mount-dennis")));

        var dashboard = service.dashboard();

        assertThat(dashboard.incidentDetails().get("up-closure")).satisfies(details -> {
            assertThat(details.wholeLine()).isTrue();
            assertThat(details.replacementSkippedStations()).containsExactly("Bloor", "Mount Dennis", "Weston");
        });
        assertThat(dashboard.plannedClosures().getFirst().displayLocation()).isEqualTo("Union ⇄ Pearson Airport");
        // The source location used for push identity is unchanged.
        assertThat(dashboard.plannedClosures().getFirst().location()).isEqualTo("UP Express");
    }

    @Test
    void namesEachSectionOfAClosureThatLeavesTheMiddleOfTheLineRunning() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        OffsetDateTime start = OffsetDateTime.parse("2026-07-28T17:00:00Z");
        List<String> sections = List.of("union", "mount-dennis", "mount-pleasant", "stratford");
        when(alertStore.findActiveAlerts()).thenReturn(List.of(new RegionalNormalizedAlert(
            "ki-closure", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M3", "regional-ki", "planned-closure",
            "Weekend service adjustments", "GO trains will run between Mount Pleasant and Mount Dennis GO.",
            "Construction", start, start.plusDays(2), OffsetDateTime.parse("2026-07-28T18:12:00Z"), sections,
            RegionalSpans.segmentIds("regional-ki", sections), "text-date-range", "", null, null, start
        )));

        var closure = service.dashboard().plannedClosures().getFirst();

        assertThat(closure.displayLocation()).isEqualTo("Union ⇄ Mount Dennis and Mount Pleasant ⇄ Stratford");
        assertThat(closure.location()).isEqualTo("Union ↔ Mount Dennis and Mount Pleasant ↔ Stratford");
    }

    @Test
    void givesADatedUpcomingAdvisoryItsNextWindowAndLeavesUndatedOnesUnknown() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        OffsetDateTime start = OffsetDateTime.parse("2026-08-08T04:00:00Z");
        when(alertStore.findActiveAlerts()).thenReturn(List.of(
            new RegionalNormalizedAlert("dated", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M4", "regional-up",
                "planned-closure", "Aug. 8-9: Service adjustments", "GO buses replace trains.", "Construction",
                start, start.plusDays(2), OffsetDateTime.parse("2026-07-28T18:12:00Z"), List.of(),
                RegionalNetworkCatalog.segmentIds("regional-up", List.of()), "text-date-range", "", "go-bus", null, start),
            new RegionalNormalizedAlert("undated", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M5", "regional-up",
                "planned-closure", "Upcoming service adjustments", "GO buses replace trains.", "Construction",
                null, null, OffsetDateTime.parse("2026-07-28T18:12:00Z"), List.of(),
                RegionalNetworkCatalog.segmentIds("regional-up", List.of()), "unknown", "", "go-bus", null, null)));

        var closures = service.dashboard().plannedClosures();

        assertThat(closures).filteredOn(closure -> "dated".equals(closure.id())).singleElement().satisfies(closure -> {
            assertThat(closure.timingStatus()).isEqualTo("upcoming");
            assertThat(closure.nextWindowStart()).isEqualTo(start);
            assertThat(closure.nextWindowEnd()).isEqualTo(start.plusDays(2));
            assertThat(closure.activeNow()).isFalse();
        });
        assertThat(closures).filteredOn(closure -> "undated".equals(closure.id())).singleElement().satisfies(closure -> {
            assertThat(closure.timingStatus()).isEqualTo("unknown");
            assertThat(closure.nextWindowStart()).isNull();
        });
    }

    @Test
    void plannedWorkInEffectStaysAPlannedAdvisoryLinkedToTheSuspensionItShowsAs() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        // Stored from "Jul. 28-29: Service adjustments" (dates in its title), posted two weeks ahead, and
        // shown in effect: a suspension that is planned work.
        OffsetDateTime start = OffsetDateTime.parse("2026-07-28T00:00:00-04:00");
        OffsetDateTime end = OffsetDateTime.parse("2026-07-30T00:00:00-04:00");
        when(alertStore.findActiveAlerts()).thenReturn(List.of(new RegionalNormalizedAlert(
            "regional-go-weekend-st", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "W1", "regional-st", "suspension",
            "Jul. 28-29: Service adjustments", "There will be no GO train service on the Stouffville line.",
            "Construction", start, end, OffsetDateTime.parse("2026-07-28T18:12:00Z"), List.of(),
            RegionalNetworkCatalog.segmentIds("regional-st", List.of()), "text-date-range", "", "go-bus", null,
            OffsetDateTime.parse("2026-07-14T13:00:00-04:00"), true
        )));

        var dashboard = service.dashboard();

        assertThat(dashboard.activeAlerts()).singleElement().satisfies(alert -> {
            assertThat(alert.id()).isEqualTo("regional-go-weekend-st");
            assertThat(alert.severity()).isEqualTo("planned");
            assertThat(alert.startedAt()).isEqualTo(start);
        });
        assertThat(dashboard.plannedClosures()).singleElement().satisfies(closure -> {
            assertThat(closure.id()).isEqualTo("regional-go-weekend-st");
            assertThat(closure.activeNow()).isTrue();
            assertThat(closure.timingStatus()).isEqualTo("active-now");
            assertThat(closure.serviceEffect()).isEqualTo("suspension");
            assertThat(closure.activeWindowStart()).isEqualTo(start);
            assertThat(closure.activeWindowEnd()).isEqualTo(end);
            assertThat(closure.nextWindowStart()).isNull();
            // Dates the notice states are service days: never "12:00 AM" bounds.
            assertThat(closure.windowDates()).isEqualTo("Tue, Jul 28 – Wed, Jul 29");
            assertThat(closure.windowHours()).isEqualTo("All Day");
            assertThat(closure.window()).isEqualTo("Tue, Jul 28 – Wed, Jul 29 · All Day");
            assertThat(closure.activeWindowLabel()).isEqualTo("Tue, Jul 28 – Wed, Jul 29 · All Day · Resumes Thu");
            assertThat(closure.windowCount()).isEqualTo(1);
            assertThat(closure.lastWindowEnd()).isEqualTo(end);
            assertThat(closure.scheduledWindows()).singleElement().satisfies(window -> {
                assertThat(window.startsAt()).isEqualTo(start);
                assertThat(window.endsAt()).isEqualTo(end);
                assertThat(window.serviceEffect()).isEqualTo("suspension");
            });
        });
        assertThat(dashboard.incidentDetails().get("regional-go-weekend-st").windowPrecision())
            .isEqualTo(DashboardResponses.IncidentDetails.SERVICE_DAYS);
        assertThat(dashboard.map().segments()).filteredOn(segment -> "regional-st".equals(segment.lineId()))
            .allSatisfy(segment -> assertThat(segment.overlay()).isEqualTo("suspension"));
    }

    @Test
    void anIncidentThatClosesServiceIsASuspensionWithoutAPlannedAdvisory() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        OffsetDateTime start = OffsetDateTime.parse("2026-07-28T13:51:00-04:00");
        when(alertStore.findActiveAlerts()).thenReturn(List.of(new RegionalNormalizedAlert(
            "regional-go-struck-lw", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "I1", "regional-lw", "suspension",
            "Update 1 - Lakeshore West - Person struck by a train",
            "A person has been struck by a train west of Long Branch GO, and the area is now in the hands of "
                + "emergency services. There is no train service between Mimico GO and Port Credit GO.",
            "Unknown cause", start, null, OffsetDateTime.parse("2026-07-28T18:12:00Z"),
            List.of("mimico", "port-credit"), RegionalSpans.segmentIds("regional-lw", List.of("mimico", "port-credit")),
            "source-active-period", "", null, null, start.plusMinutes(5)
        )));

        var dashboard = service.dashboard();

        assertThat(dashboard.activeAlerts()).singleElement()
            .satisfies(alert -> assertThat(alert.severity()).isEqualTo("suspension"));
        assertThat(dashboard.plannedClosures()).isEmpty();
        assertThat(dashboard.incidentDetails().get("regional-go-struck-lw").windowPrecision())
            .isEqualTo(DashboardResponses.IncidentDetails.SOURCE_PERIOD);
    }

    @Test
    void aClosureThatAnotherFollowsOnItsLineDoesNotSayRegularServiceResumes() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        // Stouffville, Nov. 28-29 then "Nov. 30-Dec. 1: Service adjustments", from separate notices.
        OffsetDateTime weekend = OffsetDateTime.parse("2026-07-28T00:00:00-04:00");
        OffsetDateTime following = OffsetDateTime.parse("2026-07-30T00:00:00-04:00");
        OffsetDateTime published = OffsetDateTime.parse("2026-07-14T13:00:00-04:00");
        when(alertStore.findActiveAlerts()).thenReturn(List.of(
            new RegionalNormalizedAlert("weekend", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "W1", "regional-st",
                "suspension", "Jul. 28-29: Service adjustments", "No GO train service on the Stouffville line.",
                "Construction", weekend, following, OffsetDateTime.parse("2026-07-28T18:12:00Z"), List.of(),
                RegionalNetworkCatalog.segmentIds("regional-st", List.of()), "text-date-range", "", "go-bus", null,
                published, true),
            new RegionalNormalizedAlert("following", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "W2", "regional-st",
                "planned-closure", "Jul. 30-31: Service adjustments", "No GO train service on the Stouffville line.",
                "Construction", following, following.plusDays(2), OffsetDateTime.parse("2026-07-28T18:12:00Z"),
                List.of(), RegionalNetworkCatalog.segmentIds("regional-st", List.of()), "text-date-range", "",
                "go-bus", null, published)));

        var closures = service.dashboard().plannedClosures();

        assertThat(closures).filteredOn(closure -> "weekend".equals(closure.id())).singleElement().satisfies(closure -> {
            assertThat(closure.lastWindowEnd()).isNull();
            assertThat(closure.activeWindowLabel()).isEqualTo("Tue, Jul 28 – Wed, Jul 29 · All Day");
        });
        assertThat(closures).filteredOn(closure -> "following".equals(closure.id())).singleElement().satisfies(closure -> {
            assertThat(closure.timingStatus()).isEqualTo("upcoming");
            assertThat(closure.lastWindowEnd()).isEqualTo(following.plusDays(2));
            assertThat(closure.nextWindowLabel()).isEqualTo("Thu, Jul 30 – Fri, Jul 31 · All Day · Resumes Sat");
        });
    }

    @Test
    void aClosureThatEndsAtAStatedTimeNamesItInsteadOfAllDay() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        // "Nov. 30-Dec. 1: Service adjustments ... On Monday, Nov. 30 until 12:00 on Dec. 1".
        OffsetDateTime start = OffsetDateTime.parse("2026-07-30T00:00:00-04:00");
        OffsetDateTime noon = OffsetDateTime.parse("2026-07-31T12:00:00-04:00");
        when(alertStore.findActiveAlerts()).thenReturn(List.of(
            new RegionalNormalizedAlert("noon", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "N1", "regional-st",
                "planned-closure", "Jul. 30-31: Service adjustments", "GO trains will run between Old Elm and Unionville GO.",
                "Construction", start, noon, OffsetDateTime.parse("2026-07-28T18:12:00Z"), List.of("union", "unionville"),
                RegionalNetworkCatalog.segmentIds("regional-st", List.of("union", "unionville")), "text-date-range", "",
                "go-bus", null, OffsetDateTime.parse("2026-07-14T13:00:00-04:00"))));

        assertThat(service.dashboard().plannedClosures()).singleElement().satisfies(closure -> {
            assertThat(closure.windowDates()).isEqualTo("Thu, Jul 30 – Fri, Jul 31");
            assertThat(closure.windowHours()).isEqualTo("Until 12:00 PM");
            // The plain window, which search and fallbacks read, names the stated end too, not "All Day".
            assertThat(closure.window()).isEqualTo("Thu, Jul 30 – Fri, Jul 31 · Until 12:00 PM");
            assertThat(closure.nextWindowLabel()).isEqualTo("Thu, Jul 30 – Fri, Jul 31 · Until 12:00 PM · Resumes Fri 12:00 PM");
            assertThat(closure.lastWindowEnd()).isEqualTo(noon);
        });
    }

    @Test
    void plannedWorkPostedOnTheDayKeepsTheSourcePeriodWithoutServiceTimes() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        OffsetDateTime start = OffsetDateTime.parse("2026-07-28T04:21:00-04:00");
        OffsetDateTime end = OffsetDateTime.parse("2026-07-29T20:01:00-04:00");
        when(alertStore.findActiveAlerts()).thenReturn(List.of(new RegionalNormalizedAlert(
            "regional-up-today-up", MetrolinxSourceSystem.UP_GTFS_ALERTS, "U1", "regional-up", "suspension",
            "Today, service is adjusted due to planned construction.",
            "There is no UP Express train service.GO buses run direct between Union and Pearson.", "Construction",
            start, end, OffsetDateTime.parse("2026-07-28T18:12:00Z"), List.of(),
            RegionalNetworkCatalog.segmentIds("regional-up", List.of()), "source-active-period", "", "go-bus", null,
            start.plusMinutes(3), true
        )));

        var dashboard = service.dashboard();

        assertThat(dashboard.activeAlerts()).singleElement()
            .satisfies(alert -> assertThat(alert.severity()).isEqualTo("planned"));
        assertThat(dashboard.plannedClosures()).singleElement().satisfies(closure -> {
            assertThat(closure.activeNow()).isTrue();
            assertThat(closure.activeWindowEnd()).isEqualTo(end);
            // The posted period is not a service window: no dates, hours, or return of regular service.
            assertThat(closure.windowDates()).isNull();
            assertThat(closure.windowHours()).isNull();
            assertThat(closure.activeWindowLabel()).isNull();
            assertThat(closure.lastWindowEnd()).isNull();
        });
        assertThat(dashboard.incidentDetails().get("regional-up-today-up").windowPrecision())
            .isEqualTo(DashboardResponses.IncidentDetails.SOURCE_PERIOD);
    }

    @Test
    void aDayOfRepostIsACurrentClosureLinkedToTheAdvisoryThatAnnouncedTheWork() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        OffsetDateTime start = OffsetDateTime.parse("2026-07-28T00:00:00-04:00");
        OffsetDateTime end = OffsetDateTime.parse("2026-07-30T00:00:00-04:00");
        OffsetDateTime posted = OffsetDateTime.parse("2026-07-28T04:21:00-04:00");
        List<String> upLine = RegionalNetworkCatalog.segmentIds("regional-up", List.of());
        when(alertStore.findActiveAlerts()).thenReturn(List.of(
            new RegionalNormalizedAlert("announced", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "A1", "regional-up",
                "suspension", "Jul. 28-29: UP Express service adjustments", "GO buses replace UP Express trains.",
                "Construction", start, end, OffsetDateTime.parse("2026-07-28T18:12:00Z"), List.of(), upLine,
                "text-date-range", "", "go-bus", null, OffsetDateTime.parse("2026-07-14T13:00:00-04:00"), true),
            // Its posted period runs past the stated dates; that is not service, so service still resumes Thu.
            new RegionalNormalizedAlert("today", MetrolinxSourceSystem.UP_GTFS_ALERTS, "U1", "regional-up",
                "suspension", "Today, service is adjusted due to planned construction.",
                "There is no UP Express train service.", "Construction", posted, end.plusHours(20),
                OffsetDateTime.parse("2026-07-28T18:12:00Z"), List.of(), upLine, "source-active-period", "", "go-bus",
                null, posted.plusMinutes(3), true)));

        var dashboard = service.dashboard();

        assertThat(dashboard.activeAlerts()).filteredOn(alert -> "today".equals(alert.id())).singleElement()
            .satisfies(alert -> {
                assertThat(alert.severity()).isEqualTo("planned");
                assertThat(alert.relatedPlannedClosureId()).isEqualTo("announced");
            });
        assertThat(dashboard.activeAlerts()).filteredOn(alert -> "announced".equals(alert.id())).singleElement()
            .satisfies(alert -> assertThat(alert.relatedPlannedClosureId()).isNull());
        assertThat(dashboard.plannedClosures()).singleElement().satisfies(closure -> {
            assertThat(closure.id()).isEqualTo("announced");
            assertThat(closure.lastWindowEnd()).isEqualTo(end);
        });
    }

    @Test
    void exposesFreshRegionalAlertsStatusesAndReviewedMapImpacts() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        when(alertStore.findActiveAlerts()).thenReturn(List.of(new RegionalNormalizedAlert(
            "regional-go-M1-ki", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M1", "regional-ki", "delay",
            "Kitchener line service adjustment", "Trips are operating later than usual.", "Modified Trip",
            OffsetDateTime.parse("2026-07-28T09:01:00-04:00"), null,
            OffsetDateTime.parse("2026-07-28T14:12:32-04:00"),
            List.of("bloor", "weston", "mount-dennis"),
            List.of("segment-ki-bloor-mount-dennis", "segment-ki-mount-dennis-weston"), ""
        )));

        DashboardResponses.DashboardResponse dashboard = service.dashboard();

        assertThat(dashboard.availability()).isEqualTo("available");
        assertThat(dashboard.status().generatedAt().live()).isTrue();
        assertThat(dashboard.status().generatedAt().lastPoll()).isEqualTo("succeeded 2 min ago");
        assertThat(dashboard.delays()).singleElement().satisfies(delay -> {
            assertThat(delay.lineNumber()).isEqualTo("KI");
            assertThat(delay.location()).isEqualTo("Bloor ↔ Weston");
            assertThat(delay.displayLocation()).isEqualTo("Bloor ⇄ Weston");
            assertThat(delay.source()).isEqualTo("Metrolinx Open API");
        });
        assertThat(dashboard.status().lines()).filteredOn(line -> line.number().equals("KI"))
            .singleElement().extracting(line -> line.status()).isEqualTo("delay");
        assertThat(dashboard.map().segments()).filteredOn(segment -> segment.id().equals("segment-ki-bloor-mount-dennis"))
            .singleElement().satisfies(segment -> {
                assertThat(segment.overlay()).isEqualTo("delay");
                assertThat(segment.impacts()).singleElement().satisfies(impact -> {
                    assertThat(impact.cardId()).isEqualTo("regional-go-M1-ki");
                    assertThat(impact.travelDirection()).isEqualTo("bidirectional");
                });
            });
        assertThat(dashboard.map().segments()).hasSize(74);
    }

    @Test
    void exposesPlannedSegmentPreviewsAndKeepsStationOnlyImpactsOffTheCorridor() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        when(alertStore.findActiveAlerts()).thenReturn(List.of(
            new RegionalNormalizedAlert(
                "regional-go-planned-le", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "P1", "regional-le",
                "planned-closure", "Planned track work", "Service changes are planned.", "Construction",
                OffsetDateTime.parse("2026-07-29T22:00:00-04:00"),
                OffsetDateTime.parse("2026-07-30T05:00:00-04:00"),
                OffsetDateTime.parse("2026-07-29T14:00:00-04:00"),
                List.of("pickering", "ajax"), List.of("segment-le-pickering-ajax"), ""
            ),
            new RegionalNormalizedAlert(
                "regional-go-station-ki", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "S1", "regional-ki",
                "suspension", "Bloor station service suspension", "Trains are bypassing Bloor GO.", "Emergency",
                OffsetDateTime.parse("2026-07-29T14:05:00-04:00"), null,
                OffsetDateTime.parse("2026-07-29T14:08:00-04:00"),
                List.of("bloor"), List.of(), ""
            ),
            new RegionalNormalizedAlert(
                "regional-go-planned-pickering", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "P2", "regional-le",
                "planned-closure", "Pickering construction", "No trains at Pickering.", "Construction",
                OffsetDateTime.parse("2026-09-26T00:00:00-04:00"),
                OffsetDateTime.parse("2026-09-28T00:00:00-04:00"),
                OffsetDateTime.parse("2026-09-21T16:00:00-04:00"),
                List.of("pickering"), List.of(), ""
            )
        ));

        DashboardResponses.DashboardResponse dashboard = service.dashboard();

        assertThat(dashboard.map().segments())
            .filteredOn(segment -> segment.id().equals("segment-le-pickering-ajax"))
            .singleElement()
            .satisfies(segment -> assertThat(segment.impacts())
                .singleElement()
                .satisfies(impact -> assertThat(impact.kind()).isEqualTo("planned-closure")));
        assertThat(dashboard.map().stationNodeImpacts())
            .singleElement()
            .satisfies(impact -> {
                assertThat(impact.stationId()).isEqualTo("bloor");
                assertThat(impact.cardId()).isEqualTo("regional-go-station-ki");
            });
        assertThat(dashboard.plannedClosures())
            .filteredOn(closure -> closure.id().equals("regional-go-planned-pickering"))
            .singleElement()
            .satisfies(closure -> {
                assertThat(closure.previewStationIds()).containsExactly("pickering");
                assertThat(closure.previewSegmentIds()).isEmpty();
            });
        assertThat(dashboard.map().segments())
            .noneSatisfy(segment -> assertThat(segment.impacts())
                .extracting(impact -> impact.cardId())
                .contains("regional-go-station-ki"));
    }

    @Test
    void suppressesPersistedImpactsWhenTheLatestRegionalRunIsStale() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.empty());

        DashboardResponses.DashboardResponse dashboard = service.dashboard();

        assertThat(dashboard.availability()).isEqualTo("unavailable");
        assertThat(dashboard.status().generatedAt().live()).isFalse();
        assertThat(dashboard.delays()).isEmpty();
        assertThat(dashboard.map().segments()).allSatisfy(segment -> assertThat(segment.overlay()).isEqualTo("clear"));
    }

    @Test
    void legacyAdvisoriesAreIgnoredAndNeverPopulateLineAdvisoriesOrMapOverlays() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        when(alertStore.findActiveAlerts()).thenReturn(List.of(new RegionalNormalizedAlert(
            "regional-go-uncertain-br", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "U1", "regional-br",
            "advisory", "Barrie service notice", "Timing not verified. Possible closure.",
            "Construction", null, null, OffsetDateTime.parse("2026-07-29T14:00:00-04:00"),
            List.of("union", "downsview-park"), List.of(), "unknown", ""
        )));

        var dashboard = service.dashboard();
        assertThat(dashboard.status().lines()).allSatisfy(line -> {
            assertThat(line.status()).isEqualTo("normal");
            assertThat(line.advisories()).isEmpty();
        });
        assertThat(dashboard.map().segments()).allSatisfy(segment -> assertThat(segment.impacts()).isEmpty());
        assertThat(dashboard.activeAlerts()).isEmpty();
        assertThat(dashboard.plannedClosures()).isEmpty();
    }

    @Test
    void unplacedDelaySetsLineStatusWithoutDrawingOnMapAndNamesMissingLocation() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        when(alertStore.findActiveAlerts()).thenReturn(List.of(new RegionalNormalizedAlert(
            "regional-go-536752-lw", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000536752", "regional-lw",
            "delay", "Lakeshore West - Signal issue",
            "There is a signal issue west of Burlington GO. Expect delays of up to 15 minutes.",
            "Train delay", OffsetDateTime.parse("2026-07-28T17:00:00Z"), null,
            OffsetDateTime.parse("2026-07-28T18:12:00Z"), List.of(), List.of(), "source-active-period", "",
            null, 15, OffsetDateTime.parse("2026-07-28T17:00:00Z"), false, false, true
        )));

        var dashboard = service.dashboard();

        assertThat(dashboard.status().lines()).filteredOn(line -> line.id().equals("regional-lw"))
            .singleElement().satisfies(line -> {
                assertThat(line.status()).isEqualTo("delay");
                assertThat(line.advisories()).isEmpty();
            });
        assertThat(dashboard.delays()).singleElement().satisfies(delay -> {
            assertThat(delay.location()).isEqualTo("Exact location not given");
            assertThat(delay.displayLocation()).isEqualTo("Exact location not given");
            assertThat(delay.affectedSegmentIds()).isEmpty();
            assertThat(delay.serviceEffect()).isNull();
        });
        assertThat(dashboard.map().segments()).allSatisfy(segment -> assertThat(segment.impacts()).isEmpty());
        assertThat(dashboard.map().stationNodeImpacts()).isEmpty();
        assertThat(dashboard.incidentDetails().get("regional-go-536752-lw").wholeLine()).isFalse();
    }

    @Test
    void residualDelaysSetDelayStatusWithResidualLabelAndRankBelowRegularDelays() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        when(alertStore.findActiveAlerts()).thenReturn(List.of(
            new RegionalNormalizedAlert(
                "regional-go-536788-lw", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000536788", "regional-lw",
                "delay", "Final update - Lakeshore West - Signal Issue",
                "Service has resumed with some residual delays.", "Train delay",
                OffsetDateTime.parse("2026-07-28T17:00:00Z"), null, OffsetDateTime.parse("2026-07-28T18:12:00Z"),
                List.of(), List.of(), "source-active-period", "", null, null,
                OffsetDateTime.parse("2026-07-28T17:00:00Z"), false, true, true
            )
        ));

        var dashboard = service.dashboard();
        assertThat(dashboard.status().lines()).filteredOn(line -> line.id().equals("regional-lw"))
            .singleElement().satisfies(line -> {
                assertThat(line.status()).isEqualTo("delay");
                assertThat(line.statusLabel()).isEqualTo("Residual Delays");
            });
        assertThat(dashboard.delays()).singleElement().satisfies(delay -> {
            assertThat(delay.serviceEffect()).isEqualTo("residual-delays");
            assertThat(delay.location()).isEqualTo("Exact location not given");
            assertThat(delay.displayLocation()).isEqualTo("Exact location not given");
            assertThat(delay.affectedSegmentIds()).isEmpty();
        });
        assertThat(dashboard.map().segments()).allSatisfy(segment -> assertThat(segment.impacts()).isEmpty());
        assertThat(dashboard.map().stationNodeImpacts()).isEmpty();
    }

    @Test
    void incompleteCoverageKeepsUnaffectedLinesInReadyStateWithoutAdvisories() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        when(runStore.findSourceStatuses(successfulRun().id())).thenReturn(List.of(
            new RegionalIngestionRunStore.SourceStatus(
                MetrolinxSourceSystem.GO_GTFS_ALERTS, false, 0, null)));
        when(alertStore.findActiveAlerts()).thenReturn(List.of(
            new RegionalNormalizedAlert(
                "regional-go-M1-ki", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M1", "regional-ki", "delay",
                "Kitchener line service adjustment", "Trips are operating later than usual.", "Modified Trip",
                OffsetDateTime.parse("2026-07-28T09:01:00-04:00"), null,
                OffsetDateTime.parse("2026-07-28T14:12:32-04:00"),
                List.of("bloor", "weston"), List.of("segment-ki-bloor-mount-dennis"), ""
            )
        ));

        var lines = service.dashboard().status().lines();
        assertThat(lines).filteredOn(line -> line.id().equals("regional-br")).singleElement().satisfies(line -> {
            assertThat(line.status()).isEqualTo("ready");
            assertThat(line.statusLabel()).isEqualTo("Alert coverage incomplete");
            assertThat(line.advisories()).isEmpty();
        });
        assertThat(lines).filteredOn(line -> line.id().equals("regional-ki")).singleElement().satisfies(line -> {
            assertThat(line.status()).isEqualTo("delay");
            assertThat(line.summary()).isEqualTo("Kitchener line service adjustment");
            assertThat(line.advisories()).isEmpty();
        });
    }

    @Test
    void failedSupplementalAlertCollectionDoesNotBecomeAnAllClear() {
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        when(runStore.findSourceStatuses(successfulRun().id())).thenReturn(List.of(
            new RegionalIngestionRunStore.SourceStatus(
                MetrolinxSourceSystem.GO_GTFS_ALERTS, false, 0, null)));

        var dashboard = service.dashboard();
        assertThat(dashboard.availability()).isEqualTo("degraded");
        assertThat(dashboard.status().lines()).allSatisfy(line -> {
            assertThat(line.status()).isEqualTo("ready");
            assertThat(line.statusLabel()).isEqualTo("Alert coverage incomplete");
        });
    }

    @Test
    void retainsFreshSuccessfulSnapshotWhileTheNextPollIsRunning() {
        IngestionRunSnapshot running = new IngestionRunSnapshot(
            8L, "running", OffsetDateTime.parse("2026-07-28T18:14:58Z"), null,
            0, 0, 0, 0, null, null
        );
        when(runStore.findLatest()).thenReturn(Optional.of(running));
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));
        when(alertStore.findActiveAlerts()).thenReturn(List.of(new RegionalNormalizedAlert(
            "regional-go-M1-ki", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M1", "regional-ki", "delay",
            "Kitchener line service adjustment", "Trips are operating later than usual.", "Modified Trip",
            OffsetDateTime.parse("2026-07-28T09:01:00-04:00"), null,
            OffsetDateTime.parse("2026-07-28T14:12:32-04:00"),
            List.of("bloor", "weston"), List.of("segment-ki-bloor-mount-dennis"), ""
        )));

        DashboardResponses.DashboardResponse dashboard = service.dashboard();

        assertThat(dashboard.availability()).isEqualTo("available");
        assertThat(dashboard.status().generatedAt().live()).isTrue();
        assertThat(dashboard.delays()).hasSize(1);
    }

    @Test
    void labelsFailedRefreshAsDegradedWhileRetainingFreshSnapshot() {
        IngestionRunSnapshot failed = new IngestionRunSnapshot(
            8L, "failed", OffsetDateTime.parse("2026-07-28T18:14:50Z"),
            OffsetDateTime.parse("2026-07-28T18:14:59Z"), 0, 0, 0, 0, null, "timeout"
        );
        when(runStore.findLatest()).thenReturn(Optional.of(failed));
        when(freshness.remainingFreshness(any())).thenReturn(Optional.of(Duration.ofMinutes(5)));

        DashboardResponses.DashboardResponse dashboard = service.dashboard();

        assertThat(dashboard.availability()).isEqualTo("degraded");
        assertThat(dashboard.status().generatedAt().live()).isTrue();
        assertThat(dashboard.message()).contains("retaining the last successful fresh snapshot");
    }

    private IngestionRunSnapshot successfulRun() {
        OffsetDateTime completed = OffsetDateTime.parse("2026-07-28T18:12:33Z");
        return new IngestionRunSnapshot(
            7L, "success", completed.minusSeconds(1), completed, 12, 12, 1, 11,
            OffsetDateTime.parse("2026-07-28T18:12:32Z"), null
        );
    }
}
