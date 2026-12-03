package com.calebhabesh.linewatch.account;

import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Optional;

public final class SavedCommuteNotificationSchedule {
    public static final ZoneId TORONTO_ZONE = ZoneId.of("America/Toronto");

    private SavedCommuteNotificationSchedule() {}

    /**
     * When a leg is ridden, for deciding what to push and what is outside its trip times: its days
     * and start-to-end minutes in Toronto time (null minutes: the whole day; an end at or before the
     * start runs past midnight). A later part of a cross-network commute uses the leg's window
     * extended by the time it takes to reach that part ({@link #extendedBy}). Unlike
     * {@code CommuteTripWindow}, a day mask of 0 stays "no days".
     */
    public record Window(int dayMask, Integer startMinute, Integer endMinute) {
        public Window {
            if (startMinute == null || endMinute == null) {
                startMinute = null;
                endMinute = null;
            }
        }

        public static Window forLeg(SavedCommuteEntity commute, String legId) {
            return "return".equals(legId)
                ? new Window(
                    commute.getNotificationReturnDayMask(),
                    commute.getNotificationReturnStartMinute(),
                    commute.getNotificationReturnEndMinute())
                : new Window(
                    commute.getNotificationOutboundDayMask(),
                    commute.getNotificationOutboundStartMinute(),
                    commute.getNotificationOutboundEndMinute());
        }

        /**
         * The same start, ending {@code seconds} later (rounded up to the minute): a rider who sets
         * off inside the window reaches the later part up to that much after it closes. A window
         * stretched to a whole day covers its days all day.
         */
        public Window extendedBy(int seconds) {
            int minutes = (Math.max(0, seconds) + 59) / 60;
            if (startMinute == null || minutes == 0) return this;
            int duration = Math.floorMod(endMinute - startMinute, 1440);
            if (duration == 0) duration = 1440;
            int extended = duration + minutes;
            if (extended >= 1440) return new Window(dayMask, null, null);
            return new Window(dayMask, startMinute, (startMinute + extended) % 1440);
        }
    }

    public static boolean matches(SavedCommuteEntity commute, String legId, Instant instant) {
        if (commute == null) {
            return false;
        }
        return matches(Window.forLeg(commute, legId), instant);
    }

    public static boolean matches(Window window, Instant instant) {
        return window != null && matches(window.dayMask(), window.startMinute(), window.endMinute(), instant);
    }

    public static boolean matches(int dayMask, Integer startMinute, Integer endMinute, Instant instant) {
        if (instant == null) {
            return false;
        }
        ZonedDateTime local = instant.atZone(TORONTO_ZONE);
        int minute = local.getHour() * 60 + local.getMinute();

        if (startMinute == null || endMinute == null) {
            return includes(dayMask, local.toLocalDate());
        }
        if (startMinute < endMinute) {
            return includes(dayMask, local.toLocalDate())
                && minute >= startMinute
                && minute < endMinute;
        }
        if (minute >= startMinute) {
            return includes(dayMask, local.toLocalDate());
        }
        if (minute < endMinute) {
            return includes(dayMask, local.toLocalDate().minusDays(1));
        }
        return false;
    }

    /**
     * Matches an imprecise, all-day service-date range against the configured leg days.
     * The range end is exclusive, matching normalized alert active periods.
     */
    public static boolean overlapsServiceDates(
        SavedCommuteEntity commute,
        String legId,
        OffsetDateTime startInclusive,
        OffsetDateTime endExclusive
    ) {
        if (commute == null) {
            return false;
        }
        return overlapsServiceDates(Window.forLeg(commute, legId), startInclusive, endExclusive);
    }

    public static boolean overlapsServiceDates(
        Window window,
        OffsetDateTime startInclusive,
        OffsetDateTime endExclusive
    ) {
        if (window == null || startInclusive == null || endExclusive == null) {
            return false;
        }
        int dayMask = window.dayMask();
        LocalDate date = startInclusive.atZoneSameInstant(TORONTO_ZONE).toLocalDate();
        // A window can end at a stated time ("until 12:00 on Dec. 1"); its last day still counts.
        LocalDate end = endExclusive.minusNanos(1).atZoneSameInstant(TORONTO_ZONE).toLocalDate().plusDays(1);
        while (date.isBefore(end)) {
            if (includes(dayMask, date)) {
                return true;
            }
            date = date.plusDays(1);
        }
        return false;
    }

    /**
     * Whether a closure window [startInclusive, endExclusive) meets any occurrence of the leg's
     * trip times: each selected day's start-to-end minutes in Toronto time (past midnight when the
     * end is not after the start; the whole day when either is unset).
     */
    public static boolean overlaps(
        SavedCommuteEntity commute,
        String legId,
        OffsetDateTime startInclusive,
        OffsetDateTime endExclusive
    ) {
        if (commute == null) {
            return false;
        }
        return overlaps(Window.forLeg(commute, legId), startInclusive, endExclusive);
    }

    public static boolean overlaps(Window window, OffsetDateTime startInclusive, OffsetDateTime endExclusive) {
        if (window == null || startInclusive == null || endExclusive == null) {
            return false;
        }
        return overlaps(
            window.dayMask(),
            window.startMinute(),
            window.endMinute(),
            startInclusive.toInstant(),
            endExclusive.toInstant()
        );
    }

    public static boolean overlaps(int dayMask, Integer startMinute, Integer endMinute, Instant start, Instant end) {
        if (start == null || end == null || !start.isBefore(end)) {
            return false;
        }
        // A trip occurrence starts on its selected day and may run into the next one.
        LocalDate date = start.atZone(TORONTO_ZONE).toLocalDate().minusDays(1);
        LocalDate last = end.atZone(TORONTO_ZONE).toLocalDate();
        for (int days = 0; !date.isAfter(last) && days < MAX_OVERLAP_DAYS; days++, date = date.plusDays(1)) {
            if (!includes(dayMask, date)) {
                continue;
            }
            Instant occurrenceStart;
            Instant occurrenceEnd;
            if (startMinute == null || endMinute == null) {
                occurrenceStart = date.atStartOfDay(TORONTO_ZONE).toInstant();
                occurrenceEnd = date.plusDays(1).atStartOfDay(TORONTO_ZONE).toInstant();
            } else {
                occurrenceStart = atMinute(date, startMinute);
                occurrenceEnd = atMinute(startMinute < endMinute ? date : date.plusDays(1), endMinute);
            }
            if (occurrenceStart.isBefore(end) && start.isBefore(occurrenceEnd)) {
                return true;
            }
        }
        // A window longer than the scan meets every selected day.
        return !date.isAfter(last) && dayMask != 0;
    }

    private static final int MAX_OVERLAP_DAYS = 400;

    /** One ride of a leg's trip times: the selected day it starts on, and when it starts and ends. */
    public record Occurrence(LocalDate date, Instant startsAt, Instant endsAt) {}

    /**
     * The occurrence under way at {@code now}, else the next to start; empty when the window has
     * no days. An overnight occurrence from yesterday can still be under way.
     */
    public static Optional<Occurrence> currentOrNext(Window window, Instant now) {
        return currentOrNext(window, now, 0);
    }

    /**
     * The same, with an occurrence still under way for {@code travelSeconds} after it ends: a rider
     * who set off at its end is still on the way. One that has started since takes over.
     */
    public static Optional<Occurrence> currentOrNext(Window window, Instant now, int travelSeconds) {
        if (window == null || now == null || window.dayMask() == 0) {
            return Optional.empty();
        }
        Occurrence finishing = null;
        LocalDate date = now.atZone(TORONTO_ZONE).toLocalDate().minusDays(1);
        for (int days = 0; days < 9; days++, date = date.plusDays(1)) {
            Occurrence occurrence = occurrenceOn(window, date).orElse(null);
            if (occurrence == null) {
                continue;
            }
            if (occurrence.endsAt().isAfter(now)) {
                return Optional.of(finishing != null && occurrence.startsAt().isAfter(now) ? finishing : occurrence);
            }
            if (occurrence.endsAt().plusSeconds(Math.max(0, travelSeconds)).isAfter(now)) {
                finishing = occurrence;
            }
        }
        return Optional.ofNullable(finishing);
    }

    /**
     * The window's occurrence starting on {@code date}, when that is one of its days: the
     * start-to-end minutes (past midnight when the end is not after the start), or the whole day.
     */
    public static Optional<Occurrence> occurrenceOn(Window window, LocalDate date) {
        if (window == null || date == null || !includes(window.dayMask(), date)) {
            return Optional.empty();
        }
        if (window.startMinute() == null) {
            return Optional.of(new Occurrence(date,
                date.atStartOfDay(TORONTO_ZONE).toInstant(), date.plusDays(1).atStartOfDay(TORONTO_ZONE).toInstant()));
        }
        int start = window.startMinute();
        int end = window.endMinute();
        return Optional.of(new Occurrence(date, atMinute(date, start), atMinute(start < end ? date : date.plusDays(1), end)));
    }

    private static Instant atMinute(LocalDate date, int minute) {
        // Wall-clock minutes, so a 7:00 AM trip stays 7:00 AM on a clock-change day.
        return date.atStartOfDay().plusMinutes(minute).atZone(TORONTO_ZONE).toInstant();
    }

    private static boolean includes(int dayMask, LocalDate date) {
        return (dayMask & dayBit(date)) != 0;
    }

    private static int dayBit(LocalDate date) {
        return switch (date.getDayOfWeek()) {
            case SUNDAY -> 1;
            case MONDAY -> 2;
            case TUESDAY -> 4;
            case WEDNESDAY -> 8;
            case THURSDAY -> 16;
            case FRIDAY -> 32;
            case SATURDAY -> 64;
        };
    }
}
