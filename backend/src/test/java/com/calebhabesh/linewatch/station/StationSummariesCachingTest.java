package com.calebhabesh.linewatch.station;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.alert.AlertDashboardService;
import com.calebhabesh.linewatch.arrival.ArrivalService;
import com.calebhabesh.linewatch.cache.DashboardCacheProperties;
import com.calebhabesh.linewatch.cache.DashboardCacheService;
import com.calebhabesh.linewatch.ingestion.IngestionFreshness;
import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeService;
import java.time.Duration;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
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

class StationSummariesCachingTest {
    private static final String PREFIX = "linewatch:dashboard:v1:";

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

        StationEntity union = new StationEntity(
            "union", "Union", 4311, 3597, true, 10, null,
            true, false, true, true, true, false
        );
        StationEntity finch = new StationEntity(
            "finch", "Finch", 4311, 1000, false, 20, null,
            true, true, false, false, true, true
        );
        StationEntity kipling = new StationEntity(
            "kipling", "Kipling", 1200, 2600, false, 30, null,
            false, true, true, false, false, true
        );
        StationLineEntity unionLine = new StationLineEntity(1L, "union", "line-1", "NB/SB", 1, true, true);
        StationLineEntity finchLine = new StationLineEntity(2L, "finch", "line-1", "NB/SB", 2, true, true);
        StationLineEntity kiplingLine = new StationLineEntity(3L, "kipling", "line-2", "EB/WB", 1, false, false);

        lenient().when(stationRepository.findAllByOrderBySortOrderAscNameAsc())
            .thenReturn(List.of(union, finch, kipling));
        lenient().when(stationLineRepository.findAllByOrderByStationIdAscSortOrderAsc())
            .thenReturn(List.of(unionLine, finchLine, kiplingLine));
        lenient().when(ingestionFreshness.isDashboardFresh()).thenReturn(true);
        lenient().when(liveReadRepository.findActiveOutageCountsByStationId()).thenReturn(List.of(
            new StationLiveReadRepository.FacilityOutageCount("union", "elevator", 2),
            new StationLiveReadRepository.FacilityOutageCount("union", "escalator", 1)
        ));
        lenient().when(liveReadRepository.findStationIdsWithActiveAlerts()).thenReturn(Set.of("union"));
    }

    @Test
    void repeatedStationSummariesReuseRedisCacheWithAlertsTtlAndRefreshAfterEviction() {
        AtomicReference<Set<String>> activeAlertStations = new AtomicReference<>(Set.of("union"));
        when(liveReadRepository.findStationIdsWithActiveAlerts()).thenAnswer(inv -> activeAlertStations.get());

        StationResponses.StationListResponse first = stationService.stationSummaries();
        StationResponses.StationListResponse second = stationService.stationSummaries();
        StationResponses.StationListResponse third = stationService.stationSummaries(
            false, false, false, false, false, false, false, false, "   ", "  "
        );

        assertThat(second).isEqualTo(first);
        assertThat(third).isEqualTo(first);
        assertThat(second.stations().getFirst()).satisfies(union -> {
            assertThat(union.id()).isEqualTo("union");
            assertThat(union.hasActiveImpact()).isTrue();
            assertThat(union.accessStatus()).isEqualTo("outage");
            assertThat(union.accessOutageCounts().elevator()).isEqualTo(2);
            assertThat(union.accessOutageCounts().escalator()).isEqualTo(1);
            assertThat(union.wheelchairAccessible()).isTrue();
            assertThat(union.hasElevator()).isTrue();
            assertThat(union.hasWashroom()).isTrue();
            assertThat(union.hasParking()).isFalse();
            assertThat(union.hasBicycleLockup()).isTrue();
            assertThat(union.hasBicycleRepair()).isTrue();
            assertThat(union.hasBikeShare()).isTrue();
            assertThat(union.hasPpudo()).isFalse();
        });

        verify(stationRepository, times(1)).findAllByOrderBySortOrderAscNameAsc();
        verify(stationLineRepository, times(1)).findAllByOrderByStationIdAscSortOrderAsc();
        verify(ingestionFreshness, times(1)).isDashboardFresh();
        verify(liveReadRepository, times(1)).findActiveOutageCountsByStationId();
        verify(liveReadRepository, times(1)).findStationIdsWithActiveAlerts();
        assertThat(redisStore).containsOnlyKeys(PREFIX + StationService.STATION_SUMMARIES_CACHE_KEY);
        assertThat(redisTtls.get(PREFIX + StationService.STATION_SUMMARIES_CACHE_KEY))
            .isEqualTo(Duration.ofSeconds(30));

        // Simulate TTC alert ingestion updating alerts and evicting dashboard cache
        activeAlertStations.set(Set.of("finch"));
        cacheService.evictDashboard();

        StationResponses.StationListResponse refreshed = stationService.stationSummaries();
        assertThat(refreshed.stations().get(0).hasActiveImpact()).isFalse();
        assertThat(refreshed.stations().get(1).hasActiveImpact()).isTrue();
        verify(stationRepository, times(2)).findAllByOrderBySortOrderAscNameAsc();
        verify(liveReadRepository, times(2)).findStationIdsWithActiveAlerts();
    }

    @Test
    void filteredStationSummariesReuseCachedUnfilteredListWithoutExtraDbReads() {
        // First call is already filtered — should populate the unfiltered cache once
        StationResponses.StationListResponse parkingOnly =
            stationService.stationSummaries(null, null, null, true, null, null);
        assertThat(parkingOnly.stations()).extracting(StationResponses.StationSummaryResponse::id)
            .containsExactly("finch", "kipling");

        // Subsequent filtered and unfiltered calls must all reuse the same cached list
        StationResponses.StationListResponse wheelchairAndParking =
            stationService.stationSummaries(true, null, null, true, null, null);
        assertThat(wheelchairAndParking.stations()).extracting(StationResponses.StationSummaryResponse::id)
            .containsExactly("finch");

        StationResponses.StationListResponse bicycleRepairOnly =
            stationService.stationSummaries(null, null, null, null, null, true, null, null, null, null);
        assertThat(bicycleRepairOnly.stations()).extracting(StationResponses.StationSummaryResponse::id)
            .containsExactly("union");

        StationResponses.StationListResponse line2Only =
            stationService.stationSummaries(null, null, null, null, "line-2", null);
        assertThat(line2Only.stations()).extracting(StationResponses.StationSummaryResponse::id)
            .containsExactly("kipling");

        StationResponses.StationListResponse queryMatched =
            stationService.stationSummaries(null, null, null, null, null, "  FIN ");
        assertThat(queryMatched.stations()).extracting(StationResponses.StationSummaryResponse::id)
            .containsExactly("finch");

        StationResponses.StationListResponse unfiltered = stationService.stationSummaries();
        assertThat(unfiltered.stations()).extracting(StationResponses.StationSummaryResponse::id)
            .containsExactly("union", "finch", "kipling");

        verify(stationRepository, times(1)).findAllByOrderBySortOrderAscNameAsc();
        verify(stationLineRepository, times(1)).findAllByOrderByStationIdAscSortOrderAsc();
        verify(ingestionFreshness, times(1)).isDashboardFresh();
        verify(liveReadRepository, times(1)).findActiveOutageCountsByStationId();
        verify(liveReadRepository, times(1)).findStationIdsWithActiveAlerts();
        assertThat(redisStore).containsOnlyKeys(PREFIX + StationService.STATION_SUMMARIES_CACHE_KEY);
    }

    @Test
    void redisOutageFailsOpenToRepositoryLoad() {
        doAnswer(inv -> {
            throw new RedisConnectionFailureException("redis down");
        }).when(redis).opsForValue();

        StationResponses.StationListResponse response = stationService.stationSummaries();

        assertThat(response.stations()).extracting(StationResponses.StationSummaryResponse::id)
            .containsExactly("union", "finch", "kipling");
        verify(stationRepository, times(1)).findAllByOrderBySortOrderAscNameAsc();
    }

    @Test
    void tenArgConstructorWithoutCacheLoadsDirectlyOnEveryCall() {
        StationService uncachedService = new StationService(
            stationRepository,
            transitLineRepository,
            stationLineRepository,
            accessStatusRepository,
            impactRepository,
            liveReadRepository,
            ingestionFreshness,
            arrivalService,
            alertDashboardService,
            stationNoticeService
        );

        assertThat(uncachedService.stationSummaries().stations()).hasSize(3);
        assertThat(uncachedService.stationSummaries().stations()).hasSize(3);

        verify(stationRepository, times(2)).findAllByOrderBySortOrderAscNameAsc();
    }
}
