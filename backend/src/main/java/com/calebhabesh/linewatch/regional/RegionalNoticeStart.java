package com.calebhabesh.linewatch.regional;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The day a notice says it starts. GTFS-RT gives only when Metrolinx posted a notice, so a detour for
 * Saturday's parade, posted on Thursday, would read as in effect on Thursday.
 *
 * <p>Calling a notice upcoming while it is in effect is the worse mistake, so this reads a date only
 * from the title, or from the body's first sentence after words that start something ("on Saturday,
 * December 5th", "Starting Nov. 30"). It never reads an end: a notice stays until Metrolinx removes it.
 */
final class RegionalNoticeStart {
    /** Further ahead than Metrolinx announces; a past date without a year reads as next year's. */
    private static final Duration FURTHEST_AHEAD = Duration.ofDays(120);
    private static final String WEEKDAY = "(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\\s+)?";
    private static final Pattern ORDINAL_DAY = Pattern.compile("(?i)\\b(\\d{1,2})(?:st|nd|rd|th)\\b");
    private static final Pattern STARTS = Pattern.compile(
        "(?i)\\b(?:on|starting|starts|beginning|begins|effective|from|as of)\\s+(?:on\\s+)?" + WEEKDAY + "$");
    private static final Pattern ENDS = Pattern.compile(
        "(?i)\\b(?:until|till|through|to|by|before|ending|ends)\\s+(?:on\\s+)?" + WEEKDAY + "$");
    private static final Pattern SERVICE_RETURNS = Pattern.compile(
        "(?i)\\b(?:resum\\w*|reopen\\w*|return(?:s|ed|ing)?|restor\\w*|back (?:in|to|on)|no longer|cleared)\\b");
    /** "Sept. 12-13: Service adjustments. Tonight, there are some service adjustments." */
    private static final Pattern ALREADY_STARTED = Pattern.compile("(?i)\\b(?:today|tonight|currently|immediately)\\b");
    private static final Pattern SENTENCE_END = Pattern.compile("[.!?](?=\\s*\\p{Lu})|\\R");

    private RegionalNoticeStart() {}

    /** The start of the stated day, Toronto time, when it is after {@code postedAt}; otherwise null. */
    static OffsetDateTime statedAfter(String title, String description, OffsetDateTime postedAt) {
        if (postedAt == null || ALREADY_STARTED.matcher(firstSentence(description)).find()) return null;
        OffsetDateTime stated = read(title, postedAt, false);
        if (stated == null && !RegionalAlertTextDateParser.statesDates(withoutOrdinals(title))) {
            stated = read(firstSentence(description), postedAt, true);
        }
        return stated != null && stated.isAfter(postedAt) && stated.isBefore(postedAt.plus(FURTHEST_AHEAD))
            ? stated : null;
    }

    private static OffsetDateTime read(String value, OffsetDateTime postedAt, boolean needsStartWords) {
        String text = withoutOrdinals(value);
        List<RegionalAlertTextDateParser.DateRange> dates = RegionalAlertTextDateParser.ranges(text, postedAt);
        if (dates.isEmpty() || SERVICE_RETURNS.matcher(text).find()) return null;
        RegionalAlertTextDateParser.DateRange first = dates.getFirst();
        String before = text.substring(0, first.from());
        if (ENDS.matcher(before).find() || needsStartWords && !STARTS.matcher(before).find()) return null;
        return first.start();
    }

    /** "December 5th" as "December 5", which is how the date parser reads days. */
    private static String withoutOrdinals(String text) {
        return text == null ? "" : ORDINAL_DAY.matcher(text).replaceAll("$1");
    }

    private static String firstSentence(String text) {
        if (text == null) return "";
        Matcher end = SENTENCE_END.matcher(text.strip());
        return end.find() ? text.strip().substring(0, end.start()) : text.strip();
    }
}
