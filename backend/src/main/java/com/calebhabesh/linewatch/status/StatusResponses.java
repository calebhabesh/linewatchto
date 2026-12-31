package com.calebhabesh.linewatch.status;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

public final class StatusResponses {
    private StatusResponses() {}

    public record StatusResponse(GeneratedAtDto generatedAt, List<LineStatusDto> lines) {}
    public record GeneratedAtDto(String time, String date, boolean live, String lastPoll) {}
    /**
     * @param advisories the line's current GO/UP advisories: notices whose timing, scope or effect is not
     *     verified, so they claim no impact. The line lists them as other advisories and its panel shows
     *     them, as a TTC line lists and shows its Reduced Speed Zones. Empty on TTC.
     */
    public record LineStatusDto(
        String id, String number, String name, String route, String color, String status, String statusLabel,
        String summary, String updatedAgo, List<LineAdvisoryDto> advisories, LineScheduleDto schedule
    ) {
        public LineStatusDto(
            String id, String number, String name, String route, String color, String status, String statusLabel,
            String summary, String updatedAgo, List<LineAdvisoryDto> advisories
        ) {
            this(id, number, name, route, color, status, statusLabel, summary, updatedAgo, advisories, null);
        }

        public LineStatusDto withSchedule(LineScheduleDto value) {
            return new LineStatusDto(id, number, name, route, color, status, statusLabel, summary, updatedAgo,
                advisories, value);
        }
    }

    /**
     * What the published timetable plans for a GO/UP line on {@code serviceDate} (GO/UP days turn over at
     * 3 AM). It is the plan, never a disruption, so {@code status} does not change with it. Null on TTC, and
     * when no active timetable covers the day.
     *
     * @param nextServiceDate the next day the line has trains; set only when it has none today
     * @param noWeekendService today is a weekend day, and it has no trains on the coming weekends either
     * @param rushHourOnly its trains run into Union Station in the morning and out in the afternoon only
     * @param stationsWithoutTrains stations its trains skip all day though the line runs
     * @param stationsWithFewerTrains stations with few trains today beside the line's busiest (Niagara Falls)
     */
    public record LineScheduleDto(
        LocalDate serviceDate, boolean runsToday, LocalDate nextServiceDate, boolean noWeekendService,
        boolean rushHourOnly, List<StationWithoutTrainsDto> stationsWithoutTrains,
        List<StationWithFewerTrainsDto> stationsWithFewerTrains
    ) {}

    public record StationWithoutTrainsDto(String stationId, LocalDate nextServiceDate, boolean noWeekendService) {}

    /**
     * How many trains the timetable plans at the station today, each way.
     *
     * @param rushHourOnly they run to Union in the morning and back in the afternoon, more than one train a way
     * @param lastToUnionAt when the day's last train to Union is scheduled there; null when none runs
     * @param lastFromUnionAt the same for trains from Union
     */
    public record StationWithFewerTrainsDto(
        String stationId, int trainsToUnion, int trainsFromUnion, boolean rushHourOnly,
        OffsetDateTime lastToUnionAt, OffsetDateTime lastFromUnionAt
    ) {}

    /** A GO/UP advisory as its line lists it: the notice's title and text, with its window when dated. */
    public record LineAdvisoryDto(
        String id, String title, String description, OffsetDateTime startAt, OffsetDateTime endAt,
        OffsetDateTime updatedAt
    ) {}
}
