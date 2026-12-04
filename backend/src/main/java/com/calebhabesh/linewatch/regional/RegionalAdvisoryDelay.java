package com.calebhabesh.linewatch.regional;

import java.util.regex.Pattern;

/**
 * Whether a GO/UP advisory reports trains running late, held, or stopped. A notice becomes an advisory
 * when where or when it applies is unclear, so it draws nothing and sets no status. Some are still
 * incidents a rider looks for afterwards ("A person has been struck by a train ... Trains cannot move
 * through the area"); the rest are general: a free New Year's service, a timetable, parking, one train
 * ending early. Alert History lists the first as delays and the rest among its notices.
 *
 * <p>Read from the notice's own words, never a model's. A notice reporting the end of an incident, one
 * titled with the dates of planned work, and one about other lines ({@link RegionalLineAttribution})
 * report no delay on this line.</p>
 */
public final class RegionalAdvisoryDelay {
    private static final Pattern LATE_OR_STOPPED = Pattern.compile(
        "\\bdelay(?:s|ed)?\\b|\\blater than usual\\b|\\blonger (?:than usual )?wait\\b|\\bholding\\b"
            + "|\\boperating slowly\\b|\\btrains (?:cannot|can't|will not be able to|are unable to) move\\b",
        Pattern.CASE_INSENSITIVE);
    private static final Pattern SERVICE_RESUMES = Pattern.compile("\\bservice resumes\\b", Pattern.CASE_INSENSITIVE);

    private RegionalAdvisoryDelay() {}

    public static boolean reported(String title, String description, String lineId) {
        if (title == null || description == null) return false;
        return LATE_OR_STOPPED.matcher(title + ". " + description).find()
            && !MetrolinxAlertNormalizer.RESOLUTION_TITLE.matcher(title).find()
            && !SERVICE_RESUMES.matcher(title).find()
            && !RegionalAlertTextDateParser.statesDates(title)
            && RegionalLineAttribution.unconfirmed(title, description, lineId) == null;
    }
}
