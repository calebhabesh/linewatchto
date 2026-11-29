package com.calebhabesh.linewatch.regional;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

public final class RegionalServiceDateFormatter {
    private static final ZoneId TORONTO = ZoneId.of("America/Toronto");
    private static final DateTimeFormatter MONTH_DAY = DateTimeFormatter.ofPattern("MMM d", Locale.ENGLISH);
    private static final DateTimeFormatter CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.ENGLISH);

    private RegionalServiceDateFormatter() {}

    /** "Nov 28–29", or "Nov 30–Dec 1, until 12:00 PM" when the window ends at a stated time. */
    public static String format(OffsetDateTime startInclusive, OffsetDateTime endExclusive) {
        if (startInclusive == null || endExclusive == null) {
            return null;
        }
        LocalDate start = startInclusive.atZoneSameInstant(TORONTO).toLocalDate();
        LocalDate end = lastServiceDay(endExclusive);
        if (end.isBefore(start)) {
            return null;
        }
        String until = endTime(endExclusive) == null ? "" : ", until " + clock(endExclusive);
        if (start.equals(end)) {
            return MONTH_DAY.format(start) + until;
        }
        if (start.getYear() == end.getYear() && start.getMonth() == end.getMonth()) {
            return MONTH_DAY.format(start) + "–" + end.getDayOfMonth() + until;
        }
        return MONTH_DAY.format(start) + "–" + MONTH_DAY.format(end) + until;
    }

    /**
     * The last service day of a window from dates a notice states: the day before a midnight end, or
     * the end's own day when the notice states the time service returns ("until 12:00 on Dec. 1").
     */
    public static LocalDate lastServiceDay(OffsetDateTime endExclusive) {
        return endExclusive.minusNanos(1).atZoneSameInstant(TORONTO).toLocalDate();
    }

    /** The stated time service returns on the window's last day, or null for a whole-day window. */
    public static LocalTime endTime(OffsetDateTime endExclusive) {
        LocalTime time = endExclusive.atZoneSameInstant(TORONTO).toLocalTime();
        return LocalTime.MIDNIGHT.equals(time) ? null : time;
    }

    /** "12:00 PM" in Toronto. */
    public static String clock(OffsetDateTime moment) {
        return CLOCK.format(moment.atZoneSameInstant(TORONTO));
    }
}
