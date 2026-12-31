package com.calebhabesh.linewatch.commute;

import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

public final class CommuteResponses {
    private CommuteResponses() {}

    /**
     * A commute leg's route and time. {@code estimatedTravelSeconds} runs from the origin platform
     * to the destination platform: riding, waiting for trains, and walking between platforms at
     * transfers ({@code timing}). Route-choice penalties are never part of it.
     */
    public record PathResponse(
        String status,
        List<String> stationIds,
        List<String> segmentIds,
        List<PathSegmentHopResponse> segmentHops,
        List<String> lineIds,
        List<String> transferStationIds,
        int estimatedTravelSeconds,
        String weightSource,
        String summary,
        String viaStationId,
        PathTimingResponse timing,
        List<PathTransferResponse> transfers
    ) {
        public PathResponse(
            String status,
            List<String> stationIds,
            List<String> segmentIds,
            List<PathSegmentHopResponse> segmentHops,
            List<String> lineIds,
            List<String> transferStationIds,
            int estimatedTravelSeconds,
            String weightSource,
            String summary
        ) {
            this(status, stationIds, segmentIds, segmentHops, lineIds, transferStationIds,
                estimatedTravelSeconds, weightSource, summary, null, null, List.of());
        }

        public PathResponse {
            transfers = transfers == null ? List.of() : List.copyOf(transfers);
        }

        public boolean available() {
            return "available".equals(status);
        }

        /** In-vehicle seconds (the whole time when no breakdown is known). */
        public int rideSeconds() {
            return timing == null ? estimatedTravelSeconds : timing.rideSeconds();
        }
    }

    /**
     * What a leg's time is made of. {@code basis}: {@code trip-times} (TTC trains scheduled inside
     * the leg's days and times), {@code timetable} (GO/UP trains that connect inside them, timed from
     * the first train's departure), {@code all-day} (too few trains in the window: the leg's days at
     * any hour, or any day for TTC), {@code any-day} (GO/UP: no trains on the leg's days at all), or
     * {@code static} (no active schedule; seeded or topology weights). {@code waitsIncluded} is false
     * when no schedule gives waits. {@code serviceIntervalSeconds} is the usual gap between usable
     * departures from the origin.
     */
    public record PathTimingResponse(
        int rideSeconds,
        int waitSeconds,
        int walkSeconds,
        String basis,
        boolean waitsIncluded,
        Integer serviceIntervalSeconds
    ) {}

    /**
     * One change of train. {@code walkSource}: {@code ttc-gtfs-pathways} (TTC in-station pathways),
     * {@code reviewed-estimate} or {@code metrolinx-gtfs-transfers} (transfer-rules.csv).
     */
    public record PathTransferResponse(
        String stationId,
        String fromLineId,
        String toLineId,
        int walkSeconds,
        int waitSeconds,
        String walkSource
    ) {}

    public record PathSegmentHopResponse(
        String segmentId,
        String lineId,
        String fromStationId,
        String toStationId,
        String travelDirection
    ) {}

    public record ImpactResponse(
        String status,
        String severity,
        String statusLabel,
        String detail,
        List<MatchedImpactResponse> matchedImpacts,
        TravelTimeEstimateResponse travelTimeEstimate
    ) {
        public ImpactResponse(
            String status,
            String severity,
            String statusLabel,
            String detail,
            List<MatchedImpactResponse> matchedImpacts
        ) {
            this(status, severity, statusLabel, detail, matchedImpacts, null);
        }
    }

    public record TravelTimeEstimateResponse(
        String status,
        int baselineSeconds,
        Integer estimatedLowSeconds,
        Integer estimatedHighSeconds,
        Integer extraLowSeconds,
        Integer extraHighSeconds,
        String confidence,
        String summary
    ) {}

    /**
     * A leg's route and status. A cross-network leg also lists its {@code parts} (one per network,
     * in travel order, each with its own path and impacts, matched only by that network's fresh
     * source) and the {@code crossTransfer} between them; its {@code path} and {@code impact} then
     * total the parts. Single-network legs leave both null.
     */
    public record CommuteLegResponse(
        String id,
        String routeLabel,
        String fromStationId,
        String fromStationName,
        String toStationId,
        String toStationName,
        PathResponse path,
        ImpactResponse impact,
        List<CommuteLegPartResponse> parts,
        CrossNetworkTransferResponse crossTransfer,
        NextTripResponse nextTrip,
        List<FirstAffectedTripResponse> firstAffectedTrips
    ) {
        public CommuteLegResponse(
            String id,
            String routeLabel,
            String fromStationId,
            String fromStationName,
            String toStationId,
            String toStationName,
            PathResponse path,
            ImpactResponse impact
        ) {
            this(id, routeLabel, fromStationId, fromStationName, toStationId, toStationName, path, impact, null, null, null, null);
        }

        public CommuteLegResponse(
            String id,
            String routeLabel,
            String fromStationId,
            String fromStationName,
            String toStationId,
            String toStationName,
            PathResponse path,
            ImpactResponse impact,
            List<CommuteLegPartResponse> parts,
            CrossNetworkTransferResponse crossTransfer
        ) {
            this(id, routeLabel, fromStationId, fromStationName, toStationId, toStationName, path, impact, parts, crossTransfer, null, null);
        }

        public CommuteLegResponse withNextTrip(NextTripResponse value) {
            return new CommuteLegResponse(id, routeLabel, fromStationId, fromStationName, toStationId, toStationName, path, impact,
                parts, crossTransfer, value, firstAffectedTrips);
        }

        public CommuteLegResponse withFirstAffectedTrips(List<FirstAffectedTripResponse> value) {
            return new CommuteLegResponse(id, routeLabel, fromStationId, fromStationName, toStationId, toStationName, path, impact,
                parts, crossTransfer, nextTrip, value == null ? List.of() : List.copyOf(value));
        }
    }

    /**
     * Upcoming planned work that reaches the leg's trips ({@code impactId}, a matched impact) and
     * the first of those trips (SavedCommuteTripTimes.firstMeetingTrip), so the card can say when
     * the work first meets the commute.
     */
    public record FirstAffectedTripResponse(String impactId, Instant startsAt, Instant endsAt, boolean allDay) {}

    /**
     * The leg's trip under way, else its next one (Toronto trip times), and the matches that reach
     * it ({@code impactIds}, SavedCommuteTripTimes.meetsOccurrence). A trip stays under way for one
     * typical trip after its times end ({@code lastArrivalAt}), for a rider who set off at the end of
     * them. Null when the leg has no days. {@code noTrains} is set when the timetable plans no trains
     * for a GO/UP part of the route that day, {@code fewTrains} when it plans only a few.
     */
    public record NextTripResponse(
        Instant startsAt, Instant endsAt, Instant lastArrivalAt, boolean allDay, List<String> impactIds,
        NoTrainsResponse noTrains, FewTrainsResponse fewTrains
    ) {
        public NextTripResponse(
            Instant startsAt, Instant endsAt, Instant lastArrivalAt, boolean allDay, List<String> impactIds
        ) {
            this(startsAt, endsAt, lastArrivalAt, allDay, impactIds, null, null);
        }

        public NextTripResponse {
            impactIds = impactIds == null ? List.of() : List.copyOf(impactIds);
        }
    }

    /** The trip's day has no scheduled trains on the route; {@code nextServiceDate} is the next day that has. */
    public record NoTrainsResponse(LocalDate date, LocalDate nextServiceDate) {}

    /**
     * The trip's day has only {@code trains} scheduled trains that go from {@code fromStationId} to
     * {@code toStationId} without a change: the ride on the route with the fewest.
     */
    public record FewTrainsResponse(LocalDate date, int trains, String fromStationId, String toStationId) {}

    /**
     * A GO/UP line's notice a rider of it would want to know of, that is no alert: {@code kind}
     * {@code schedule-announcement}.
     */
    public record LineNoticeResponse(
        String kind, String id, List<String> lineIds, String title,
        OffsetDateTime startAt, OffsetDateTime endAt, OffsetDateTime updatedAt
    ) {}

    /** One network's stretch of a cross-network leg. */
    public record CommuteLegPartResponse(
        String networkId,
        String fromStationId,
        String fromStationName,
        String toStationId,
        String toStationName,
        PathResponse path,
        ImpactResponse impact
    ) {}

    /**
     * Where a cross-network leg changes networks: the walk from the arriving network's platform to
     * the departing one's ({@code walkSource} {@code reviewed-estimate}), outside both stations when
     * {@code outdoor}. The wait for the next train is part of the departing part's time.
     */
    public record CrossNetworkTransferResponse(
        String id,
        String name,
        String fromNetworkId,
        String fromStationId,
        String fromStationName,
        String toNetworkId,
        String toStationId,
        String toStationName,
        int walkSeconds,
        boolean outdoor,
        String walkSource
    ) {}

    /**
     * One window a planned closure runs in: datesOnly means whole service days from startsAt's to
     * endsAt's (exclusive); a null endsAt runs on with no stated end.
     */
    public record ServiceWindow(OffsetDateTime startsAt, OffsetDateTime endsAt, boolean datesOnly) {}

    /** The windows a closure's source lists and that are not over; complete when they cover every date it names. */
    public record ServiceWindows(List<ServiceWindow> windows, boolean complete) {
        public ServiceWindows {
            windows = windows == null ? List.of() : List.copyOf(windows);
        }
    }

    /**
     * Timing of something in effect now: when it took effect ({@code since}, when startedAt does not
     * say) and when it is over at the latest ({@code endsBy}: one late train's own arrival). Null parts
     * are unknown; a source's rolling or posted end is never an {@code endsBy}.
     */
    public record LiveTiming(OffsetDateTime since, OffsetDateTime endsBy) {}

    public record MatchedImpactResponse(
        String id,
        String kind,
        String status,
        String severity,
        String title,
        String lineId,
        String lineNumber,
        String location,
        String displayDirection,
        String description,
        String source,
        List<String> matchedSegmentIds,
        List<String> matchedStationIds,
        OffsetDateTime startedAt,
        OffsetDateTime updatedAt,
        String window,
        String timingStatus,
        OffsetDateTime eventStartAt,
        String closureHours,
        String closureDates,
        boolean ignoredByRule,
        @com.fasterxml.jackson.annotation.JsonIgnore String notificationTitle,
        @com.fasterxml.jackson.annotation.JsonIgnore String notificationCause,
        @com.fasterxml.jackson.annotation.JsonIgnore boolean notificationShuttle,
        @com.fasterxml.jackson.annotation.JsonIgnore OffsetDateTime notificationServiceEndAt,
        String serviceEffect,
        String relatedPlannedClosureId,
        String displayLocation,
        // The windows planned work still runs in, the one under way included (SavedCommuteTripTimes); null when none are known.
        @com.fasterxml.jackson.annotation.JsonIgnore ServiceWindows serviceWindows,
        // Known to miss the leg's trips: planned work whose complete window list meets none of its trip
        // times (SavedCommuteTripTimes.outside), or what is in effect now and over before the next trip.
        boolean outsideTripTimes,
        // What is known of the timing of something in effect now, beyond startedAt; null when nothing is.
        @com.fasterxml.jackson.annotation.JsonIgnore LiveTiming liveTiming,
        // How something in effect now stands against the leg's trips (SavedCommuteTripReach); null for
        // upcoming work, and where no saved commute's trip times were judged.
        String tripReach,
        // Exact location on the line was not stated (a GO/UP closure or delay naming no place, or residual
        // delays): it may affect the trip, never known to, and is never pushed.
        boolean locationUnknown
    ) {
        public MatchedImpactResponse(
            String id, String kind, String status, String severity, String title, String lineId,
            String lineNumber, String location, String displayDirection, String description, String source,
            List<String> matchedSegmentIds, List<String> matchedStationIds, OffsetDateTime startedAt,
            OffsetDateTime updatedAt, String window, String timingStatus, OffsetDateTime eventStartAt,
            String closureHours, String closureDates, boolean ignoredByRule, String notificationTitle,
            String notificationCause, boolean notificationShuttle, OffsetDateTime notificationServiceEndAt,
            String serviceEffect, String relatedPlannedClosureId, String displayLocation,
            ServiceWindows serviceWindows, boolean outsideTripTimes, LiveTiming liveTiming, String tripReach
        ) {
            this(id, kind, status, severity, title, lineId, lineNumber, location, displayDirection, description,
                source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt, window, timingStatus,
                eventStartAt, closureHours, closureDates, ignoredByRule, notificationTitle, notificationCause,
                notificationShuttle, notificationServiceEndAt, serviceEffect, relatedPlannedClosureId,
                displayLocation, serviceWindows, outsideTripTimes, liveTiming, tripReach, false);
        }

        /** In effect now and reaching the leg's trips, or not judged against any. */
        public boolean reachesTripNow() {
            return "current".equals(status) && (tripReach == null || "trip".equals(tripReach));
        }

        /** In effect now, but not known to reach the leg's trips. */
        public boolean liveOutsideTrip() {
            return "current".equals(status) && !reachesTripNow();
        }

        public MatchedImpactResponse withLocationUnknown(boolean value) {
            return new MatchedImpactResponse(id, kind, status, severity, title, lineId, lineNumber, location, displayDirection, description, source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt, window, timingStatus, eventStartAt, closureHours, closureDates, ignoredByRule, notificationTitle, notificationCause, notificationShuttle, notificationServiceEndAt, serviceEffect, relatedPlannedClosureId, displayLocation, serviceWindows, outsideTripTimes, liveTiming, tripReach, value);
        }

        public MatchedImpactResponse withLiveTiming(LiveTiming value) {
            return new MatchedImpactResponse(id, kind, status, severity, title, lineId, lineNumber, location, displayDirection, description, source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt, window, timingStatus, eventStartAt, closureHours, closureDates, ignoredByRule, notificationTitle, notificationCause, notificationShuttle, notificationServiceEndAt, serviceEffect, relatedPlannedClosureId, displayLocation, serviceWindows, outsideTripTimes, value, tripReach, locationUnknown);
        }

        public MatchedImpactResponse withTripReach(String value) {
            return new MatchedImpactResponse(id, kind, status, severity, title, lineId, lineNumber, location, displayDirection, description, source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt, window, timingStatus, eventStartAt, closureHours, closureDates, ignoredByRule, notificationTitle, notificationCause, notificationShuttle, notificationServiceEndAt, serviceEffect, relatedPlannedClosureId, displayLocation, serviceWindows, outsideTripTimes, liveTiming, value, locationUnknown);
        }

        public MatchedImpactResponse(
            String id, String kind, String status, String severity, String title, String lineId,
            String lineNumber, String location, String displayDirection, String description, String source,
            List<String> matchedSegmentIds, List<String> matchedStationIds, OffsetDateTime startedAt,
            OffsetDateTime updatedAt, String window, String timingStatus, OffsetDateTime eventStartAt,
            String closureHours, String closureDates, boolean ignoredByRule, String notificationTitle,
            String notificationCause, boolean notificationShuttle, OffsetDateTime notificationServiceEndAt,
            String serviceEffect, String relatedPlannedClosureId, String displayLocation
        ) {
            this(id, kind, status, severity, title, lineId, lineNumber, location, displayDirection, description, source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt, window, timingStatus, eventStartAt, closureHours, closureDates, ignoredByRule, notificationTitle, notificationCause, notificationShuttle, notificationServiceEndAt, serviceEffect, relatedPlannedClosureId, displayLocation, null, false, null, null, false);
        }

        public MatchedImpactResponse withServiceWindows(ServiceWindows windows) {
            return new MatchedImpactResponse(id, kind, status, severity, title, lineId, lineNumber, location, displayDirection, description, source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt, window, timingStatus, eventStartAt, closureHours, closureDates, ignoredByRule, notificationTitle, notificationCause, notificationShuttle, notificationServiceEndAt, serviceEffect, relatedPlannedClosureId, displayLocation, windows, outsideTripTimes, liveTiming, tripReach, locationUnknown);
        }

        /** The occurrence a commute push is about: the first window meeting the leg's trip times. */
        public MatchedImpactResponse withEventStartAt(OffsetDateTime value) {
            return new MatchedImpactResponse(id, kind, status, severity, title, lineId, lineNumber, location, displayDirection, description, source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt, window, timingStatus, value, closureHours, closureDates, ignoredByRule, notificationTitle, notificationCause, notificationShuttle, notificationServiceEndAt, serviceEffect, relatedPlannedClosureId, displayLocation, serviceWindows, outsideTripTimes, liveTiming, tripReach, locationUnknown);
        }

        public MatchedImpactResponse withOutsideTripTimes(boolean value) {
            return new MatchedImpactResponse(id, kind, status, severity, title, lineId, lineNumber, location, displayDirection, description, source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt, window, timingStatus, eventStartAt, closureHours, closureDates, ignoredByRule, notificationTitle, notificationCause, notificationShuttle, notificationServiceEndAt, serviceEffect, relatedPlannedClosureId, displayLocation, serviceWindows, value, liveTiming, tripReach, locationUnknown);
        }

        public MatchedImpactResponse(
            String id, String kind, String status, String severity, String title, String lineId,
            String lineNumber, String location, String displayDirection, String description, String source,
            List<String> matchedSegmentIds, List<String> matchedStationIds, OffsetDateTime startedAt,
            OffsetDateTime updatedAt, String window, String timingStatus, OffsetDateTime eventStartAt,
            String closureHours, String closureDates, boolean ignoredByRule, String notificationTitle,
            String notificationCause, boolean notificationShuttle, OffsetDateTime notificationServiceEndAt,
            String serviceEffect, String relatedPlannedClosureId
        ) {
            this(id, kind, status, severity, title, lineId, lineNumber, location, displayDirection, description, source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt, window, timingStatus, eventStartAt, closureHours, closureDates, ignoredByRule, notificationTitle, notificationCause, notificationShuttle, notificationServiceEndAt, serviceEffect, relatedPlannedClosureId, null);
        }

        public MatchedImpactResponse withDisplayLocation(String value) {
            return new MatchedImpactResponse(id, kind, status, severity, title, lineId, lineNumber, location, displayDirection, description, source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt, window, timingStatus, eventStartAt, closureHours, closureDates, ignoredByRule, notificationTitle, notificationCause, notificationShuttle, notificationServiceEndAt, serviceEffect, relatedPlannedClosureId, value, serviceWindows, outsideTripTimes, liveTiming, tripReach, locationUnknown);
        }

        public MatchedImpactResponse(
            String id,
            String kind,
            String status,
            String severity,
            String title,
            String lineId,
            String lineNumber,
            String location,
            String displayDirection,
            String description,
            String source,
            List<String> matchedSegmentIds,
            List<String> matchedStationIds,
            OffsetDateTime startedAt,
            OffsetDateTime updatedAt,
            String window,
            String timingStatus,
            OffsetDateTime eventStartAt,
            String closureHours,
            String closureDates,
            boolean ignoredByRule,
            String notificationTitle,
            String notificationCause,
            boolean notificationShuttle,
            OffsetDateTime notificationServiceEndAt
        ) {
            this(id, kind, status, severity, title, lineId, lineNumber, location, displayDirection, description, source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt, window, timingStatus, eventStartAt, closureHours, closureDates, ignoredByRule, notificationTitle, notificationCause, notificationShuttle, notificationServiceEndAt, null, null);
        }

        public MatchedImpactResponse withServiceEffect(String effect, String plannedId) {
            return new MatchedImpactResponse(id, kind, status, severity, title, lineId, lineNumber, location, displayDirection, description, source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt, window, timingStatus, eventStartAt, closureHours, closureDates, ignoredByRule, notificationTitle, notificationCause, notificationShuttle, notificationServiceEndAt, effect, plannedId, displayLocation, serviceWindows, outsideTripTimes, liveTiming, tripReach, locationUnknown);
        }

        public MatchedImpactResponse(
            String id,
            String kind,
            String status,
            String severity,
            String title,
            String lineId,
            String lineNumber,
            String location,
            String displayDirection,
            String description,
            String source,
            List<String> matchedSegmentIds,
            List<String> matchedStationIds,
            OffsetDateTime startedAt,
            OffsetDateTime updatedAt,
            String window,
            String timingStatus,
            OffsetDateTime eventStartAt,
            String closureHours,
            String closureDates,
            boolean ignoredByRule,
            String notificationTitle,
            String notificationCause,
            boolean notificationShuttle
        ) {
            this(
                id, kind, status, severity, title, lineId, lineNumber, location, displayDirection,
                description, source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt,
                window, timingStatus, eventStartAt, closureHours, closureDates, ignoredByRule,
                notificationTitle, notificationCause, notificationShuttle, null
            );
        }

        public MatchedImpactResponse(
            String id,
            String kind,
            String status,
            String severity,
            String title,
            String lineId,
            String lineNumber,
            String location,
            String displayDirection,
            String description,
            String source,
            List<String> matchedSegmentIds,
            List<String> matchedStationIds,
            OffsetDateTime startedAt,
            OffsetDateTime updatedAt,
            String window,
            String timingStatus,
            OffsetDateTime eventStartAt,
            String closureHours,
            String closureDates,
            boolean ignoredByRule
        ) {
            this(
                id, kind, status, severity, title, lineId, lineNumber, location, displayDirection,
                description, source, matchedSegmentIds, matchedStationIds, startedAt, updatedAt,
                window, timingStatus, eventStartAt, closureHours, closureDates, ignoredByRule,
                title, null, false
            );
        }

        public MatchedImpactResponse(
            String id,
            String kind,
            String status,
            String severity,
            String title,
            String lineId,
            String lineNumber,
            String location,
            String displayDirection,
            String description,
            String source,
            List<String> matchedSegmentIds,
            List<String> matchedStationIds,
            OffsetDateTime startedAt,
            OffsetDateTime updatedAt,
            String window,
            String timingStatus,
            OffsetDateTime eventStartAt
        ) {
            this(
                id,
                kind,
                status,
                severity,
                title,
                lineId,
                lineNumber,
                location,
                displayDirection,
                description,
                source,
                matchedSegmentIds,
                matchedStationIds,
                startedAt,
                updatedAt,
                window,
                timingStatus,
                eventStartAt,
                null,
                null,
                false,
                title,
                null,
                false
            );
        }

        public MatchedImpactResponse(
            String id,
            String kind,
            String status,
            String severity,
            String title,
            String lineId,
            String lineNumber,
            String location,
            String displayDirection,
            String description,
            String source,
            List<String> matchedSegmentIds,
            List<String> matchedStationIds,
            OffsetDateTime startedAt,
            OffsetDateTime updatedAt,
            String window,
            String timingStatus,
            OffsetDateTime eventStartAt,
            boolean ignoredByRule
        ) {
            this(
                id,
                kind,
                status,
                severity,
                title,
                lineId,
                lineNumber,
                location,
                displayDirection,
                description,
                source,
                matchedSegmentIds,
                matchedStationIds,
                startedAt,
                updatedAt,
                window,
                timingStatus,
                eventStartAt,
                null,
                null,
                ignoredByRule,
                title,
                null,
                false
            );
        }

        public MatchedImpactResponse withIgnoredByRule(boolean ignoredByRule) {
            return new MatchedImpactResponse(
                id,
                kind,
                status,
                severity,
                title,
                lineId,
                lineNumber,
                location,
                displayDirection,
                description,
                source,
                matchedSegmentIds,
                matchedStationIds,
                startedAt,
                updatedAt,
                window,
                timingStatus,
                eventStartAt,
                closureHours,
                closureDates,
                ignoredByRule,
                notificationTitle,
                notificationCause,
                notificationShuttle,
                notificationServiceEndAt, serviceEffect, relatedPlannedClosureId, displayLocation, serviceWindows, outsideTripTimes, liveTiming, tripReach, locationUnknown
            );
        }
    }
}
