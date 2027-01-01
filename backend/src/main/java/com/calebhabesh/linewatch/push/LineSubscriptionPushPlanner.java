package com.calebhabesh.linewatch.push;

import com.calebhabesh.linewatch.alert.AlertDashboardService;
import com.calebhabesh.linewatch.alert.TtcDashboardReadModel;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class LineSubscriptionPushPlanner {
    private final AlertDashboardService dashboardService;
    private final Clock clock;
    private final PushNotificationFormatter formatter;

    @Autowired
    public LineSubscriptionPushPlanner(
        AlertDashboardService dashboardService,
        Clock clock,
        PushNotificationFormatter formatter
    ) {
        this.dashboardService = dashboardService;
        this.clock = clock;
        this.formatter = formatter;
    }

    public List<PushNotificationCandidate> candidatesFor(String accountId, List<String> subscribedLineIds) {
        return candidatesFor(accountId, subscribedLineIds, PlannedClosureFollowUpPolicy.SMART);
    }

    public List<PushNotificationCandidate> candidatesFor(
        String accountId,
        List<String> subscribedLineIds,
        PlannedClosureFollowUpPolicy followUpPolicy
    ) {
        return candidatesFor(accountId, subscribedLineIds, followUpPolicy, this::readAlerts);
    }

    TtcDashboardReadModel readAlerts() {
        return dashboardService.createReadModel();
    }

    List<PushNotificationCandidate> candidatesFor(
        String accountId,
        List<String> subscribedLineIds,
        PlannedClosureFollowUpPolicy followUpPolicy,
        Supplier<TtcDashboardReadModel> alerts
    ) {
        if (subscribedLineIds == null || subscribedLineIds.isEmpty()) {
            return List.of();
        }

        PlannedClosureFollowUpPolicy effectivePolicy = followUpPolicy == null
            ? PlannedClosureFollowUpPolicy.SMART
            : followUpPolicy;
        List<PushNotificationCandidate> candidates = new ArrayList<>();
        Instant now = clock.instant();
        // One load for the whole answer: without a read model every call below reads all alerts again.
        TtcDashboardReadModel readModel = alerts.get();
        List<AlertDashboardService.PlannedClosureDto> plannedClosures = dashboardService.plannedClosures(readModel);
        Map<String, AlertDashboardService.PlannedClosureDto> closuresById = new HashMap<>();
        for (AlertDashboardService.PlannedClosureDto closure : plannedClosures) {
            closuresById.putIfAbsent(closure.id(), closure);
        }

        for (AlertDashboardService.ActiveAlertDto alert : dashboardService.activeAlerts(readModel)) {
            if (subscribedLineIds.contains(alert.lineId())
                && ("suspension".equals(alert.severity()) || "planned".equals(alert.severity()))) {
                boolean activePlannedClosure = "planned".equals(alert.severity());
                String eventType = activePlannedClosure ? "planned-closure" : "suspension";
                String impactId = activePlannedClosure && alert.relatedPlannedClosureId() != null
                    ? alert.relatedPlannedClosureId()
                    : alert.id();
                String notificationImpactId = activePlannedClosure
                    ? PlannedClosurePushIdentity.stableId(
                        alert.lineId(),
                        alert.affectedSegmentIds(),
                        alert.location(),
                        alert.startedAt(),
                        impactId
                    )
                    : impactId;
                AlertDashboardService.PlannedClosureDto parent = activePlannedClosure
                    ? closuresById.get(impactId)
                    : null;
                candidates.add(createLineCandidate(
                    accountId,
                    alert.lineId(),
                    alert.lineNumber(),
                    "line-current",
                    eventType,
                    "on-change",
                    notificationImpactId,
                    alert.location(),
                    alert.displayDirection(),
                    alert.cause(),
                    notificationTitle(alert.notificationTitle(), alert.title()),
                    alert.description(),
                    alert.shuttle(),
                    null,
                    null,
                    alert.startedAt() == null ? null : alert.startedAt().toInstant(),
                    parent == null ? null : instant(parent.activeWindowEnd()),
                    activePlannedClosure ? "suspension" : null,
                    alert.updatedAt(),
                    activePlannedClosure
                        ? impactUrl("closures", eventType, impactId, alert.lineId())
                        : impactUrl("alerts", eventType, impactId, alert.lineId())
                ));
            }
        }

        for (AlertDashboardService.DelayAlertDto delay : dashboardService.delays(readModel)) {
            if (subscribedLineIds.contains(delay.lineId())) {
                boolean planned = delay.relatedPlannedClosureId() != null;
                String eventType = planned ? "planned-closure" : "delay";
                String impactId = planned ? PlannedClosurePushIdentity.stableId(delay.lineId(),
                    delay.affectedSegmentIds(), delay.location(), delay.startedAt(), delay.relatedPlannedClosureId()) : delay.id();
                candidates.add(createLineCandidate(
                    accountId,
                    delay.lineId(),
                    delay.lineNumber(),
                    "line-current",
                    eventType,
                    "on-change",
                    impactId,
                    delay.location(),
                    delay.displayDirection(),
                    delay.cause(),
                    notificationTitle(delay.notificationTitle(), delay.title()),
                    delay.description(),
                    delay.shuttle(),
                    null,
                    null,
                    delay.startedAt() == null ? null : delay.startedAt().toInstant(),
                    planned ? instant(delay.activeWindowEnd()) : null,
                    planned ? "delay" : null,
                    delay.updatedAt(),
                    impactUrl("delays", "delay", delay.id(), delay.lineId())
                ));
            }
        }

        for (AlertDashboardService.ReducedSpeedZoneDto zone : dashboardService.reducedSpeedZones(readModel)) {
            if (subscribedLineIds.contains(zone.lineId())) {
                candidates.add(createLineCandidate(
                    accountId,
                    zone.lineId(),
                    zone.lineNumber(),
                    "line-current",
                    "reduced-speed-zone",
                    "on-change",
                    zone.id(),
                    reducedSpeedZonePushLocation(zone),
                    zone.displayDirection(),
                    zone.cause(),
                    zone.title(),
                    zone.description(),
                    false,
                    zone.startedAt() == null ? null : zone.startedAt().toInstant(),
                    zone.updatedAt(),
                    impactUrl("reduced-speed-zones", "reduced-speed-zone", zone.id(), zone.lineId())
                ));
            }
        }

        for (AlertDashboardService.PlannedClosureDto closure : plannedClosures) {
            if (subscribedLineIds.contains(closure.lineId())) {
                String eventType = "planned-closure";
                String category = "line-planned";
                String url = impactUrl("closures", eventType, closure.id(), closure.lineId());

                OffsetDateTime eventStartAt = closure.nextWindowStart() != null
                    ? closure.nextWindowStart()
                    : closure.activeWindowStart() != null
                        ? closure.activeWindowStart()
                        : closure.startedAt();
                OffsetDateTime eventEndAt = closure.nextWindowStart() != null
                    ? closure.nextWindowEnd()
                    : closure.activeWindowStart() != null ? closure.activeWindowEnd() : null;
                Instant sourceEventAt = eventStartAt == null ? null : eventStartAt.toInstant();

                if (sourceEventAt != null && !now.isBefore(sourceEventAt)) {
                    continue;
                }
                String reminderBucket = effectivePolicy.reminderBucket(now, sourceEventAt);
                String notificationImpactId = PlannedClosurePushIdentity.stableId(
                    closure.lineId(),
                    closure.previewSegmentIds(),
                    closure.location(),
                    eventStartAt,
                    closure.id()
                );
                candidates.add(createLineCandidate(
                    accountId,
                    closure.lineId(),
                    closure.lineNumber(),
                    category,
                    eventType,
                    reminderBucket,
                    notificationImpactId,
                    closure.location(),
                    closure.displayDirection(),
                    closure.cause(),
                    notificationTitle(closure.notificationTitle(), closure.title()),
                    closure.description(),
                    closure.shuttle(),
                    closure.windowHours(),
                    closure.windowDates(),
                    sourceEventAt,
                    instant(eventEndAt),
                    null,
                    closure.updatedAt(),
                    url
                ));
            }
        }

        return candidates;
    }

    private String reducedSpeedZonePushLocation(AlertDashboardService.ReducedSpeedZoneDto zone) {
        if (!"multiple affected sections".equalsIgnoreCase(zone.location())) {
            return zone.location();
        }

        List<String> sections = zone.directionalDetails().stream()
            .map(detail -> reducedSpeedZoneSection(detail.location(), detail.displayDirection()))
            .filter(section -> !section.isBlank())
            .distinct()
            .toList();
        return sections.isEmpty() ? zone.location() : String.join("; ", sections);
    }

    private String reducedSpeedZoneSection(String location, String displayDirection) {
        String normalizedLocation = location == null ? "" : location.trim().replaceAll("\\s+", " ");
        String normalizedDirection = displayDirection == null
            ? ""
            : displayDirection.trim().replaceAll("\\s+", " ");
        if (normalizedLocation.isBlank() || normalizedDirection.isBlank()) {
            return normalizedLocation;
        }
        if (normalizedLocation.toLowerCase(java.util.Locale.ROOT)
            .contains(normalizedDirection.toLowerCase(java.util.Locale.ROOT))) {
            return normalizedLocation;
        }
        return normalizedLocation + " (" + normalizedDirection + ")";
    }

    private PushNotificationCandidate createLineCandidate(
        String accountId,
        String lineId,
        String lineNumber,
        String category,
        String eventType,
        String reminderBucket,
        String sourceId,
        String location,
        String displayDirection,
        String cause,
        String sourceTitle,
        String sourceDescription,
        boolean shuttle,
        Instant sourceEventAt,
        OffsetDateTime sourceUpdatedAt,
        String url
    ) {
        return createLineCandidate(
            accountId,
            lineId,
            lineNumber,
            category,
            eventType,
            reminderBucket,
            sourceId,
            location,
            displayDirection,
            cause,
            sourceTitle,
            sourceDescription,
            shuttle,
            null,
            null,
            sourceEventAt,
            null,
            null,
            sourceUpdatedAt,
            url
        );
    }

    private PushNotificationCandidate createLineCandidate(
        String accountId,
        String lineId,
        String lineNumber,
        String category,
        String eventType,
        String reminderBucket,
        String sourceId,
        String location,
        String displayDirection,
        String cause,
        String sourceTitle,
        String sourceDescription,
        boolean shuttle,
        String closureHours,
        String closureDates,
        Instant sourceEventAt,
        Instant windowEndAt,
        String currentEffect,
        OffsetDateTime sourceUpdatedAt,
        String url
    ) {
        String sourceIncidentKey = String.join("|", category, lineId, sourceId);
        String notificationKey = String.join("|", category, lineId, eventType, sourceId);
        FormattedPushNotification notification = formatter.formatActive(new PushNotificationFacts(
            lineId,
            lineNumber,
            eventType,
            reminderBucket,
            location,
            displayDirection,
            shuttle,
            null,
            null,
            sourceEventAt,
            cause,
            sourceTitle,
            sourceDescription,
            closureHours,
            closureDates,
            windowEndAt,
            currentEffect
        ));
        String updateFingerprint = "planned-closure".equals(eventType)
            ? PlannedClosurePushIdentity.updateFingerprint(
                sourceId,
                eventType,
                location,
                displayDirection,
                shuttle,
                cause,
                closureHours,
                closureDates
            )
            : PushNotificationUpdateFingerprint.forCandidate(
                sourceUpdatedAt, eventType, notification, url
            );
        String dedupeKey = String.join(
            "|", accountId, "line", lineId, eventType, reminderBucket, sourceId, "update", updateFingerprint
        );

        return new PushNotificationCandidate(
            accountId,
            null,
            null,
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
            true,
            sourceUpdatedAt == null ? null : sourceUpdatedAt.toInstant()
        );
    }

    private String impactUrl(String panel, String impactKind, String impactId, String lineId) {
        if (impactId == null || impactId.isBlank()) {
            return PushNotificationTargetUrls.withTargetLine("/?panel=" + encode(panel), lineId);
        }
        return PushNotificationTargetUrls.withTargetLine("/?panel=" + encode(panel)
            + "&impactKind=" + encode(impactKind)
            + "&impactId=" + encode(impactId), lineId);
    }

    private String notificationTitle(String notificationTitle, String displayTitle) {
        return notificationTitle == null || notificationTitle.isBlank()
            ? displayTitle
            : notificationTitle;
    }

    private static Instant instant(OffsetDateTime value) {
        return value == null ? null : value.toInstant();
    }

    private String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
}
