package com.calebhabesh.linewatch.noticehistory;

import com.calebhabesh.linewatch.ingestion.IngestionSavepoints;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryStore.OpenOccurrence;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Records notice history for one network by diffing the notices its Service Notices panel lists
 * now against the open occurrences (plan 18 N2). Network-agnostic: each network's ingestion calls
 * it after a successful apply, which is its freshness evidence; a failed or stale run never calls
 * it, and because it diffs state, a missed run only delays events.
 *
 * <ul>
 *   <li>A notice with no open occurrence opens one. On a network's first poll, every opening is
 *       marked as listed before history began.</li>
 *   <li>A changed notice appends an update. An unchanged one writes nothing.</li>
 *   <li>An open occurrence whose notice is absent clears only after two consecutive polls in which
 *       its source was complete and it was absent, dated to the first. An incomplete source never
 *       counts as a miss.</li>
 * </ul>
 */
@Component
public class NoticeHistoryRecorder {
    private static final Logger log = LoggerFactory.getLogger(NoticeHistoryRecorder.class);
    static final int REQUIRED_CONSECUTIVE_MISSES = 2;

    private final NoticeHistoryStore store;
    private final IngestionSavepoints savepoints;
    private final AtomicLong failures = new AtomicLong();

    public NoticeHistoryRecorder(NoticeHistoryStore store, IngestionSavepoints savepoints) {
        this.store = store;
        this.savepoints = savepoints;
    }

    /**
     * Records inside the caller's ingestion transaction under a savepoint. A failure (including
     * reading the notices) is undone, logged and counted, and never fails the ingestion run.
     */
    public boolean recordWithinRun(
        String network,
        Supplier<List<NoticeHistorySnapshot>> currentNotices,
        Set<String> completeSourceSystems,
        OffsetDateTime now
    ) {
        try {
            savepoints.run(() -> record(network, currentNotices.get(), completeSourceSystems, now));
            return true;
        } catch (RuntimeException exception) {
            failures.incrementAndGet();
            log.warn("Notice history recording failed for network={}; the {} ingestion run still applies: {}",
                network, network, exception.toString(), exception);
            return false;
        }
    }

    /** Recorder failures since startup, for {@code linewatch_notice_history_recorder_failures}. */
    public long failureCount() {
        return failures.get();
    }

    void record(
        String network,
        List<NoticeHistorySnapshot> currentNotices,
        Set<String> completeSourceSystems,
        OffsetDateTime now
    ) {
        boolean firstPoll = store.startRecordingIfNew(network, now);
        List<OpenOccurrence> open = store.findOpen(network);
        Map<String, NoticeHistorySnapshot> current = new LinkedHashMap<>();
        for (NoticeHistorySnapshot notice : currentNotices) {
            current.putIfAbsent(notice.key(), notice);
        }

        Map<NoticeHistorySnapshot, OpenOccurrence> claims = claim(current.values(), open);
        Set<Long> claimed = new HashSet<>();
        for (NoticeHistorySnapshot notice : current.values()) {
            OpenOccurrence occurrence = claims.get(notice);
            if (occurrence == null) {
                store.open(network, notice, now, firstPoll);
                continue;
            }
            claimed.add(occurrence.occurrenceId());
            if (!notice.fingerprint().equals(occurrence.fingerprint())) {
                store.update(network, occurrence, notice, now);
            } else if (occurrence.missedPolls() > 0
                || !notice.key().equals(occurrence.noticeKey())
                || !notice.memberKeys().equals(occurrence.memberKeys())
                || !notice.sourceSystem().equals(occurrence.sourceSystem())) {
                store.follow(occurrence, notice);
            }
        }

        for (OpenOccurrence occurrence : open) {
            if (claimed.contains(occurrence.occurrenceId())
                || !completeSourceSystems.contains(occurrence.sourceSystem())) {
                continue;
            }
            if (occurrence.missedPolls() + 1 >= REQUIRED_CONSECUTIVE_MISSES) {
                store.clear(occurrence, occurrence.firstMissedAt() == null ? now : occurrence.firstMissedAt());
            } else {
                store.miss(occurrence, now);
            }
        }
    }

    /**
     * Pairs listed notices with open occurrences: first by the panel's notice ID, then by any
     * shared member ID (the oldest occurrence wins). Each side is paired at most once, so an
     * occurrence whose notice was merged into another one reads as no longer listed.
     */
    private static Map<NoticeHistorySnapshot, OpenOccurrence> claim(
        Iterable<NoticeHistorySnapshot> notices,
        List<OpenOccurrence> open
    ) {
        Map<NoticeHistorySnapshot, OpenOccurrence> claims = new IdentityHashMap<>();
        Map<String, OpenOccurrence> openByKey = new LinkedHashMap<>();
        for (OpenOccurrence occurrence : open) {
            openByKey.put(occurrence.noticeKey(), occurrence);
        }
        Set<Long> taken = new HashSet<>();
        List<NoticeHistorySnapshot> unmatched = new ArrayList<>();
        for (NoticeHistorySnapshot notice : notices) {
            OpenOccurrence exact = openByKey.get(notice.key());
            if (exact != null) {
                claims.put(notice, exact);
                taken.add(exact.occurrenceId());
            } else {
                unmatched.add(notice);
            }
        }
        for (NoticeHistorySnapshot notice : unmatched) {
            for (OpenOccurrence occurrence : open) {
                if (taken.contains(occurrence.occurrenceId())) continue;
                boolean shared = !Collections.disjoint(notice.memberKeys(), occurrence.memberKeys())
                    || notice.memberKeys().contains(occurrence.noticeKey());
                if (shared) {
                    claims.put(notice, occurrence);
                    taken.add(occurrence.occurrenceId());
                    break;
                }
            }
        }
        return claims;
    }
}
