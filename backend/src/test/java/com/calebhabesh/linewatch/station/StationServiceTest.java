package com.calebhabesh.linewatch.station;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.lenient;

import com.calebhabesh.linewatch.alert.AlertDashboardService;
import com.calebhabesh.linewatch.arrival.ArrivalPrediction;
import com.calebhabesh.linewatch.arrival.ArrivalService;
import com.calebhabesh.linewatch.ingestion.IngestionFreshness;
import com.calebhabesh.linewatch.stationnotice.TtcStationNotice;
import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeService;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class StationServiceTest {
    @Mock
    private StationRepository stationRepository;
    @Mock
    private TransitLineRepository transitLineRepository;
    @Mock
    private StationLineRepository stationLineRepository;
    @Mock
    private StationAccessStatusRepository accessStatusRepository;
    @Mock
    private StationImpactRepository impactRepository;
    @Mock
    private StationLiveReadRepository liveReadRepository;
    @Mock
    private IngestionFreshness ingestionFreshness;
    @Mock
    private ArrivalService arrivalService;
    @Mock
    private AlertDashboardService alertDashboardService;
    @Mock
    private TtcStationNoticeService stationNoticeService;

    @InjectMocks
    private StationService stationService;

    @BeforeEach
    void defaultNoReviewedStationNotices() {
        lenient().when(stationNoticeService.currentForStation(any())).thenReturn(List.of());
    }

    @Test
    void stationSummariesIncludeLineIdsAccessStatusAndActiveImpactFlag() {
        StationEntity union = new StationEntity("union", "Union", 4311, 3597, true, 10, null, true, false, true, true, true, false);
        StationLineEntity stationLine = new StationLineEntity(
            1L, "union", "line-1", "Northbound / Southbound", 1, true, true
        );
        StationAccessStatusEntity access = new StationAccessStatusEntity(
            "union", "normal", "No advisories", "Fixture seed"
        );
        StationImpactEntity impact = new StationImpactEntity(
            "impact-1", "union", "active-alert", "delay", "Delay", "Summary", "Fixture seed", "Source",
            1
        );

        when(stationRepository.findAllByOrderBySortOrderAscNameAsc()).thenReturn(List.of(union));
        when(stationLineRepository.findAllByOrderByStationIdAscSortOrderAsc()).thenReturn(List.of(stationLine));
        when(accessStatusRepository.findAll()).thenReturn(List.of(access));
        when(impactRepository.findAll()).thenReturn(List.of(impact));

        StationResponses.StationListResponse response = stationService.stationSummaries();

        assertThat(response.generatedAt()).isEqualTo("seeded-demo");
        assertThat(response.stations()).hasSize(1);
        StationResponses.StationSummaryResponse summary = response.stations().getFirst();
        assertThat(summary.id()).isEqualTo("union");
        assertThat(summary.lineIds()).containsExactly("line-1");
        assertThat(summary.accessStatus()).isEqualTo("normal");
        assertThat(summary.accessOutageCounts().elevator()).isZero();
        assertThat(summary.accessOutageCounts().escalator()).isZero();
        assertThat(summary.hasActiveImpact()).isTrue();
        assertThat(summary.wheelchairAccessible()).isTrue();
        assertThat(summary.hasElevator()).isTrue();
        assertThat(summary.hasWashroom()).isTrue();
        assertThat(summary.hasParking()).isFalse();
        assertThat(summary.hasBicycleLockup()).isTrue();
        assertThat(summary.hasBicycleRepair()).isTrue();
        assertThat(summary.hasBikeShare()).isTrue();
        assertThat(summary.hasPpudo()).isFalse();
    }

    @Test
    void stationSummariesFiltersByAmenitiesAndLine() {
        StationEntity union = new StationEntity("union", "Union", 4311, 3597, true, 10, null, true, false, true, true, true, false);
        StationEntity finch = new StationEntity("finch", "Finch", 4311, 1000, false, 20, null, true, true, true, true, true, true);
        StationLineEntity unionLine = new StationLineEntity(1L, "union", "line-1", "Northbound / Southbound", 1, true, true);
        StationLineEntity finchLine = new StationLineEntity(2L, "finch", "line-1", "Northbound / Southbound", 2, true, true);

        when(stationRepository.findAllByOrderBySortOrderAscNameAsc()).thenReturn(List.of(union, finch));
        when(stationLineRepository.findAllByOrderByStationIdAscSortOrderAsc()).thenReturn(List.of(unionLine, finchLine));
        when(accessStatusRepository.findAll()).thenReturn(List.of());
        when(impactRepository.findAll()).thenReturn(List.of());

        StationResponses.StationListResponse parkingOnly = stationService.stationSummaries(null, null, null, true, null, null);
        assertThat(parkingOnly.stations()).extracting(StationResponses.StationSummaryResponse::id).containsExactly("finch");

        StationResponses.StationListResponse washroomOnly = stationService.stationSummaries(null, null, true, null, null, null);
        assertThat(washroomOnly.stations()).extracting(StationResponses.StationSummaryResponse::id).containsExactly("union", "finch");

        StationResponses.StationListResponse ppudoOnly = stationService.stationSummaries(null, null, null, null, null, null, null, true, null, null);
        assertThat(ppudoOnly.stations()).extracting(StationResponses.StationSummaryResponse::id).containsExactly("finch");

        StationResponses.StationListResponse queryMatched = stationService.stationSummaries(null, null, null, null, null, "uni");
        assertThat(queryMatched.stations()).extracting(StationResponses.StationSummaryResponse::id).containsExactly("union");
    }

    @Test
    void stationDetailKeepsReviewedNoticesSeparateFromServiceImpactsAndArrivals() {
        StationEntity union = new StationEntity("union", "Union", 4311, 3597, true, 10, null, true, false, true, true, true, false);
        TransitLineEntity line = new TransitLineEntity("line-1", "1", "Yonge-University", "#F8C300", 1);
        StationLineEntity stationLine = new StationLineEntity(
            1L, "union", "line-1", "Northbound / Southbound", 1, true, true
        );
        StationAccessStatusEntity access = new StationAccessStatusEntity(
            "union",
            "normal",
            "No station access advisories in demo data.",
            "Fixture seed"
        );
        StationImpactEntity impact = new StationImpactEntity(
            "impact-union-weekend",
            "union",
            "planned-closure",
            "planned",
            "Weekend signal upgrades",
            "Planned work affects Line 1 north of Eglinton. Union remains open.",
            "Fixture seed",
            "Planned TTC closure fixture",
            1
        );

        when(stationRepository.findById("union")).thenReturn(Optional.of(union));
        when(stationLineRepository.findByStationIdOrderBySortOrderAsc("union")).thenReturn(List.of(stationLine));
        when(transitLineRepository.findAllById(List.of("line-1"))).thenReturn(List.of(line));
        when(accessStatusRepository.findById("union")).thenReturn(Optional.of(access));
        when(impactRepository.findByStationIdOrderBySortOrderAsc("union")).thenReturn(List.of(impact));
        when(arrivalService.arrivalsFor(any(), any())).thenReturn(List.of(
            new ArrivalPrediction("line-1", "Northbound", 2, OffsetDateTime.now(), "Demo estimates", "demo", "2 min")
        ));
        when(stationNoticeService.currentForStation("union")).thenReturn(List.of(new TtcStationNotice(
            "ttc-station-notice-union",
            "union",
            "construction",
            "Union Station construction notice",
            "Use the signed temporary path through the station.",
            "https://www.ttc.ca/subway-stations/union-station",
            LocalDate.parse("2026-08-01"),
            null,
            null,
            OffsetDateTime.parse("2026-08-31T09:00:00-04:00"),
            "TTC station information"
        )));

        StationResponses.StationDetailResponse response = stationService.stationDetail("union");

        assertThat(response.id()).isEqualTo("union");
        assertThat(response.lines()).extracting(StationResponses.StationLineResponse::id).containsExactly("line-1");
        assertThat(response.lines().getFirst().wheelchairAccessible()).isTrue();
        assertThat(response.lines().getFirst().hasElevator()).isTrue();
        assertThat(response.hasWashroom()).isTrue();
        assertThat(response.hasParking()).isFalse();
        assertThat(response.hasBicycleLockup()).isTrue();
        assertThat(response.hasBicycleRepair()).isTrue();
        assertThat(response.hasBikeShare()).isTrue();
        assertThat(response.hasPpudo()).isFalse();
        assertThat(response.access().status()).isEqualTo("normal");
        assertThat(response.impacts()).extracting(StationResponses.StationImpactResponse::id).containsExactly("impact-union-weekend");
        assertThat(response.notices()).extracting(StationResponses.StationNoticeResponse::id)
            .containsExactly("ttc-station-notice-union");
        assertThat(response.impacts()).noneMatch(impactResponse ->
            impactResponse.id().equals(response.notices().getFirst().id())
        );
        assertThat(response.notices().getFirst().effectiveStart()).isEqualTo(LocalDate.parse("2026-08-01"));
        assertThat(response.arrivals()).isNotEmpty();
        assertThat(response.arrivals().getFirst().label()).isEqualTo("2 min");
        assertThat(response.arrivalsSource()).isEqualTo("Demo estimates");
        assertThat(response.disclaimer()).contains("not live TTC predictions");
    }

    @Test
    void stationDetailThrowsForUnknownStation() {
        when(stationRepository.findById("missing")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> stationService.stationDetail("missing"))
            .isInstanceOf(StationNotFoundException.class)
            .hasMessageContaining("missing");
    }

    @Test
    void freshStationDetailUsesLinkedAccessibilityOutagesAndRouteAlerts() {
        OffsetDateTime updatedAt = OffsetDateTime.parse("2026-06-02T14:12:00-04:00");
        StationEntity union = new StationEntity("union", "Union", 4311, 3597, true, 10, null);
        TransitLineEntity line = new TransitLineEntity("line-1", "1", "Yonge-University", "#F8C300", 1);
        StationLineEntity stationLine = new StationLineEntity(
            1L, "union", "line-1", "Northbound / Southbound", 1, true, true
        );

        when(stationRepository.findById("union")).thenReturn(Optional.of(union));
        when(stationLineRepository.findByStationIdOrderBySortOrderAsc("union")).thenReturn(List.of(stationLine));
        when(transitLineRepository.findAllById(List.of("line-1"))).thenReturn(List.of(line));
        when(ingestionFreshness.isDashboardFresh()).thenReturn(true);
        when(liveReadRepository.findActiveOutagesByStationId("union")).thenReturn(List.of(
            new StationLiveReadRepository.FacilityOutage(
                "outage-union-elevator",
                "elevator",
                "Elevator outage",
                "Elevator is unavailable.",
                "Technical issue",
                updatedAt
            )
        ));
        when(liveReadRepository.findActiveAlertsByStationId("union")).thenReturn(List.of(
            new StationLiveReadRepository.LinkedAlert(
                "ttc-route-union",
                "active-alert",
                "delay",
                "Station delay",
                "Trains are delayed at Union.",
                updatedAt,
                "GTFS-RT"
            )
        ));
        when(arrivalService.arrivalsFor(any(), any())).thenReturn(List.of(
            new ArrivalPrediction("line-1", "Northbound", 2, OffsetDateTime.now(), "Demo estimates", "demo", "2 min")
        ));

        StationResponses.StationDetailResponse response = stationService.stationDetail("union");

        assertThat(response.access().status()).isEqualTo("outage");
        assertThat(response.access().outages()).hasSize(1);
        assertThat(response.access().outages().getFirst().source()).isEqualTo("TTC Live Alerts");
        assertThat(response.impacts()).extracting(StationResponses.StationImpactResponse::id)
            .containsExactly("ttc-route-union");
        assertThat(response.impacts().getFirst().updatedAt()).isEqualTo(updatedAt);
        assertThat(response.impacts().getFirst().source()).isEqualTo("TTC GTFS-RT");
    }

    @Test
    void freshStationDetailDeduplicatesEquivalentLivePlannedClosures() {
        OffsetDateTime newerUpdatedAt = OffsetDateTime.parse("2026-06-02T14:12:00-04:00");
        OffsetDateTime olderUpdatedAt = OffsetDateTime.parse("2026-06-02T14:10:00-04:00");
        StationEntity union = new StationEntity("union", "Union", 4311, 3597, true, 10, null);
        TransitLineEntity line = new TransitLineEntity("line-1", "1", "Yonge-University", "#F8C300", 1);
        StationLineEntity stationLine = new StationLineEntity(
            1L, "union", "line-1", "Northbound / Southbound", 1, true, true
        );

        when(stationRepository.findById("union")).thenReturn(Optional.of(union));
        when(stationLineRepository.findByStationIdOrderBySortOrderAsc("union")).thenReturn(List.of(stationLine));
        when(transitLineRepository.findAllById(List.of("line-1"))).thenReturn(List.of(line));
        when(ingestionFreshness.isDashboardFresh()).thenReturn(true);
        when(liveReadRepository.findActiveOutagesByStationId("union")).thenReturn(List.of());
        when(liveReadRepository.findActiveAlertsByStationId("union")).thenReturn(List.of(
            new StationLiveReadRepository.LinkedAlert(
                "ttc-route-closure-newer",
                "planned-closure",
                "planned",
                "No subway service between St George and Sheppard West",
                "There will be no subway service between St George and Sheppard West due to planned track work.",
                newerUpdatedAt
            ),
            new StationLiveReadRepository.LinkedAlert(
                "ttc-route-closure-older",
                "planned-closure",
                "planned",
                "No subway service between St George and Sheppard West",
                "There will be no subway service between St George and Sheppard West due to planned track work.",
                olderUpdatedAt
            )
        ));
        when(alertDashboardService.dashboardVisiblePlannedClosureTitlesById()).thenReturn(Map.of(
            "ttc-route-closure-newer",
            "No subway service between St George and Sheppard West"
        ));
        when(arrivalService.arrivalsFor(any(), any())).thenReturn(List.of(
            ArrivalPrediction.scheduled("line-1", "Northbound to Finch", 3, OffsetDateTime.now(), "TTC scheduled service")
        ));

        StationResponses.StationDetailResponse response = stationService.stationDetail("union");

        assertThat(response.impacts()).extracting(StationResponses.StationImpactResponse::id)
            .containsExactly("ttc-route-closure-newer");
        assertThat(response.arrivalContext().scheduleMayBeDisrupted()).isTrue();
        assertThat(response.arrivalContext().reason()).isEqualTo("No subway service between St George and Sheppard West");
        verify(alertDashboardService, never()).reducedSpeedZones();
    }

    @Test
    void freshStationDetailSuppressesOlderPlannedClosureVariantForSameStation() {
        OffsetDateTime newerUpdatedAt = OffsetDateTime.parse("2026-06-05T18:49:00-04:00");
        OffsetDateTime olderUpdatedAt = OffsetDateTime.parse("2026-06-01T13:51:00-04:00");
        StationEntity cedarvale = new StationEntity("cedarvale", "Cedarvale", 2936, 1810, true, 40, null);
        TransitLineEntity line = new TransitLineEntity("line-1", "1", "Yonge-University", "#F8C300", 1);
        StationLineEntity stationLine = new StationLineEntity(
            1L, "cedarvale", "line-1", "Northbound / Southbound", 1, true, true
        );

        when(stationRepository.findById("cedarvale")).thenReturn(Optional.of(cedarvale));
        when(stationLineRepository.findByStationIdOrderBySortOrderAsc("cedarvale")).thenReturn(List.of(stationLine));
        when(transitLineRepository.findAllById(List.of("line-1"))).thenReturn(List.of(line));
        when(ingestionFreshness.isDashboardFresh()).thenReturn(true);
        when(liveReadRepository.findActiveOutagesByStationId("cedarvale")).thenReturn(List.of());
        when(liveReadRepository.findActiveAlertsByStationId("cedarvale")).thenReturn(List.of(
            new StationLiveReadRepository.LinkedAlert(
                "ttc-route-closure-visible",
                "planned-closure",
                "planned",
                "There will be no subway service between St George and Sheppard West stations, starting at 12",
                "Synthetic scenario: no subway service between St George and Sheppard West for a test closure.",
                newerUpdatedAt
            ),
            new StationLiveReadRepository.LinkedAlert(
                "ttc-route-closure-older",
                "planned-closure",
                "planned",
                "There will be no subway service between St George and Sheppard West stations, starting 11",
                "Synthetic scenario: no subway service between St George and Sheppard West for a test closure.",
                olderUpdatedAt
            )
        ));
        when(alertDashboardService.dashboardVisiblePlannedClosureTitlesById()).thenReturn(Map.of(
            "ttc-route-closure-visible",
            "There will be no subway service between St George and Sheppard West stations overnight from "
                + "Monday, June 8 through Thursday, June 11. Each nightly closure runs from "
                + "11:59 PM until 3:30 AM the following morning."
        ));
        when(arrivalService.arrivalsFor(any(), any())).thenReturn(List.of(
            ArrivalPrediction.scheduled("line-1", "Northbound to Vaughan Metropolitan Centre", 4, OffsetDateTime.now(), "TTC scheduled service")
        ));

        StationResponses.StationDetailResponse response = stationService.stationDetail("cedarvale");

        assertThat(response.impacts()).extracting(StationResponses.StationImpactResponse::id)
            .containsExactly("ttc-route-closure-visible");
        assertThat(response.impacts()).extracting(StationResponses.StationImpactResponse::title)
            .containsExactly(
                "There will be no subway service between St George and Sheppard West stations overnight from "
                    + "Monday, June 8 through Thursday, June 11. Each nightly closure runs from "
                    + "11:59 PM until 3:30 AM the following morning."
            );
        assertThat(response.arrivalContext().scheduleMayBeDisrupted()).isTrue();
        assertThat(response.arrivalContext().reason())
            .isEqualTo(
                "There will be no subway service between St George and Sheppard West stations overnight from "
                    + "Monday, June 8 through Thursday, June 11. Each nightly closure runs from "
                    + "11:59 PM until 3:30 AM the following morning."
            );
    }

    @Test
    void freshStationDetailCollapsesGroupedReducedSpeedZoneSourcesWithoutMergingOtherAlerts() {
        OffsetDateTime updatedAt = OffsetDateTime.parse("2026-07-22T10:00:00-04:00");
        StationEntity cedarvale = new StationEntity("cedarvale", "Cedarvale", 2936, 1810, true, 40, null);
        TransitLineEntity line = new TransitLineEntity("line-1", "1", "Yonge-University", "#F8C300", 1);
        StationLineEntity stationLine = new StationLineEntity(
            1L, "cedarvale", "line-1", "Northbound / Southbound", 1, true, true
        );

        when(stationRepository.findById("cedarvale")).thenReturn(Optional.of(cedarvale));
        when(stationLineRepository.findByStationIdOrderBySortOrderAsc("cedarvale")).thenReturn(List.of(stationLine));
        when(transitLineRepository.findAllById(List.of("line-1"))).thenReturn(List.of(line));
        when(ingestionFreshness.isDashboardFresh()).thenReturn(true);
        when(liveReadRepository.findActiveOutagesByStationId("cedarvale")).thenReturn(List.of());
        when(liveReadRepository.findActiveAlertsByStationId("cedarvale")).thenReturn(List.of(
            linkedAlert("ttc-route-rsz-south-1", "delay", "Subway trains will move slower than usual.", updatedAt),
            linkedAlert("ttc-route-rsz-south-2", "delay", "Subway trains will move slower than usual.", updatedAt.minusMinutes(1)),
            linkedAlert("ttc-route-rsz-north", "delay", "Subway trains will move slower than usual.", updatedAt.minusMinutes(2)),
            linkedAlert("ttc-route-delay-east", "delay", "Separate Line 5 delay.", updatedAt.minusMinutes(3)),
            linkedAlert("ttc-route-delay-west", "delay", "Separate Line 5 delay.", updatedAt.minusMinutes(4))
        ));
        when(alertDashboardService.reducedSpeedZones()).thenReturn(List.of(
            new AlertDashboardService.ReducedSpeedZoneDto(
                "reduced-speed-zone-cedarvale",
                "line-1",
                "1",
                "Reduced Speed Zone",
                "Cedarvale to St Clair West",
                "Northbound & Southbound",
                "TTC reports reduced speeds on this corridor.",
                updatedAt.minusWeeks(1),
                updatedAt,
                List.of("line-1-cedarvale-st-clair-west"),
                List.of("ttc-route-rsz-south-1", "ttc-route-rsz-south-2", "ttc-route-rsz-north"),
                List.of(),
                "TTC Live Alerts",
                null,
                null,
                null,
                null,
                null,
                null,
                null
            )
        ));
        when(arrivalService.arrivalsFor(any(), any())).thenReturn(List.of(
            ArrivalPrediction.scheduled(
                "line-1", "Northbound to Vaughan Metropolitan Centre", 4, OffsetDateTime.now(), "TTC scheduled service"
            )
        ));

        StationResponses.StationDetailResponse response = stationService.stationDetail("cedarvale");

        assertThat(response.impacts()).extracting(StationResponses.StationImpactResponse::id)
            .containsExactly(
                "reduced-speed-zone-cedarvale",
                "ttc-route-delay-east",
                "ttc-route-delay-west"
            );
        verify(alertDashboardService, never()).dashboardVisiblePlannedClosureTitlesById();
    }

    @Test
    void freshStationSummariesUseLinkedOutageAndAlertStationIds() {
        StationEntity union = new StationEntity("union", "Union", 4311, 3597, true, 10, null);
        StationLineEntity stationLine = new StationLineEntity(
            1L, "union", "line-1", "Northbound / Southbound", 1, true, true
        );

        when(stationRepository.findAllByOrderBySortOrderAscNameAsc()).thenReturn(List.of(union));
        when(stationLineRepository.findAllByOrderByStationIdAscSortOrderAsc()).thenReturn(List.of(stationLine));
        when(ingestionFreshness.isDashboardFresh()).thenReturn(true);
        when(liveReadRepository.findActiveOutageCountsByStationId()).thenReturn(List.of(
            new StationLiveReadRepository.FacilityOutageCount("union", "elevator", 2),
            new StationLiveReadRepository.FacilityOutageCount("union", "escalator", 1)
        ));
        when(liveReadRepository.findStationIdsWithActiveAlerts()).thenReturn(Set.of("union"));

        StationResponses.StationSummaryResponse summary =
            stationService.stationSummaries().stations().getFirst();

        assertThat(summary.accessStatus()).isEqualTo("outage");
        assertThat(summary.accessOutageCounts().elevator()).isEqualTo(2);
        assertThat(summary.accessOutageCounts().escalator()).isEqualTo(1);
        assertThat(summary.hasActiveImpact()).isTrue();
    }

    private StationLiveReadRepository.LinkedAlert linkedAlert(
        String id,
        String severity,
        String description,
        OffsetDateTime updatedAt
    ) {
        return new StationLiveReadRepository.LinkedAlert(
            id,
            "active-alert",
            severity,
            description,
            description,
            updatedAt,
            "Live Alerts"
        );
    }

    @Test
    void staleStationDetailUsesFixtureFallbackWithoutReadingLiveRows() {
        StationEntity union = new StationEntity("union", "Union", 4311, 3597, true, 10, null);
        TransitLineEntity line = new TransitLineEntity("line-1", "1", "Yonge-University", "#F8C300", 1);
        StationLineEntity stationLine = new StationLineEntity(
            1L, "union", "line-1", "Northbound / Southbound", 1, true, true
        );
        StationAccessStatusEntity access = new StationAccessStatusEntity(
            "union",
            "advisory",
            "Fixture elevator advisory.",
            "Fixture seed"
        );

        when(stationRepository.findById("union")).thenReturn(Optional.of(union));
        when(stationLineRepository.findByStationIdOrderBySortOrderAsc("union")).thenReturn(List.of(stationLine));
        when(transitLineRepository.findAllById(List.of("line-1"))).thenReturn(List.of(line));
        when(ingestionFreshness.isDashboardFresh()).thenReturn(false);
        when(accessStatusRepository.findById("union")).thenReturn(Optional.of(access));
        when(impactRepository.findByStationIdOrderBySortOrderAsc("union")).thenReturn(List.of());
        when(arrivalService.arrivalsFor(any(), any())).thenReturn(List.of(
            new ArrivalPrediction("line-1", "Northbound", 2, OffsetDateTime.now(), "Demo estimates", "demo", "2 min")
        ));

        StationResponses.StationDetailResponse response = stationService.stationDetail("union");

        assertThat(response.access().status()).isEqualTo("advisory");
        assertThat(response.access().outages()).isEmpty();
        assertThat(response.impacts()).isEmpty();
        verifyNoInteractions(liveReadRepository);
    }

    @Test
    void stationDetailMarksArrivalsDisruptedWhenServiceImpactExists() {
        StationEntity union = new StationEntity("union", "Union", 4311, 3597, true, 10, null);
        TransitLineEntity line = new TransitLineEntity("line-1", "1", "Yonge-University", "#F8C300", 1);
        StationLineEntity stationLine = new StationLineEntity(
            1L, "union", "line-1", "Northbound / Southbound", 1, true, true
        );
        StationAccessStatusEntity access = new StationAccessStatusEntity(
            "union",
            "normal",
            "No station access advisories in demo data.",
            "Fixture seed"
        );
        StationImpactEntity impact = new StationImpactEntity(
            "union-delay",
            "union",
            "active-alert",
            "delay",
            "Line 1 delay",
            "Longer travel times near Union.",
            "TTC Live Alerts",
            "TTC Live Alerts",
            1
        );

        when(stationRepository.findById("union")).thenReturn(Optional.of(union));
        when(stationLineRepository.findByStationIdOrderBySortOrderAsc("union")).thenReturn(List.of(stationLine));
        when(transitLineRepository.findAllById(List.of("line-1"))).thenReturn(List.of(line));
        when(accessStatusRepository.findById("union")).thenReturn(Optional.of(access));
        when(arrivalService.arrivalsFor(any(), any())).thenReturn(List.of(
            ArrivalPrediction.scheduled("line-1", "Northbound to Finch", 3, OffsetDateTime.now(), "TTC scheduled service")
        ));
        when(ingestionFreshness.isDashboardFresh()).thenReturn(false);
        when(impactRepository.findByStationIdOrderBySortOrderAsc("union")).thenReturn(List.of(impact));

        StationResponses.StationDetailResponse response = stationService.stationDetail("union");

        assertThat(response.arrivalContext().scheduleMayBeDisrupted()).isTrue();
        assertThat(response.arrivalContext().message()).isEqualTo("Schedule may be disrupted");
        assertThat(response.arrivalContext().reason()).contains("Line 1 delay");
        assertThat(response.arrivalContext().severity()).isEqualTo("delay");
    }

    @Test
    void stationDetailDoesNotMarkArrivalsDisruptedForAccessibilityOutageOnly() {
        StationEntity union = new StationEntity("union", "Union", 4311, 3597, true, 10, null);
        TransitLineEntity line = new TransitLineEntity("line-1", "1", "Yonge-University", "#F8C300", 1);
        StationLineEntity stationLine = new StationLineEntity(
            1L, "union", "line-1", "Northbound / Southbound", 1, true, true
        );

        when(stationRepository.findById("union")).thenReturn(Optional.of(union));
        when(stationLineRepository.findByStationIdOrderBySortOrderAsc("union")).thenReturn(List.of(stationLine));
        when(transitLineRepository.findAllById(List.of("line-1"))).thenReturn(List.of(line));
        when(arrivalService.arrivalsFor(any(), any())).thenReturn(List.of(
            ArrivalPrediction.scheduled("line-1", "Northbound to Finch", 3, OffsetDateTime.now(), "TTC scheduled service")
        ));
        when(ingestionFreshness.isDashboardFresh()).thenReturn(true);
        when(liveReadRepository.findActiveAlertsByStationId("union")).thenReturn(List.of());
        when(liveReadRepository.findActiveOutagesByStationId("union")).thenReturn(List.of(
            new StationLiveReadRepository.FacilityOutage(
                "outage-1",
                "elevator",
                "Elevator outage",
                "Elevator unavailable.",
                "Mechanical",
                OffsetDateTime.now()
            )
        ));

        StationResponses.StationDetailResponse response = stationService.stationDetail("union");

        assertThat(response.arrivalContext().scheduleMayBeDisrupted()).isFalse();
        assertThat(response.arrivalContext().message()).isEqualTo("Schedule active");
        assertThat(response.disclaimer()).isEqualTo("Scheduled arrivals use TTC timetable data and are not live train predictions.");
        assertThat(response.disclaimer()).doesNotContain("seeded backend data");
        assertThat(response.disclaimer()).doesNotContain("demo placeholders");
        verifyNoInteractions(alertDashboardService);
    }

    @Test
    void stationDetailReportsMixedLiveAndScheduledArrivalSources() {
        OffsetDateTime now = OffsetDateTime.parse("2026-07-02T10:25:46Z");
        StationEntity finchWest = new StationEntity("finch-west", "Finch West", 2587, 1560, true, 20, null);
        TransitLineEntity line1 = new TransitLineEntity("line-1", "1", "Yonge-University", "#F8C300", 1);
        TransitLineEntity line6 = new TransitLineEntity("line-6", "6", "Finch West", "#D9261C", 6);
        StationLineEntity stationLine1 = new StationLineEntity(
            1L, "finch-west", "line-1", "Northbound / Southbound", 1, true, true
        );
        StationLineEntity stationLine6 = new StationLineEntity(
            2L, "finch-west", "line-6", "Eastbound / Westbound", 2, true, true
        );

        when(stationRepository.findById("finch-west")).thenReturn(Optional.of(finchWest));
        when(stationLineRepository.findByStationIdOrderBySortOrderAsc("finch-west"))
            .thenReturn(List.of(stationLine1, stationLine6));
        when(transitLineRepository.findAllById(List.of("line-1", "line-6"))).thenReturn(List.of(line1, line6));
        when(accessStatusRepository.findById("finch-west")).thenReturn(Optional.empty());
        when(impactRepository.findByStationIdOrderBySortOrderAsc("finch-west")).thenReturn(List.of());
        when(arrivalService.arrivalsFor(any(), any())).thenReturn(List.of(
            ArrivalPrediction.live(
                "line-1",
                "Northbound",
                3,
                now.plusMinutes(3),
                "TTC GTFS-RT subway trip updates"
            ),
            ArrivalPrediction.scheduled(
                "line-6",
                "Eastbound to Finch West",
                8,
                now.plusMinutes(8),
                "TTC scheduled service"
            )
        ));

        StationResponses.StationDetailResponse response = stationService.stationDetail("finch-west");

        assertThat(response.arrivalsSource()).isEqualTo("TTC GTFS-RT subway trip updates / TTC scheduled service");
        assertThat(response.disclaimer()).isEqualTo("Arrival predictions are source-labeled and may be affected by active TTC service alerts.");
    }

    @Test
    void stationDetailCachesStaticTopologyOnSubsequentReads() {
        StationEntity union = new StationEntity("union", "Union", 4311, 3597, true, 10, null, true, false, true, true, true, false);
        TransitLineEntity line = new TransitLineEntity("line-1", "1", "Yonge-University", "#F8C300", 1);
        StationLineEntity stationLine = new StationLineEntity(
            1L, "union", "line-1", "Northbound / Southbound", 1, true, true
        );

        when(stationRepository.findById("union")).thenReturn(Optional.of(union));
        when(stationLineRepository.findByStationIdOrderBySortOrderAsc("union")).thenReturn(List.of(stationLine));
        when(transitLineRepository.findAllById(List.of("line-1"))).thenReturn(List.of(line));
        when(accessStatusRepository.findById("union")).thenReturn(Optional.empty());
        when(impactRepository.findByStationIdOrderBySortOrderAsc("union")).thenReturn(List.of());
        when(arrivalService.arrivalsFor(any(), any())).thenReturn(List.of(
            ArrivalPrediction.scheduled("line-1", "Northbound to Finch", 3, OffsetDateTime.now(), "TTC scheduled service")
        ));

        StationResponses.StationDetailResponse first = stationService.stationDetail("union");
        StationResponses.StationDetailResponse second = stationService.stationDetail("union");

        assertThat(second).isEqualTo(first);
        verify(stationRepository, times(1)).findById("union");
        verify(stationLineRepository, times(1)).findByStationIdOrderBySortOrderAsc("union");
        verify(transitLineRepository, times(1)).findAllById(List.of("line-1"));
        verify(accessStatusRepository, times(2)).findById("union");
        verify(impactRepository, times(2)).findByStationIdOrderBySortOrderAsc("union");
        verify(arrivalService, times(2)).arrivalsFor(any(), any());
        verify(stationNoticeService, times(2)).currentForStation("union");
    }

    @Test
    void stationDetailNeverCachesUnknownStationNotFound() {
        when(stationRepository.findById("missing")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> stationService.stationDetail("missing"))
            .isInstanceOf(StationNotFoundException.class);
        assertThatThrownBy(() -> stationService.stationDetail("missing"))
            .isInstanceOf(StationNotFoundException.class);

        verify(stationRepository, times(2)).findById("missing");
    }
}
