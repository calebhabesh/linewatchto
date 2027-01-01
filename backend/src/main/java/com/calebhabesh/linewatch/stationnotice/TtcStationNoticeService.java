package com.calebhabesh.linewatch.stationnotice;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.stereotype.Service;

@Service
public class TtcStationNoticeService {
    private static final ZoneId TORONTO_ZONE = ZoneId.of("America/Toronto");
    /** Pages are read daily; a notice unconfirmed for longer than this may have been taken down. */
    private static final Duration SHOWN_AFTER_LAST_CHECK = Duration.ofDays(3);
    static final Duration CACHE_TTL = Duration.ofSeconds(60);

    private final TtcStationNoticeReadRepository repository;
    private final Clock clock;
    private final ConcurrentHashMap<String, CachedNotices> cache = new ConcurrentHashMap<>();
    private final AtomicLong invalidationVersion = new AtomicLong();

    public TtcStationNoticeService(TtcStationNoticeReadRepository repository, Clock clock) {
        this.repository = repository;
        this.clock = clock;
    }

    /** Notices the TTC still posts and that have not passed the end they state; ones yet to start are included. */
    public List<TtcStationNotice> currentForStation(String stationId) {
        Instant now = clock.instant();
        OffsetDateTime checkedSince = OffsetDateTime.ofInstant(now, clock.getZone()).minus(SHOWN_AFTER_LAST_CHECK);
        LocalDate today = now.atZone(TORONTO_ZONE).toLocalDate();
        return cachedActiveForStation(stationId, now, checkedSince).stream()
            .filter(notice -> notice.lastVerifiedAt() == null || !notice.lastVerifiedAt().isBefore(checkedSince))
            .filter(notice -> notice.effectiveEnd() == null || !notice.effectiveEnd().isBefore(today))
            .toList();
    }

    public void invalidate(String stationId) {
        invalidationVersion.incrementAndGet();
        if (stationId != null) {
            cache.remove(stationId);
        }
    }

    public void invalidateAll() {
        invalidationVersion.incrementAndGet();
        cache.clear();
    }

    private List<TtcStationNotice> cachedActiveForStation(
        String stationId,
        Instant now,
        OffsetDateTime checkedSince
    ) {
        if (stationId == null) {
            List<TtcStationNotice> fetched = repository.findActiveByStationId(null, checkedSince);
            return fetched == null ? List.of() : fetched;
        }
        CachedNotices cached = cache.get(stationId);
        if (cached != null && isFresh(cached, now)) {
            return cached.notices();
        }
        long versionBeforeLoad = invalidationVersion.get();
        List<TtcStationNotice> fetched = repository.findActiveByStationId(stationId, checkedSince);
        List<TtcStationNotice> loaded = fetched == null ? List.of() : List.copyOf(fetched);
        if (invalidationVersion.get() == versionBeforeLoad) {
            cache.put(stationId, new CachedNotices(loaded, now));
        }
        return loaded;
    }

    private boolean isFresh(CachedNotices cached, Instant now) {
        return !now.isBefore(cached.cachedAt()) && now.isBefore(cached.cachedAt().plus(CACHE_TTL));
    }

    private record CachedNotices(List<TtcStationNotice> notices, Instant cachedAt) {}
}
