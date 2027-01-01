package com.calebhabesh.linewatch.observability;

import com.calebhabesh.linewatch.ingestion.IngestionRunSnapshot;
import com.calebhabesh.linewatch.regional.MetrolinxProperties;
import com.calebhabesh.linewatch.regional.RegionalIngestionFreshness;
import com.calebhabesh.linewatch.regional.RegionalIngestionRunStore;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.binder.MeterBinder;
import java.time.Clock;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * GO/UP (Metrolinx) ingestion gauges, the regional counterpart of the TTC ingestion gauges in
 * {@link LinewatchHealthMetrics}. Gauges read NaN while Metrolinx ingestion is disabled or
 * unconfigured, so a deliberately off source never alerts.
 */
@Component
public class RegionalIngestionHealthMetrics implements MeterBinder {
    private final RegionalIngestionFreshness freshness;
    private final MetrolinxProperties properties;
    private final ScrapeSnapshotCache<Optional<IngestionRunSnapshot>> latestSuccessful;

    public RegionalIngestionHealthMetrics(
        RegionalIngestionRunStore runStore,
        RegionalIngestionFreshness freshness,
        MetrolinxProperties properties
    ) {
        this(runStore, freshness, properties, Clock.systemUTC());
    }

    @Autowired
    public RegionalIngestionHealthMetrics(
        RegionalIngestionRunStore runStore,
        RegionalIngestionFreshness freshness,
        MetrolinxProperties properties,
        Clock clock
    ) {
        this.freshness = freshness;
        this.properties = properties;
        this.latestSuccessful = new ScrapeSnapshotCache<>(clock, runStore::findLatestSuccessful);
    }

    @Override
    public void bindTo(MeterRegistry registry) {
        Gauge.builder("linewatch_regional_ingestion_live", this, RegionalIngestionHealthMetrics::live)
            .description("Whether GO/UP data has a fresh successful Metrolinx ingestion run (NaN when disabled)")
            .register(registry);
        Gauge.builder("linewatch_regional_ingestion_records_quarantined", this, RegionalIngestionHealthMetrics::quarantined)
            .description("Metrolinx records the latest successful run set aside because they failed to persist")
            .register(registry);
    }

    private boolean active() {
        return properties.isEnabled() && properties.isConfigured();
    }

    double live() {
        return active()
            ? (freshness.remainingFreshness(latestSuccessful.get()).isPresent() ? 1.0 : 0.0)
            : Double.NaN;
    }

    double quarantined() {
        return active()
            ? latestSuccessful.get().map(run -> (double) run.recordsQuarantined()).orElse(0.0)
            : Double.NaN;
    }
}
