package com.calebhabesh.linewatch.dashboard;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.alert.AlertActivePeriodRepository;
import com.calebhabesh.linewatch.alert.AlertDashboardService;
import com.calebhabesh.linewatch.alert.AlertEntity;
import com.calebhabesh.linewatch.alert.AlertRepository;
import com.calebhabesh.linewatch.alert.AlertSegmentMatcher;
import com.calebhabesh.linewatch.alert.ReducedSpeedZoneProjector;
import com.calebhabesh.linewatch.alert.TtcClosureProjector;
import com.calebhabesh.linewatch.alert.TtcDashboardReadModel;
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
import com.calebhabesh.linewatch.station.LineSegmentEntity;
import com.calebhabesh.linewatch.station.LineSegmentRepository;
import com.calebhabesh.linewatch.station.StationEntity;
import com.calebhabesh.linewatch.station.StationRepository;
import com.calebhabesh.linewatch.station.TransitLineEntity;
import com.calebhabesh.linewatch.station.TransitLineRepository;
import com.calebhabesh.linewatch.status.StatusDashboardService;
import com.calebhabesh.linewatch.status.StatusResponses;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

class TtcDashboardServiceTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-06-01T12:00:00Z"), ZoneOffset.UTC);

    private final AlertDashboardService alertDashboardService = mock(AlertDashboardService.class);
    private final IngestionRunStore ingestionRunStore = mock(IngestionRunStore.class);
    private final IngestionFreshness ingestionFreshness = new IngestionFreshness(
        ingestionRunStore,
        new AlertIngestionProperties(),
        CLOCK
    );

    @Test
    void buildsTtcDashboardResponseFromSubservices() {
        MapResponses.MapResponse map = new MapResponses.MapResponse(List.of(), List.of(), List.of());
        StatusResponses.StatusResponse status = new StatusResponses.StatusResponse(
            new StatusResponses.GeneratedAtDto("8:00 AM", "Jun 1, 2026", true, "succeeded 1 min ago"),
            List.of()
        );
        TtcPerformanceResponses.SnapshotResponse performance = new TtcPerformanceResponses.SnapshotResponse(
            "available", "TTC.ca", "https://www.ttc.ca/", "On-time performance", "June 1, 2026",
            OffsetDateTime.parse("2026-06-01T12:00:00Z"), false, "Performance loaded", List.of()
        );

        when(alertDashboardService.activeAlerts()).thenReturn(List.of());
        when(alertDashboardService.delays()).thenReturn(List.of());
        when(alertDashboardService.reducedSpeedZones()).thenReturn(List.of());
        when(alertDashboardService.plannedClosures()).thenReturn(List.of());

        OffsetDateTime completedAt = OffsetDateTime.parse("2026-06-01T11:59:00Z");
        when(ingestionRunStore.findLatest()).thenReturn(Optional.of(new IngestionRunSnapshot(
            1L, "success", completedAt.minusSeconds(2), completedAt, 5, 5, 0, 0, completedAt, null
        )));

        TtcDashboardService service = new TtcDashboardService(
            () -> map,
            () -> status,
            alertDashboardService,
            () -> performance,
            ingestionFreshness,
            ingestionRunStore
        );

        DashboardResponses.DashboardResponse response = service.dashboard();

        assertThat(response.networkId()).isEqualTo("ttc");
        assertThat(response.availability()).isEqualTo("available");
        assertThat(response.sourceSystems()).containsExactly("ttc-live-alerts", "ttc-scheduled-service");
        assertThat(response.message()).contains("Fresh TTC dashboard data loaded");
        assertThat(response.map()).isSameAs(map);
        assertThat(response.status()).isSameAs(status);
        assertThat(response.performance()).isSameAs(performance);
        assertThat(response.activeAlerts()).isEmpty();
        assertThat(response.delays()).isEmpty();
        assertThat(response.reducedSpeedZones()).isEmpty();
        assertThat(response.plannedClosures()).isEmpty();
    }

    @Test
    void marksDegradedWhenLiveButLatestRunFailed() {
        StatusResponses.StatusResponse status = new StatusResponses.StatusResponse(
            new StatusResponses.GeneratedAtDto("8:00 AM", "Jun 1, 2026", true, "failed"),
            List.of()
        );

        when(ingestionRunStore.findLatest()).thenReturn(Optional.of(new IngestionRunSnapshot(
            2L, "failed", OffsetDateTime.now(CLOCK).minusMinutes(1), OffsetDateTime.now(CLOCK),
            0, 0, 0, 0, null, "timeout"
        )));

        TtcDashboardService service = new TtcDashboardService(
            () -> new MapResponses.MapResponse(List.of(), List.of(), List.of()),
            () -> status,
            alertDashboardService,
            () -> null,
            ingestionFreshness,
            ingestionRunStore
        );

        DashboardResponses.DashboardResponse response = service.dashboard();

        assertThat(response.availability()).isEqualTo("degraded");
        assertThat(response.message()).contains("The latest TTC refresh failed; LineWatchTO is retaining the last successful fresh snapshot.");
    }

    @Test
    void marksUnavailableWhenNotLive() {
        StatusResponses.StatusResponse status = new StatusResponses.StatusResponse(
            new StatusResponses.GeneratedAtDto("8:00 AM", "Jun 1, 2026", false, "not run"),
            List.of()
        );

        TtcDashboardService service = new TtcDashboardService(
            () -> new MapResponses.MapResponse(List.of(), List.of(), List.of()),
            () -> status,
            alertDashboardService,
            () -> null,
            ingestionFreshness,
            ingestionRunStore
        );

        DashboardResponses.DashboardResponse response = service.dashboard();

        assertThat(response.availability()).isEqualTo("unavailable");
        assertThat(response.message()).contains("TTC service-alert data is unavailable");
    }

    @Test
    void calculatesRemainingFreshnessCorrectly() {
        OffsetDateTime completedAt = OffsetDateTime.parse("2026-06-01T11:50:30Z");
        when(ingestionRunStore.findLatestSuccessful()).thenReturn(Optional.of(new IngestionRunSnapshot(
            42L, "success", completedAt.minusSeconds(1), completedAt, 10, 10, 5, 0, completedAt, null
        )));

        TtcDashboardService service = new TtcDashboardService(
            () -> null,
            () -> null,
            alertDashboardService,
            () -> null,
            ingestionFreshness,
            ingestionRunStore
        );

        Optional<Duration> freshness = service.remainingFreshness();
        assertThat(freshness).isPresent();
        assertThat(freshness.get()).isEqualTo(Duration.ofSeconds(30));
    }

    @Test
    void constructorRejectsNullArguments() {
        assertThatThrownBy(() -> new TtcDashboardService(
            null, () -> null, alertDashboardService, () -> null, ingestionFreshness, ingestionRunStore
        )).isInstanceOf(NullPointerException.class);

        assertThatThrownBy(() -> new TtcDashboardService(
            () -> null, null, alertDashboardService, () -> null, ingestionFreshness, ingestionRunStore
        )).isInstanceOf(NullPointerException.class);

        assertThatThrownBy(() -> new TtcDashboardService(
            () -> null, () -> null, null, () -> null, ingestionFreshness, ingestionRunStore
        )).isInstanceOf(NullPointerException.class);

        assertThatThrownBy(() -> new TtcDashboardService(
            () -> null, () -> null, alertDashboardService, null, ingestionFreshness, ingestionRunStore
        )).isInstanceOf(NullPointerException.class);

        assertThatThrownBy(() -> new TtcDashboardService(
            () -> null, () -> null, alertDashboardService, () -> null, null, ingestionRunStore
        )).isInstanceOf(NullPointerException.class);

        assertThatThrownBy(() -> new TtcDashboardService(
            () -> null, () -> null, alertDashboardService, () -> null, ingestionFreshness, null
        )).isInstanceOf(NullPointerException.class);
    }

    @Test
    void autowiredConstructorDelegatesDirectlyToBuildStatusAndBuildMap() {
        MapDashboardService mapService = mock(MapDashboardService.class);
        StatusDashboardService statusService = mock(StatusDashboardService.class);
        TtcPerformanceService performanceService = mock(TtcPerformanceService.class);
        TtcDashboardReadModel readModel = mock(TtcDashboardReadModel.class);

        MapResponses.MapResponse map = new MapResponses.MapResponse(List.of(), List.of(), List.of());
        StatusResponses.StatusResponse status = new StatusResponses.StatusResponse(
            new StatusResponses.GeneratedAtDto("8:00 AM", "Jun 1, 2026", true, "succeeded 1 min ago"),
            List.of()
        );

        OffsetDateTime completedAt = OffsetDateTime.parse("2026-06-01T11:59:00Z");
        IngestionRunSnapshot snapshot = new IngestionRunSnapshot(
            1L, "success", completedAt.minusSeconds(2), completedAt, 5, 5, 0, 0, completedAt, null
        );
        when(ingestionRunStore.findLatestSuccessful()).thenReturn(Optional.of(snapshot));
        when(ingestionRunStore.findLatest()).thenReturn(Optional.of(snapshot));
        when(alertDashboardService.createReadModel(Optional.of(snapshot))).thenReturn(readModel);
        when(statusService.buildStatus(readModel)).thenReturn(status);
        when(mapService.buildMap(readModel)).thenReturn(map);
        when(alertDashboardService.activeAlerts(readModel)).thenReturn(List.of());
        when(alertDashboardService.delays(readModel)).thenReturn(List.of());
        when(alertDashboardService.reducedSpeedZones(readModel)).thenReturn(List.of());
        when(alertDashboardService.plannedClosures(readModel)).thenReturn(List.of());

        TtcDashboardService service = new TtcDashboardService(
            mapService,
            statusService,
            alertDashboardService,
            performanceService,
            ingestionFreshness,
            ingestionRunStore
        );

        DashboardResponses.DashboardResponse response = service.dashboard();

        assertThat(response.status()).isSameAs(status);
        assertThat(response.map()).isSameAs(map);
        verify(ingestionRunStore, times(1)).findLatestSuccessful();
        verify(alertDashboardService, times(1)).createReadModel(Optional.of(snapshot));
        verify(statusService, times(1)).buildStatus(readModel);
        verify(mapService, times(1)).buildMap(readModel);
        verify(statusService, never()).getStatus();
        verify(statusService, never()).getStatus(any());
        verify(mapService, never()).getMap();
        verify(mapService, never()).getMap(any());
    }

    @Test
    void dashboardBuildsStatusAndMapOnceWithoutNestedRedisCacheOrDuplicateRunQueries() {
        AlertRepository alertRepository = mock(AlertRepository.class);
        LineSegmentRepository lineSegmentRepository = mock(LineSegmentRepository.class);
        AlertActivePeriodRepository periodRepository = mock(AlertActivePeriodRepository.class);
        TtcClosureProjector closureProjector = mock(TtcClosureProjector.class);
        ReducedSpeedZoneProjector rszProjector = mock(ReducedSpeedZoneProjector.class);
        StationRepository stationRepository = mock(StationRepository.class);
        TransitLineRepository transitLineRepository = mock(TransitLineRepository.class);
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        @SuppressWarnings("unchecked")
        ValueOperations<String, String> valueOperations = mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(valueOperations);

        DashboardCacheProperties cacheProperties = new DashboardCacheProperties();
        ObjectMapper objectMapper = JsonMapper.builder().findAndAddModules().build();
        DashboardCacheService cacheService = new DashboardCacheService(redis, objectMapper, cacheProperties);

        AlertDashboardService realAlertService = new AlertDashboardService(
            alertRepository,
            lineSegmentRepository,
            new AlertSegmentMatcher(),
            rszProjector,
            ingestionFreshness,
            periodRepository,
            CLOCK,
            closureProjector
        );
        MapDashboardService realMapService = new MapDashboardService(
            stationRepository,
            lineSegmentRepository,
            realAlertService,
            cacheService,
            cacheProperties,
            ingestionFreshness,
            ingestionRunStore
        );
        StatusDashboardService realStatusService = new StatusDashboardService(
            transitLineRepository,
            alertRepository,
            ingestionRunStore,
            ingestionFreshness,
            realAlertService,
            CLOCK,
            cacheService,
            cacheProperties
        );
        TtcPerformanceService performanceService = mock(TtcPerformanceService.class);

        OffsetDateTime completedAt = OffsetDateTime.parse("2026-06-01T11:58:00Z");
        IngestionRunSnapshot snapshot = new IngestionRunSnapshot(
            10L, "success", completedAt.minusSeconds(2), completedAt, 2, 2, 2, 0, completedAt, null
        );
        when(ingestionRunStore.findLatestSuccessful()).thenReturn(Optional.of(snapshot));
        when(ingestionRunStore.findLatest()).thenReturn(Optional.of(snapshot));

        TransitLineEntity line1 = new TransitLineEntity("line-1", "1", "Yonge-University", "#F8C300", 1);
        LineSegmentEntity seg1 = new LineSegmentEntity("seg-1", "line-1", "finch", "sheppard-yonge", null, "M 0 0", 1);
        AlertEntity suspension = new AlertEntity() {};
        ReflectionTestUtils.setField(suspension, "id", "alt-susp-1");
        ReflectionTestUtils.setField(suspension, "type", AlertDashboardService.ACTIVE_ALERT_TYPE);
        ReflectionTestUtils.setField(suspension, "severity", "suspension");
        ReflectionTestUtils.setField(suspension, "impactKind", "suspension");
        ReflectionTestUtils.setField(suspension, "title", "No service between Finch and Sheppard-Yonge");
        ReflectionTestUtils.setField(suspension, "description", "Signal issue");
        ReflectionTestUtils.setField(suspension, "active", true);
        ReflectionTestUtils.setField(suspension, "startStationId", "finch");
        ReflectionTestUtils.setField(suspension, "endStationId", "sheppard-yonge");
        ReflectionTestUtils.setField(suspension, "activePeriodStart", OffsetDateTime.now(CLOCK).minusMinutes(10));
        ReflectionTestUtils.setField(suspension, "sourceUpdatedAt", OffsetDateTime.now(CLOCK).minusMinutes(3));
        ReflectionTestUtils.setField(suspension, "line", line1);

        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(seg1));
        when(alertRepository.findByActiveTrueAndType(AlertDashboardService.ACTIVE_ALERT_TYPE))
            .thenReturn(List.of(suspension));
        when(alertRepository.findByActiveTrueAndType(AlertDashboardService.PLANNED_CLOSURE_TYPE))
            .thenReturn(List.of());
        when(rszProjector.project(any(), any()))
            .thenReturn(new ReducedSpeedZoneProjector.Projection(List.of(), Map.of()));
        when(stationRepository.findAllByOrderBySortOrderAscNameAsc()).thenReturn(List.of(
            new StationEntity("finch", "Finch", 100, 100, false, 1, null),
            new StationEntity("sheppard-yonge", "Sheppard-Yonge", 100, 140, true, 2, null)
        ));
        when(transitLineRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(line1));

        TtcDashboardService service = new TtcDashboardService(
            realMapService,
            realStatusService,
            realAlertService,
            performanceService,
            ingestionFreshness,
            ingestionRunStore
        );

        DashboardResponses.DashboardResponse response = service.dashboard();

        // Exactly one findLatestSuccessful() query (not 3) and zero nested Redis GET/SET calls for "status"/"map"
        verify(ingestionRunStore, times(1)).findLatestSuccessful();
        verifyNoInteractions(valueOperations);
        verify(redis, never()).opsForValue();

        // Output is byte-for-byte identical to building status and map via standalone builders
        StatusResponses.StatusResponse expectedStatus = realStatusService.buildStatus();
        MapResponses.MapResponse expectedMap = realMapService.buildMap();
        assertThat(objectMapper.writeValueAsString(response.status()))
            .isEqualTo(objectMapper.writeValueAsString(expectedStatus));
        assertThat(objectMapper.writeValueAsString(response.map()))
            .isEqualTo(objectMapper.writeValueAsString(expectedMap));
    }
}
