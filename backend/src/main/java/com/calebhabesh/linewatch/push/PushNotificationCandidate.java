package com.calebhabesh.linewatch.push;

import java.time.Instant;

public record PushNotificationCandidate(
    String accountId,
    String commuteId,
    String legId,
    String lineId,
    String lineNumber,
    String category,
    String eventType,
    String reminderBucket,
    String sourceIncidentKey,
    String notificationKey,
    String dedupeKey,
    FormattedPushNotification notification,
    String url,
    String updateFingerprint,
    boolean deliveryAllowed,
    Instant sourceUpdatedAt
) {
    public PushNotificationCandidate {
        dedupeKey = PushDedupeKeys.fit(dedupeKey);
    }

    public PushNotificationCandidate(
        String accountId,
        String commuteId,
        String legId,
        String lineId,
        String lineNumber,
        String category,
        String eventType,
        String reminderBucket,
        String sourceIncidentKey,
        String notificationKey,
        String dedupeKey,
        FormattedPushNotification notification,
        String url,
        String updateFingerprint,
        boolean deliveryAllowed
    ) {
        this(
            accountId,
            commuteId,
            legId,
            lineId,
            lineNumber,
            category,
            eventType,
            reminderBucket,
            sourceIncidentKey,
            notificationKey,
            dedupeKey,
            notification,
            url,
            updateFingerprint,
            deliveryAllowed,
            null
        );
    }

    public PushNotificationCandidate(
        String accountId,
        String commuteId,
        String legId,
        String lineId,
        String lineNumber,
        String category,
        String eventType,
        String reminderBucket,
        String sourceIncidentKey,
        String notificationKey,
        String dedupeKey,
        FormattedPushNotification notification,
        String url
    ) {
        this(
            accountId,
            commuteId,
            legId,
            lineId,
            lineNumber,
            category,
            eventType,
            reminderBucket,
            sourceIncidentKey,
            notificationKey,
            dedupeKey,
            notification,
            url,
            PushNotificationUpdateFingerprint.forCandidate(null, eventType, notification, url),
            true,
            null
        );
    }

    public PushNotificationCandidate(
        String accountId,
        String commuteId,
        String legId,
        String lineId,
        String lineNumber,
        String category,
        String eventType,
        String reminderBucket,
        String sourceIncidentKey,
        String notificationKey,
        String dedupeKey,
        FormattedPushNotification notification,
        String url,
        boolean deliveryAllowed
    ) {
        this(
            accountId,
            commuteId,
            legId,
            lineId,
            lineNumber,
            category,
            eventType,
            reminderBucket,
            sourceIncidentKey,
            notificationKey,
            dedupeKey,
            notification,
            url,
            PushNotificationUpdateFingerprint.forCandidate(null, eventType, notification, url),
            deliveryAllowed,
            null
        );
    }

    public boolean savedCommuteScoped() {
        return commuteId != null && !commuteId.isBlank();
    }

    public boolean lineScoped() {
        return lineId != null && !lineId.isBlank() && !savedCommuteScoped();
    }

    public boolean clearedUpdate() {
        return "service-restored".equals(eventType);
    }

    /** Stable incident identity across current/planned notification category changes. */
    public String canonicalIncidentKey() {
        if (sourceIncidentKey == null) {
            return "";
        }
        int separator = sourceIncidentKey.indexOf('|');
        return separator < 0 ? sourceIncidentKey : sourceIncidentKey.substring(separator + 1);
    }

    public String title() {
        return notification.title();
    }

    public String body() {
        return notification.body();
    }

    public String notificationSubject() {
        return notification.notificationSubject();
    }

    public String eventLocation() {
        return notification.eventLocation();
    }

    public String displayDirection() {
        return notification.displayDirection();
    }

    public String scopeLabel() {
        return notification.scopeLabel();
    }

    public Instant sourceEventAt() {
        return notification.sourceEventAt();
    }

    PushNotificationCandidate withDedupeKey(String occurrenceDedupeKey) {
        return new PushNotificationCandidate(
            accountId, commuteId, legId, lineId, lineNumber, category, eventType, reminderBucket,
            sourceIncidentKey, notificationKey, occurrenceDedupeKey, notification, url, updateFingerprint,
            deliveryAllowed, sourceUpdatedAt
        );
    }
}
