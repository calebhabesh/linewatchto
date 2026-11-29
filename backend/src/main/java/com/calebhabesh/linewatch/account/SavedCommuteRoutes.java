package com.calebhabesh.linewatch.account;

import com.calebhabesh.linewatch.commute.CommutePathService;
import com.calebhabesh.linewatch.commute.CommuteResponses;
import com.calebhabesh.linewatch.commute.CommuteRouteRequest;
import com.calebhabesh.linewatch.commute.CommuteTripWindow;
import com.calebhabesh.linewatch.regional.RegionalCommutePathService;

/**
 * The route request for one leg of a saved commute: its stations, the via station (TTC; the
 * return leg passes it the other way), and the leg's trip times, which time the route for the
 * hours it is ridden. My Commutes and commute pushes both route legs through here, so they always
 * match impacts against the same path.
 */
public final class SavedCommuteRoutes {
    private SavedCommuteRoutes() {}

    public static CommuteRouteRequest request(SavedCommuteEntity commute, String legId) {
        boolean returnLeg = "return".equals(legId);
        String from = returnLeg ? commute.getDestinationStationId() : commute.getOriginStationId();
        String to = returnLeg ? commute.getOriginStationId() : commute.getDestinationStationId();
        String via = "regional".equals(commute.getNetworkId()) ? null : commute.getViaStationId();
        return new CommuteRouteRequest(from, to, via, window(commute, legId));
    }

    public static CommuteTripWindow window(SavedCommuteEntity commute, String legId) {
        return "return".equals(legId)
            ? new CommuteTripWindow(
                commute.getNotificationReturnDayMask(),
                commute.getNotificationReturnStartMinute(),
                commute.getNotificationReturnEndMinute())
            : new CommuteTripWindow(
                commute.getNotificationOutboundDayMask(),
                commute.getNotificationOutboundStartMinute(),
                commute.getNotificationOutboundEndMinute());
    }

    public static CommuteResponses.PathResponse path(
        SavedCommuteEntity commute,
        String legId,
        CommutePathService ttcPaths,
        RegionalCommutePathService regionalPaths
    ) {
        CommuteRouteRequest request = request(commute, legId);
        return "regional".equals(commute.getNetworkId())
            ? regionalPaths.path(request)
            : ttcPaths.path(request);
    }
}
