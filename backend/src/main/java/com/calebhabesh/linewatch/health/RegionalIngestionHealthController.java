package com.calebhabesh.linewatch.health;

import com.calebhabesh.linewatch.ingestion.IngestionRunSnapshot;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryRecorder;
import com.calebhabesh.linewatch.noticehistory.RegionalNoticeHistory;
import com.calebhabesh.linewatch.noticehistory.RepeatedNotice;
import com.calebhabesh.linewatch.regional.MetrolinxAlertNormalizer;
import com.calebhabesh.linewatch.regional.MetrolinxProperties;
import com.calebhabesh.linewatch.regional.MetrolinxSourceSystem;
import com.calebhabesh.linewatch.regional.RegionalAlertExtractionService;
import com.calebhabesh.linewatch.regional.RegionalAlertStore;
import com.calebhabesh.linewatch.regional.RegionalIngestionFreshness;
import com.calebhabesh.linewatch.regional.RegionalIngestionRunStore;
import com.calebhabesh.linewatch.regional.RegionalPlannedWorkLinks;
import com.calebhabesh.linewatch.regional.RegionalSourcePresence;
import java.net.URI;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/health/regional-ingestion")
public class RegionalIngestionHealthController {
    private static final List<String> REQUIRED_SOURCE_PATHS = List.of(
        "api/V1/ServiceUpdate/ServiceAlert/All",
        "api/V1/UP/Gtfs/Feed/Alerts"
    );
    private final MetrolinxProperties properties;
    private final RegionalIngestionRunStore runStore;
    private final RegionalIngestionFreshness freshness;
    private final RegionalFeedAvailabilityService availabilityService;
    private final MetrolinxAlertNormalizer normalizer;
    private final RegionalAlertStore alertStore;
    private final RegionalAlertExtractionService extractionService;
    private final NoticeHistoryRecorder noticeHistory;
    private final RegionalSourcePresence presence;

    public RegionalIngestionHealthController(
        MetrolinxProperties properties,
        RegionalIngestionRunStore runStore,
        RegionalIngestionFreshness freshness,
        RegionalFeedAvailabilityService availabilityService,
        MetrolinxAlertNormalizer normalizer
    ) {
        this(properties, runStore, freshness, availabilityService, normalizer, null);
    }

    public RegionalIngestionHealthController(
        MetrolinxProperties properties,
        RegionalIngestionRunStore runStore,
        RegionalIngestionFreshness freshness,
        RegionalFeedAvailabilityService availabilityService,
        MetrolinxAlertNormalizer normalizer,
        RegionalAlertStore alertStore
    ) {
        this(properties, runStore, freshness, availabilityService, normalizer, alertStore, null, null, null);
    }

    @Autowired
    public RegionalIngestionHealthController(
        MetrolinxProperties properties,
        RegionalIngestionRunStore runStore,
        RegionalIngestionFreshness freshness,
        RegionalFeedAvailabilityService availabilityService,
        MetrolinxAlertNormalizer normalizer,
        RegionalAlertStore alertStore,
        RegionalAlertExtractionService extractionService,
        NoticeHistoryRecorder noticeHistory,
        RegionalSourcePresence presence
    ) {
        this.presence = presence;
        this.extractionService = extractionService;
        this.noticeHistory = noticeHistory;
        this.properties = properties;
        this.runStore = runStore;
        this.freshness = freshness;
        this.availabilityService = availabilityService;
        this.normalizer = normalizer;
        this.alertStore = alertStore;
    }

    @GetMapping
    public RegionalIngestionHealthResponse health() {
        Optional<IngestionRunSnapshot> latest = runStore.findLatest();
        IngestionRunSnapshot run = latest.orElse(null);
        Map<String, RegionalIngestionRunStore.SourceStatus> sourceStatuses = run == null
            ? Map.of()
            : runStore.findSourceStatuses(run.id()).stream().collect(Collectors.toMap(
                RegionalIngestionRunStore.SourceStatus::sourceSystem,
                Function.identity()
            ));
        List<CollectionHealth> collections = MetrolinxSourceSystem.descriptors().stream()
            .map(descriptor -> collectionHealth(descriptor, sourceStatuses.get(descriptor.sourceSystem()), run))
            .toList();
        return new RegionalIngestionHealthResponse(
            "Metrolinx Open API",
            properties.isEnabled(),
            properties.isConfigured(),
            freshness.isFresh(),
            run == null ? "not-run" : run.status(),
            run == null ? null : run.startedAt(),
            run == null ? null : run.completedAt(),
            run == null ? null : run.sourceFeedUpdatedAt(),
            run == null ? 0 : run.recordsFetched(),
            run == null ? 0 : run.recordsNormalized(),
            run == null ? 0 : run.recordsQuarantined(),
            run == null ? List.of() : run.quarantinedRecords(),
            collections,
            availabilityService.summarize(),
            publicSourceEndpoints(),
            normalizer.possibleDuplicates(),
            normalizer.lineAttribution(),
            normalizer.unconfirmedEffects(),
            alertStore == null || !freshness.isFresh() ? List.of()
                : RegionalPlannedWorkLinks.review(alertStore.findActiveAlerts()),
            extractionService == null ? List.of() : extractionService.overruledReadings(),
            extractionService == null ? null : extractionService.readingSummary(),
            noticeHistory == null ? List.of() : noticeHistory.repeatedNotices(RegionalNoticeHistory.NETWORK),
            presence == null ? List.of() : presence.heldRecords()
        );
    }

    private List<String> publicSourceEndpoints() {
        URI baseUrl = properties.getBaseUrl();
        if (baseUrl == null
            || !"https".equalsIgnoreCase(baseUrl.getScheme())
            || baseUrl.getHost() == null
            || !"api.openmetrolinx.com".equalsIgnoreCase(baseUrl.getHost())) {
            return List.of();
        }
        String basePath = baseUrl.getRawPath() == null ? "/" : baseUrl.getRawPath();
        if (!basePath.endsWith("/")) basePath += "/";
        String origin = "https://" + baseUrl.getHost().toLowerCase(java.util.Locale.ROOT);
        String publicBase = origin + (basePath.startsWith("/") ? basePath : "/" + basePath);
        return REQUIRED_SOURCE_PATHS.stream().map(publicBase::concat).toList();
    }

    private CollectionHealth collectionHealth(
        MetrolinxSourceSystem.Descriptor descriptor,
        RegionalIngestionRunStore.SourceStatus sourceStatus,
        IngestionRunSnapshot run
    ) {
        String status = sourceStatus != null
            ? sourceStatus.complete() ? "complete" : "unavailable"
            : run == null ? "not-run"
            : !"success".equals(run.status()) ? "not-evaluated" : "unknown";
        return new CollectionHealth(
            descriptor.sourceSystem(),
            descriptor.label(),
            descriptor.kind(),
            descriptor.required(),
            status,
            sourceStatus == null ? 0 : sourceStatus.recordsFetched(),
            sourceStatus == null ? null : sourceStatus.sourceUpdatedAt()
        );
    }

    public record RegionalIngestionHealthResponse(
        String source,
        boolean enabled,
        boolean configured,
        boolean fresh,
        String status,
        OffsetDateTime startedAt,
        OffsetDateTime completedAt,
        OffsetDateTime sourceUpdatedAt,
        int recordsFetched,
        int recordsNormalized,
        // Records the latest run set aside (kind:sourceId only; causes stay in ingestion_runs).
        int recordsQuarantined,
        List<String> quarantinedRecords,
        List<CollectionHealth> collections,
        RegionalFeedAvailabilityService.RegionalFeedAvailability feedAvailability,
        List<String> sourceEndpoints,
        /** Events from the latest poll that may be one rider event but stay separate; for review. */
        List<MetrolinxAlertNormalizer.PossibleDuplicate> possibleDuplicates,
        /** Events from the latest poll shown on other lines than Metrolinx tagged them with; for review. */
        List<MetrolinxAlertNormalizer.LineAttributionNote> lineAttribution,
        /** Events listed only at the top of Service Notices because their words state no plain effect; for review. */
        List<MetrolinxAlertNormalizer.UnconfirmedEffect> unconfirmedEffects,
        /** Current closures read as incidents, and day-of copies linked to announced planned work; for review. */
        List<RegionalPlannedWorkLinks.ReviewNote> plannedWork,
        /** High-confidence model readings the latest poll set aside by rule; for review. */
        List<RegionalAlertExtractionService.OverruledReading> overruledReadings,
        /** How the latest poll used model readings, and every reading-vs-classifier disagreement; for review. */
        RegionalAlertExtractionService.ReadingSummary modelReadings,
        /** Notices the GO/UP panel listed more than once in the latest poll; for review. */
        List<RepeatedNotice> repeatedNotices,
        /** Unlisted records the latest poll kept: another feed lists their notice, or nothing of their event was listed for under 5 minutes. */
        List<RegionalSourcePresence.HeldRecord> heldRecords
    ) {}

    public record CollectionHealth(
        String sourceSystem,
        String label,
        String kind,
        boolean required,
        String status,
        int recordsFetched,
        OffsetDateTime sourceUpdatedAt
    ) {}
}
