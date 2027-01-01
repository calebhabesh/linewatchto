package com.calebhabesh.linewatch.noticehistory;

import com.calebhabesh.linewatch.ingestion.IngestionSavepoints;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryStore.LastEvent;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryStore.OpenOccurrence;
import com.calebhabesh.linewatch.noticehistory.NoticeHistoryStore.PollChanges;
import com.calebhabesh.linewatch.surface.SurfaceRouteCopies;
import com.calebhabesh.linewatch.surface.TtcAdvisoryIds;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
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
 *   <li>A changed notice appends an update. An unchanged one, or one that only lists fewer of its
 *       routes, appends nothing.</li>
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
    private final Map<String, List<RepeatedNotice>> repeats = new ConcurrentHashMap<>();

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
            savepoints.run(() -> {
                List<NoticeHistorySnapshot> notices = currentNotices.get();
                reviewRepeats(network, notices);
                record(network, notices, completeSourceSystems, now);
            });
            return true;
        } catch (RuntimeException exception) {
            failures.incrementAndGet();
            log.warn("Notice history recording failed for network={}; the {} ingestion run still applies: {}",
                network, network, exception.toString(), exception);
            return false;
        }
    }

    /**
     * Notices the network's panel listed more than once in the latest poll, for the health endpoints.
     * Each network folds the repeats it knows; a new kind shows up here, and once in the log, before a
     * rider reports it.
     */
    public List<RepeatedNotice> repeatedNotices(String network) {
        return repeats.getOrDefault(network, List.of());
    }

    private void reviewRepeats(String network, List<NoticeHistorySnapshot> notices) {
        List<RepeatedNotice> found = RepeatedNotice.find(notices);
        List<RepeatedNotice> before = repeats.put(network, found);
        Set<String> known = new HashSet<>();
        if (before != null) before.forEach(repeat -> known.addAll(repeat.noticeIds()));
        for (RepeatedNotice repeat : found) {
            if (known.containsAll(repeat.noticeIds())) continue;
            log.warn("The {} notice panel lists one text {} times ({}, routes {}): \"{}\"",
                network, repeat.noticeIds().size(), repeat.noticeIds(), repeat.routeIds(), repeat.title());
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

        PollChanges changes = new PollChanges();
        Map<NoticeHistorySnapshot, OpenOccurrence> claims = claim(current.values(), open);
        Set<Long> claimed = new HashSet<>();
        for (NoticeHistorySnapshot notice : current.values()) {
            OpenOccurrence occurrence = claims.get(notice);
            if (occurrence == null) {
                changes.open(notice);
                continue;
            }
            claimed.add(occurrence.occurrenceId());
            if (!notice.fingerprint().equals(occurrence.fingerprint())) {
                if (addsNothing(notice, occurrence.lastEvent())) {
                    changes.follow(occurrence, notice);
                } else {
                    changes.update(occurrence, notice);
                }
            } else if (occurrence.missedPolls() > 0
                || !notice.key().equals(occurrence.noticeKey())
                || !notice.memberKeys().equals(occurrence.memberKeys())
                || !notice.sourceSystem().equals(occurrence.sourceSystem())) {
                changes.follow(occurrence, notice);
            }
        }

        for (OpenOccurrence occurrence : open) {
            if (claimed.contains(occurrence.occurrenceId())
                || !completeSourceSystems.contains(occurrence.sourceSystem())) {
                continue;
            }
            if (occurrence.missedPolls() + 1 >= REQUIRED_CONSECUTIVE_MISSES) {
                changes.clear(occurrence, occurrence.firstMissedAt() == null ? now : occurrence.firstMissedAt());
            } else {
                changes.miss(occurrence);
            }
        }
        store.write(network, changes, now, firstPoll);
    }

    /**
     * The notice is as history last recorded it, or only lists fewer of its routes. Providers end one
     * incident's copies route by route: recording each would add an update per route in the minute an
     * incident clears, and leave an entry that names only the last route to clear.
     */
    private static boolean addsNothing(NoticeHistorySnapshot notice, LastEvent last) {
        if (notice.fingerprint().equals(last.fingerprint())) return true;
        return notice.routeIds().size() < last.routeIds().size()
            && last.routeIds().containsAll(notice.routeIds())
            && Objects.equals(notice.category(), last.category())
            && notice.description().strip().equals(last.description().strip())
            && SurfaceRouteCopies.comparableTitle(notice.title()).equals(SurfaceRouteCopies.comparableTitle(last.title()));
    }

    /**
     * Pairs listed notices with open occurrences: first by the panel's notice ID, then by any
     * shared member ID or a planned change's ttc.ca page (the oldest occurrence wins). Each side is paired at most once, so an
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
                    || notice.memberKeys().contains(occurrence.noticeKey())
                    || sameAdvisoryPage(notice.url(), occurrence.lastEvent().url());
                if (shared) {
                    claims.put(notice, occurrence);
                    taken.add(occurrence.occurrenceId());
                    break;
                }
            }
        }
        return claims;
    }

    private static boolean sameAdvisoryPage(String first, String second) {
        String page = TtcAdvisoryIds.advisoryPage(first);
        return page != null && page.equals(TtcAdvisoryIds.advisoryPage(second));
    }
}
