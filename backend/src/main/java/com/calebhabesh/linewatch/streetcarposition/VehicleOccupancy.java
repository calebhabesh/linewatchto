package com.calebhabesh.linewatch.streetcarposition;

/**
 * How busy the TTC reports a vehicle, from the feed's GTFS-RT {@code occupancy_status}. The TTC
 * publishes three of the specification's levels (EMPTY, FEW_SEATS_AVAILABLE and FULL, measured
 * 2026-12-20); the riders' words for them are Not Busy, Few Seats and Full. EMPTY is "not busy",
 * never "empty". Any other level is left out rather than guessed at.
 */
public final class VehicleOccupancy {
    public static final String NOT_BUSY = "not-busy";
    public static final String FEW_SEATS = "few-seats";
    public static final String FULL = "full";

    private VehicleOccupancy() {
    }

    /** The served level for a feed status, or null when there is none or it is not one the TTC uses. */
    public static String fromStatus(String status) {
        if (status == null) return null;
        return switch (status.strip()) {
            case "EMPTY" -> NOT_BUSY;
            case "FEW_SEATS_AVAILABLE" -> FEW_SEATS;
            case "FULL" -> FULL;
            default -> null;
        };
    }
}
