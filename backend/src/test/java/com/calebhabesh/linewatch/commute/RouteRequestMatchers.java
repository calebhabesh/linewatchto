package com.calebhabesh.linewatch.commute;

import static org.mockito.ArgumentMatchers.argThat;

/** Mockito matchers for commute leg route requests. */
public final class RouteRequestMatchers {
    private RouteRequestMatchers() {}

    /** A request for the leg from {@code origin} to {@code destination}, at any via and trip times. */
    public static CommuteRouteRequest leg(String origin, String destination) {
        return argThat(request -> request != null
            && origin.equals(request.originStationId())
            && destination.equals(request.destinationStationId()));
    }
}
