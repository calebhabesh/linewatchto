package com.calebhabesh.linewatch.commute;

import java.util.ArrayList;
import java.util.List;

/**
 * When a commute leg is ridden: its days ({@code SavedCommuteNotificationSchedule} bits, Sunday = 1
 * through Saturday = 64) and start-to-end minutes in Toronto time. Null minutes mean all day; an end
 * at or before the start runs past midnight. Timetable reads use it to time a route for the hours a
 * rider actually travels.
 */
public record CommuteTripWindow(int dayMask, Integer startMinute, Integer endMinute) {
    public static final int ALL_DAYS = 127;
    public static final CommuteTripWindow ANY_TIME = new CommuteTripWindow(ALL_DAYS, null, null);
    static final int DAY_SECONDS = 86_400;

    public CommuteTripWindow {
        dayMask = dayMask & ALL_DAYS;
        if (dayMask == 0) {
            dayMask = ALL_DAYS;
        }
        if (startMinute == null || endMinute == null) {
            startMinute = null;
            endMinute = null;
        }
    }

    public boolean allDay() {
        return startMinute == null;
    }

    public String key() {
        return dayMask + ":" + (allDay() ? "all" : startMinute + "-" + endMinute);
    }

    /** One day's window, in seconds from that day's midnight; the end passes 86,400 when it wraps. */
    public record Instance(int dayBit, int startSecond, int endSecond) {}

    public List<Instance> instances() {
        List<Instance> instances = new ArrayList<>();
        for (int bit = 1; bit <= 64; bit <<= 1) {
            if ((dayMask & bit) == 0) continue;
            if (allDay()) {
                instances.add(new Instance(bit, 0, DAY_SECONDS));
            } else {
                int start = startMinute * 60;
                int end = endMinute * 60;
                instances.add(new Instance(bit, start, end > start ? end : end + DAY_SECONDS));
            }
        }
        return instances;
    }

    static int nextDay(int bit) {
        return bit == 64 ? 1 : bit << 1;
    }

    static int previousDay(int bit) {
        return bit == 1 ? 64 : bit >> 1;
    }
}
