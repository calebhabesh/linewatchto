package com.calebhabesh.linewatch.commute;

/**
 * One commute leg to route: its stations, an optional station the rider routes through, and the
 * days and times it is ridden. Dashboard and push build it the same way so both see one path.
 *
 * <p>{@code waitForFirstTrain}: the rider reaches the origin whenever an earlier part of the trip
 * drops them there (the GO/UP part of a cross-network commute after its TTC part), so the time
 * includes the expected wait for the first train. TTC legs always count that wait; a GO/UP leg
 * that starts the trip does not, because riders plan around GO trains.
 */
public record CommuteRouteRequest(
    String originStationId,
    String destinationStationId,
    String viaStationId,
    CommuteTripWindow window,
    boolean waitForFirstTrain
) {
    public CommuteRouteRequest {
        originStationId = trimToNull(originStationId);
        destinationStationId = trimToNull(destinationStationId);
        viaStationId = trimToNull(viaStationId);
        if (viaStationId != null && (viaStationId.equals(originStationId) || viaStationId.equals(destinationStationId))) {
            viaStationId = null;
        }
        window = window == null ? CommuteTripWindow.ANY_TIME : window;
    }

    public CommuteRouteRequest(
        String originStationId,
        String destinationStationId,
        String viaStationId,
        CommuteTripWindow window
    ) {
        this(originStationId, destinationStationId, viaStationId, window, false);
    }

    public static CommuteRouteRequest anyTime(String originStationId, String destinationStationId) {
        return new CommuteRouteRequest(originStationId, destinationStationId, null, CommuteTripWindow.ANY_TIME);
    }

    String key() {
        return originStationId + ">" + destinationStationId + "|" + (viaStationId == null ? "" : viaStationId)
            + "|" + window.key() + (waitForFirstTrain ? "|wait" : "");
    }

    private static String trimToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }
}
