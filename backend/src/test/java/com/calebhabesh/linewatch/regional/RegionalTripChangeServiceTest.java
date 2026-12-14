package com.calebhabesh.linewatch.regional;

import tools.jackson.databind.json.JsonMapper;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class RegionalTripChangeServiceTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-07-31T16:00:00Z"), ZoneOffset.UTC);
    private RegionalTripChangeOperationalRepository operationalRepository;
    private RegionalAlertStore alertStore;
    private RegionalGtfsScheduleRepository scheduleRepository;
    private RegionalIngestionFreshness freshness;
    private RegionalTrainCancellationHistoryStore cancellationHistoryStore;
    private RegionalTripChangeService service;

    @BeforeEach
    void setUp() {
        operationalRepository = mock(RegionalTripChangeOperationalRepository.class);
        alertStore = mock(RegionalAlertStore.class);
        scheduleRepository = mock(RegionalGtfsScheduleRepository.class);
        freshness = mock(RegionalIngestionFreshness.class);
        cancellationHistoryStore = mock(RegionalTrainCancellationHistoryStore.class);
        when(freshness.isFresh()).thenReturn(true);
        when(alertStore.findActiveClassifications(eq("trip-cancellation"), any())).thenReturn(List.of());
        when(scheduleRepository.findActiveTrips(any(), any())).thenAnswer(invocation -> {
            Collection<String> identities = invocation.getArgument(0);
            LocalDate serviceDate = invocation.getArgument(1);
            Map<String, List<RegionalGtfsScheduleRepository.MatchedDeparture>> result = new LinkedHashMap<>();
            for (String identity : identities) {
                List<RegionalGtfsScheduleRepository.MatchedDeparture> rows =
                    scheduleRepository.findActiveTrip(identity, serviceDate);
                if (rows != null && !rows.isEmpty()) result.put(identity, rows);
            }
            return result;
        });
        service = new RegionalTripChangeService(
            operationalRepository,
            alertStore,
            scheduleRepository,
            freshness,
            cancellationHistoryStore,
            JsonMapper.builder().findAndAddModules().build(),
            CLOCK,
            new MetrolinxProperties()
        );
    }

    @Test
    void resolvesAllScheduleIdentitiesInOneBatchedLookupAndSharesResultAcrossCalls() {
        OffsetDateTime observedAt = OffsetDateTime.parse("2026-07-31T15:58:00Z");
        when(operationalRepository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_TRAIN_EXCEPTIONS, "681", observedAt, """
                {"TripNumber":"681","ServiceDate":"2026-07-31","IsCancelled":true}
                """),
            record(MetrolinxSourceSystem.GO_GTFS_TRIP_UPDATES, "MI100", observedAt, """
                {"id":"MI100","trip_update":{"trip":{"trip_id":"MI100","start_date":"20260731","schedule_relationship":"CANCELED"}}}
                """)
        ));
        when(scheduleRepository.findActiveTrip(eq("681"), eq(LocalDate.parse("2026-07-31"))))
            .thenReturn(schedule("MI100", "681"));
        when(scheduleRepository.findActiveTrip(eq("MI100"), eq(LocalDate.parse("2026-07-31"))))
            .thenReturn(schedule("MI100", "681"));

        RegionalTripChangeResponses.Response first = service.get(null, null, 250);
        RegionalTripChangeResponses.Response second = service.get(null, null, 250);

        assertThat(second.changes()).isEqualTo(first.changes()).hasSize(1);
        verify(operationalRepository, times(1)).findActiveRecords(any());
        verify(scheduleRepository, times(1)).findActiveTrips(
            eq(new java.util.LinkedHashSet<>(List.of("681", "MI100"))), eq(LocalDate.parse("2026-07-31"))
        );
    }

    @Test
    void recomputesTripChangesAfterCacheWindowExpires() {
        MutableClock clock = new MutableClock(Instant.parse("2026-07-31T16:00:00Z"));
        RegionalTripChangeService timedService = new RegionalTripChangeService(
            operationalRepository, alertStore, scheduleRepository, freshness, cancellationHistoryStore,
            JsonMapper.builder().findAndAddModules().build(), clock, new MetrolinxProperties()
        );
        when(operationalRepository.findActiveRecords(any())).thenReturn(List.of());

        timedService.get(null, null, null);
        clock.advance(java.time.Duration.ofSeconds(29));
        timedService.get(null, null, null);
        verify(operationalRepository, times(1)).findActiveRecords(any());

        clock.advance(java.time.Duration.ofSeconds(2));
        timedService.get(null, null, null);
        verify(operationalRepository, times(2)).findActiveRecords(any());
    }

    @Test
    void ingestionRecomputeRefreshesCachedTripChanges() {
        when(operationalRepository.findActiveRecords(any())).thenReturn(List.of());
        service.get(null, null, null);
        service.recordCurrentCancellations();
        service.get(null, null, null);

        verify(operationalRepository, times(2)).findActiveRecords(any());
    }

    @Test
    void combinesDuplicateExceptionAndTripUpdateCancellationsAfterConfidentScheduleMatch() {
        OffsetDateTime observedAt = OffsetDateTime.parse("2026-07-31T15:58:00Z");
        when(operationalRepository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_TRAIN_EXCEPTIONS, "681", observedAt, """
                {"TripNumber":"681","ServiceDate":"2026-07-31","IsCancelled":true}
                """),
            record(MetrolinxSourceSystem.GO_GTFS_TRIP_UPDATES, "MI100", observedAt, """
                {"id":"MI100","trip_update":{"trip":{"trip_id":"MI100","start_date":"20260731","schedule_relationship":"CANCELED"}}}
                """)
        ));
        when(scheduleRepository.findActiveTrip(eq("681"), eq(LocalDate.parse("2026-07-31"))))
            .thenReturn(schedule("MI100", "681"));
        when(scheduleRepository.findActiveTrip(eq("MI100"), eq(LocalDate.parse("2026-07-31"))))
            .thenReturn(schedule("MI100", "681"));

        RegionalTripChangeResponses.Response response = service.get(null, null, null);

        assertThat(response.fresh()).isTrue();
        assertThat(response.changes()).hasSize(1);
        assertThat(response.totalCount()).isEqualTo(1);
        assertThat(response.changes().getFirst().kind()).isEqualTo("cancellation");
        assertThat(response.changes().getFirst().tripNumber()).isEqualTo("681");
        assertThat(response.changes().getFirst().sourceSystems())
            .containsExactlyInAnyOrder(
                MetrolinxSourceSystem.GO_TRAIN_EXCEPTIONS,
                MetrolinxSourceSystem.GO_GTFS_TRIP_UPDATES
            );
        assertThat(response.changes().getFirst().affectedStops())
            .extracting(RegionalTripChangeResponses.AffectedStop::stationId)
            .containsExactly("milton", "kipling", "union");
    }

    @Test
    void mergesAClassifiedRiderCancellationIntoTheScheduleBackedTripChange() {
        OffsetDateTime observedAt = OffsetDateTime.parse("2026-07-31T15:58:00Z");
        when(alertStore.findActiveClassifications(eq("trip-cancellation"), any())).thenReturn(List.of(
            new RegionalAlertStore.StoredClassification(cancellationClassification("681"), observedAt)
        ));
        when(scheduleRepository.findActiveTrip("681", LocalDate.parse("2026-07-31")))
            .thenReturn(schedule("MI100", "681"));

        RegionalTripChangeResponses.Response response = service.get(null, null, null);

        assertThat(response.changes()).singleElement().satisfies(change -> {
            assertThat(change.kind()).isEqualTo("cancellation");
            assertThat(change.scheduleMatched()).isTrue();
            assertThat(change.tripId()).isEqualTo("MI100");
            assertThat(change.tripNumber()).isEqualTo("681");
            assertThat(change.title()).isEqualTo("Train cancelled - Milton 11:00 AM - Union 12:10 PM");
            assertThat(change.description()).contains("crew constraints");
            assertThat(change.cause()).isEqualTo("crew constraints");
            assertThat(change.sourceSystems()).containsExactly(MetrolinxSourceSystem.GO_SERVICE_ALERTS);
            assertThat(change.affectedStops())
                .extracting(RegionalTripChangeResponses.AffectedStop::stationId)
                .containsExactly("milton", "kipling", "union");
        });
    }

    @Test
    void exposesAnUnmatchedRiderCancellationWithoutInventingScheduledTimes() {
        OffsetDateTime observedAt = OffsetDateTime.parse("2026-07-31T15:58:00Z");
        when(alertStore.findActiveClassifications(eq("trip-cancellation"), any())).thenReturn(List.of(
            new RegionalAlertStore.StoredClassification(cancellationClassification("UNKNOWN"), observedAt)
        ));
        when(scheduleRepository.findActiveTrip("UNKNOWN", LocalDate.parse("2026-07-31"))).thenReturn(List.of());

        RegionalTripChangeResponses.Response response = service.get(null, null, null);

        assertThat(response.changes()).singleElement().satisfies(change -> {
            assertThat(change.scheduleMatched()).isFalse();
            assertThat(change.scheduledStartAt()).isNull();
            assertThat(change.tripNumber()).isEqualTo("UNKNOWN");
            assertThat(change.affectedStops())
                .extracting(RegionalTripChangeResponses.AffectedStop::stationId)
                .containsExactly("milton", "kipling", "union");
        });
    }

    /**
     * Metrolinx's GTFS-RT copy of a cancellation lists no trip number, so on Dec. 4, 2026 "Train cancelled -
     * Bramalea GO 06:56 - Union Station 07:35" showed as "Train 535585" with no time or stops. Its title names
     * the trip by its ends and times, which one scheduled train runs.
     */
    @Test
    void matchesATriplessCancellationToTheOneTripItsTitleNames() {
        LocalDate date = LocalDate.parse("2026-07-31");
        RegionalGtfsScheduleRepository.TimedLeg leg = new RegionalGtfsScheduleRepository.TimedLeg(
            "regional-ki", "bramalea", 12 * 3600 + 26 * 60, "union", 13 * 3600 + 5 * 60);
        when(alertStore.findActiveClassifications(eq("trip-cancellation"), any())).thenReturn(List.of(
            new RegionalAlertStore.StoredClassification(titledCancellation("go-535585", List.of(), "regional-ki",
                "Train cancelled - Bramalea GO 12:26 - Union Station 13:05", "2026-07-31T11:50:00-04:00"),
                OffsetDateTime.parse("2026-07-31T15:58:00Z"))
        ));
        when(scheduleRepository.findActiveTripsRunning(any(), eq(date)))
            .thenReturn(Map.of(leg, kitchenerTrip("20260731-GT-3218", date, 12 * 3600 + 26 * 60)));

        assertThat(service.get(null, null, null).changes()).singleElement().satisfies(change -> {
            assertThat(change.scheduleMatched()).isTrue();
            assertThat(change.tripId()).isEqualTo("20260731-GT-3218");
            assertThat(change.tripNumber()).isEqualTo("20260731-GT-3218");
            assertThat(change.scheduledStartAt()).isEqualTo(OffsetDateTime.parse("2026-07-31T12:26:00-04:00"));
            assertThat(change.title()).isEqualTo("Train cancelled - Bramalea GO 12:26 - Union Station 13:05");
            assertThat(change.affectedStops()).extracting(RegionalTripChangeResponses.AffectedStop::stationId)
                .containsExactly("bramalea", "malton", "union");
        });
        verify(scheduleRepository).findActiveTripsRunning(eq(java.util.Set.of(leg)), eq(date));
    }

    @Test
    void leavesATitledCancellationUnmatchedWhenSeveralTripsRunItsLeg() {
        LocalDate date = LocalDate.parse("2026-07-31");
        RegionalGtfsScheduleRepository.TimedLeg leg = new RegionalGtfsScheduleRepository.TimedLeg(
            "regional-ki", "bramalea", 12 * 3600 + 26 * 60, "union", 13 * 3600 + 5 * 60);
        when(alertStore.findActiveClassifications(eq("trip-cancellation"), any())).thenReturn(List.of(
            new RegionalAlertStore.StoredClassification(titledCancellation("go-535585", List.of(), "regional-ki",
                "Train cancelled - Bramalea GO 12:26 - Union Station 13:05", "2026-07-31T11:50:00-04:00"),
                OffsetDateTime.parse("2026-07-31T15:58:00Z"))
        ));
        List<RegionalGtfsScheduleRepository.MatchedDeparture> both = new java.util.ArrayList<>(
            kitchenerTrip("20260731-GT-3218", date, 12 * 3600 + 26 * 60));
        both.addAll(kitchenerTrip("20260731-GT-3299", date, 12 * 3600 + 26 * 60));
        when(scheduleRepository.findActiveTripsRunning(any(), eq(date))).thenReturn(Map.of(leg, both));

        assertThat(service.get(null, null, null).changes()).singleElement().satisfies(change -> {
            assertThat(change.scheduleMatched()).isFalse();
            assertThat(change.scheduledStartAt()).isNull();
            assertThat(change.tripId()).isEqualTo("notice-go-535585-go-535585");
        });
    }

    /** GO's timetable runs the 00:47 train past 24:00 of the day before; a notice posted after midnight means it. */
    @Test
    void readsATitledTimeAfterMidnightAsTheTimetableDayBefore() {
        RegionalTripChangeService afterMidnight = new RegionalTripChangeService(operationalRepository, alertStore,
            scheduleRepository, freshness, cancellationHistoryStore, JsonMapper.builder().findAndAddModules().build(),
            Clock.fixed(Instant.parse("2026-07-31T04:30:00Z"), ZoneOffset.UTC), new MetrolinxProperties());
        LocalDate timetableDay = LocalDate.parse("2026-07-30");
        RegionalGtfsScheduleRepository.TimedLeg sameDay = new RegionalGtfsScheduleRepository.TimedLeg(
            "regional-ki", "union", 47 * 60, "bramalea", 3600 + 26 * 60);
        RegionalGtfsScheduleRepository.TimedLeg dayBefore = new RegionalGtfsScheduleRepository.TimedLeg(
            "regional-ki", "union", 24 * 3600 + 47 * 60, "bramalea", 25 * 3600 + 26 * 60);
        when(alertStore.findActiveClassifications(eq("trip-cancellation"), any())).thenReturn(List.of(
            new RegionalAlertStore.StoredClassification(titledCancellation("go-535999", List.of(), "regional-ki",
                "Train cancelled - Union Station 00:47 - Bramalea GO 01:26", "2026-07-31T00:20:00-04:00"),
                OffsetDateTime.parse("2026-07-31T04:25:00Z"))
        ));
        when(scheduleRepository.findActiveTripsRunning(any(), eq(timetableDay)))
            .thenReturn(Map.of(dayBefore, List.of(
                new RegionalGtfsScheduleRepository.MatchedDeparture("regional-ki", "Kitchener", "20260730-GT-3999", "",
                    "union", 1, 24 * 3600 + 47 * 60, "11", timetableDay),
                new RegionalGtfsScheduleRepository.MatchedDeparture("regional-ki", "Kitchener", "20260730-GT-3999", "",
                    "bramalea", 7, 25 * 3600 + 26 * 60, "2", timetableDay))));

        assertThat(afterMidnight.get(null, null, null).changes()).singleElement().satisfies(change -> {
            assertThat(change.scheduleMatched()).isTrue();
            assertThat(change.serviceDate()).isEqualTo(timetableDay);
            assertThat(change.scheduledStartAt()).isEqualTo(OffsetDateTime.parse("2026-07-31T00:47:00-04:00"));
        });
        verify(scheduleRepository).findActiveTripsRunning(eq(java.util.Set.of(sameDay)), eq(LocalDate.parse("2026-07-31")));
    }

    /**
     * A notice that names no line: its title's trip says which line it is. Scarborough GO is on two lines, and
     * only Lakeshore East runs a train at those times.
     */
    @Test
    void findsTheLineOfACancellationThatNamesNoneFromTheTripItsTitleNames() {
        LocalDate date = LocalDate.parse("2026-07-31");
        RegionalGtfsScheduleRepository.TimedLeg leg = new RegionalGtfsScheduleRepository.TimedLeg(
            "regional-le", "scarborough", 12 * 3600 + 26 * 60, "union", 12 * 3600 + 50 * 60);
        cancellations(linelessCancellation("go-534754", List.of(),
            "Train cancelled - Scarborough GO 12:26 - Union Station 12:50"));
        when(scheduleRepository.findActiveTripsRunning(any(), eq(date))).thenReturn(Map.of(leg, List.of(
            new RegionalGtfsScheduleRepository.MatchedDeparture("regional-le", "Union Station", "20260731-LE-9115", "",
                "scarborough", 7, 12 * 3600 + 26 * 60, "2", date),
            new RegionalGtfsScheduleRepository.MatchedDeparture("regional-le", "Union Station", "20260731-LE-9115", "",
                "union", 9, 12 * 3600 + 50 * 60, "11", date))));

        assertThat(service.get("scarborough", null, null).changes()).singleElement().satisfies(change -> {
            assertThat(change.scheduleMatched()).isTrue();
            assertThat(change.lineId()).isEqualTo("regional-le");
            assertThat(change.tripId()).isEqualTo("20260731-LE-9115");
        });
        assertThat(recordedCancellations()).extracting(RegionalTripChangeResponses.TripChange::lineId)
            .containsExactly("regional-le");
    }

    @Test
    void takesTheLineOfACancellationThatNamesNoneFromItsTripNumber() {
        cancellations(linelessCancellation("go-534754", List.of("681"), "Modified service - Milton GO"));
        when(scheduleRepository.findActiveTrip("681", LocalDate.parse("2026-07-31"))).thenReturn(schedule("MI100", "681"));

        assertThat(service.get(null, null, null).changes()).singleElement()
            .extracting(RegionalTripChangeResponses.TripChange::lineId).isEqualTo("regional-mi");
    }

    /** With no line and no trip it is still listed, claims no line, and stays out of the per-line history. */
    @Test
    void listsACancellationWithNeitherLineNorTripWithoutGuessingItsLine() {
        cancellations(linelessCancellation("go-534754", List.of(),
            "Train cancelled - Scarborough GO 12:26 - Union Station 12:50"));

        assertThat(service.get(null, null, null).changes()).singleElement().satisfies(change -> {
            assertThat(change.scheduleMatched()).isFalse();
            assertThat(change.lineId()).isEmpty();
            assertThat(change.lineNumber()).isEqualTo("GO");
            assertThat(change.scheduledStartAt()).isNull();
            assertThat(change.description()).contains("Scarborough GO 12:26");
        });
        assertThat(recordedCancellations()).isEmpty();
    }

    /** Matching a notice to its train must not hide it: unmatched, a notice for next week was always listed. */
    @Test
    void listsACancelledTrainDaysAheadOnceItsNoticeIsPosted() {
        LocalDate nextWeek = LocalDate.parse("2026-08-05");
        cancellations(datedCancellation("2026-08-05", "2026-08-06"));
        runsKitchenerTripOn(nextWeek);

        assertThat(service.get(null, null, null).changes()).singleElement().satisfies(change -> {
            assertThat(change.scheduleMatched()).isTrue();
            assertThat(change.scheduledStartAt()).isEqualTo(OffsetDateTime.parse("2026-08-05T12:26:00-04:00"));
            assertThat(RegionalTripChangeService.isNearEnoughToPush(change, CLOCK.instant())).isFalse();
            assertThat(RegionalTripChangeService.isNearEnoughToPush(change, Instant.parse("2026-08-03T16:27:00Z"))).isTrue();
        });
    }

    @Test
    void keepsAFeedCancellationDaysAheadOutUntilItIsNear() {
        LocalDate nextWeek = LocalDate.parse("2026-08-05");
        when(operationalRepository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_GTFS_TRIP_UPDATES, "GT", OffsetDateTime.parse("2026-07-31T15:58:00Z"), """
                {"id":"GT","trip_update":{"trip":{"trip_id":"20260805-GT-3218","start_date":"20260805","schedule_relationship":"CANCELED"}}}
                """)
        ));
        when(scheduleRepository.findActiveTrip("20260805-GT-3218", nextWeek))
            .thenReturn(kitchenerTrip("20260805-GT-3218", nextWeek, 12 * 3600 + 26 * 60));

        assertThat(service.get(null, null, null).changes()).isEmpty();
    }

    /** "Aug. 1-5: Train cancelled": near days all show, and a later one only when nothing nearer is left. */
    @Test
    void listsEachNearDayOfACancellationStatedForSeveralDays() {
        cancellations(datedCancellation("2026-08-01", "2026-08-06"));
        LocalDate.parse("2026-08-01").datesUntil(LocalDate.parse("2026-08-06")).forEach(this::runsKitchenerTripOn);

        assertThat(service.get(null, null, null).changes())
            .extracting(RegionalTripChangeResponses.TripChange::serviceDate)
            .containsExactly(LocalDate.parse("2026-08-01"));
        // The first day's train is long gone, and the notice still cancels the next ones.
        assertThat(serviceAt("2026-08-02T16:00:00Z").get(null, null, null).changes())
            .extracting(RegionalTripChangeResponses.TripChange::serviceDate)
            .containsExactly(LocalDate.parse("2026-08-02"), LocalDate.parse("2026-08-03"));
        assertThat(serviceAt("2026-08-05T20:00:00Z").get(null, null, null).changes()).isEmpty();
    }

    /** A weekday train in a range that starts on a weekend: the next day it runs is the one listed. */
    @Test
    void listsTheNextDayTheTrainRunsWhenAStatedDayHasNone() {
        cancellations(datedCancellation("2026-08-01", "2026-08-06"));
        runsKitchenerTripOn(LocalDate.parse("2026-08-03"));
        runsKitchenerTripOn(LocalDate.parse("2026-08-04"));

        assertThat(service.get(null, null, null).changes()).singleElement().satisfies(change -> {
            assertThat(change.scheduleMatched()).isTrue();
            assertThat(change.serviceDate()).isEqualTo(LocalDate.parse("2026-08-03"));
        });
    }

    /** A notice left up after its stated days is about those days, not about yesterday. */
    @Test
    void neverReadsAPastStatedDayAsALaterOne() {
        cancellations(datedCancellation("2026-07-27", "2026-07-28"));
        LocalDate.parse("2026-07-27").datesUntil(LocalDate.parse("2026-08-01")).forEach(this::runsKitchenerTripOn);

        assertThat(service.get(null, null, null).changes()).isEmpty();
        assertThat(recordedCancellations()).extracting(RegionalTripChangeResponses.TripChange::serviceDate)
            .containsExactly(LocalDate.parse("2026-07-27"));
    }

    @Test
    void exposesOnlyTheConfidentlyMatchedSkippedStopToThatStation() {
        OffsetDateTime observedAt = OffsetDateTime.parse("2026-07-31T15:58:00Z");
        when(operationalRepository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_GTFS_TRIP_UPDATES, "MI100", observedAt, """
                {"id":"MI100","trip_update":{"trip":{"trip_id":"MI100","start_date":"20260731"},
                 "stop_time_update":[{"stop_sequence":2,"stop_id":"KP","schedule_relationship":"SKIPPED"}]}}
                """)
        ));
        when(scheduleRepository.findActiveTrip("MI100", LocalDate.parse("2026-07-31")))
            .thenReturn(schedule("MI100", "681"));

        RegionalTripChangeResponses.Response response = service.get("kipling", null, 20);

        assertThat(response.changes()).singleElement().satisfies(change -> {
            assertThat(change.kind()).isEqualTo("skipped-stop");
            assertThat(change.affectedStops()).singleElement().satisfies(stop -> {
                assertThat(stop.stationId()).isEqualTo("kipling");
                assertThat(stop.kind()).isEqualTo("skipped-stop");
            });
        });
        assertThat(service.get("milton", null, 20).changes()).isEmpty();
    }

    @Test
    void keepsAmbiguousOrUnmatchedOperationalRowsInternal() {
        when(operationalRepository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_TRAIN_EXCEPTIONS, "UNKNOWN", OffsetDateTime.now(CLOCK), """
                {"TripNumber":"UNKNOWN","IsCancelled":true}
                """)
        ));
        when(scheduleRepository.findActiveTrip(eq("UNKNOWN"), any())).thenReturn(List.of());

        assertThat(service.get(null, null, null).changes()).isEmpty();
    }

    @Test
    void exposesAnExplicitCatalogMappedAdditionalStopThatIsAbsentFromThePublishedSequence() {
        OffsetDateTime observedAt = OffsetDateTime.parse("2026-07-31T15:58:00Z");
        when(operationalRepository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_TRAIN_EXCEPTIONS, "681", observedAt, """
                {"TripNumber":"681","ServiceDate":"2026-07-31",
                 "Stop":[{"StopCode":"MI","IsAdditional":true}]}
                """)
        ));
        when(scheduleRepository.findActiveTrip("681", LocalDate.parse("2026-07-31")))
            .thenReturn(schedule("MI100", "681"));

        RegionalTripChangeResponses.Response response = service.get("mimico", null, 20);

        assertThat(response.changes()).singleElement().satisfies(change -> {
            assertThat(change.kind()).isEqualTo("added-stop");
            assertThat(change.affectedStops()).singleElement().satisfies(stop -> {
                assertThat(stop.stationId()).isEqualTo("mimico");
                assertThat(stop.scheduledAt()).isNull();
            });
        });
    }

    @Test
    void suppressesOperationalChangesWhenRegionalIngestionIsStale() {
        when(freshness.isFresh()).thenReturn(false);

        RegionalTripChangeResponses.Response response = service.get(null, null, null);

        assertThat(response.fresh()).isFalse();
        assertThat(response.changes()).isEmpty();
    }

    @Test
    void recordsDeduplicatedCurrentCancellationsForReliabilityHistory() {
        OffsetDateTime observedAt = OffsetDateTime.parse("2026-07-31T15:58:00Z");
        when(operationalRepository.findActiveRecords(any())).thenReturn(List.of(
            record(MetrolinxSourceSystem.GO_TRAIN_EXCEPTIONS, "681", observedAt, """
                {"TripNumber":"681","ServiceDate":"2026-07-31","IsCancelled":true}
                """),
            record(MetrolinxSourceSystem.GO_GTFS_TRIP_UPDATES, "MI100", observedAt, """
                {"id":"MI100","trip_update":{"trip":{"trip_id":"MI100","start_date":"20260731","schedule_relationship":"CANCELED"}}}
                """)
        ));
        when(scheduleRepository.findActiveTrip(eq("681"), eq(LocalDate.parse("2026-07-31"))))
            .thenReturn(schedule("MI100", "681"));
        when(scheduleRepository.findActiveTrip(eq("MI100"), eq(LocalDate.parse("2026-07-31"))))
            .thenReturn(schedule("MI100", "681"));

        service.recordCurrentCancellations();

        org.mockito.ArgumentCaptor<List<RegionalTripChangeResponses.TripChange>> changes =
            org.mockito.ArgumentCaptor.forClass(List.class);
        verify(cancellationHistoryStore).record(changes.capture(), eq(OffsetDateTime.now(CLOCK)));
        assertThat(changes.getValue()).singleElement().satisfies(change -> {
            assertThat(change.kind()).isEqualTo("cancellation");
            assertThat(change.tripNumber()).isEqualTo("681");
            assertThat(change.sourceSystems()).containsExactlyInAnyOrder(
                MetrolinxSourceSystem.GO_TRAIN_EXCEPTIONS,
                MetrolinxSourceSystem.GO_GTFS_TRIP_UPDATES
            );
        });
    }

    private void cancellations(RegionalAlertClassification... notices) {
        when(alertStore.findActiveClassifications(eq("trip-cancellation"), any())).thenReturn(
            java.util.Arrays.stream(notices).map(notice -> new RegionalAlertStore.StoredClassification(
                notice, OffsetDateTime.parse("2026-07-31T15:58:00Z"))).toList());
    }

    private List<RegionalTripChangeResponses.TripChange> recordedCancellations() {
        service.recordCurrentCancellations();
        org.mockito.ArgumentCaptor<List<RegionalTripChangeResponses.TripChange>> changes =
            org.mockito.ArgumentCaptor.forClass(List.class);
        verify(cancellationHistoryStore).record(changes.capture(), any());
        return changes.getValue();
    }

    private RegionalTripChangeService serviceAt(String instant) {
        return new RegionalTripChangeService(operationalRepository, alertStore, scheduleRepository, freshness,
            cancellationHistoryStore, JsonMapper.builder().findAndAddModules().build(),
            Clock.fixed(Instant.parse(instant), ZoneOffset.UTC), new MetrolinxProperties());
    }

    private void runsKitchenerTripOn(LocalDate date) {
        when(scheduleRepository.findActiveTrip("3218", date))
            .thenReturn(kitchenerTrip(date.toString().replace("-", "") + "-GT-3218", date, 12 * 3600 + 26 * 60));
    }

    private RegionalAlertClassification linelessCancellation(String eventId, List<String> tripNumbers, String title) {
        return cancellation(eventId, List.of(), tripNumbers, title,
            OffsetDateTime.parse("2026-07-31T11:50:00-04:00"), null, "source-active-period");
    }

    /** Train 3218 cancelled on the stated days, up to but not on {@code endExclusive}. */
    private RegionalAlertClassification datedCancellation(String from, String endExclusive) {
        return cancellation("go-540000", List.of("regional-ki"), List.of("3218"),
            "Train cancelled - Bramalea GO 12:26 - Union Station 13:05",
            OffsetDateTime.parse(from + "T00:00:00-04:00"), OffsetDateTime.parse(endExclusive + "T00:00:00-04:00"),
            "text-date-range");
    }

    private RegionalTripChangeOperationalRepository.OperationalRecord record(
        String sourceSystem,
        String sourceId,
        OffsetDateTime observedAt,
        String payload
    ) {
        return new RegionalTripChangeOperationalRepository.OperationalRecord(
            sourceSystem, sourceId, payload, observedAt
        );
    }

    private List<RegionalGtfsScheduleRepository.MatchedDeparture> schedule(String tripId, String tripNumber) {
        LocalDate date = LocalDate.parse("2026-07-31");
        return List.of(
            new RegionalGtfsScheduleRepository.MatchedDeparture(
                "regional-mi", "Union Station", tripId, tripNumber, "milton", 1, 15 * 3600, "1", date
            ),
            new RegionalGtfsScheduleRepository.MatchedDeparture(
                "regional-mi", "Union Station", tripId, tripNumber, "kipling", 2, 15 * 3600 + 3000, "2", date
            ),
            new RegionalGtfsScheduleRepository.MatchedDeparture(
                "regional-mi", "Union Station", tripId, tripNumber, "union", 3, 16 * 3600 + 600, "4", date
            )
        );
    }

    private List<RegionalGtfsScheduleRepository.MatchedDeparture> kitchenerTrip(String tripId, LocalDate date, int departs) {
        return List.of(
            new RegionalGtfsScheduleRepository.MatchedDeparture(
                "regional-ki", "Union Station", tripId, "", "bramalea", 1, departs, "2", date),
            new RegionalGtfsScheduleRepository.MatchedDeparture(
                "regional-ki", "Union Station", tripId, "", "malton", 4, departs + 480, "2", date),
            new RegionalGtfsScheduleRepository.MatchedDeparture(
                "regional-ki", "Union Station", tripId, "", "union", 18, departs + 2340, "11", date)
        );
    }

    private RegionalAlertClassification titledCancellation(
        String eventId, List<String> tripNumbers, String lineId, String title, String postedAt
    ) {
        return cancellation(eventId, List.of(lineId), tripNumbers, title, OffsetDateTime.parse(postedAt), null,
            "source-active-period");
    }

    private RegionalAlertClassification cancellation(
        String eventId, List<String> lineIds, List<String> tripNumbers, String title,
        OffsetDateTime start, OffsetDateTime end, String basis
    ) {
        return new RegionalAlertClassification(
            eventId,
            List.of(new RegionalAlertClassification.SourceReference(MetrolinxSourceSystem.GO_GTFS_ALERTS, eventId)),
            lineIds, tripNumbers, "current", "trip-cancellation", "cancelled-trip", "scheduled-trip",
            "an equipment issue", null, null, title, title.replace("Train cancelled - ", "The ") + " train is cancelled.",
            start, end, basis, start, null, start, List.of(), List.of(), Map.of(), Map.of(), "{}"
        );
    }

    private RegionalAlertClassification cancellationClassification(String tripNumber) {
        OffsetDateTime publishedAt = OffsetDateTime.parse("2026-07-31T11:00:00-04:00");
        return new RegionalAlertClassification(
            "go-cancel-681",
            List.of(new RegionalAlertClassification.SourceReference(
                MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M-CANCEL-681"
            )),
            List.of("regional-mi"),
            List.of(tripNumber),
            "current",
            "trip-cancellation",
            "cancelled-trip",
            "scheduled-trip",
            "crew constraints",
            null,
            null,
            "Train cancelled - Milton 11:00 AM - Union 12:10 PM",
            "The Milton 11:00 AM train has been cancelled due to crew constraints.",
            publishedAt,
            null,
            "source-active-period",
            publishedAt,
            null,
            publishedAt,
            List.of("milton", "kipling", "union"),
            List.of(),
            Map.of(),
            Map.of(),
            "{}"
        );
    }

    private static final class MutableClock extends Clock {
        private Instant instant;

        MutableClock(Instant instant) {
            this.instant = instant;
        }

        void advance(java.time.Duration duration) {
            instant = instant.plus(duration);
        }

        @Override
        public java.time.ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return instant;
        }
    }
}
