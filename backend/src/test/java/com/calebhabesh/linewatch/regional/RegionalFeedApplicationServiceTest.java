package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.ingestion.FeedApplicationCounts;
import com.calebhabesh.linewatch.ingestion.IngestionSavepoints;
import com.calebhabesh.linewatch.ingestion.QuarantinedRecord;
import com.calebhabesh.linewatch.noticehistory.RegionalNoticeHistory;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;

class RegionalFeedApplicationServiceTest {
    private static final OffsetDateTime NOW = OffsetDateTime.parse("2026-07-30T16:00:00Z");
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-07-30T16:00:00Z"), ZoneOffset.UTC);

    @Test
    void stagesOperationalCollectionsSeparatelyAndDeactivatesOnlyCompleteSnapshots() {
        RegionalAlertStore alertStore = mock(RegionalAlertStore.class);
        RegionalNoticeHistory noticeHistory = mock(RegionalNoticeHistory.class);
        RegionalOperationalSourceStore operationalStore = mock(RegionalOperationalSourceStore.class);
        RegionalFeedApplicationService service = new RegionalFeedApplicationService(
            alertStore, operationalStore, CLOCK, IngestionSavepoints.NONE, noticeHistory);
        MetrolinxFetchedRecord alertRecord = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M1", "{\"Code\":\"M1\"}"
        );
        MetrolinxFetchedRecord exceptionRecord = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_TRAIN_EXCEPTIONS, "EX-1", "{\"TripNumber\":\"EX-1\"}"
        );
        MetrolinxFetchedRecord tripUpdateRecord = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_GTFS_TRIP_UPDATES, "TU-1", "{\"id\":\"TU-1\"}"
        );
        RegionalNormalizedAlert alert = new RegionalNormalizedAlert(
            "regional-go-M1-ki", MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M1", "regional-ki", "delay",
            "Kitchener delay", "Delayed", "service-disruption", NOW, null, NOW, List.of(), List.of(), ""
        );
        RegionalAlertClassification classification = new RegionalAlertClassification(
            "go-1",
            List.of(new RegionalAlertClassification.SourceReference(
                MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M1"
            )),
            List.of("regional-ki"), List.of(), "current", "delay", null, "unknown", null, null, null,
            "Kitchener delay", "Delayed", null, null, "unknown", null, null, NOW,
            List.of(), List.of(), Map.of(), Map.of(), ""
        );
        MetrolinxFeed feed = new MetrolinxFeed(
            NOW,
            List.of(alertRecord, exceptionRecord, tripUpdateRecord),
            Map.of(
                MetrolinxSourceSystem.GO_SERVICE_ALERTS, true,
                MetrolinxSourceSystem.GO_TRAIN_EXCEPTIONS, true,
                MetrolinxSourceSystem.GO_GTFS_TRIP_UPDATES, false
            )
        );
        when(alertStore.sourceIdsBySystem(feed)).thenReturn(Map.of(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, Set.of("M1"),
            MetrolinxSourceSystem.GO_TRAIN_EXCEPTIONS, Set.of("EX-1"),
            MetrolinxSourceSystem.GO_GTFS_TRIP_UPDATES, Set.of("TU-1")
        ));

        FeedApplicationCounts counts = service.apply(feed, List.of(alert), List.of(classification));

        verify(alertStore).upsertSource(alertRecord, NOW);
        verify(alertStore).updateSourceClassification(classification.sources().getFirst(), classification);
        verify(operationalStore).upsertAll(List.of(exceptionRecord, tripUpdateRecord), NOW);
        verify(alertStore).deactivateMissingSources(MetrolinxSourceSystem.GO_SERVICE_ALERTS, Set.of("M1"));
        verify(operationalStore).deactivateMissing(MetrolinxSourceSystem.GO_TRAIN_EXCEPTIONS, Set.of("EX-1"));
        verify(operationalStore, never()).deactivateMissing(MetrolinxSourceSystem.GO_GTFS_TRIP_UPDATES, Set.of("TU-1"));
        assertThat(counts).isEqualTo(new FeedApplicationCounts(3, 3, 1, 2));
        // Notice history reads the panel after the run's deactivations, with the feed's completeness.
        InOrder order = inOrder(alertStore, noticeHistory);
        order.verify(alertStore).deactivateMissingSources(MetrolinxSourceSystem.GO_SERVICE_ALERTS, Set.of("M1"));
        order.verify(noticeHistory).record(feed.completeSources(), NOW);
    }

    @Test
    void revisionRemovesObsoleteImpactsButFailedSupplementalCollectionKeepsLastGoodRows() {
        RegionalAlertStore alertStore = mock(RegionalAlertStore.class);
        RegionalFeedApplicationService service = new RegionalFeedApplicationService(
            alertStore, mock(RegionalOperationalSourceStore.class), CLOCK, IngestionSavepoints.NONE,
            mock(RegionalNoticeHistory.class));
        MetrolinxFetchedRecord revised = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M1", "{\"Code\":\"M1\"}");
        MetrolinxFeed feed = new MetrolinxFeed(NOW, List.of(revised), Map.of(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, true,
            MetrolinxSourceSystem.GO_GTFS_ALERTS, false));
        when(alertStore.sourceIdsBySystem(feed)).thenReturn(Map.of(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, Set.of("M1")));

        service.apply(feed, List.of(), List.of());

        verify(alertStore).deactivateMissingAlerts(MetrolinxSourceSystem.GO_SERVICE_ALERTS, Set.of(), NOW);
        verify(alertStore, never()).deactivateMissingAlerts(
            MetrolinxSourceSystem.GO_GTFS_ALERTS, Set.of(), NOW);
    }

    @Test
    void republishedAdvisoryKeepsOneActiveAlertAndRetiresThePreviouslyStoredCopy() {
        RegionalAlertStore alertStore = mock(RegionalAlertStore.class);
        RegionalFeedApplicationService service = new RegionalFeedApplicationService(
            alertStore, mock(RegionalOperationalSourceStore.class), CLOCK, IngestionSavepoints.NONE,
            mock(RegionalNoticeHistory.class));
        String body = """
            {"Code":"%s","Status":"INIT","PostedDateTime":"2026-07-30 09:00:00",
             "SubjectEnglish":"Aug. 8-9: Kitchener line service adjustments",
             "BodyEnglish":"On Saturday, Aug. 8 and Sunday, Aug. 9, there will be no GO train service between Bloor GO and Kitchener GO due to construction.",
             "Category":"Planned Service Change","SubCategory":"Construction",
             "Lines":[{"Code":"GT"}],"Stops":[]}
            """;
        MetrolinxFetchedRecord first = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000529156", body.formatted("M0000529156"));
        MetrolinxFetchedRecord republished = new MetrolinxFetchedRecord(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000529157", body.formatted("M0000529157"));
        MetrolinxFeed feed = new MetrolinxFeed(NOW, List.of(republished, first), Map.of(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, true));
        MetrolinxAlertNormalizer normalizer = new MetrolinxAlertNormalizer(CLOCK);
        List<RegionalAlertClassification> classifications = normalizer.classify(feed);
        List<RegionalNormalizedAlert> alerts = normalizer.normalize(feed, classifications);

        service.apply(feed, alerts, classifications);

        assertThat(alerts).extracting(RegionalNormalizedAlert::id).containsOnly("regional-go-529156-ki");
        verify(alertStore).updateSourceClassification(
            new RegionalAlertClassification.SourceReference(MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M0000529157"),
            classifications.getFirst());
        verify(alertStore).deactivateMissingAlerts(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, Set.of("regional-go-529156-ki"), NOW);
    }

    @Test
    void oneFailingMetrolinxAlertIsQuarantinedAndKeepsItsLastGoodRow() {
        RegionalAlertStore alertStore = mock(RegionalAlertStore.class);
        RegionalFeedApplicationService service = new RegionalFeedApplicationService(
            alertStore, mock(RegionalOperationalSourceStore.class), CLOCK, IngestionSavepoints.NONE,
            mock(RegionalNoticeHistory.class));
        List<MetrolinxFetchedRecord> records = java.util.stream.IntStream.range(0, 4)
            .mapToObj(index -> new MetrolinxFetchedRecord(
                MetrolinxSourceSystem.GO_SERVICE_ALERTS, "M" + index, "{\"Code\":\"M" + index + "\"}"))
            .toList();
        MetrolinxFeed feed = new MetrolinxFeed(NOW, records, Map.of(MetrolinxSourceSystem.GO_SERVICE_ALERTS, true));
        List<RegionalNormalizedAlert> alerts = records.stream()
            .map(record -> {
                RegionalNormalizedAlert alert = org.mockito.Mockito.mock(RegionalNormalizedAlert.class);
                return alert;
            })
            .toList();
        when(alertStore.sourceIdsBySystem(feed)).thenReturn(Map.of(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, Set.of("M0", "M1", "M2", "M3")));
        org.mockito.Mockito.doThrow(new org.springframework.dao.DataIntegrityViolationException("insert",
                new java.sql.SQLException("ERROR: value too long")))
            .when(alertStore).upsertAlert(alerts.get(1), NOW);

        FeedApplicationCounts counts = service.apply(feed, alerts, List.of());

        assertThat(counts.recordsNormalized()).isEqualTo(3);
        assertThat(counts.quarantined()).extracting(QuarantinedRecord::message).containsExactly("ERROR: value too long");
        alerts.forEach(alert -> verify(alertStore).upsertAlert(alert, NOW));
        verify(alertStore).deactivateMissingSources(
            MetrolinxSourceSystem.GO_SERVICE_ALERTS, Set.of("M0", "M1", "M2", "M3"));
    }
}
