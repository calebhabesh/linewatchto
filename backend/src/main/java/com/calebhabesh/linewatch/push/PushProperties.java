package com.calebhabesh.linewatch.push;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("linewatch.push")
public class PushProperties {
    private boolean enabled = false;
    private String vapidPublicKey = "";
    private String vapidPrivateKey = "";
    private String vapidSubject = "mailto:linewatch@example.invalid";
    private String receiptSigningSecret = "";
    private long evaluationDelayMs = 60_000;
    private Duration activeDeliveryTtl = Duration.ofHours(1);
    private Duration activeDisplayTtl = Duration.ofMinutes(10);
    private Duration clearedDeliveryTtl = Duration.ofHours(24);
    private Duration clearedNotificationRetention = Duration.ofHours(24);
    private Duration connectTimeout = Duration.ofSeconds(3);
    private Duration requestTimeout = Duration.ofSeconds(10);
    private Duration diagnosticTestCooldown = Duration.ofMinutes(1);
    private int maxEnabledSubscriptionsPerAccount = 5;
    private int parallelAccounts = 8;
    private int parallelDatabaseWork = 3;

    public boolean isEnabled() {
        return enabled;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    public String getVapidPublicKey() {
        return vapidPublicKey;
    }

    public void setVapidPublicKey(String vapidPublicKey) {
        this.vapidPublicKey = vapidPublicKey;
    }

    public String getVapidPrivateKey() {
        return vapidPrivateKey;
    }

    public void setVapidPrivateKey(String vapidPrivateKey) {
        this.vapidPrivateKey = vapidPrivateKey;
    }

    public String getVapidSubject() {
        return vapidSubject;
    }

    public void setVapidSubject(String vapidSubject) {
        this.vapidSubject = vapidSubject;
    }

    public String getReceiptSigningSecret() {
        return receiptSigningSecret;
    }

    public void setReceiptSigningSecret(String receiptSigningSecret) {
        this.receiptSigningSecret = receiptSigningSecret;
    }

    public long getEvaluationDelayMs() {
        return evaluationDelayMs;
    }

    public void setEvaluationDelayMs(long evaluationDelayMs) {
        this.evaluationDelayMs = evaluationDelayMs;
    }

    public Duration getActiveDeliveryTtl() {
        return activeDeliveryTtl;
    }

    public void setActiveDeliveryTtl(Duration activeDeliveryTtl) {
        this.activeDeliveryTtl = activeDeliveryTtl;
    }

    public Duration getActiveDisplayTtl() {
        return activeDisplayTtl;
    }

    public void setActiveDisplayTtl(Duration activeDisplayTtl) {
        this.activeDisplayTtl = activeDisplayTtl;
    }

    public Duration getClearedDeliveryTtl() {
        return clearedDeliveryTtl;
    }

    public void setClearedDeliveryTtl(Duration clearedDeliveryTtl) {
        this.clearedDeliveryTtl = clearedDeliveryTtl;
    }

    public Duration deliveryTtlForState(String state) {
        boolean cleared = "CLEARED".equalsIgnoreCase(state);
        Duration ttl = cleared ? clearedDeliveryTtl : activeDeliveryTtl;
        if (ttl == null || ttl.isZero() || ttl.isNegative()) {
            return cleared ? Duration.ofHours(24) : Duration.ofHours(1);
        }
        return ttl;
    }

    public Duration displayTtlForState(String state) {
        boolean cleared = "CLEARED".equalsIgnoreCase(state);
        Duration ttl = cleared ? clearedDeliveryTtl : activeDisplayTtl;
        if (ttl == null || ttl.isZero() || ttl.isNegative()) {
            return cleared ? Duration.ofHours(24) : Duration.ofMinutes(10);
        }
        return ttl;
    }

    public Duration getClearedNotificationRetention() {
        return clearedNotificationRetention;
    }

    public void setClearedNotificationRetention(Duration clearedNotificationRetention) {
        this.clearedNotificationRetention = clearedNotificationRetention;
    }

    public Duration getConnectTimeout() { return connectTimeout; }
    public void setConnectTimeout(Duration connectTimeout) { this.connectTimeout = connectTimeout; }
    public Duration getRequestTimeout() { return requestTimeout; }
    public void setRequestTimeout(Duration requestTimeout) { this.requestTimeout = requestTimeout; }
    public Duration getDiagnosticTestCooldown() { return diagnosticTestCooldown; }
    public void setDiagnosticTestCooldown(Duration diagnosticTestCooldown) { this.diagnosticTestCooldown = diagnosticTestCooldown; }
    public int getMaxEnabledSubscriptionsPerAccount() { return maxEnabledSubscriptionsPerAccount; }
    public void setMaxEnabledSubscriptionsPerAccount(int maxEnabledSubscriptionsPerAccount) {
        this.maxEnabledSubscriptionsPerAccount = maxEnabledSubscriptionsPerAccount;
    }

    /** Accounts a check evaluates side by side, and so the most sends in flight; 1 is one after another. */
    public int getParallelAccounts() { return Math.max(1, parallelAccounts); }
    public void setParallelAccounts(int parallelAccounts) { this.parallelAccounts = parallelAccounts; }
    /** How many of those may work at once other than waiting on a send; each holds at most one database connection. */
    public int getParallelDatabaseWork() { return Math.max(1, parallelDatabaseWork); }
    public void setParallelDatabaseWork(int parallelDatabaseWork) { this.parallelDatabaseWork = parallelDatabaseWork; }

    public boolean webPushConfigured() {
        return !blank(vapidPublicKey) && !blank(vapidPrivateKey);
    }

    private boolean blank(String value) {
        return value == null || value.isBlank();
    }
}
