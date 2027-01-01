package com.calebhabesh.linewatch.dashboard;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.alert.AlertDashboardService;
import com.calebhabesh.linewatch.cache.DashboardCacheProperties;
import com.calebhabesh.linewatch.cache.DashboardCacheService;
import com.calebhabesh.linewatch.ingestion.AlertIngestionProperties;
import com.calebhabesh.linewatch.ingestion.IngestionFreshness;
import com.calebhabesh.linewatch.ingestion.IngestionRunSnapshot;
import com.calebhabesh.linewatch.ingestion.IngestionRunStore;
import com.calebhabesh.linewatch.map.MapDashboardService;
import com.calebhabesh.linewatch.map.MapResponses;
import com.calebhabesh.linewatch.performance.TtcPerformanceResponses;
import com.calebhabesh.linewatch.performance.TtcPerformanceService;
import com.calebhabesh.linewatch.regional.RegionalDashboardService;
import com.calebhabesh.linewatch.status.StatusDashboardService;
import com.calebhabesh.linewatch.status.StatusResponses;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class DashboardControllerTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-06-01T12:00:00Z"), ZoneOffset.UTC);

    private final MapDashboardService mapDashboardService = mock(MapDashboardService.class);
    private final StatusDashboardService statusDashboardService = mock(StatusDashboardService.class);
    private final AlertDashboardService alertDashboardService = mock(AlertDashboardService.class);
    private final TtcPerformanceService performanceService = mock(TtcPerformanceService.class);
    private final DashboardCacheService cache = mock(DashboardCacheService.class);
    private final DashboardCacheProperties cacheProperties = new DashboardCacheProperties();
    private final IngestionRunStore ingestionRunStore = mock(IngestionRunStore.class);
    private final RegionalDashboardService regionalDashboardService = mock(RegionalDashboardService.class);
    private final IngestionFreshness ingestionFreshness = new IngestionFreshness(
        ingestionRunStore,
        new AlertIngestionProperties(),
        CLOCK
    );
    private final DashboardController controller = new DashboardController(
        new TtcDashboardService(
            mapDashboardService,
            statusDashboardService,
            alertDashboardService,
            performanceService,
            ingestionFreshness,
            ingestionRunStore
        ),
        regionalDashboardService,
        cache,
        cacheProperties
    );

    @BeforeEach
    void setUp() {
        when(cache.getOrCompute(any(), any(), any(), any())).thenAnswer(invocation -> {
            java.util.function.Supplier<?> supplier = invocation.getArgument(3);
            return supplier.get();
        });
    }

    @Test
    void returnsCombinedPublicDashboardPayload() {
        MapResponses.MapResponse map = new MapResponses.MapResponse(List.of(), List.of(), List.of());
        StatusResponses.StatusResponse status = new StatusResponses.StatusResponse(
            new StatusResponses.GeneratedAtDto("8:00 AM", "Jun 1, 2026", true, "2 minutes ago"),
            List.of()
        );
        TtcPerformanceResponses.SnapshotResponse performance = new TtcPerformanceResponses.SnapshotResponse(
            "disabled",
            "TTC.ca",
            "https://www.ttc.ca/",
            "On-time performance",
            "Disabled",
            null,
            false,
            "Performance metrics disabled.",
            List.of()
        );

        when(mapDashboardService.buildMap(any())).thenReturn(map);
        when(statusDashboardService.buildStatus(any())).thenReturn(status);
        when(alertDashboardService.activeAlerts()).thenReturn(List.of());
        when(alertDashboardService.delays()).thenReturn(List.of());
        when(alertDashboardService.reducedSpeedZones()).thenReturn(List.of());
        when(alertDashboardService.plannedClosures()).thenReturn(List.of());
        when(performanceService.performance()).thenReturn(performance);

        DashboardResponses.DashboardResponse response = controller.dashboard("ttc");

        assertThat(response.networkId()).isEqualTo("ttc");
        assertThat(response.map()).isSameAs(map);
        assertThat(response.status()).isSameAs(status);
        assertThat(response.activeAlerts()).isEmpty();
        assertThat(response.delays()).isEmpty();
        assertThat(response.reducedSpeedZones()).isEmpty();
        assertThat(response.plannedClosures()).isEmpty();
        assertThat(response.performance()).isSameAs(performance);
    }

    @Test
    void cachesAggregatePayloadWithFreshnessBoundedTtl() {
        OffsetDateTime started = OffsetDateTime.parse("2026-06-01T11:59:30Z");
        when(ingestionRunStore.findLatestSuccessful()).thenReturn(Optional.of(new IngestionRunSnapshot(
            42L,
            "success",
            started,
            started.plusSeconds(1),
            10,
            10,
            5,
            0,
            started,
            null
        )));
        when(mapDashboardService.buildMap(any())).thenReturn(new MapResponses.MapResponse(List.of(), List.of(), List.of()));
        when(statusDashboardService.buildStatus(any())).thenReturn(new StatusResponses.StatusResponse(
            new StatusResponses.GeneratedAtDto("8:00 AM", "Jun 1, 2026", true, "30 seconds ago"),
            List.of()
        ));
        when(performanceService.performance()).thenReturn(new TtcPerformanceResponses.SnapshotResponse(
            "disabled",
            "TTC.ca",
            "https://www.ttc.ca/",
            "On-time performance",
            "Disabled",
            null,
            false,
            "Performance metrics disabled.",
            List.of()
        ));

        controller.dashboard("ttc");

        verify(cache).getOrCompute(
            org.mockito.ArgumentMatchers.eq("dashboard:full:ttc"),
            any(),
            org.mockito.ArgumentMatchers.eq(Duration.ofSeconds(30)),
            any()
        );
    }
}
