package com.calebhabesh.linewatch.commute;

import java.util.Arrays;
import java.util.List;
import java.util.OptionalDouble;
import java.util.OptionalInt;

/** Medians and expected waits over scheduled departures, shared by the TTC and GO/UP timetables. */
public final class TimetableMath {
    private TimetableMath() {}

    public static OptionalInt median(int[] values, int count) {
        if (count <= 0) return OptionalInt.empty();
        int[] sorted = Arrays.copyOf(values, count);
        Arrays.sort(sorted);
        int middle = count / 2;
        return OptionalInt.of(count % 2 == 1
            ? sorted[middle]
            : Math.round((sorted[middle - 1] + sorted[middle]) / 2.0f));
    }

    public static OptionalInt median(List<Integer> values) {
        int[] array = values.stream().mapToInt(Integer::intValue).toArray();
        return median(array, array.length);
    }

    /**
     * Mean wait for a rider who reaches the platform at a uniformly random moment in
     * [{@code start}, {@code end}) and takes the next departure: the integral of (next departure - t)
     * over the window, divided by its length. Irregular gaps count as riders feel them (a long gap
     * is waited in more often), so this exceeds half the mean headway when service is uneven.
     *
     * <p>The window is clipped to service: it starts no earlier than one typical gap before the
     * first departure and ends at the last one, so a window opening before the first train does not
     * read as an hour-long wait. Fewer than two departures give no estimate.
     *
     * @param departures departures in the window's own seconds (any order; may extend past it)
     */
    public static OptionalDouble expectedWait(int[] departures, int count, int start, int end) {
        if (count < 2 || end <= start) return OptionalDouble.empty();
        int[] sorted = Arrays.copyOf(departures, count);
        Arrays.sort(sorted);
        int first = -1;
        for (int index = 0; index < sorted.length; index++) {
            if (sorted[index] >= start) {
                first = index;
                break;
            }
        }
        if (first < 0 || sorted[first] >= end + 3 * 3600) return OptionalDouble.empty();

        int gaps = 0;
        int[] gapValues = new int[sorted.length];
        for (int index = first + 1; index < sorted.length && sorted[index - 1] < end; index++) {
            gapValues[gaps++] = sorted[index] - sorted[index - 1];
        }
        if (gaps == 0) return OptionalDouble.empty();
        int typicalGap = median(gapValues, gaps).orElse(0);

        double windowStart = Math.max(start, sorted[first] - typicalGap);
        int last = sorted[sorted.length - 1];
        double windowEnd = Math.min(end, last);
        if (windowEnd <= windowStart) return OptionalDouble.empty();

        double area = 0;
        double previous = windowStart;
        for (int index = first; index < sorted.length && previous < windowEnd; index++) {
            double departure = sorted[index];
            if (departure <= previous) continue;
            double segmentEnd = Math.min(departure, windowEnd);
            // Integral of (departure - t) dt from previous to segmentEnd.
            area += ((departure - previous) * (departure - previous) - (departure - segmentEnd) * (departure - segmentEnd)) / 2.0;
            previous = segmentEnd;
        }
        return OptionalDouble.of(area / (windowEnd - windowStart));
    }
}
