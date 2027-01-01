package com.calebhabesh.linewatch.arrival.live;

import com.calebhabesh.linewatch.arrival.ArrivalProperties;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Reads the subway feed and the train markers' segment times once the beans exist, while the web
 * server is still starting. The scheduled jobs begin 10 and 20 seconds after the app is up, and the
 * train map was empty until then after every restart. Runs in the background, so a slow feed or
 * database never delays the start.
 */
@Component
public class GtfsRtSubwayStartupPrimer implements SmartInitializingSingleton {
    private static final Logger log = LoggerFactory.getLogger(GtfsRtSubwayStartupPrimer.class);
    /** TTC's feed answers without any trains for a few seconds at a time. The polling job takes over. */
    static final int MAX_FEED_READS = 10;

    private final ArrivalProperties properties;
    private final GtfsRtSubwayArrivalRefreshService refreshService;
    private final GtfsRtSubwayTrainMarkerService markerService;
    private final Duration retryDelay;

    @Autowired
    public GtfsRtSubwayStartupPrimer(
        ArrivalProperties properties,
        GtfsRtSubwayArrivalRefreshService refreshService,
        GtfsRtSubwayTrainMarkerService markerService
    ) {
        this(properties, refreshService, markerService, Duration.ofSeconds(1));
    }

    GtfsRtSubwayStartupPrimer(
        ArrivalProperties properties,
        GtfsRtSubwayArrivalRefreshService refreshService,
        GtfsRtSubwayTrainMarkerService markerService,
        Duration retryDelay
    ) {
        this.properties = properties;
        this.refreshService = refreshService;
        this.markerService = markerService;
        this.retryDelay = retryDelay;
    }

    @Override
    public void afterSingletonsInstantiated() {
        if (properties.getProvider() != ArrivalProperties.ProviderMode.LIVE) {
            return;
        }
        Thread.ofPlatform().daemon().name("linewatch-prime-feed").start(this::primeFeed);
        Thread.ofPlatform().daemon().name("linewatch-prime-weights").start(this::primeWeights);
    }

    void primeFeed() {
        for (int read = 1; read <= MAX_FEED_READS; read++) {
            try {
                if (!refreshService.refresh().arrivals().isEmpty()) {
                    return;
                }
            } catch (RuntimeException exception) {
                log.warn("Startup read {} of the TTC GTFS-RT subway feed failed: {}", read, exception.toString());
            }
            try {
                Thread.sleep(retryDelay);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                return;
            }
        }
    }

    void primeWeights() {
        try {
            markerService.warmSegmentWeights();
        } catch (RuntimeException exception) {
            log.warn("Failed to warm train marker segment weights at startup", exception);
        }
    }
}
