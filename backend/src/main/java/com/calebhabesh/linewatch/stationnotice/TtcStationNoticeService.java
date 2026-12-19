package com.calebhabesh.linewatch.stationnotice;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import org.springframework.stereotype.Service;

@Service
public class TtcStationNoticeService {
    private static final ZoneId TORONTO_ZONE = ZoneId.of("America/Toronto");
    /** Pages are read daily; a notice unconfirmed for longer than this may have been taken down. */
    private static final Duration SHOWN_AFTER_LAST_CHECK = Duration.ofDays(3);

    private final TtcStationNoticeReadRepository repository;
    private final Clock clock;

    public TtcStationNoticeService(TtcStationNoticeReadRepository repository, Clock clock) {
        this.repository = repository;
        this.clock = clock;
    }

    /** Notices the TTC still posts and that have not passed the end they state; ones yet to start are included. */
    public List<TtcStationNotice> currentForStation(String stationId) {
        LocalDate today = LocalDate.now(clock.withZone(TORONTO_ZONE));
        return repository
            .findActiveByStationId(stationId, OffsetDateTime.now(clock).minus(SHOWN_AFTER_LAST_CHECK)).stream()
            .filter(notice -> notice.effectiveEnd() == null || !notice.effectiveEnd().isBefore(today))
            .toList();
    }
}
