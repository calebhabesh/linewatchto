package com.calebhabesh.linewatch.station;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.alert.AlertDashboardService;
import com.calebhabesh.linewatch.arrival.ArrivalPrediction;
import com.calebhabesh.linewatch.arrival.ArrivalService;
import com.calebhabesh.linewatch.cache.DashboardCacheProperties;
import com.calebhabesh.linewatch.cache.DashboardCacheService;
import com.calebhabesh.linewatch.ingestion.IngestionFreshness;
import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeService;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

class StationDetailImpactCachingTest {
    private static final String PREFIX = "linewatch:dashboard:v1:";
    private static final OffsetDateTime UPDATED_AT = OffsetDateTime.parse("2026-07-22T14:00:00Z");

    private final StationRepository stationRepository = mock(StationRepository.class);
    private final TransitLineRepository transitLineRepository = mock(TransitLineRepository.class);
    private final StationLineRepository stationLineRepository = mock(StationLineRepository.class);
    private final StationAccessStatusRepository accessStatusRepository = mock(StationAccessStatusRepository.class);
    private final StationImpactRepository impactRepository = mock(StationImpactRepository.class);
    private final StationLiveReadRepository liveReadRepository = mock(StationLiveReadRepository.class);
    private final IngestionFreshness ingestionFreshness = mock(IngestionFreshness.class);
    private final ArrivalService arrivalService = mock(ArrivalService.class);
    private final AlertDashboardService alertDashboardService = mock(AlertDashboardService.class);
    private final TtcStationNoticeService stationNoticeService = mock(TtcStationNoticeService.class);

    private final Map<String, String> redisStore = new ConcurrentHashMap<>();
    private final Map<String, Duration> redisTtls = new ConcurrentHashMap<>();
    private final StringRedisTemplate redis = mock(StringRedisTemplate.class);
    @SuppressWarnings("unchecked")
    private final ValueOperations<String, String> valueOps = mock(ValueOperations.class);
    private final ObjectMapper objectMapper = JsonMapper.builder().findAndAddModules().build();
    private final DashboardCacheProperties cacheProperties = new DashboardCacheProperties();

    private DashboardCacheService cacheService;
    private StationService stationService;

    @BeforeEach
    void setUp() {
        cacheProperties.setEnabled(true);
        cacheProperties.setAlertsTtl(Duration.ofSeconds(30));

        lenient().when(redis.opsForValue()).thenReturn(valueOps);
        lenient().when(valueOps.get(anyString())).thenAnswer(inv -> redisStore.get(inv.<String>getArgument(0)));
        lenient().doAnswer(inv -> {
            String key = inv.getArgument(0);
            String value = inv.getArgument(1);
            Duration ttl = inv.getArgument(2);
            redisStore.put(key, value);
            redisTtls.put(key, ttl);
            return null;
        }).when(valueOps).set(anyString(), anyString(), any(Duration.class));
        lenient().when(redis.keys(anyString())).thenAnswer(inv -> {
            String pattern = inv.getArgument(0);
            String prefix = pattern.endsWith("*") ? pattern.substring(0, pattern.length() - 1) : pattern;
            Set<String> matched = new LinkedHashSet<>();
            for (String key : redisStore.keySet()) {
                if (key.startsWith(prefix)) {
                    matched.add(key);
                }
            }
            return matched;
        });
        lenient().when(redis.delete(anyCollection())).thenAnswer(inv -> {
            Collection<String> keys = inv.getArgument(0);
            long removed = 0;
            for (String key : keys) {
                if (redisStore.remove(key) != null) {
                    removed++;
                }
            }
            return removed;
        });

        cacheService = new DashboardCacheService(redis, objectMapper, cacheProperties);
        stationService = new StationService(
            stationRepository,
            transitLineRepository,
            stationLineRepository,
            accessStatusRepository,
            impactRepository,
            liveReadRepository,
            ingestionFreshness,
            arrivalService,
            alertDashboardService,
            stationNoticeService,
            cacheService,
            cacheProperties
        );

        stubStation("finch", "Finch");
        stubStation("sheppard-west", "Sheppard West");
        stubStation("st-george", "St George");
        stubStation("cedarvale", "Cedarvale");
        stubStation("st-clair-west", "St Clair West");

        lenient().when(ingestionFreshness.isDashboardFresh()).thenReturn(true);
        lenient().when(liveReadRepository.findActiveOutagesByStationId(anyString())).thenReturn(List.of());
        lenient().when(stationNoticeService.currentForStation(anyString())).thenReturn(List.of());
        lenient().when(arrivalService.arrivalsFor(anyString(), any())).thenReturn(List.of(
            ArrivalPrediction.scheduled("line-1", "Northbound to Finch", 3, UPDATED_AT.plusMinutes(3), "TTC scheduled service")
        ));
    }

    @Test
    void emptyAlertsNeverInvokeAlertDashboardOrTouchCache() {
        when(liveReadRepository.findActiveAlertsByStationId("finch")).thenReturn(List.of());

        StationResponses.StationDetailResponse response = stationService.stationDetail("finch");

        assertThat(response.impacts()).isEmpty();
        verifyNoInteractions(alertDashboardService);
        assertThat(redisStore).isEmpty();
    }

    @Test
    void plannedClosureOnlyCachesTitlesSkipsReducedSpeedZonesAndRefreshesAfterEviction() {
        var plannedAlert = new StationLiveReadRepository.LinkedAlert(
            "ttc-route-planned-1",
            "planned-closure",
            "planned",
            "Raw short title",
            "Planned track work between St George and Sheppard West.",
            UPDATED_AT
        );
        when(liveReadRepository.findActiveAlertsByStationId("sheppard-west")).thenReturn(List.of(plannedAlert));
        when(liveReadRepository.findActiveAlertsByStationId("st-george")).thenReturn(List.of(plannedAlert));

        AtomicReference<String> currentTitle = new AtomicReference<>("Initial canonical closure title");
        when(alertDashboardService.dashboardVisiblePlannedClosureTitlesById())
            .thenAnswer(inv -> Map.of("ttc-route-planned-1", currentTitle.get()));

        StationResponses.StationDetailResponse first = stationService.stationDetail("sheppard-west");
        StationResponses.StationDetailResponse second = stationService.stationDetail("sheppard-west");
        StationResponses.StationDetailResponse otherStation = stationService.stationDetail("st-george");

        assertThat(first.impacts()).singleElement()
            .extracting(StationResponses.StationImpactResponse::title)
            .isEqualTo("Initial canonical closure title");
        assertThat(second.impacts()).isEqualTo(first.impacts());
        assertThat(otherStation.impacts()).isEqualTo(first.impacts());

        verify(alertDashboardService, times(1)).dashboardVisiblePlannedClosureTitlesById();
        verify(alertDashboardService, never()).reducedSpeedZones();
        assertThat(redisStore).containsOnlyKeys(PREFIX + StationService.PLANNED_CLOSURE_TITLES_CACHE_KEY);
        assertThat(redisTtls.get(PREFIX + StationService.PLANNED_CLOSURE_TITLES_CACHE_KEY))
            .isEqualTo(Duration.ofSeconds(30));

        // Simulate TTC ingestion updating planned closure title and evicting dashboard cache
        currentTitle.set("Updated canonical closure title");
        cacheService.evictDashboard();

        StationResponses.StationDetailResponse afterEviction = stationService.stationDetail("sheppard-west");
        assertThat(afterEviction.impacts()).singleElement()
            .extracting(StationResponses.StationImpactResponse::title)
            .isEqualTo("Updated canonical closure title");
        verify(alertDashboardService, times(2)).dashboardVisiblePlannedClosureTitlesById();
        verify(alertDashboardService, never()).reducedSpeedZones();
    }

    @Test
    void nonPlannedAlertsCacheReducedSpeedZonesSkipPlannedClosuresAndRefreshAfterEviction() {
        var rsz1 = new StationLiveReadRepository.LinkedAlert(
            "ttc-route-rsz-nb", "active-alert", "delay",
            "Trains moving slower than usual.", "Trains moving slower than usual.", UPDATED_AT, "Live Alerts"
        );
        var rsz2 = new StationLiveReadRepository.LinkedAlert(
            "ttc-route-rsz-sb", "active-alert", "delay",
            "Trains moving slower than usual.", "Trains moving slower than usual.", UPDATED_AT.minusMinutes(1), "Live Alerts"
        );
        var delay = new StationLiveReadRepository.LinkedAlert(
            "ttc-route-delay-1", "active-alert", "delay",
            "Signal delay at Cedarvale.", "Signal delay at Cedarvale.", UPDATED_AT.minusMinutes(2), "Live Alerts"
        );
        when(liveReadRepository.findActiveAlertsByStationId("cedarvale")).thenReturn(List.of(rsz1, rsz2, delay));
        when(liveReadRepository.findActiveAlertsByStationId("st-clair-west")).thenReturn(List.of(rsz1, rsz2));

        AtomicReference<List<AlertDashboardService.ReducedSpeedZoneDto>> currentZones = new AtomicReference<>(List.of(
            rszDto("reduced-speed-zone-v1", UPDATED_AT, List.of("ttc-route-rsz-nb", "ttc-route-rsz-sb"))
        ));
        when(alertDashboardService.reducedSpeedZones()).thenAnswer(inv -> currentZones.get());

        StationResponses.StationDetailResponse first = stationService.stationDetail("cedarvale");
        StationResponses.StationDetailResponse second = stationService.stationDetail("cedarvale");
        StationResponses.StationDetailResponse neighbor = stationService.stationDetail("st-clair-west");

        assertThat(first.impacts()).extracting(StationResponses.StationImpactResponse::id)
            .containsExactly("reduced-speed-zone-v1", "ttc-route-delay-1");
        assertThat(second.impacts()).isEqualTo(first.impacts());
        assertThat(neighbor.impacts()).extracting(StationResponses.StationImpactResponse::id)
            .containsExactly("reduced-speed-zone-v1");

        verify(alertDashboardService, times(1)).reducedSpeedZones();
        verify(alertDashboardService, never()).dashboardVisiblePlannedClosureTitlesById();
        assertThat(redisStore).containsOnlyKeys(PREFIX + StationService.REDUCED_SPEED_ZONES_CACHE_KEY);
        assertThat(redisTtls.get(PREFIX + StationService.REDUCED_SPEED_ZONES_CACHE_KEY))
            .isEqualTo(Duration.ofSeconds(30));

        // Evict cache and verify updated RSZ projection is picked up
        currentZones.set(List.of(
            rszDto("reduced-speed-zone-v2", UPDATED_AT.plusMinutes(5), List.of("ttc-route-rsz-nb", "ttc-route-rsz-sb"))
        ));
        cacheService.evictDashboard();

        StationResponses.StationDetailResponse afterEviction = stationService.stationDetail("cedarvale");
        assertThat(afterEviction.impacts()).extracting(StationResponses.StationImpactResponse::id)
            .containsExactly("reduced-speed-zone-v2", "ttc-route-delay-1");
        verify(alertDashboardService, times(2)).reducedSpeedZones();
        verify(alertDashboardService, never()).dashboardVisiblePlannedClosureTitlesById();
    }

    @Test
    void mixedPlannedAndNonPlannedAlertsCacheAndReuseBothProjections() {
        var planned = new StationLiveReadRepository.LinkedAlert(
            "ttc-route-planned-1", "planned-closure", "planned",
            "Weekend closure", "Weekend closure summary", UPDATED_AT
        );
        var rsz = new StationLiveReadRepository.LinkedAlert(
            "ttc-route-rsz-nb", "active-alert", "delay",
            "Slow zone", "Slow zone summary", UPDATED_AT.minusMinutes(1), "Live Alerts"
        );
        when(liveReadRepository.findActiveAlertsByStationId("cedarvale")).thenReturn(List.of(planned, rsz));
        when(alertDashboardService.dashboardVisiblePlannedClosureTitlesById())
            .thenReturn(Map.of("ttc-route-planned-1", "Canonical weekend closure"));
        when(alertDashboardService.reducedSpeedZones())
            .thenReturn(List.of(rszDto("reduced-speed-zone-1", UPDATED_AT, List.of("ttc-route-rsz-nb"))));

        StationResponses.StationDetailResponse first = stationService.stationDetail("cedarvale");
        StationResponses.StationDetailResponse second = stationService.stationDetail("cedarvale");

        assertThat(first.impacts()).extracting(StationResponses.StationImpactResponse::id)
            .containsExactly("ttc-route-planned-1", "reduced-speed-zone-1");
        assertThat(second.impacts()).isEqualTo(first.impacts());
        verify(alertDashboardService, times(1)).dashboardVisiblePlannedClosureTitlesById();
        verify(alertDashboardService, times(1)).reducedSpeedZones();
        assertThat(redisStore).containsOnlyKeys(
            PREFIX + StationService.PLANNED_CLOSURE_TITLES_CACHE_KEY,
            PREFIX + StationService.REDUCED_SPEED_ZONES_CACHE_KEY
        );
    }

    @Test
    void staleIngestionSuppressesLiveImpactsEvenWhenCacheIsWarm() {
        var planned = new StationLiveReadRepository.LinkedAlert(
            "ttc-route-planned-1", "planned-closure", "planned",
            "Weekend closure", "Weekend closure summary", UPDATED_AT
        );
        var rsz = new StationLiveReadRepository.LinkedAlert(
            "ttc-route-rsz-nb", "active-alert", "delay",
            "Slow zone", "Slow zone summary", UPDATED_AT.minusMinutes(1), "Live Alerts"
        );
        when(liveReadRepository.findActiveAlertsByStationId("cedarvale")).thenReturn(List.of(planned, rsz));
        when(alertDashboardService.dashboardVisiblePlannedClosureTitlesById())
            .thenReturn(Map.of("ttc-route-planned-1", "Canonical weekend closure"));
        when(alertDashboardService.reducedSpeedZones())
            .thenReturn(List.of(rszDto("reduced-speed-zone-1", UPDATED_AT, List.of("ttc-route-rsz-nb"))));

        // Warm both cache entries while fresh
        StationResponses.StationDetailResponse fresh = stationService.stationDetail("cedarvale");
        assertThat(fresh.impacts()).hasSize(2);
        assertThat(redisStore).hasSize(2);

        // Ingestion goes stale without cache eviction
        when(ingestionFreshness.isDashboardFresh()).thenReturn(false);
        when(accessStatusRepository.findById("cedarvale")).thenReturn(Optional.empty());
        when(impactRepository.findByStationIdOrderBySortOrderAsc("cedarvale")).thenReturn(List.of());

        StationResponses.StationDetailResponse stale = stationService.stationDetail("cedarvale");

        assertThat(stale.impacts()).isEmpty();
        assertThat(stale.arrivalContext().scheduleMayBeDisrupted()).isFalse();
        verify(liveReadRepository, times(1)).findActiveAlertsByStationId("cedarvale");
    }

    @Test
    void redisOutageFailsOpenToAlertDashboardService() {
        doAnswer(inv -> {
            throw new RedisConnectionFailureException("redis down");
        }).when(redis).opsForValue();

        var planned = new StationLiveReadRepository.LinkedAlert(
            "ttc-route-planned-1", "planned-closure", "planned",
            "Weekend closure", "Weekend closure summary", UPDATED_AT
        );
        when(liveReadRepository.findActiveAlertsByStationId("sheppard-west")).thenReturn(List.of(planned));
        when(alertDashboardService.dashboardVisiblePlannedClosureTitlesById())
            .thenReturn(Map.of("ttc-route-planned-1", "Canonical weekend closure"));

        StationResponses.StationDetailResponse response = stationService.stationDetail("sheppard-west");

        assertThat(response.impacts()).singleElement()
            .extracting(StationResponses.StationImpactResponse::title)
            .isEqualTo("Canonical weekend closure");
        verify(alertDashboardService, times(1)).dashboardVisiblePlannedClosureTitlesById();
        verify(alertDashboardService, never()).reducedSpeedZones();
    }

    private void stubStation(String id, String name) {
        StationEntity entity = new StationEntity(id, name, 3000, 1800, false, 10, null);
        TransitLineEntity line = new TransitLineEntity("line-1", "1", "Yonge-University", "#F8C300", 1);
        StationLineEntity stationLine = new StationLineEntity(1L, id, "line-1", "Northbound / Southbound", 1, true, true);
        lenient().when(stationRepository.findById(id)).thenReturn(Optional.of(entity));
        lenient().when(stationLineRepository.findByStationIdOrderBySortOrderAsc(id)).thenReturn(List.of(stationLine));
        lenient().when(transitLineRepository.findAllById(List.of("line-1"))).thenReturn(List.of(line));
    }

    private static AlertDashboardService.ReducedSpeedZoneDto rszDto(
        String id,
        OffsetDateTime updatedAt,
        List<String> sourceAlertIds
    ) {
        return new AlertDashboardService.ReducedSpeedZoneDto(
            id,
            "line-1",
            "1",
            "Reduced Speed Zone",
            "Cedarvale to St Clair West",
            "Northbound & Southbound",
            "TTC reports reduced speeds on this corridor.",
            updatedAt.minusDays(1),
            updatedAt,
            List.of("line-1-cedarvale-st-clair-west"),
            sourceAlertIds,
            List.of(new AlertDashboardService.DirectionalDetailDto(
                sourceAlertIds.getFirst(),
                "Northbound",
                "St Clair West to Cedarvale",
                "Trains moving slower than usual.",
                null
            )),
            "TTC Live Alerts",
            null,
            null,
            "800m",
            "1.2km",
            "2.1%",
            "15 km/h",
            "40 km/h",
            "Cedarvale ⇄ St Clair West"
        );
    }
}
