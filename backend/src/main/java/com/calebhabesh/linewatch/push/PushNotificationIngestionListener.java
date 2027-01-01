package com.calebhabesh.linewatch.push;

import com.calebhabesh.linewatch.ingestion.TtcAlertIngestionSucceededEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "linewatch.push.enabled", havingValue = "true")
public class PushNotificationIngestionListener {
    private static final Logger log = LoggerFactory.getLogger(PushNotificationIngestionListener.class);

    private final PushNotificationJob job;

    public PushNotificationIngestionListener(PushNotificationJob job) {
        this.job = job;
    }

    /** Shares the timer's lock: two checks at once could send a rider the same push twice. */
    @Async
    @EventListener
    public void onTtcAlertIngestionSucceeded(TtcAlertIngestionSucceededEvent event) {
        try {
            job.evaluateSavedCommuteNotifications();
        } catch (RuntimeException exception) {
            log.warn("Push notification evaluation failed after TTC alert ingestion run {}", event.runId(), exception);
        }
    }
}
