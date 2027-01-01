package com.calebhabesh.linewatch.stationnotice;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class TtcStationNoticeServiceTest {
    @Mock
    private TtcStationNoticeReadRepository repository;

    @Test
    void listsNoticesCheckedLatelyUntilTheirStatedEndIncludingOnesYetToStart() {
        Clock clock = Clock.fixed(Instant.parse("2026-08-31T15:00:00Z"), ZoneOffset.UTC);
        TtcStationNoticeService service = new TtcStationNoticeService(repository, clock);
        when(repository.findActiveByStationId("warden", OffsetDateTime.parse("2026-08-28T15:00:00Z"))).thenReturn(List.of(
            notice("current", LocalDate.parse("2025-01-05"), null),
            notice("future", LocalDate.parse("2026-09-01"), null),
            notice("expired", LocalDate.parse("2025-01-01"), LocalDate.parse("2026-08-30"))
        ));

        assertThat(service.currentForStation("warden"))
            .extracting(TtcStationNotice::id)
            .containsExactly("current", "future");
    }

    @Test
    void reusesCachedNoticesWithinTtlAndRefreshesAfterExpiry() {
        MutableClock clock = new MutableClock(Instant.parse("2026-08-31T15:00:00Z"));
        TtcStationNoticeService service = new TtcStationNoticeService(repository, clock);
        AtomicReference<List<TtcStationNotice>> rows = new AtomicReference<>(List.of(
            notice("v1", LocalDate.parse("2026-08-01"), null)
        ));
        when(repository.findActiveByStationId(eq("warden"), any())).thenAnswer(inv -> rows.get());

        assertThat(service.currentForStation("warden"))
            .extracting(TtcStationNotice::id)
            .containsExactly("v1");

        rows.set(List.of(notice("v2", LocalDate.parse("2026-08-01"), null)));
        clock.advance(Duration.ofSeconds(59));
        assertThat(service.currentForStation("warden"))
            .extracting(TtcStationNotice::id)
            .containsExactly("v1");
        verify(repository, times(1)).findActiveByStationId(eq("warden"), any());

        clock.advance(Duration.ofSeconds(1));
        assertThat(service.currentForStation("warden"))
            .extracting(TtcStationNotice::id)
            .containsExactly("v2");
        verify(repository, times(2)).findActiveByStationId(eq("warden"), any());
    }

    @Test
    void reEvaluatesEffectiveEndAcrossTorontoMidnightUsingCachedRows() {
        // 2026-08-31 23:59:30 EDT == 2026-09-01T03:59:30Z
        MutableClock clock = new MutableClock(Instant.parse("2026-09-01T03:59:30Z"));
        TtcStationNoticeService service = new TtcStationNoticeService(repository, clock);
        OffsetDateTime verifiedAt = OffsetDateTime.parse("2026-09-01T03:00:00Z");
        when(repository.findActiveByStationId(eq("warden"), any())).thenReturn(List.of(
            notice("ending-today", LocalDate.parse("2026-08-01"), LocalDate.parse("2026-08-31"), verifiedAt),
            notice("ongoing", LocalDate.parse("2026-08-01"), null, verifiedAt)
        ));

        assertThat(service.currentForStation("warden"))
            .extracting(TtcStationNotice::id)
            .containsExactly("ending-today", "ongoing");

        // 40 seconds later: 2026-09-01 00:00:10 EDT (past Toronto midnight, still inside 60s cache TTL)
        clock.advance(Duration.ofSeconds(40));
        assertThat(service.currentForStation("warden"))
            .extracting(TtcStationNotice::id)
            .containsExactly("ongoing");
        verify(repository, times(1)).findActiveByStationId(eq("warden"), any());
    }

    @Test
    void reEvaluatesLastVerifiedFreshnessCutoffWithinCacheTtl() {
        MutableClock clock = new MutableClock(Instant.parse("2026-08-31T15:00:00Z"));
        TtcStationNoticeService service = new TtcStationNoticeService(repository, clock);
        OffsetDateTime almostStale = OffsetDateTime.parse("2026-08-28T15:00:10Z");
        OffsetDateTime fresh = OffsetDateTime.parse("2026-08-31T14:00:00Z");
        when(repository.findActiveByStationId(eq("warden"), any())).thenReturn(List.of(
            notice("almost-stale", LocalDate.parse("2026-08-01"), null, almostStale),
            notice("fresh", LocalDate.parse("2026-08-01"), null, fresh)
        ));

        assertThat(service.currentForStation("warden"))
            .extracting(TtcStationNotice::id)
            .containsExactly("almost-stale", "fresh");

        clock.advance(Duration.ofSeconds(20));
        assertThat(service.currentForStation("warden"))
            .extracting(TtcStationNotice::id)
            .containsExactly("fresh");
        verify(repository, times(1)).findActiveByStationId(eq("warden"), any());
    }

    @Test
    void refreshesCleanlyWhenClockMovesBackwards() {
        MutableClock clock = new MutableClock(Instant.parse("2026-08-31T15:00:00Z"));
        TtcStationNoticeService service = new TtcStationNoticeService(repository, clock);
        when(repository.findActiveByStationId(eq("warden"), any())).thenReturn(List.of(
            notice("current", LocalDate.parse("2026-08-01"), null)
        ));

        service.currentForStation("warden");
        clock.setInstant(Instant.parse("2026-08-31T14:59:50Z"));
        service.currentForStation("warden");

        verify(repository, times(2)).findActiveByStationId(eq("warden"), any());
    }

    @Test
    void invalidateClearsTargetedStationAndInvalidateAllClearsEveryStation() {
        MutableClock clock = new MutableClock(Instant.parse("2026-08-31T15:00:00Z"));
        TtcStationNoticeService service = new TtcStationNoticeService(repository, clock);
        AtomicReference<List<TtcStationNotice>> wardenRows = new AtomicReference<>(List.of(
            notice("warden-v1", LocalDate.parse("2026-08-01"), null)
        ));
        when(repository.findActiveByStationId(eq("warden"), any())).thenAnswer(inv -> wardenRows.get());
        when(repository.findActiveByStationId(eq("yorkdale"), any())).thenReturn(List.of(
            notice("yorkdale-v1", LocalDate.parse("2026-08-01"), null)
        ));

        assertThat(service.currentForStation("warden")).extracting(TtcStationNotice::id).containsExactly("warden-v1");
        assertThat(service.currentForStation("yorkdale")).extracting(TtcStationNotice::id).containsExactly("yorkdale-v1");

        wardenRows.set(List.of(notice("warden-v2", LocalDate.parse("2026-08-01"), null)));
        service.invalidate("warden");

        assertThat(service.currentForStation("warden")).extracting(TtcStationNotice::id).containsExactly("warden-v2");
        assertThat(service.currentForStation("yorkdale")).extracting(TtcStationNotice::id).containsExactly("yorkdale-v1");
        verify(repository, times(2)).findActiveByStationId(eq("warden"), any());
        verify(repository, times(1)).findActiveByStationId(eq("yorkdale"), any());

        service.invalidateAll();
        service.currentForStation("yorkdale");
        verify(repository, times(2)).findActiveByStationId(eq("yorkdale"), any());
    }

    private TtcStationNotice notice(String id, LocalDate start, LocalDate end) {
        return notice(id, start, end, OffsetDateTime.parse("2026-08-31T09:00:00-04:00"));
    }

    private TtcStationNotice notice(String id, LocalDate start, LocalDate end, OffsetDateTime lastVerifiedAt) {
        return new TtcStationNotice(
            id, "warden", "construction", "Title", "Summary",
            "https://www.ttc.ca/subway-stations/warden-station", start, end, null,
            lastVerifiedAt, "TTC station information"
        );
    }

    private static final class MutableClock extends Clock {
        private Instant instant;

        private MutableClock(Instant instant) {
            this.instant = instant;
        }

        private void advance(Duration duration) {
            this.instant = this.instant.plus(duration);
        }

        private void setInstant(Instant instant) {
            this.instant = instant;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return Clock.fixed(instant, zone);
        }

        @Override
        public Instant instant() {
            return instant;
        }
    }
}
