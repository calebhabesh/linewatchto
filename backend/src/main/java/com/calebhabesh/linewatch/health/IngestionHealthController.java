package com.calebhabesh.linewatch.health;

import com.calebhabesh.linewatch.ingestion.IngestionFreshness;
import com.calebhabesh.linewatch.ingestion.IngestionRunSnapshot;
import com.calebhabesh.linewatch.ingestion.IngestionRunStore;
import com.calebhabesh.linewatch.ingestion.AlertIngestionProperties;
import com.calebhabesh.linewatch.ingestion.TtcAlertStore;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryRecorder;
import com.calebhabesh.linewatch.noticehistory.RepeatedNotice;
import com.calebhabesh.linewatch.noticehistory.TtcNoticeHistory;
import java.net.URI;
import java.time.OffsetDateTime;
import java.util.Optional;
import com.calebhabesh.linewatch.cache.DashboardCacheProperties;
import com.calebhabesh.linewatch.cache.DashboardCacheService;
import tools.jackson.core.type.TypeReference;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/health/ingestion")
public class IngestionHealthController {
    private final IngestionRunStore store;
    private final IngestionFreshness ingestionFreshness;
    private final DashboardCacheService cache;
    private final DashboardCacheProperties cacheProperties;
    private final AlertIngestionProperties ingestionProperties;
    private final TtcFeedAvailabilityService availabilityService;
    private final TtcAlertStore alertStore;
    private final NoticeHistoryRecorder noticeHistory;

    public IngestionHealthController(
        IngestionRunStore store,
        IngestionFreshness ingestionFreshness,
        DashboardCacheService cache,
        DashboardCacheProperties cacheProperties,
        AlertIngestionProperties ingestionProperties,
        TtcFeedAvailabilityService availabilityService,
        TtcAlertStore alertStore,
        NoticeHistoryRecorder noticeHistory
    ) {
        this.store = store;
        this.ingestionFreshness = ingestionFreshness;
        this.cache = cache;
        this.cacheProperties = cacheProperties;
        this.ingestionProperties = ingestionProperties;
        this.availabilityService = availabilityService;
        this.alertStore = alertStore;
        this.noticeHistory = noticeHistory;
    }

    @GetMapping
    public IngestionHealthResponse ingestion() {
        return cache.getOrCompute(
            "health:ingestion",
            new TypeReference<IngestionHealthResponse>() {},
            cacheProperties.getIngestionHealthTtl(),
            this::buildIngestion
        );
    }

    private IngestionHealthResponse buildIngestion() {
        return store.findLatest()
            .map(this::toResponse)
            .orElseGet(() -> new IngestionHealthResponse(
                "not-run", false, null, null, 0, 0, 0, 0, 0, java.util.List.of(), null,
                ingestionProperties.isSubwayClosureSupplementEnabled(), false, 0,
                availabilityService.summarize(), publicSourceEndpoint(), alertStore.cutOffTitles(),
                noticeHistory.repeatedNotices(TtcNoticeHistory.NETWORK)
            ));
    }

    private IngestionHealthResponse toResponse(IngestionRunSnapshot run) {
        return new IngestionHealthResponse(
            run.status(),
            ingestionFreshness.isDashboardFresh(),
            run.startedAt(),
            run.completedAt(),
            run.recordsFetched(),
            run.recordsStaged(),
            run.recordsNormalized(),
            run.recordsUnmatched(),
            run.recordsQuarantined(),
            run.quarantinedRecords(),
            run.sourceFeedUpdatedAt(),
            ingestionProperties.isSubwayClosureSupplementEnabled(),
            run.subwayClosureSupplementAvailable(),
            run.subwayClosureRecordsFetched(),
            availabilityService.summarize(),
            publicSourceEndpoint(),
            alertStore.cutOffTitles(),
            noticeHistory.repeatedNotices(TtcNoticeHistory.NETWORK)
        );
    }

    private String publicSourceEndpoint() {
        URI endpoint = ingestionProperties.getUrl();
        if (endpoint == null
            || !"https".equalsIgnoreCase(endpoint.getScheme())
            || endpoint.getHost() == null
            || !(endpoint.getHost().equalsIgnoreCase("ttc.ca")
                || endpoint.getHost().toLowerCase(java.util.Locale.ROOT).endsWith(".ttc.ca"))) {
            return null;
        }
        String path = endpoint.getRawPath() == null ? "" : endpoint.getRawPath();
        return "https://" + endpoint.getHost().toLowerCase(java.util.Locale.ROOT) + path;
    }

    public record IngestionHealthResponse(
        String status,
        boolean dashboardLive,
        OffsetDateTime startedAt,
        OffsetDateTime completedAt,
        int recordsFetched,
        int recordsStaged,
        int recordsNormalized,
        int recordsUnmatched,
        // Records the latest run set aside (kind:sourceId only; causes stay in ingestion_runs).
        int recordsQuarantined,
        java.util.List<String> quarantinedRecords,
        OffsetDateTime sourceFeedUpdatedAt,
        boolean subwayClosureSupplementEnabled,
        boolean subwayClosureSupplementAvailable,
        int subwayClosureRecordsFetched,
        TtcFeedAvailabilityService.TtcFeedAvailability feedAvailability,
        String sourceEndpoint,
        // Active subway titles TTC cut short: completed from headerText, and source IDs still cut off.
        TtcAlertStore.CutOffTitles cutOffTitles,
        // Streetcar and bus notices the panel listed more than once in the latest poll; for review.
        java.util.List<RepeatedNotice> repeatedNotices
    ) {}
}
