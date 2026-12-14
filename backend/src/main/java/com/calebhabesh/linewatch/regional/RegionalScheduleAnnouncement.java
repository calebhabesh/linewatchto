package com.calebhabesh.linewatch.regional;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Explicit timetable announcements, not generic disruption or closure notices.
 *
 * <p>A notice announces a timetable when its title does ("Service changes start ...", "We are running
 * on a Saturday schedule"), or when its words retime trips and state no disruption. Metrolinx files
 * retimings under "Train Delay" or "Pre-Planned Train Delay" with the GTFS-RT effect
 * SIGNIFICANT_DELAYS ("Nov. 30 – Dec. 13: Service Adjustment": "Trains will arrive and depart up to
 * two minutes earlier or later than regularly scheduled"), so the category alone read them as delays
 * of unknown scope, and each line showed an advisory for two weeks.
 */
final class RegionalScheduleAnnouncement {
    private static final Pattern TITLE = Pattern.compile(
        "^(?:service changes?|schedule changes?|new schedules?) (?:start|begin|effective|from)\\b"
    );
    private static final Pattern DAY_SCHEDULE_TITLE = Pattern.compile(
        "^(?:(?:we|trains) (?:are|will be) |go transit (?:is|will be) )?"
            + "(?:running|operating) (?:on )?(?:a |an |the )?"
            + "(?:saturday|sunday|weekday|weekend|holiday) schedule\\b"
    );
    /**
     * Trips keep running at changed times: "arrive and depart up to four minutes earlier or later than
     * regularly scheduled", "arrival and departure times will be slightly adjusted", "Additional
     * schedule adjustments", "Service changes in effect".
     */
    // "Later than scheduled" alone is how a running delay is described, so it never counts on its own.
    private static final Pattern RETIMED = Pattern.compile(
        "\\bearlier (?:(?:or|and) later )?than (?:regularly |usually |normally )?scheduled\\b"
            + "|\\b(?:arrival|departure|train) (?:and (?:arrival|departure) )?times? (?:will be |are |is |have been |has been )?"
            + "(?:slightly )?adjusted\\b"
            + "|\\bschedules? (?:will be |are |is |have been )?(?:slightly )?adjusted\\b"
            + "|\\bschedule adjustments?\\b"
            + "|\\bservice changes? (?:are |is )?(?:now )?in effect\\b"
    );
    /**
     * Trains or trips added to the timetable: "We've added special late-night train service", "we've
     * added one southbound train departing Allandale Waterfront", "extra trains will run".
     */
    private static final Pattern ADDED = Pattern.compile(
        "\\b(?:we(?:'|’)ve|we have|has|have been|will be) added (?:[\\p{L}-]+ ){0,4}(?:train service|trains?|trips?|service)\\b"
            + "|\\b(?:extra|additional) (?:[\\p{L}-]+ )?(?:train service|trains|trips)\\b"
    );
    /**
     * What a disruption states and a retiming never does: no service, replacement buses, cancelled or
     * shortened trips, delays, slow running, detours, or skipped stops. A closure that also retimes the
     * trains around it stays a closure. Free "train and bus rides" are a fare offer, not buses replacing trains.
     */
    private static final Pattern DISRUPTION = Pattern.compile(
        "\\bno (?:[\\p{L}]+ ){0,3}service\\b|\\bbus(?:es)?\\b(?!\\s+rides?\\b)|\\bcancel|\\bwill not (?:run|operate|stop|serve)\\b"
            + "|\\bnot (?:running|operating|stopping)\\b|\\bdelay|\\bholding\\b|\\breduced speed|\\boperating slowly\\b"
            + "|\\bdetour|\\bbypass|\\bskip|\\bsuspend|\\bclosed\\b|\\bclosure|\\bbegin and end at\\b|\\bshort[- ]turn"
    );

    static boolean matches(String title, String description) {
        String normalizedTitle = normalize(title);
        String normalizedDescription = normalize(description);
        // The subject must announce the timetable. A closure's description can also mention a
        // replacement bus schedule without making the closure informational.
        return DAY_SCHEDULE_TITLE.matcher(normalizedTitle).find()
            || TITLE.matcher(normalizedTitle).find()
            && normalizedDescription.matches(
                "(?s).*(?:weekday|weekend|timetable|schedule|train service).*")
            || retimesTrips(normalizedTitle + ". " + normalizedDescription);
    }

    /**
     * The words add trains or trips and state no disruption. Metrolinx files added service under "Train
     * Delay" too (the New Year's Eve "special train service" on Lakeshore East and Stouffville), so the
     * category alone never makes such a notice a delay.
     */
    static boolean addsServiceOnly(String title, String description) {
        RegionalRailImpact.Stated stated = RegionalRailImpact.stated(title, description);
        return ADDED.matcher(normalize(title) + ". " + normalize(description)).find()
            && (stated == RegionalRailImpact.Stated.UNSTATED || stated == RegionalRailImpact.Stated.TRIPS);
    }

    /** The words retime trips and state no disruption. */
    private static boolean retimesTrips(String text) {
        return RETIMED.matcher(text).find() && !DISRUPTION.matcher(text).find();
    }

    private static String normalize(String value) {
        return value == null ? "" : value.strip().toLowerCase(Locale.CANADA).replaceAll("\\s+", " ");
    }

    private RegionalScheduleAnnouncement() {}
}
