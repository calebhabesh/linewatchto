package com.calebhabesh.linewatch.maintenance;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("linewatch.maintenance.cleanup")
public class MaintenanceCleanupProperties {
    public static final Duration MIN_NOTICE_HISTORY_RETENTION = Duration.ofDays(31);

    private boolean enabled = true;
    private Duration ingestionRunRetention = Duration.ofDays(90);
    private Duration alertSourceRecordRetention = Duration.ofDays(90);
    // Alert History serves 30 days of notices; one day of margin covers the daily cleanup cadence.
    private Duration noticeHistoryRetention = MIN_NOTICE_HISTORY_RETENTION;
    private int retainInactiveGtfsImports = 1;

    public boolean isEnabled() {
        return enabled;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    public Duration getIngestionRunRetention() {
        return ingestionRunRetention;
    }

    public void setIngestionRunRetention(Duration ingestionRunRetention) {
        this.ingestionRunRetention = ingestionRunRetention;
    }

    public Duration getAlertSourceRecordRetention() {
        return alertSourceRecordRetention;
    }

    public void setAlertSourceRecordRetention(Duration alertSourceRecordRetention) {
        this.alertSourceRecordRetention = alertSourceRecordRetention;
    }

    /** Never below {@link #MIN_NOTICE_HISTORY_RETENTION}, so a 30-day Alert History stays whole. */
    public Duration getNoticeHistoryRetention() {
        return noticeHistoryRetention == null || noticeHistoryRetention.compareTo(MIN_NOTICE_HISTORY_RETENTION) < 0
            ? MIN_NOTICE_HISTORY_RETENTION
            : noticeHistoryRetention;
    }

    public void setNoticeHistoryRetention(Duration noticeHistoryRetention) {
        this.noticeHistoryRetention = noticeHistoryRetention;
    }

    public int getRetainInactiveGtfsImports() {
        return retainInactiveGtfsImports;
    }

    public void setRetainInactiveGtfsImports(int retainInactiveGtfsImports) {
        this.retainInactiveGtfsImports = retainInactiveGtfsImports;
    }
}
