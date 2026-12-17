package com.calebhabesh.linewatch.regional;

import com.calebhabesh.linewatch.cache.DashboardCacheService;
import com.calebhabesh.linewatch.ingestion.FeedApplicationCounts;
import java.util.List;
import org.springframework.stereotype.Service;

@Service
public class MetrolinxIngestionService {
    private final MetrolinxApiClient client;
    private final MetrolinxAlertNormalizer normalizer;
    private final RegionalFeedApplicationService applicationService;
    private final RegionalIngestionRunService runService;
    private final RegionalTripChangeService tripChangeService;
    private final DashboardCacheService cache;
    private final RegionalAlertExtractionService extractionService;
    private final RegionalSourcePresence presence;

    public MetrolinxIngestionService(
        MetrolinxApiClient client,
        MetrolinxAlertNormalizer normalizer,
        RegionalFeedApplicationService applicationService,
        RegionalIngestionRunService runService,
        RegionalTripChangeService tripChangeService,
        DashboardCacheService cache,
        RegionalAlertExtractionService extractionService,
        RegionalSourcePresence presence
    ) {
        this.client = client;
        this.normalizer = normalizer;
        this.applicationService = applicationService;
        this.runService = runService;
        this.tripChangeService = tripChangeService;
        this.cache = cache;
        this.extractionService = extractionService;
        this.presence = presence;
    }

    public FeedApplicationCounts ingestNow() {
        long runId = runService.start();
        try {
            MetrolinxFeed feed;
            try {
                feed = client.fetchAlerts();
                runService.recordSourceStatuses(runId, feed);
            } catch (MetrolinxClientException exception) {
                runService.recordSourceOutcomes(runId, exception.sourceOutcomes());
                throw exception;
            }
            // A missing copy of a listed event stands in for itself, and an event whose every copy is
            // missing is held briefly: one feed dropping a copy is not the event ending.
            RegionalSourcePresence.Assembled assembled = presence.assemble(feed, normalizer::classify);
            MetrolinxFeed present = assembled.feed();
            List<RegionalAlertClassification> classifications = assembled.classifications();
            // Optional model readings: new notice text is read now (within a short budget) so the
            // first stored version and any push use it; otherwise the deterministic result stands.
            extractionService.observe(classifications);
            extractionService.readNew(classifications);
            classifications = normalizer.settle(present, extractionService.refine(classifications));
            List<RegionalNormalizedAlert> alerts = normalizer.normalize(present, classifications);
            FeedApplicationCounts counts = applicationService.apply(feed, alerts, classifications);
            tripChangeService.recordCurrentCancellations();
            runService.succeed(runId, counts, feed);
            cache.evictDashboard();
            return counts;
        } catch (RuntimeException exception) {
            runService.fail(runId, exception);
            throw exception;
        }
    }

}
