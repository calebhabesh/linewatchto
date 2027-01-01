package com.calebhabesh.linewatch.account;

import com.calebhabesh.linewatch.commute.CommutePathService;
import com.calebhabesh.linewatch.commute.CommuteResponses;
import com.calebhabesh.linewatch.commute.CommuteRouteRequest;
import com.calebhabesh.linewatch.commute.CommuteTripWindow;
import com.calebhabesh.linewatch.regional.RegionalCommutePathService;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Function;

/**
 * The route of one leg of a saved commute: its stations, the via station (TTC; the return leg
 * passes it the other way), and the leg's trip times, which time the route for the hours it is
 * ridden. My Commutes and commute pushes both route legs through here, so they always match
 * impacts against the same path.
 *
 * <p>A cross-network leg is two parts joined at the commute's transfer point
 * ({@link CrossNetworkTransfers}): the first network's route to the point, the walk between its
 * platforms, then the other network's route on. Each part is routed by its own network's service.
 * The second part is ridden later than the leg's trip times say, by the first part's time and the
 * walk, so its route is timed for those later hours, and it counts the wait for its first train
 * (the rider arrives whenever the first part drops them). For deciding what is in its trip times
 * and when to push, the second part uses the leg's window extended by that much.
 */
public final class SavedCommuteRoutes {
    /** Later parts are timed for windows rounded to this, so nearby shifts share cached routes. */
    static final int SHIFT_ROUNDING_SECONDS = 300;
    public static final String CROSS_NETWORK_SOURCE = "cross-network";

    private SavedCommuteRoutes() {}

    /** One network's stretch of a leg. */
    public record Part(
        String networkId,
        String fromStationId,
        String toStationId,
        CommuteRouteRequest request,
        CommuteResponses.PathResponse path,
        SavedCommuteNotificationSchedule.Window tripTimes
    ) {
        public boolean regional() {
            return "regional".equals(networkId);
        }
    }

    /** A leg's parts in travel order; {@code transfer} is set for a cross-network leg. */
    public record Leg(String legId, List<Part> parts, CrossNetworkTransfers.Point transfer) {
        public boolean crossNetwork() {
            return transfer != null;
        }

        public boolean available() {
            return !parts.isEmpty() && parts.stream().allMatch(part -> part.path() != null && part.path().available());
        }
    }

    /** The route request of a single-network leg. */
    public static CommuteRouteRequest request(SavedCommuteEntity commute, String legId) {
        boolean returnLeg = "return".equals(legId);
        String from = returnLeg ? commute.getDestinationStationId() : commute.getOriginStationId();
        String to = returnLeg ? commute.getOriginStationId() : commute.getDestinationStationId();
        String via = "ttc".equals(commute.getNetworkId()) ? commute.getViaStationId() : null;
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

    /** The leg's whole path: a single-network leg's own, or a cross-network leg's parts joined. */
    public static CommuteResponses.PathResponse path(
        SavedCommuteEntity commute,
        String legId,
        CommutePathService ttcPaths,
        RegionalCommutePathService regionalPaths
    ) {
        return combinedPath(leg(commute, legId, ttcPaths, regionalPaths));
    }

    public static Leg leg(
        SavedCommuteEntity commute,
        String legId,
        CommutePathService ttcPaths,
        RegionalCommutePathService regionalPaths
    ) {
        return leg(commute, legId, ttcPaths::path, regionalPaths);
    }

    /** {@code ttcPaths} may be shared by the legs of one answer ({@link CommutePathService#forOneAnswer}). */
    static Leg leg(
        SavedCommuteEntity commute,
        String legId,
        Function<CommuteRouteRequest, CommuteResponses.PathResponse> ttcPaths,
        RegionalCommutePathService regionalPaths
    ) {
        SavedCommuteNotificationSchedule.Window tripTimes = SavedCommuteNotificationSchedule.Window.forLeg(commute, legId);
        if (!commute.isCrossNetwork()) {
            CommuteRouteRequest request = request(commute, legId);
            String networkId = commute.getNetworkId();
            return new Leg(legId, List.of(new Part(
                networkId, request.originStationId(), request.destinationStationId(), request,
                route(networkId, request, ttcPaths, regionalPaths), tripTimes)), null);
        }

        boolean returnLeg = "return".equals(legId);
        String fromStation = returnLeg ? commute.getDestinationStationId() : commute.getOriginStationId();
        String toStation = returnLeg ? commute.getOriginStationId() : commute.getDestinationStationId();
        String fromNetwork = returnLeg ? commute.getDestinationNetworkId() : commute.getOriginNetworkId();
        String toNetwork = returnLeg ? commute.getOriginNetworkId() : commute.getDestinationNetworkId();
        CrossNetworkTransfers.Point point = CrossNetworkTransfers.point(commute.getTransferPointId()).orElse(null);
        CommuteTripWindow window = window(commute, legId);
        if (point == null) {
            CommuteRouteRequest request = new CommuteRouteRequest(fromStation, toStation, null, window);
            return new Leg(legId, List.of(new Part(fromNetwork, fromStation, toStation, request,
                unavailable("This commute has no transfer between the TTC and GO/UP."), tripTimes)), null);
        }

        String via = commute.getViaStationId();
        String firstEnd = point.stationId(fromNetwork);
        CommuteRouteRequest firstRequest = new CommuteRouteRequest(
            fromStation, firstEnd, "ttc".equals(fromNetwork) ? via : null, window, false);
        CommuteResponses.PathResponse first = route(fromNetwork, firstRequest, ttcPaths, regionalPaths);

        int reach = first.available() ? first.estimatedTravelSeconds() + point.walkSeconds() : 0;
        int shift = Math.round(reach / (float) SHIFT_ROUNDING_SECONDS) * SHIFT_ROUNDING_SECONDS;
        String secondStart = point.stationId(toNetwork);
        CommuteRouteRequest secondRequest = new CommuteRouteRequest(
            secondStart, toStation, "ttc".equals(toNetwork) ? via : null, window.shiftedBy(shift), true);
        CommuteResponses.PathResponse second = route(toNetwork, secondRequest, ttcPaths, regionalPaths);

        return new Leg(legId, List.of(
            new Part(fromNetwork, fromStation, firstEnd, firstRequest, first, tripTimes),
            new Part(toNetwork, secondStart, toStation, secondRequest, second, tripTimes.extendedBy(reach))
        ), point);
    }

    /**
     * One path for the whole leg: the parts' stations, segments, and lines in travel order, and
     * their ride, wait, and walk times plus the walk at the transfer point. Station ids come from
     * both networks (Union appears once for each), so read {@code parts} to place them on a map.
     */
    public static CommuteResponses.PathResponse combinedPath(Leg leg) {
        if (!leg.crossNetwork()) {
            return leg.parts().getFirst().path();
        }
        CrossNetworkTransfers.Point point = leg.transfer();
        if (!leg.available()) {
            Part failed = leg.parts().stream().filter(part -> part.path() == null || !part.path().available())
                .findFirst().orElse(leg.parts().getFirst());
            return unavailable("No " + networkName(failed.networkId()) + " route "
                + (failed == leg.parts().getFirst() ? "reaches" : "leaves") + " the transfer at " + point.name() + ".");
        }

        List<String> stationIds = new ArrayList<>();
        List<String> segmentIds = new ArrayList<>();
        List<CommuteResponses.PathSegmentHopResponse> hops = new ArrayList<>();
        Set<String> lineIds = new LinkedHashSet<>();
        List<String> transferStationIds = new ArrayList<>();
        List<CommuteResponses.PathTransferResponse> transfers = new ArrayList<>();
        int ride = 0;
        int wait = 0;
        int walk = point.walkSeconds();
        boolean waitsIncluded = true;
        String basis = null;
        for (Part part : leg.parts()) {
            CommuteResponses.PathResponse path = part.path();
            stationIds.addAll(path.stationIds());
            segmentIds.addAll(path.segmentIds());
            hops.addAll(path.segmentHops());
            lineIds.addAll(path.lineIds());
            transferStationIds.addAll(path.transferStationIds());
            transfers.addAll(path.transfers());
            CommuteResponses.PathTimingResponse timing = path.timing();
            if (timing == null) {
                ride += path.estimatedTravelSeconds();
                waitsIncluded = false;
                basis = weakerBasis(basis, "static");
            } else {
                ride += timing.rideSeconds();
                wait += timing.waitSeconds();
                walk += timing.walkSeconds();
                waitsIncluded &= timing.waitsIncluded();
                basis = weakerBasis(basis, timing.basis());
            }
        }
        CommuteResponses.PathResponse first = leg.parts().getFirst().path();
        Integer interval = first.timing() == null ? null : first.timing().serviceIntervalSeconds();
        int total = ride + wait + walk;
        String summary = networkName(leg.parts().getFirst().networkId()) + " to " + point.name()
            + ", then " + networkName(leg.parts().getLast().networkId())
            + (point.outdoor() ? " after a street walk" : "")
            + ": about " + Math.max(1, Math.round(total / 60.0f)) + " min";
        return new CommuteResponses.PathResponse(
            "available",
            List.copyOf(stationIds),
            List.copyOf(segmentIds),
            List.copyOf(hops),
            List.copyOf(lineIds),
            List.copyOf(transferStationIds),
            total,
            CROSS_NETWORK_SOURCE,
            summary,
            leg.parts().stream().map(part -> part.path().viaStationId()).filter(java.util.Objects::nonNull)
                .findFirst().orElse(null),
            new CommuteResponses.PathTimingResponse(ride, wait, walk, basis, waitsIncluded, interval),
            transfers
        );
    }

    /**
     * A part with no ride: the commute's end is the transfer point's station on that network
     * (Union Station GO to Dundas starts with the walk to the TTC at Union).
     */
    public static boolean walkOnly(Part part) {
        return part.path() != null && part.path().available() && part.path().segmentIds().isEmpty();
    }

    private static CommuteResponses.PathResponse route(
        String networkId,
        CommuteRouteRequest request,
        Function<CommuteRouteRequest, CommuteResponses.PathResponse> ttcPaths,
        RegionalCommutePathService regionalPaths
    ) {
        if (request.originStationId() != null && request.originStationId().equals(request.destinationStationId())) {
            return new CommuteResponses.PathResponse(
                "available", List.of(request.originStationId()), List.of(), List.of(), List.of(), List.of(), 0,
                CROSS_NETWORK_SOURCE, "No ride on the " + networkName(networkId) + "; the walk starts here.",
                null, new CommuteResponses.PathTimingResponse(0, 0, 0, "trip-times", true, null), List.of());
        }
        if ("regional".equals(networkId)) {
            if (regionalPaths == null) throw new IllegalStateException("Regional commute routing is unavailable");
            return regionalPaths.path(request);
        }
        return ttcPaths.apply(request);
    }

    /**
     * The less dependable of two timing bases: a time is only as good as its weakest part.
     * {@code trip-times} and {@code timetable} (each network's in-window basis) count alike.
     */
    static String weakerBasis(String current, String next) {
        if (current == null) return "timetable".equals(next) ? "trip-times" : next;
        return rank(next) < rank(current) ? ("timetable".equals(next) ? "trip-times" : next) : current;
    }

    private static int rank(String basis) {
        return switch (basis == null ? "" : basis) {
            case "trip-times", "timetable" -> 4;
            case "all-day" -> 3;
            case "any-day" -> 2;
            default -> 1;
        };
    }

    static String networkName(String networkId) {
        return "regional".equals(networkId) ? "GO/UP" : "TTC";
    }

    private static CommuteResponses.PathResponse unavailable(String summary) {
        return new CommuteResponses.PathResponse(
            "unavailable", List.of(), List.of(), List.of(), List.of(), List.of(), 0, "unavailable", summary);
    }
}
