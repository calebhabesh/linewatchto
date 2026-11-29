package com.calebhabesh.linewatch.regional;

import java.time.DateTimeException;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class RegionalAlertTextDateParser {
    private static final ZoneId TORONTO = ZoneId.of("America/Toronto");
    private static final String MONTH =
        "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|"
            + "sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
    /** A month abbreviation's full stop may stand in for the space after it: "Tuesday, Dec.1". */
    private static final String MONTH_DAY_GAP = "(?:\\.\\s*|\\s+)";
    private static final Pattern DATE_RANGE = Pattern.compile(
        "(?i)\\b" + MONTH + MONTH_DAY_GAP + "(\\d{1,2})"
            + "(?:\\s*(?:-|–|—|to|and)\\s*(?:" + MONTH + MONTH_DAY_GAP + ")?(\\d{1,2}))?"
            + "(?:,?\\s+(20\\d{2}))?\\b"
    );
    /** "Until 12:00 on Dec. 1", "until 12 p.m. on Tuesday, Dec. 1": when a dated window ends. */
    private static final Pattern UNTIL_TIME = Pattern.compile(
        "(?i)\\buntil\\s+(\\d{1,2})(?::(\\d{2}))?\\s*(a\\.?\\s?m\\.?|p\\.?\\s?m\\.?)?\\s+on\\s+"
            + "(?:[a-z]+day,?\\s+)?" + MONTH + MONTH_DAY_GAP + "(\\d{1,2})\\b");
    /** "This weekend" or "this coming weekend", without a stated date. */
    private static final Pattern THIS_WEEKEND = Pattern.compile("(?i)\\bthis (?:coming )?weekend\\b");
    private static final Map<String, Integer> MONTHS = Map.ofEntries(
        Map.entry("jan", 1), Map.entry("january", 1),
        Map.entry("feb", 2), Map.entry("february", 2),
        Map.entry("mar", 3), Map.entry("march", 3),
        Map.entry("apr", 4), Map.entry("april", 4),
        Map.entry("may", 5), Map.entry("jun", 6), Map.entry("june", 6),
        Map.entry("jul", 7), Map.entry("july", 7),
        Map.entry("aug", 8), Map.entry("august", 8),
        Map.entry("sep", 9), Map.entry("sept", 9), Map.entry("september", 9),
        Map.entry("oct", 10), Map.entry("october", 10),
        Map.entry("nov", 11), Map.entry("november", 11),
        Map.entry("dec", 12), Map.entry("december", 12)
    );

    private RegionalAlertTextDateParser() {}

    static DateRange parse(String text, OffsetDateTime publishedAt, java.time.Clock clock) {
        List<DateRange> ranges = ranges(text, publishedAt);
        if (ranges.isEmpty()) return null;
        DateRange first = ranges.getFirst();
        return ranges.stream().allMatch(range -> !range.start().isBefore(first.start())
            && !range.endExclusive().isAfter(first.endExclusive())) ? first : null;
    }

    /** Whether the text states a month and day ("Nov. 28-29", "Sept. 12"), whatever its year. */
    static boolean statesDates(String text) {
        return text != null && DATE_RANGE.matcher(text).find();
    }

    static List<DateRange> ranges(String text, OffsetDateTime publishedAt) {
        if (text == null || text.isBlank()) return List.of();
        LocalDate anchor = publishedAt == null ? null : publishedAt.atZoneSameInstant(TORONTO).toLocalDate();
        Matcher matcher = DATE_RANGE.matcher(text);
        List<DateRange> ranges = new ArrayList<>();
        while (matcher.find()) {
            LocalDateRange range = localRange(matcher, anchor);
            if (range != null) ranges.add(new DateRange(
                range.start().atStartOfDay(TORONTO).toOffsetDateTime(),
                range.endInclusive().plusDays(1).atStartOfDay(TORONTO).toOffsetDateTime(),
                matcher.start(), matcher.end()
            ));
        }
        return List.copyOf(ranges);
    }

    /**
     * "This weekend" or "this coming weekend": the Saturday and Sunday of the week the text was
     * published, or the current weekend when published on one. For notices that state no date
     * ("This weekend, GO buses replace UP Express trains"); stated dates always win.
     */
    static List<DateRange> thisWeekend(String text, OffsetDateTime publishedAt) {
        if (text == null || publishedAt == null) return List.of();
        Matcher weekend = THIS_WEEKEND.matcher(text);
        if (!weekend.find()) return List.of();
        LocalDate anchor = publishedAt.atZoneSameInstant(TORONTO).toLocalDate();
        LocalDate saturday = anchor.getDayOfWeek() == DayOfWeek.SUNDAY ? anchor.minusDays(1)
            : anchor.plusDays(DayOfWeek.SATURDAY.getValue() - anchor.getDayOfWeek().getValue());
        return List.of(new DateRange(saturday.atStartOfDay(TORONTO).toOffsetDateTime(),
            saturday.plusDays(2).atStartOfDay(TORONTO).toOffsetDateTime(), weekend.start(), weekend.end()));
    }

    private static LocalDateRange localRange(Matcher matcher, LocalDate anchor) {
        try {
            int startMonth = month(matcher.group(1));
            int startDay = Integer.parseInt(matcher.group(2));
            int endMonth = matcher.group(3) == null ? startMonth : month(matcher.group(3));
            int endDay = matcher.group(4) == null ? startDay : Integer.parseInt(matcher.group(4));
            int explicitYear = matcher.group(5) == null ? 0 : Integer.parseInt(matcher.group(5));
            if (explicitYear == 0 && anchor == null) return null;
            int startYear = explicitYear == 0 ? anchor.getYear() : explicitYear;
            LocalDate start = LocalDate.of(startYear, startMonth, startDay);
            if (explicitYear == 0 && start.isBefore(anchor.minusDays(31))) {
                start = start.plusYears(1);
            }
            int endYear = endMonth < startMonth ? start.getYear() + 1 : start.getYear();
            LocalDate end = LocalDate.of(endYear, endMonth, endDay);
            if (end.isBefore(start)) return null;
            return new LocalDateRange(start, end);
        } catch (DateTimeException | NumberFormatException ignored) {
            return null;
        }
    }

    private static int month(String value) {
        Integer month = MONTHS.get(value.toLowerCase(Locale.CANADA));
        if (month == null) throw new DateTimeException("Unsupported month");
        return month;
    }

    /**
     * The time a dated window ends on its last day, when the text states one ("On Monday, Nov. 30
     * until 12:00 on Dec. 1"): service returns then, not the next morning. Null unless the stated day
     * is the window's last day. Clock times without a.m. or p.m. are 24-hour, as Metrolinx writes them.
     */
    static OffsetDateTime statedEnd(String text, DateRange window) {
        if (text == null || window == null) return null;
        Matcher matcher = UNTIL_TIME.matcher(text);
        LocalDate lastDay = window.endExclusive().atZoneSameInstant(TORONTO).toLocalDate().minusDays(1);
        while (matcher.find()) {
            try {
                int hour = Integer.parseInt(matcher.group(1));
                int minute = matcher.group(2) == null ? 0 : Integer.parseInt(matcher.group(2));
                String meridiem = matcher.group(3) == null ? "" : matcher.group(3).toLowerCase(Locale.CANADA);
                if (meridiem.startsWith("p") && hour < 12) hour += 12;
                if (meridiem.startsWith("a") && hour == 12) hour = 0;
                if (meridiem.isEmpty() && matcher.group(2) == null) continue;
                if (month(matcher.group(4)) != lastDay.getMonthValue()
                    || Integer.parseInt(matcher.group(5)) != lastDay.getDayOfMonth()) continue;
                OffsetDateTime end = lastDay.atTime(hour, minute).atZone(TORONTO).toOffsetDateTime();
                if (end.isAfter(window.start())) return end;
            } catch (DateTimeException | NumberFormatException ignored) {
                // Not a clock time.
            }
        }
        return null;
    }

    /** The day a window's last service falls on: the day before a midnight end, else its end's own day. */
    static LocalDate lastServiceDay(OffsetDateTime endExclusive) {
        return RegionalServiceDateFormatter.lastServiceDay(endExclusive);
    }

    record DateRange(OffsetDateTime start, OffsetDateTime endExclusive, int from, int to) {}

    private record LocalDateRange(LocalDate start, LocalDate endInclusive) {
    }
}
