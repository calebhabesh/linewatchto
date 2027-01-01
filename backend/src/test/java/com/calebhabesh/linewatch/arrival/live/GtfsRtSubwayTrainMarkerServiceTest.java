package com.calebhabesh.linewatch.arrival.live;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.arrival.ArrivalProperties;
import com.calebhabesh.linewatch.commute.CommuteTravelTimeRepository;
import com.calebhabesh.linewatch.station.LineSegmentEntity;
import com.calebhabesh.linewatch.station.LineSegmentRepository;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class GtfsRtSubwayTrainMarkerServiceTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-07-02T10:00:00Z"), ZoneOffset.UTC);

    private ArrivalProperties properties;
    private GtfsRtSubwayArrivalCache cache;
    private LineSegmentRepository lineSegmentRepository;
    private CommuteTravelTimeRepository travelTimeRepository;
    private GtfsRtSubwayTrainMarkerService service;

    @BeforeEach
    void setUp() {
        properties = new ArrivalProperties();
        properties.setProvider(ArrivalProperties.ProviderMode.LIVE);
        properties.setScheduleHorizon(java.time.Duration.ofMinutes(90));
        cache = new GtfsRtSubwayArrivalCache(properties, CLOCK);
        lineSegmentRepository = mock(LineSegmentRepository.class);
        travelTimeRepository = mock(CommuteTravelTimeRepository.class);
        service = new GtfsRtSubwayTrainMarkerService(
            cache,
            lineSegmentRepository,
            travelTimeRepository,
            properties,
            CLOCK,
            new SubwayOperatingWindow(CLOCK)
        );
    }

    @Test
    void estimatesMarkerBetweenPreviousTopologyStationAndNextPredictedStop() {
        OffsetDateTime now = OffsetDateTime.now(CLOCK);
        cache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(10), now.minusSeconds(8), List.of(
            new GtfsRtSubwayStationArrival(
                "bay",
                "line-2",
                "Eastbound",
                now.plusSeconds(80),
                null,
                "232",
                "126789",
                "13753",
                19,
                16
            )
        )));
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(
            segment("line-2-st-george-bay", "line-2", "st-george", "bay", 315, "eastbound")
        ));
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("active-import-42");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of(
            "line-2-st-george-bay",
            new CommuteTravelTimeRepository.SegmentTravelTime("line-2-st-george-bay", 120, 25, CommuteTravelTimeRepository.GTFS_SOURCE)
        ));
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of());

        EstimatedTrainMarkerSnapshot snapshot = service.estimatedMarkers();

        assertThat(snapshot.fresh()).isTrue();
        assertThat(snapshot.source()).isEqualTo("TTC GTFS-RT subway trip updates");
        assertThat(snapshot.markers()).singleElement().satisfies(marker -> {
            assertThat(marker.id()).isEqualTo("line-2:126789:232:eastbound:bay");
            assertThat(marker.lineId()).isEqualTo("line-2");
            assertThat(marker.direction()).isEqualTo("Eastbound");
            assertThat(marker.travelDirection()).isEqualTo("forward");
            assertThat(marker.segmentId()).isEqualTo("line-2-st-george-bay");
            assertThat(marker.fromStationId()).isEqualTo("st-george");
            assertThat(marker.toStationId()).isEqualTo("bay");
            assertThat(marker.nextStationId()).isEqualTo("bay");
            assertThat(marker.progress()).isBetween(0.32, 0.34);
            assertThat(marker.segmentTravelSeconds()).isEqualTo(120);
            assertThat(marker.predictedAt()).isEqualTo(now.plusSeconds(80));
            assertThat(marker.vehicleId()).isEqualTo("232");
            assertThat(marker.tripId()).isEqualTo("126789");
        });
    }

    @Test
    void collapsesConflictingDirectionRowsForTheSameVehicle() {
        OffsetDateTime now = OffsetDateTime.now(CLOCK);
        cache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(10), now.minusSeconds(8), List.of(
            new GtfsRtSubwayStationArrival(
                "north-york-centre",
                "line-1",
                "Northbound",
                now.plusSeconds(80),
                null,
                "5",
                "131599829",
                "stop-north-york-centre-nb",
                117,
                400
            ),
            new GtfsRtSubwayStationArrival(
                "north-york-centre",
                "line-1",
                "Southbound",
                now.plusSeconds(85),
                null,
                "5",
                "131599829",
                "stop-north-york-centre-sb",
                5,
                400
            )
        )));
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(
            segment("line-1-sheppard-yonge-north-york-centre", "line-1", "sheppard-yonge", "north-york-centre", 330, "northbound"),
            segment("line-1-north-york-centre-finch", "line-1", "north-york-centre", "finch", 331, "northbound")
        ));
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("active-import-42");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of());
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of());

        EstimatedTrainMarkerSnapshot snapshot = service.estimatedMarkers();

        assertThat(snapshot.markers()).singleElement()
            .extracting(EstimatedTrainMarker::vehicleId).isEqualTo("5");
    }

    @Test
    void usesShorterMarkerHorizonThanStationArrivalHorizon() {
        OffsetDateTime now = OffsetDateTime.now(CLOCK);
        cache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(10), now.minusSeconds(8), List.of(
            new GtfsRtSubwayStationArrival(
                "bay",
                "line-2",
                "Eastbound",
                now.plusSeconds(80),
                null,
                "232",
                "near-trip",
                "13753",
                19,
                16
            ),
            new GtfsRtSubwayStationArrival(
                "bay",
                "line-2",
                "Eastbound",
                now.plusMinutes(30),
                null,
                "233",
                "far-trip",
                "13753",
                19,
                16
            )
        )));
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(
            segment("line-2-st-george-bay", "line-2", "st-george", "bay", 315, "eastbound")
        ));
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("active-import-42");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of(
            "line-2-st-george-bay",
            new CommuteTravelTimeRepository.SegmentTravelTime("line-2-st-george-bay", 120, 25, CommuteTravelTimeRepository.GTFS_SOURCE)
        ));
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of());

        EstimatedTrainMarkerSnapshot snapshot = service.estimatedMarkers();

        assertThat(properties.getScheduleHorizon()).isEqualTo(java.time.Duration.ofMinutes(90));
        assertThat(snapshot.markers()).singleElement().satisfies(marker -> {
            assertThat(marker.tripId()).isEqualTo("near-trip");
            assertThat(marker.predictedAt()).isEqualTo(now.plusSeconds(80));
        });
    }

    @Test
    void returnsNoMarkersWhenLiveProviderIsDisabled() {
        properties.setProvider(ArrivalProperties.ProviderMode.SCHEDULED);
        cache.replace(new GtfsRtSubwayArrivalSnapshot(OffsetDateTime.now(CLOCK), OffsetDateTime.now(CLOCK), List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", OffsetDateTime.now(CLOCK).plusSeconds(80), "232", "126789", "13753")
        )));

        EstimatedTrainMarkerSnapshot snapshot = service.estimatedMarkers();

        assertThat(snapshot.fresh()).isFalse();
        assertThat(snapshot.markers()).isEmpty();
        assertThat(snapshot.message()).isEqualTo("Live GTFS-RT train markers are disabled.");
    }

    @Test
    void returnsNoMarkersWhileSubwayOperatingWindowIsClosed() {
        Clock closedClock = Clock.fixed(Instant.parse("2026-07-03T06:20:00Z"), ZoneOffset.UTC);
        GtfsRtSubwayArrivalCache closedCache = new GtfsRtSubwayArrivalCache(properties, closedClock);
        OffsetDateTime now = OffsetDateTime.now(closedClock);
        closedCache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(10), now.minusSeconds(8), List.of(
            new GtfsRtSubwayStationArrival(
                "bay",
                "line-2",
                "Eastbound",
                now.plusSeconds(80),
                null,
                "232",
                "126789",
                "13753",
                19,
                16
            )
        )));
        GtfsRtSubwayTrainMarkerService closedService = new GtfsRtSubwayTrainMarkerService(
            closedCache,
            lineSegmentRepository,
            travelTimeRepository,
            properties,
            closedClock,
            new SubwayOperatingWindow(closedClock)
        );

        EstimatedTrainMarkerSnapshot snapshot = closedService.estimatedMarkers();

        assertThat(snapshot.fresh()).isFalse();
        assertThat(snapshot.markers()).isEmpty();
        assertThat(snapshot.message()).isEqualTo(
            "Subway service is outside scheduled operating hours; estimated train markers are hidden until service resumes."
        );
        verifyNoInteractions(lineSegmentRepository, travelTimeRepository);
    }

    @Test
    void reusesComputedMarkerSnapshotForRepeatedRequestsWithinShortWindow() {
        OffsetDateTime now = OffsetDateTime.now(CLOCK);
        cache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(10), now.minusSeconds(8), List.of(
            new GtfsRtSubwayStationArrival(
                "bay",
                "line-2",
                "Eastbound",
                now.plusSeconds(80),
                null,
                "232",
                "126789",
                "13753",
                19,
                16
            )
        )));
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(
            segment("line-2-st-george-bay", "line-2", "st-george", "bay", 315, "eastbound")
        ));
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("active-import-42");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of(
            "line-2-st-george-bay",
            new CommuteTravelTimeRepository.SegmentTravelTime("line-2-st-george-bay", 120, 25, CommuteTravelTimeRepository.GTFS_SOURCE)
        ));
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of());

        EstimatedTrainMarkerSnapshot first = service.estimatedMarkers();
        EstimatedTrainMarkerSnapshot second = service.estimatedMarkers();

        assertThat(first.markers()).hasSize(1);
        assertThat(second.markers()).isEqualTo(first.markers());
        verify(lineSegmentRepository, times(1)).findAllByOrderBySortOrderAsc();
        verify(travelTimeRepository, times(1)).activeScheduleSignature();
        verify(travelTimeRepository, times(1)).findSeededFallbackSegmentWeights();
        verify(travelTimeRepository, times(1)).findActiveScheduledSegmentWeights();
    }

    @Test
    void recomputesMarkerSnapshotAfterOneSecondCacheWindow() {
        MutableClock mutableClock = new MutableClock(Instant.parse("2026-07-02T10:00:00Z"), ZoneOffset.UTC);
        GtfsRtSubwayArrivalCache mutableCache = new GtfsRtSubwayArrivalCache(properties, mutableClock);
        GtfsRtSubwayTrainMarkerService mutableService = new GtfsRtSubwayTrainMarkerService(
            mutableCache,
            lineSegmentRepository,
            travelTimeRepository,
            properties,
            mutableClock,
            new SubwayOperatingWindow(mutableClock)
        );
        OffsetDateTime now = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(10), now.minusSeconds(8), List.of(
            new GtfsRtSubwayStationArrival(
                "bay",
                "line-2",
                "Eastbound",
                now.plusSeconds(80),
                null,
                "232",
                "126789",
                "13753",
                19,
                16
            )
        )));
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(
            segment("line-2-st-george-bay", "line-2", "st-george", "bay", 315, "eastbound")
        ));
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("active-import-42");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of(
            "line-2-st-george-bay",
            new CommuteTravelTimeRepository.SegmentTravelTime("line-2-st-george-bay", 120, 25, CommuteTravelTimeRepository.GTFS_SOURCE)
        ));
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of());

        EstimatedTrainMarkerSnapshot first = mutableService.estimatedMarkers();
        mutableClock.advance(Duration.ofSeconds(2));
        EstimatedTrainMarkerSnapshot second = mutableService.estimatedMarkers();

        assertThat(first.markers()).hasSize(1);
        assertThat(second.generatedAt()).isEqualTo(now.plusSeconds(2));
        assertThat(second.markers().getFirst().updatedAt()).isEqualTo(now.plusSeconds(2));
        assertThat(second.markers().getFirst().progress()).isGreaterThan(first.markers().getFirst().progress());
        verify(lineSegmentRepository, times(1)).findAllByOrderBySortOrderAsc();
        verify(travelTimeRepository, times(1)).activeScheduleSignature();
    }

    @Test
    void recomputesMarkerSnapshotWhenLiveFeedTimestampChanges() {
        OffsetDateTime now = OffsetDateTime.now(CLOCK);
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(
            segment("line-2-st-george-bay", "line-2", "st-george", "bay", 315, "eastbound")
        ));
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("active-import-42");
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of());
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of(
            "line-2-st-george-bay",
            new CommuteTravelTimeRepository.SegmentTravelTime("line-2-st-george-bay", 120, 25, CommuteTravelTimeRepository.GTFS_SOURCE)
        ));
        cache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(20), now.minusSeconds(18), List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", now.plusSeconds(80), "232", "trip-a", "13753")
        )));

        EstimatedTrainMarkerSnapshot first = service.estimatedMarkers();
        cache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(10), now.minusSeconds(8), List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", now.plusSeconds(60), "233", "trip-b", "13753")
        )));
        EstimatedTrainMarkerSnapshot second = service.estimatedMarkers();

        assertThat(first.markers()).singleElement().extracting(EstimatedTrainMarker::vehicleId).isEqualTo("232");
        assertThat(second.markers()).extracting(EstimatedTrainMarker::vehicleId).containsExactlyInAnyOrder("232", "233");
        verify(lineSegmentRepository, times(1)).findAllByOrderBySortOrderAsc();
        verify(travelTimeRepository, times(1)).activeScheduleSignature();
        verify(travelTimeRepository, times(1)).findSeededFallbackSegmentWeights();
        verify(travelTimeRepository, times(1)).findActiveScheduledSegmentWeights();
    }

    @Test
    void retainsLastSeenMarkerAcrossBriefFeedGap() {
        MutableClock mutableClock = new MutableClock(Instant.parse("2026-07-02T10:00:00Z"), ZoneOffset.UTC);
        GtfsRtSubwayArrivalCache mutableCache = new GtfsRtSubwayArrivalCache(properties, mutableClock);
        GtfsRtSubwayTrainMarkerService mutableService = new GtfsRtSubwayTrainMarkerService(
            mutableCache,
            lineSegmentRepository,
            travelTimeRepository,
            properties,
            mutableClock,
            new SubwayOperatingWindow(mutableClock)
        );
        OffsetDateTime now = OffsetDateTime.now(mutableClock);
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(
            segment("line-2-st-george-bay", "line-2", "st-george", "bay", 315, "eastbound")
        ));
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("active-import-42");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of(
            "line-2-st-george-bay",
            new CommuteTravelTimeRepository.SegmentTravelTime("line-2-st-george-bay", 120, 25, CommuteTravelTimeRepository.GTFS_SOURCE)
        ));
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of());
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(10), now.minusSeconds(8), List.of(
            new GtfsRtSubwayStationArrival(
                "bay",
                "line-2",
                "Eastbound",
                now.plusSeconds(80),
                null,
                "232",
                "126789",
                "13753",
                19,
                16
            )
        )));
        EstimatedTrainMarkerSnapshot first = mutableService.estimatedMarkers();

        mutableClock.advance(Duration.ofSeconds(10));
        OffsetDateTime gapNow = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(gapNow.minusSeconds(1), gapNow, List.of()));
        EstimatedTrainMarkerSnapshot duringGap = mutableService.estimatedMarkers();

        assertThat(first.markers()).singleElement().extracting(EstimatedTrainMarker::vehicleId).isEqualTo("232");
        assertThat(duringGap.markers()).singleElement().satisfies(marker -> {
            assertThat(marker.id()).isEqualTo("line-2:126789:232:eastbound:bay");
            assertThat(marker.updatedAt()).isEqualTo(now);
        });

        mutableClock.advance(Duration.ofSeconds(21));
        OffsetDateTime expiredAt = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(expiredAt.minusSeconds(1), expiredAt, List.of()));

        assertThat(mutableService.estimatedMarkers().markers()).isEmpty();
    }

    @Test
    void usesVehicleIdentityToAvoidDuplicatingAReassignedTrip() {
        MutableClock mutableClock = new MutableClock(Instant.parse("2026-07-02T10:00:00Z"), ZoneOffset.UTC);
        GtfsRtSubwayArrivalCache mutableCache = new GtfsRtSubwayArrivalCache(properties, mutableClock);
        GtfsRtSubwayTrainMarkerService mutableService = new GtfsRtSubwayTrainMarkerService(
            mutableCache, lineSegmentRepository, travelTimeRepository, properties, mutableClock,
            new SubwayOperatingWindow(mutableClock)
        );
        OffsetDateTime now = OffsetDateTime.now(mutableClock);
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(
            segment("line-2-st-george-bay", "line-2", "st-george", "bay", 315, "eastbound")
        ));
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("active-import-42");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of());
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of());
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(1), now, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", now.plusSeconds(80), "232", "trip-a", "13753")
        )));
        EstimatedTrainMarker firstMarker = mutableService.estimatedMarkers().markers().getFirst();

        mutableClock.advance(Duration.ofSeconds(2));
        OffsetDateTime next = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(next.minusSeconds(1), next, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", next.plusSeconds(100), "232", "trip-b", "13753")
        )));

        assertThat(mutableService.estimatedMarkers().markers()).singleElement().satisfies(marker -> {
            assertThat(marker.tripId()).isEqualTo("trip-b");
            assertThat(marker.progress()).isEqualTo(firstMarker.progress());
        });
    }

    @Test
    void skipsAmbiguousNextStationPlacement() {
        OffsetDateTime now = OffsetDateTime.now(CLOCK);
        cache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(10), now.minusSeconds(8), List.of(
            new GtfsRtSubwayStationArrival("union", "line-1", "Southbound", now.plusSeconds(60), "999", "trip-union", "stop-union")
        )));
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(
            segment("line-1-st-andrew-union", "line-1", "st-andrew", "union", 220, "southbound"),
            segment("line-1-king-union", "line-1", "king", "union", 221, "southbound")
        ));
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("no-active-gtfs-import");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of());
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of());

        EstimatedTrainMarkerSnapshot snapshot = service.estimatedMarkers();

        assertThat(snapshot.fresh()).isTrue();
        assertThat(snapshot.markers()).isEmpty();
    }

    @Test
    void placesUnionLoopMarkerWhenFollowingStopIdentifiesIncomingBranch() {
        OffsetDateTime now = OffsetDateTime.now(CLOCK);
        cache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(10), now.minusSeconds(8), List.of(
            new GtfsRtSubwayStationArrival(
                "union",
                "line-1",
                "Northbound",
                now.plusSeconds(60),
                null,
                "999",
                "trip-union",
                "stop-union",
                21,
                243
            ),
            new GtfsRtSubwayStationArrival(
                "king",
                "line-1",
                "Northbound",
                now.plusSeconds(150),
                null,
                "999",
                "trip-union",
                "stop-king",
                22,
                431
            )
        )));
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(
            segment("line-1-st-andrew-union", "line-1", "st-andrew", "union", 220, "southbound"),
            segment("line-1-king-union", "line-1", "king", "union", 221, "southbound")
        ));
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("no-active-gtfs-import");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of());
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of());

        EstimatedTrainMarkerSnapshot snapshot = service.estimatedMarkers();

        assertThat(snapshot.fresh()).isTrue();
        assertThat(snapshot.markers()).singleElement().satisfies(marker -> {
            assertThat(marker.segmentId()).isEqualTo("line-1-st-andrew-union");
            assertThat(marker.fromStationId()).isEqualTo("st-andrew");
            assertThat(marker.toStationId()).isEqualTo("union");
            assertThat(marker.nextStationId()).isEqualTo("union");
            assertThat(marker.travelDirection()).isEqualTo("forward");
        });
    }

    @Test
    void warmsSegmentWeightsWithoutComputingMarkers() {
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("active-import-42");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of());
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of());

        service.warmSegmentWeights();
        service.warmSegmentWeights();

        verifyNoInteractions(lineSegmentRepository);
        verify(travelTimeRepository, times(2)).activeScheduleSignature();
        verify(travelTimeRepository, times(1)).findSeededFallbackSegmentWeights();
        verify(travelTimeRepository, times(1)).findActiveScheduledSegmentWeights();
    }

    @Test
    void cachesStaticLineSegmentsAndSkipsScheduleSignatureRecheckWithinSixtySeconds() {
        MutableClock mutableClock = new MutableClock(Instant.parse("2026-07-02T10:00:00Z"), ZoneOffset.UTC);
        GtfsRtSubwayArrivalCache mutableCache = new GtfsRtSubwayArrivalCache(properties, mutableClock);
        GtfsRtSubwayTrainMarkerService mutableService = new GtfsRtSubwayTrainMarkerService(
            mutableCache, lineSegmentRepository, travelTimeRepository, properties, mutableClock,
            new SubwayOperatingWindow(mutableClock)
        );
        stubBaySegment();
        OffsetDateTime start = OffsetDateTime.now(mutableClock);

        EstimatedTrainMarkerSnapshot last = null;
        for (int second = 0; second < 60; second += 2) {
            if (second > 0) {
                mutableClock.advance(Duration.ofSeconds(2));
            }
            OffsetDateTime now = OffsetDateTime.now(mutableClock);
            mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(1), now, List.of(
                new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", start.plusSeconds(110), null,
                    "232", "126789", "13753", 19, 16)
            )));
            last = mutableService.estimatedMarkers();
        }

        assertThat(last).isNotNull();
        assertThat(last.generatedAt()).isEqualTo(start.plusSeconds(58));
        assertThat(last.markers()).singleElement().satisfies(marker -> {
            assertThat(marker.segmentId()).isEqualTo("line-2-st-george-bay");
            assertThat(marker.segmentTravelSeconds()).isEqualTo(120);
        });
        verify(lineSegmentRepository, times(1)).findAllByOrderBySortOrderAsc();
        verify(travelTimeRepository, times(1)).activeScheduleSignature();
        verify(travelTimeRepository, times(1)).findSeededFallbackSegmentWeights();
        verify(travelTimeRepository, times(1)).findActiveScheduledSegmentWeights();
    }

    @Test
    void rechecksScheduleSignatureAfterSixtySecondsAndReloadsWhenScheduleChanges() {
        MutableClock mutableClock = new MutableClock(Instant.parse("2026-07-02T10:00:00Z"), ZoneOffset.UTC);
        GtfsRtSubwayArrivalCache mutableCache = new GtfsRtSubwayArrivalCache(properties, mutableClock);
        GtfsRtSubwayTrainMarkerService mutableService = new GtfsRtSubwayTrainMarkerService(
            mutableCache, lineSegmentRepository, travelTimeRepository, properties, mutableClock,
            new SubwayOperatingWindow(mutableClock)
        );
        stubBaySegment();
        OffsetDateTime start = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(start.minusSeconds(1), start, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", start.plusSeconds(100), null,
                "232", "126789", "13753", 19, 16)
        )));

        EstimatedTrainMarkerSnapshot initial = mutableService.estimatedMarkers();
        assertThat(initial.markers()).singleElement()
            .extracting(EstimatedTrainMarker::segmentTravelSeconds).isEqualTo(120);

        // At +59s, still within the 60s window: no signature recheck.
        mutableClock.advance(Duration.ofSeconds(59));
        OffsetDateTime at59s = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(at59s.minusSeconds(1), at59s, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", at59s.plusSeconds(80), null,
                "232", "126789", "13753", 19, 16)
        )));
        mutableService.estimatedMarkers();
        verify(travelTimeRepository, times(1)).activeScheduleSignature();

        // At +60s with unchanged signature: rechecks signature once, does not reload weights.
        mutableClock.advance(Duration.ofSeconds(1));
        OffsetDateTime at60s = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(at60s.minusSeconds(1), at60s, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", at60s.plusSeconds(80), null,
                "232", "126789", "13753", 19, 16)
        )));
        mutableService.estimatedMarkers();
        verify(travelTimeRepository, times(2)).activeScheduleSignature();
        verify(travelTimeRepository, times(1)).findActiveScheduledSegmentWeights();

        // Within the new 60s window (+65s), no extra signature check.
        mutableClock.advance(Duration.ofSeconds(5));
        OffsetDateTime at65s = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(at65s.minusSeconds(1), at65s, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", at65s.plusSeconds(80), null,
                "232", "126789", "13753", 19, 16)
        )));
        mutableService.estimatedMarkers();
        verify(travelTimeRepository, times(2)).activeScheduleSignature();

        // After another 60s (+120s) with a new active schedule: reloads segment weights.
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("active-import-43");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of(
            "line-2-st-george-bay",
            new CommuteTravelTimeRepository.SegmentTravelTime("line-2-st-george-bay", 150, 30, CommuteTravelTimeRepository.GTFS_SOURCE)
        ));
        mutableClock.advance(Duration.ofSeconds(55));
        OffsetDateTime at120s = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(at120s.minusSeconds(1), at120s, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", at120s.plusSeconds(80), null,
                "232", "126789", "13753", 19, 16)
        )));
        EstimatedTrainMarkerSnapshot updated = mutableService.estimatedMarkers();

        assertThat(updated.markers()).singleElement()
            .extracting(EstimatedTrainMarker::segmentTravelSeconds).isEqualTo(150);
        verify(lineSegmentRepository, times(1)).findAllByOrderBySortOrderAsc();
        verify(travelTimeRepository, times(3)).activeScheduleSignature();
        verify(travelTimeRepository, times(2)).findSeededFallbackSegmentWeights();
        verify(travelTimeRepository, times(2)).findActiveScheduledSegmentWeights();
    }

    @Test
    void rechecksScheduleSignatureWhenClockMovesBackwards() {
        MutableClock mutableClock = new MutableClock(Instant.parse("2026-07-02T14:00:00Z"), ZoneOffset.UTC);
        GtfsRtSubwayArrivalCache mutableCache = new GtfsRtSubwayArrivalCache(properties, mutableClock);
        GtfsRtSubwayTrainMarkerService mutableService = new GtfsRtSubwayTrainMarkerService(
            mutableCache, lineSegmentRepository, travelTimeRepository, properties, mutableClock,
            new SubwayOperatingWindow(mutableClock)
        );
        stubBaySegment();
        OffsetDateTime start = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(start.minusSeconds(1), start, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", start.plusSeconds(80), null,
                "232", "126789", "13753", 19, 16)
        )));
        assertThat(mutableService.estimatedMarkers().fresh()).isTrue();

        // Step clock backwards by 10s (e.g., NTP adjustment): forces recheck and resets checkedAt.
        mutableClock.advance(Duration.ofSeconds(-10));
        OffsetDateTime shifted = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(shifted.minusSeconds(1), shifted, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", shifted.plusSeconds(80), null,
                "232", "126789", "13753", 19, 16)
        )));
        assertThat(mutableService.estimatedMarkers().fresh()).isTrue();
        verify(travelTimeRepository, times(2)).activeScheduleSignature();

        // Next call 2s later is within the refreshed 60s window and does not recheck again.
        mutableClock.advance(Duration.ofSeconds(2));
        OffsetDateTime afterShift = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(afterShift.minusSeconds(1), afterShift, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", afterShift.plusSeconds(80), null,
                "232", "126789", "13753", 19, 16)
        )));
        assertThat(mutableService.estimatedMarkers().fresh()).isTrue();
        verify(travelTimeRepository, times(2)).activeScheduleSignature();
    }

    @Test
    void warmSegmentWeightsChecksScheduleSignatureImmediatelyWithinRecheckWindow() {
        MutableClock mutableClock = new MutableClock(Instant.parse("2026-07-02T10:00:00Z"), ZoneOffset.UTC);
        GtfsRtSubwayArrivalCache mutableCache = new GtfsRtSubwayArrivalCache(properties, mutableClock);
        GtfsRtSubwayTrainMarkerService mutableService = new GtfsRtSubwayTrainMarkerService(
            mutableCache, lineSegmentRepository, travelTimeRepository, properties, mutableClock,
            new SubwayOperatingWindow(mutableClock)
        );
        stubBaySegment();
        OffsetDateTime start = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(start.minusSeconds(1), start, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", start.plusSeconds(80), null,
                "232", "126789", "13753", 19, 16)
        )));

        EstimatedTrainMarkerSnapshot first = mutableService.estimatedMarkers();
        assertThat(first.markers()).singleElement()
            .extracting(EstimatedTrainMarker::segmentTravelSeconds).isEqualTo(120);

        when(travelTimeRepository.activeScheduleSignature()).thenReturn("active-import-43");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of(
            "line-2-st-george-bay",
            new CommuteTravelTimeRepository.SegmentTravelTime("line-2-st-george-bay", 145, 28, CommuteTravelTimeRepository.GTFS_SOURCE)
        ));

        mutableClock.advance(Duration.ofSeconds(10));
        mutableService.warmSegmentWeights();

        mutableClock.advance(Duration.ofSeconds(2));
        OffsetDateTime next = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(next.minusSeconds(1), next, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", next.plusSeconds(80), null,
                "232", "126789", "13753", 19, 16)
        )));
        EstimatedTrainMarkerSnapshot afterWarmup = mutableService.estimatedMarkers();

        assertThat(afterWarmup.markers()).singleElement()
            .extracting(EstimatedTrainMarker::segmentTravelSeconds).isEqualTo(145);
        verify(travelTimeRepository, times(2)).activeScheduleSignature();
        verify(travelTimeRepository, times(2)).findActiveScheduledSegmentWeights();
    }

    @Test
    void doesNotCacheEmptyLineSegments() {
        MutableClock mutableClock = new MutableClock(Instant.parse("2026-07-02T10:00:00Z"), ZoneOffset.UTC);
        GtfsRtSubwayArrivalCache mutableCache = new GtfsRtSubwayArrivalCache(properties, mutableClock);
        GtfsRtSubwayTrainMarkerService mutableService = new GtfsRtSubwayTrainMarkerService(
            mutableCache, lineSegmentRepository, travelTimeRepository, properties, mutableClock,
            new SubwayOperatingWindow(mutableClock)
        );
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of());
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("active-import-42");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of());
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of());

        OffsetDateTime start = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(start.minusSeconds(1), start, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", start.plusSeconds(80), null,
                "232", "126789", "13753", 19, 16)
        )));
        assertThat(mutableService.estimatedMarkers().markers()).isEmpty();

        // Populate line_segments and recompute after TTL: must re-query and now place the marker.
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(
            segment("line-2-st-george-bay", "line-2", "st-george", "bay", 315, "eastbound")
        ));
        mutableClock.advance(Duration.ofSeconds(2));
        OffsetDateTime populated = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(populated.minusSeconds(1), populated, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", populated.plusSeconds(80), null,
                "232", "126789", "13753", 19, 16)
        )));
        assertThat(mutableService.estimatedMarkers().markers()).hasSize(1);

        // Once populated and cached, subsequent recomputes do not re-query line_segments.
        mutableClock.advance(Duration.ofSeconds(2));
        OffsetDateTime cached = OffsetDateTime.now(mutableClock);
        mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(cached.minusSeconds(1), cached, List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", cached.plusSeconds(80), null,
                "232", "126789", "13753", 19, 16)
        )));
        assertThat(mutableService.estimatedMarkers().markers()).hasSize(1);

        verify(lineSegmentRepository, times(2)).findAllByOrderBySortOrderAsc();
    }

    @Test
    void holdsTheEarliestPredictionWhileTheFeedsCountdownSlidesSoMarkersKeepMoving() {
        MutableClock mutableClock = new MutableClock(Instant.parse("2026-07-02T10:00:00Z"), ZoneOffset.UTC);
        GtfsRtSubwayArrivalCache mutableCache = new GtfsRtSubwayArrivalCache(properties, mutableClock);
        GtfsRtSubwayTrainMarkerService mutableService = new GtfsRtSubwayTrainMarkerService(
            mutableCache, lineSegmentRepository, travelTimeRepository, properties, mutableClock,
            new SubwayOperatingWindow(mutableClock)
        );
        stubBaySegment();
        OffsetDateTime start = OffsetDateTime.now(mutableClock);
        java.util.function.Function<OffsetDateTime, EstimatedTrainMarker> observe = predictedAt -> {
            OffsetDateTime now = OffsetDateTime.now(mutableClock);
            mutableCache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(1), now, List.of(
                new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", predictedAt, null,
                    "232", "126789", "13753", 19, 16)
            )));
            return mutableService.estimatedMarkers().markers().getFirst();
        };

        EstimatedTrainMarker first = observe.apply(start.plusSeconds(80));
        assertThat(first.timed()).isTrue();
        assertThat(first.moving()).isTrue();
        assertThat(first.progress()).isCloseTo(40 / 120.0, org.assertj.core.data.Offset.offset(1e-9));

        // Ten seconds on, the held countdown still says 80 s: the arrival time slid.
        mutableClock.advance(Duration.ofSeconds(10));
        EstimatedTrainMarker slid = observe.apply(start.plusSeconds(90));
        assertThat(slid.predictedAt()).isEqualTo(start.plusSeconds(80));
        assertThat(slid.progress()).isCloseTo(50 / 120.0, org.assertj.core.data.Offset.offset(1e-9));

        // The countdown drops: an earlier time replaces the held one.
        mutableClock.advance(Duration.ofSeconds(25));
        EstimatedTrainMarker dropped = observe.apply(start.plusSeconds(60));
        assertThat(dropped.predictedAt()).isEqualTo(start.plusSeconds(60));

        // A slide far past the held countdown is a real hold and is accepted.
        mutableClock.advance(Duration.ofSeconds(5));
        EstimatedTrainMarker held = observe.apply(start.plusSeconds(220));
        assertThat(held.predictedAt()).isEqualTo(start.plusSeconds(220));
    }

    @Test
    void showsATrainStandingAtItsNextStationAsStoppedThere() {
        OffsetDateTime now = OffsetDateTime.now(CLOCK);
        stubBaySegment();
        cache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(2), now.minusSeconds(1), List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", now, null,
                "232", "126789", "13753", 19, 16)
        )));

        assertThat(service.estimatedMarkers().markers()).singleElement().satisfies(marker -> {
            assertThat(marker.moving()).isFalse();
            assertThat(marker.progress()).isEqualTo(GtfsRtSubwayTrainMarkerService.STOPPED_AT_STATION_PROGRESS);
        });
    }

    @Test
    void drawsATrainThatHasLeftClearOfThePreviousStation() {
        OffsetDateTime now = OffsetDateTime.now(CLOCK);
        stubBaySegment();
        cache.replace(new GtfsRtSubwayArrivalSnapshot(now.minusSeconds(2), now.minusSeconds(1), List.of(
            new GtfsRtSubwayStationArrival("bay", "line-2", "Eastbound", now.plusSeconds(300), null,
                "232", "126789", "13753", 19, 16)
        )));

        assertThat(service.estimatedMarkers().markers()).singleElement().satisfies(marker -> {
            assertThat(marker.moving()).isTrue();
            assertThat(marker.progress()).isEqualTo(GtfsRtSubwayTrainMarkerService.MIN_DEPARTED_PROGRESS);
        });
    }

    private void stubBaySegment() {
        when(lineSegmentRepository.findAllByOrderBySortOrderAsc()).thenReturn(List.of(
            segment("line-2-st-george-bay", "line-2", "st-george", "bay", 315, "eastbound")
        ));
        when(travelTimeRepository.activeScheduleSignature()).thenReturn("active-import-42");
        when(travelTimeRepository.findActiveScheduledSegmentWeights()).thenReturn(Map.of(
            "line-2-st-george-bay",
            new CommuteTravelTimeRepository.SegmentTravelTime("line-2-st-george-bay", 120, 25, CommuteTravelTimeRepository.GTFS_SOURCE)
        ));
        when(travelTimeRepository.findSeededFallbackSegmentWeights()).thenReturn(Map.of());
    }

    private LineSegmentEntity segment(String id, String lineId, String stationAId, String stationBId, int sortOrder, String forwardDirection) {
        return new LineSegmentEntity(id, lineId, stationAId, stationBId, null, null, sortOrder, forwardDirection, null, false, null, null);
    }

    private static final class MutableClock extends Clock {
        private Instant instant;
        private final ZoneId zone;

        private MutableClock(Instant instant, ZoneId zone) {
            this.instant = instant;
            this.zone = zone;
        }

        private void advance(Duration duration) {
            instant = instant.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return zone;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return new MutableClock(instant, zone);
        }

        @Override
        public Instant instant() {
            return instant;
        }
    }
}
