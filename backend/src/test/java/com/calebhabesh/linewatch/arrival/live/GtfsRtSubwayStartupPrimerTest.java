package com.calebhabesh.linewatch.arrival.live;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.arrival.ArrivalProperties;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;

class GtfsRtSubwayStartupPrimerTest {
    private static final OffsetDateTime NOW = OffsetDateTime.parse("2027-01-01T21:00:00Z");
    private static final GtfsRtSubwayArrivalSnapshot EMPTY = GtfsRtSubwayArrivalSnapshot.empty(NOW);
    private static final GtfsRtSubwayArrivalSnapshot TRAINS =
        new GtfsRtSubwayArrivalSnapshot(NOW, NOW, List.of(mock(GtfsRtSubwayStationArrival.class)));

    private final ArrivalProperties properties = new ArrivalProperties();
    private final GtfsRtSubwayArrivalRefreshService refreshService = mock(GtfsRtSubwayArrivalRefreshService.class);
    private final GtfsRtSubwayTrainMarkerService markerService = mock(GtfsRtSubwayTrainMarkerService.class);
    private final GtfsRtSubwayStartupPrimer primer =
        new GtfsRtSubwayStartupPrimer(properties, refreshService, markerService, Duration.ZERO);

    @Test
    void readsTheFeedAndTheSegmentWeightsAtStartup() {
        properties.setProvider(ArrivalProperties.ProviderMode.LIVE);
        when(refreshService.refresh()).thenReturn(TRAINS);

        primer.afterSingletonsInstantiated();

        verify(refreshService, timeout(5_000)).refresh();
        verify(markerService, timeout(5_000)).warmSegmentWeights();
    }

    @Test
    void readsNothingWithoutTheLiveProvider() {
        properties.setProvider(ArrivalProperties.ProviderMode.SCHEDULED);

        primer.afterSingletonsInstantiated();

        verifyNoInteractions(refreshService, markerService);
    }

    @Test
    void readsAgainAfterAFailureOrAnAnswerWithoutTrainsAndStopsOnceItHasTrains() {
        when(refreshService.refresh())
            .thenThrow(new IllegalStateException("feed unavailable"))
            .thenReturn(EMPTY, TRAINS);

        primer.primeFeed();

        verify(refreshService, times(3)).refresh();
    }

    @Test
    void leavesAnEmptyFeedToThePollingJob() {
        when(refreshService.refresh()).thenReturn(EMPTY);

        primer.primeFeed();

        verify(refreshService, times(GtfsRtSubwayStartupPrimer.MAX_FEED_READS)).refresh();
    }

    @Test
    void containsWeightFailures() {
        doThrow(new IllegalStateException("database unavailable")).when(markerService).warmSegmentWeights();

        assertThatCode(primer::primeWeights).doesNotThrowAnyException();
    }
}
