package com.calebhabesh.linewatch.regional;

import com.calebhabesh.linewatch.regional.RegionalGtfsScheduleRepository.StationPairTime;
import com.calebhabesh.linewatch.regional.RegionalGtfsScheduleRepository.StationService;
import java.util.List;

/**
 * The active GO and UP imports as commutes and line schedules read them, all from one pass over the
 * departures. {@code signature} names the imports it was read from.
 */
public record RegionalSchedule(
    String signature,
    RegionalTimetable timetable,
    List<StationPairTime> stationPairTimes,
    List<StationService> stationServices
) {}
