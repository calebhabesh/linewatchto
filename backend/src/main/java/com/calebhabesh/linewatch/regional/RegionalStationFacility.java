package com.calebhabesh.linewatch.regional;

import java.util.regex.Pattern;

/**
 * Whether a Metrolinx record is about a station's facilities (its elevators, washrooms, parking,
 * entrances) and not about trains. The one place that decides it: Accessibility Outages lists an
 * elevator outage by it, and the rail classifier keeps such a notice out of closures, delays,
 * advisories, and model readings by it, so one record can never be both an elevator outage at a
 * station and no train service there.
 *
 * <p>Metrolinx's own {@code Amenity} and {@code Platform} categories decide it, or a title naming an
 * elevator or escalator, since it files nightly and long outages as station information. Other
 * facilities count only for station information, which also carries closures ("West Harbour GO - Fire
 * safety investigation"). Whatever the category, a notice whose words say trains do not serve a
 * place ({@link RegionalRailImpact}) is a rail notice.
 */
final class RegionalStationFacility {
    static final String OUTAGE_CATEGORY = "Amenity";
    static final String OUTAGE_SUBCATEGORY = "Elevator-Escalator Disruption";
    private static final String PLATFORM_CATEGORY = "Platform";
    private static final String STATION_INFORMATION = "Station General Information";

    private static final Pattern LIFT = Pattern.compile("(?i)\\b(?:elevator|escalator)s?\\b");
    private static final Pattern LIFT_OUT = Pattern.compile("(?i)\\b(?:elevator|escalator)s?\\b.*"
        + "\\b(?:out of (?:service|order)|clos(?:ed|ures?)|outages?|unavailable|maintenance)\\b");
    private static final Pattern FACILITY = Pattern.compile("(?i)\\b(?:washrooms?|restrooms?|parking|garage|tunnels?"
        + "|entrances?|ramps?|stairs?|stairways?|stairwells?|walkways?|pathways?|pedestrian|pick-?up|drop-?off"
        + "|station (?:building|rehabilitation|ambassador)s?|billboards?|speed bumps|lighting|bus loops?)\\b");

    private RegionalStationFacility() {}

    /** Metrolinx's category for elevator and escalator outages and their restorations. */
    static boolean liftCategory(String category, String subcategory) {
        return OUTAGE_CATEGORY.equalsIgnoreCase(strip(category)) && OUTAGE_SUBCATEGORY.equalsIgnoreCase(strip(subcategory));
    }

    /** A title saying an elevator or escalator is out, whatever category Metrolinx filed it under. */
    static boolean titleSaysLiftOut(String title) {
        return LIFT_OUT.matcher(strip(title)).find();
    }

    /** Whether the notice is about station facilities and says nothing about trains. */
    static boolean describes(String category, String subcategory, String title, String description) {
        if (RegionalRailImpact.statesClosure(title, description)) return false;
        String filed = strip(category);
        if (OUTAGE_CATEGORY.equalsIgnoreCase(filed) || PLATFORM_CATEGORY.equalsIgnoreCase(filed)) return true;
        boolean facility = LIFT.matcher(strip(title)).find()
            || STATION_INFORMATION.equalsIgnoreCase(strip(subcategory)) && FACILITY.matcher(strip(title)).find();
        return facility && RegionalRailImpact.stated(title, description).ordinal() >= RegionalRailImpact.Stated.POSSIBLE.ordinal();
    }

    private static String strip(String value) {
        return value == null ? "" : value.strip();
    }
}
