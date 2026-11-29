package com.calebhabesh.linewatch.commute;

/**
 * One commute leg to route: its stations, an optional station the rider routes through, and the
 * days and times it is ridden. Dashboard and push build it the same way so both see one path.
 */
public record CommuteRouteRequest(
    String originStationId,
    String destinationStationId,
    String viaStationId,
    CommuteTripWindow window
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

    public static CommuteRouteRequest anyTime(String originStationId, String destinationStationId) {
        return new CommuteRouteRequest(originStationId, destinationStationId, null, CommuteTripWindow.ANY_TIME);
    }

    String key() {
        return originStationId + ">" + destinationStationId + "|" + (viaStationId == null ? "" : viaStationId)
            + "|" + window.key();
    }

    private static String trimToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }
}
