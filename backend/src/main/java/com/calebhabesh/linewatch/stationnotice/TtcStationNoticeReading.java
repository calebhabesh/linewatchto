package com.calebhabesh.linewatch.stationnotice;

import com.calebhabesh.linewatch.stationnotice.TtcStationPageNoticeParser.DetectedNotice;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.Month;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.Comparator;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.IntStream;

/**
 * What LineWatchTO may conclude from a station-page notice nobody reviewed: its category, whether it is
 * only a greeting, and the day it says it ends. The TTC leaves both greetings and finished work on its
 * pages. Wording that is not plainly one of these claims nothing, so the notice shows until the TTC
 * removes it.
 */
final class TtcStationNoticeReading {
    private static final String MONTH =
        "(January|February|March|April|May|June|July|August|September|October|November|December)";
    private static final String DAY = MONTH + "\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?";
    private static final Pattern DATE = Pattern.compile(DAY, Pattern.CASE_INSENSITIVE);
    private static final Pattern UNTIL_DAY =
        Pattern.compile("\\b(?:until|through|ending)\\s+(?:\\w+day,?\\s+)?" + DAY, Pattern.CASE_INSENSITIVE);
    private static final Pattern UNTIL_END_OF_MONTH =
        Pattern.compile("\\buntil\\s+(?:the\\s+)?end\\s+of\\s+" + MONTH + ",?\\s+(\\d{4})\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern UNTIL_END_OF_YEAR =
        Pattern.compile("\\buntil\\s+(?:the\\s+)?end\\s+of\\s+(\\d{4})\\b", Pattern.CASE_INSENSITIVE);
    /** "will take place overnight at Old Mill Station on December 18": an event of one day. */
    private static final Pattern EVENT_DAY =
        Pattern.compile("\\btak(?:e|es|ing)\\s+place\\b[^.]{0,80}?\\bon\\s+(?:\\w+day,?\\s+)?" + DAY, Pattern.CASE_INSENSITIVE);

    private static final Pattern GREETING = Pattern.compile("^welcome to\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern PARKING = Pattern.compile("\\bparking\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern CONSTRUCTION =
        Pattern.compile("\\b(?:construction|easier access|rehabilitation|renovations?)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern SERVICE_CHANGE =
        Pattern.compile("\\b(?:divert\\w*|detour\\w*|relocat\\w*|rerout\\w*|shuttle)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern FACILITY =
        Pattern.compile("\\b(?:elevators?|escalators?|entrances?|washrooms?|power outage)\\b", Pattern.CASE_INSENSITIVE);

    private TtcStationNoticeReading() {}

    static boolean isGreeting(DetectedNotice notice) {
        return GREETING.matcher(notice.heading().isEmpty() ? notice.text() : notice.heading()).find();
    }

    static String category(DetectedNotice notice) {
        String text = notice.heading() + " " + notice.text();
        if (PARKING.matcher(text).find()) return "facility";
        if (CONSTRUCTION.matcher(text).find()) return "construction";
        if (SERVICE_CHANGE.matcher(text).find()) return "service-change";
        return FACILITY.matcher(text).find() ? "facility" : "other";
    }

    /**
     * The last day the notice says it applies, the latest when it names several.
     *
     * @param firstSeen places a date without a year: the TTC posts a notice near the days it is about
     */
    static Optional<LocalDate> endDate(DetectedNotice notice, LocalDate firstSeen) {
        String text = notice.heading() + " " + notice.text();
        LocalDate end = null;
        for (Matcher matcher = UNTIL_DAY.matcher(text); matcher.find();) {
            end = later(end, day(matcher, firstSeen));
        }
        for (Matcher matcher = UNTIL_END_OF_MONTH.matcher(text); matcher.find();) {
            end = later(end, YearMonth.of(Integer.parseInt(matcher.group(2)), month(matcher.group(1))).atEndOfMonth());
        }
        for (Matcher matcher = UNTIL_END_OF_YEAR.matcher(text); matcher.find();) {
            end = later(end, LocalDate.of(Integer.parseInt(matcher.group(1)), 12, 31));
        }
        if (end == null && DATE.matcher(text).results().count() == 1) {
            Matcher event = EVENT_DAY.matcher(text);
            if (event.find()) end = day(event, firstSeen);
        }
        return Optional.ofNullable(end);
    }

    private static LocalDate later(LocalDate left, LocalDate right) {
        if (left == null) return right;
        return right == null || left.isAfter(right) ? left : right;
    }

    private static LocalDate day(Matcher matcher, LocalDate firstSeen) {
        Month month = month(matcher.group(1));
        int dayOfMonth = Integer.parseInt(matcher.group(2));
        try {
            if (matcher.group(3) != null) return LocalDate.of(Integer.parseInt(matcher.group(3)), month, dayOfMonth);
            return IntStream.rangeClosed(firstSeen.getYear() - 1, firstSeen.getYear() + 1)
                .mapToObj(year -> LocalDate.of(year, month, 1).withDayOfMonth(dayOfMonth))
                .min(Comparator.comparingLong(date -> Math.abs(ChronoUnit.DAYS.between(firstSeen, date))))
                .orElse(null);
        } catch (DateTimeException notADate) {
            return null;
        }
    }

    private static Month month(String name) {
        return Month.valueOf(name.toUpperCase(Locale.ROOT));
    }
}
