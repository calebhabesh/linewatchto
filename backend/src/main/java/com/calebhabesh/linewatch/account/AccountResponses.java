package com.calebhabesh.linewatch.account;

import com.calebhabesh.linewatch.commute.CommuteResponses;
import java.time.Instant;
import java.util.List;

public final class AccountResponses {
    private AccountResponses() {}

    public record UserResponse(String id, String email, String displayName, boolean demo, boolean googleLinked) {}

    public record AuthResponse(
        boolean authenticated,
        UserResponse user,
        @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
        String sessionToken
    ) {
        public AuthResponse(boolean authenticated, UserResponse user) {
            this(authenticated, user, null);
        }
    }

    public record AuthSession(UserResponse user, String rawSessionToken, Instant expiresAt) {}

    public record AuthConfigResponse(boolean googleSignInAvailable, String googleClientId) {}

    public record SavedCommuteResponse(
        String id,
        String label,
        String networkId,
        String originStationId,
        String originStationName,
        String destinationStationId,
        String destinationStationName,
        String routeLabel,
        boolean watchReturnTrip,
        CommuteResponses.CommuteLegResponse outboundLeg,
        CommuteResponses.CommuteLegResponse returnLeg,
        CommuteResponses.PathResponse path,
        CommuteResponses.ImpactResponse impact,
        SavedCommuteNotificationRuleResponse notificationRule,
        Instant createdAt,
        Instant updatedAt,
        String viaStationId,
        String viaStationName,
        String originNetworkId,
        String destinationNetworkId,
        TransferPointResponse transferPoint
    ) {
        public SavedCommuteResponse(
            String id,
            String label,
            String networkId,
            String originStationId,
            String originStationName,
            String destinationStationId,
            String destinationStationName,
            String routeLabel,
            boolean watchReturnTrip,
            CommuteResponses.CommuteLegResponse outboundLeg,
            CommuteResponses.CommuteLegResponse returnLeg,
            CommuteResponses.PathResponse path,
            CommuteResponses.ImpactResponse impact,
            SavedCommuteNotificationRuleResponse notificationRule,
            Instant createdAt,
            Instant updatedAt,
            String viaStationId,
            String viaStationName
        ) {
            this(
                id, label, networkId, originStationId, originStationName, destinationStationId,
                destinationStationName, routeLabel, watchReturnTrip, outboundLeg, returnLeg,
                path, impact, notificationRule, createdAt, updatedAt, viaStationId, viaStationName,
                networkId, networkId, null
            );
        }

        public SavedCommuteResponse(
            String id,
            String label,
            String networkId,
            String originStationId,
            String originStationName,
            String destinationStationId,
            String destinationStationName,
            String routeLabel,
            boolean watchReturnTrip,
            CommuteResponses.CommuteLegResponse outboundLeg,
            CommuteResponses.CommuteLegResponse returnLeg,
            CommuteResponses.PathResponse path,
            CommuteResponses.ImpactResponse impact,
            SavedCommuteNotificationRuleResponse notificationRule,
            Instant createdAt,
            Instant updatedAt
        ) {
            this(
                id, label, networkId, originStationId, originStationName, destinationStationId,
                destinationStationName, routeLabel, watchReturnTrip, outboundLeg, returnLeg,
                path, impact, notificationRule, createdAt, updatedAt, null, null
            );
        }

        public SavedCommuteResponse(
            String id,
            String label,
            String originStationId,
            String originStationName,
            String destinationStationId,
            String destinationStationName,
            String routeLabel,
            boolean watchReturnTrip,
            CommuteResponses.CommuteLegResponse outboundLeg,
            CommuteResponses.CommuteLegResponse returnLeg,
            CommuteResponses.PathResponse path,
            CommuteResponses.ImpactResponse impact,
            SavedCommuteNotificationRuleResponse notificationRule,
            Instant createdAt,
            Instant updatedAt
        ) {
            this(
                id, label, "ttc", originStationId, originStationName, destinationStationId,
                destinationStationName, routeLabel, watchReturnTrip, outboundLeg, returnLeg,
                path, impact, notificationRule, createdAt, updatedAt
            );
        }

        public SavedCommuteResponse(
            String id,
            String label,
            String originStationId,
            String originStationName,
            String destinationStationId,
            String destinationStationName,
            String routeLabel,
            boolean watchReturnTrip,
            CommuteResponses.CommuteLegResponse outboundLeg,
            CommuteResponses.CommuteLegResponse returnLeg,
            CommuteResponses.PathResponse path,
            CommuteResponses.ImpactResponse impact,
            Instant createdAt,
            Instant updatedAt
        ) {
            this(
                id,
                label,
                "ttc",
                originStationId,
                originStationName,
                destinationStationId,
                destinationStationName,
                routeLabel,
                watchReturnTrip,
                outboundLeg,
                returnLeg,
                path,
                impact,
                defaultNotificationRule(),
                createdAt,
                updatedAt
            );
        }
    }

    public record SavedCommuteNotificationEventTypesResponse(
        boolean suspensions,
        boolean delays,
        boolean tripCancellations,
        boolean reducedSpeedZones,
        boolean plannedClosures,
        boolean serviceRestored
    ) {
        public SavedCommuteNotificationEventTypesResponse(
            boolean suspensions,
            boolean delays,
            boolean reducedSpeedZones,
            boolean plannedClosures,
            boolean serviceRestored
        ) {
            this(suspensions, delays, true, reducedSpeedZones, plannedClosures, serviceRestored);
        }
    }

    public record SavedCommuteNotificationScheduleResponse(
        int dayMask,
        Integer startMinute,
        Integer endMinute
    ) {}

    public record SavedCommuteNotificationRuleResponse(
        boolean enabled,
        int dayMask,
        Integer startMinute,
        Integer endMinute,
        boolean outboundEnabled,
        boolean returnEnabled,
        SavedCommuteNotificationEventTypesResponse eventTypes,
        SavedCommuteNotificationScheduleResponse outboundSchedule,
        SavedCommuteNotificationScheduleResponse returnSchedule
    ) {
        public SavedCommuteNotificationRuleResponse(
            boolean enabled,
            int dayMask,
            Integer startMinute,
            Integer endMinute,
            boolean outboundEnabled,
            boolean returnEnabled,
            SavedCommuteNotificationEventTypesResponse eventTypes
        ) {
            this(
                enabled,
                dayMask,
                startMinute,
                endMinute,
                outboundEnabled,
                returnEnabled,
                eventTypes,
                new SavedCommuteNotificationScheduleResponse(dayMask, startMinute, endMinute),
                new SavedCommuteNotificationScheduleResponse(dayMask, startMinute, endMinute)
            );
        }
    }

    /**
     * {@code transferPoints}: where a cross-network commute can change between GO/UP and the TTC,
     * for the route editor's Change At choice.
     */
    /** {@code lineNotices}: for the lines of every GO/UP route, when a commute rides one (RegionalCommuteLineNotices). */
    public record SavedCommuteListResponse(
        List<SavedCommuteResponse> commutes,
        List<TransferPointResponse> transferPoints,
        List<CommuteResponses.LineNoticeResponse> lineNotices
    ) {
        public SavedCommuteListResponse(List<SavedCommuteResponse> commutes) {
            this(commutes, List.of(), List.of());
        }
    }

    /**
     * A place a cross-network commute changes networks (CrossNetworkTransfers): its two stations,
     * the reviewed walk between their platforms, and whether that walk is outside both stations.
     * On a commute, {@code chosen} says the rider picked it; otherwise it is the fastest one for the
     * commute's trip times when the route was last saved.
     */
    public record TransferPointResponse(
        String id,
        String name,
        String regionalStationId,
        String regionalStationName,
        String ttcStationId,
        String ttcStationName,
        int walkSeconds,
        boolean outdoor,
        boolean chosen
    ) {}

    public static SavedCommuteNotificationRuleResponse defaultNotificationRule() {
        return new SavedCommuteNotificationRuleResponse(
            true,
            62,
            390,
            570,
            true,
            true,
            new SavedCommuteNotificationEventTypesResponse(
                true,
                true,
                true,
                true,
                true,
                true
            ),
            new SavedCommuteNotificationScheduleResponse(62, 390, 570),
            new SavedCommuteNotificationScheduleResponse(62, 900, 1140)
        );
    }
}
