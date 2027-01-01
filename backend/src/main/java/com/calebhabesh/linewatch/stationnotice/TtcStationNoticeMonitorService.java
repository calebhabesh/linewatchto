package com.calebhabesh.linewatch.stationnotice;

import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeMonitorStore.KnownStation;
import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeMonitorStore.PageNotice;
import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeMonitorStore.PageObservation;
import com.calebhabesh.linewatch.stationnotice.TtcStationNoticeMonitorStore.RunCompletion;
import com.calebhabesh.linewatch.stationnotice.TtcStationPageNoticeParser.DetectedNotice;
import com.calebhabesh.linewatch.stationnotice.TtcStationSitemapParser.SitemapDocument;
import com.calebhabesh.linewatch.stationnotice.TtcStationSitemapParser.StationPage;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class TtcStationNoticeMonitorService {
    private static final Logger log = LoggerFactory.getLogger(TtcStationNoticeMonitorService.class);
    private static final ZoneId TORONTO_ZONE = ZoneId.of("America/Toronto");

    private final TtcStationNoticeClient client;
    private final TtcStationSitemapParser sitemapParser;
    private final TtcStationPageNoticeParser pageParser;
    private final TtcStationNoticeMonitorStore store;
    private final TtcStationNoticeMonitorProperties properties;
    private final Clock clock;
    private final TtcStationNoticeService noticeService;

    public TtcStationNoticeMonitorService(
        TtcStationNoticeClient client,
        TtcStationSitemapParser sitemapParser,
        TtcStationPageNoticeParser pageParser,
        TtcStationNoticeMonitorStore store,
        TtcStationNoticeMonitorProperties properties,
        Clock clock
    ) {
        this(client, sitemapParser, pageParser, store, properties, clock, null);
    }

    @Autowired
    public TtcStationNoticeMonitorService(
        TtcStationNoticeClient client,
        TtcStationSitemapParser sitemapParser,
        TtcStationPageNoticeParser pageParser,
        TtcStationNoticeMonitorStore store,
        TtcStationNoticeMonitorProperties properties,
        Clock clock,
        @Autowired(required = false) TtcStationNoticeService noticeService
    ) {
        this.client = client;
        this.sitemapParser = sitemapParser;
        this.pageParser = pageParser;
        this.store = store;
        this.properties = properties;
        this.clock = clock;
        this.noticeService = noticeService;
    }

    public void monitorNow() {
        OffsetDateTime startedAt = OffsetDateTime.now(clock);
        long runId = store.startRun(startedAt);
        Counters counters = new Counters();
        String lastError = null;
        try {
            List<StationPage> discovered = discoverStationPages();
            counters.discovered = discovered.size();
            List<MappedPage> mappedPages = mapToKnownStations(discovered);
            counters.mapped = mappedPages.size();

            boolean fetchedAny = false;
            for (MappedPage mapped : mappedPages) {
                Optional<PageObservation> previous = store.findObservation(mapped.station().id());
                if (checkedRecently(previous)) {
                    counters.unchanged++;
                    continue;
                }
                if (fetchedAny) pauseBetweenRequests();
                fetchedAny = true;
                try {
                    inspectPage(mapped, previous, startedAt, counters);
                } catch (RuntimeException exception) {
                    counters.failures++;
                    lastError = concise(exception);
                    log.warn("Unable to inspect TTC station page for {}: {}", mapped.station().id(), lastError);
                }
            }

            String status = counters.failures == 0 ? "succeeded" : "partial";
            store.finishRun(runId, counters.finish(status, OffsetDateTime.now(clock), lastError));
        } catch (RuntimeException exception) {
            lastError = concise(exception);
            store.finishRun(runId, counters.finish("failed", OffsetDateTime.now(clock), lastError));
            throw exception;
        }
    }

    private List<StationPage> discoverStationPages() {
        URI rootUri = properties.getSitemapUrl();
        requireSafeSource(rootUri, false);
        SitemapDocument root = sitemapParser.parse(client.fetch(rootUri), rootUri);
        Map<String, StationPage> pages = new LinkedHashMap<>();
        root.stationPages().forEach(page -> pages.put(page.uri().toString(), page));

        List<URI> children = root.childSitemaps().stream()
            .filter(uri -> safeSource(uri, false))
            .limit(Math.max(0, properties.getMaxSitemaps()))
            .toList();
        for (URI child : children) {
            SitemapDocument document = sitemapParser.parse(client.fetch(child), child);
            document.stationPages().stream()
                .filter(page -> safeSource(page.uri(), true))
                .forEach(page -> pages.put(page.uri().toString(), page));
        }
        if (pages.size() > properties.getMaxStationPages()) {
            throw new IllegalStateException(
                "TTC sitemap returned " + pages.size() + " station pages, exceeding the configured limit"
            );
        }
        return pages.values().stream()
            .filter(page -> safeSource(page.uri(), true))
            .sorted(Comparator.comparing(page -> page.uri().toString()))
            .toList();
    }

    /** One page per station: the sitemap lists Yorkdale at both /yorkdale and /yorkdale-station. */
    private List<MappedPage> mapToKnownStations(List<StationPage> pages) {
        Map<String, KnownStation> stationsByKey = new LinkedHashMap<>();
        for (KnownStation station : store.findKnownStations()) {
            stationsByKey.put(canonicalKey(station.name()), station);
        }
        Map<String, MappedPage> mapped = new LinkedHashMap<>();
        for (StationPage page : pages) {
            KnownStation station = stationsByKey.get(canonicalKey(pageSlug(page.uri())));
            if (station == null) continue;
            MappedPage candidate = new MappedPage(station, page);
            mapped.merge(station.id(), candidate, (kept, other) -> isStationSlug(other.page()) ? other : kept);
        }
        return List.copyOf(mapped.values());
    }

    private void inspectPage(
        MappedPage mapped,
        Optional<PageObservation> previous,
        OffsetDateTime checkedAt,
        Counters counters
    ) {
        requireSafeSource(mapped.page().uri(), true);
        String html = client.fetch(mapped.page().uri());
        counters.fetched++;
        String stationId = mapped.station().id();
        List<DetectedNotice> detected = pageParser.parse(html, mapped.page().uri()).stream()
            .filter(notice -> !TtcStationNoticeReading.isGreeting(notice))
            .toList();

        Map<String, OffsetDateTime> listed = store.findActiveNotices(stationId);
        List<PageNotice> notices = new ArrayList<>();
        for (DetectedNotice notice : detected) {
            String id = noticeId(stationId, notice);
            LocalDate firstSeen = listed.getOrDefault(id, checkedAt).atZoneSameInstant(TORONTO_ZONE).toLocalDate();
            notices.add(new PageNotice(
                id,
                TtcStationNoticeReading.category(notice),
                notice.heading(),
                notice.text(),
                notice.detailUrl(),
                TtcStationNoticeReading.endDate(notice, firstSeen).orElse(null)
            ));
        }
        if (!listed.keySet().equals(notices.stream().map(PageNotice::id).collect(Collectors.toSet()))) {
            counters.noticeChanges++;
        }
        store.publish(stationId, notices, checkedAt);
        if (noticeService != null) {
            noticeService.invalidate(stationId);
        }
        store.saveObservation(new PageObservation(
            stationId,
            mapped.page().uri().toString(),
            mapped.page().lastModified(),
            sha256(html),
            previous.map(PageObservation::firstObservedAt).orElse(checkedAt),
            checkedAt
        ));
    }

    /**
     * Every daily run reads every page. The sitemap's dates cannot say which to skip: the TTC posted
     * Yorkdale's parking notice in December 2026 and left the page dated February. Only a restart soon
     * after a run skips the pages that run read.
     */
    private boolean checkedRecently(Optional<PageObservation> previous) {
        Duration recheckAfter = properties.getRecheckAfter();
        return recheckAfter != null && previous
            .map(PageObservation::lastCheckedAt)
            .filter(checkedAt -> checkedAt.isAfter(OffsetDateTime.now(clock).minus(recheckAfter)))
            .isPresent();
    }

    private void pauseBetweenRequests() {
        Duration delay = properties.getRequestDelay();
        if (delay == null || delay.isZero() || delay.isNegative()) return;
        try {
            Thread.sleep(delay.toMillis());
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("TTC station notice monitor was interrupted", exception);
        }
    }

    private void requireSafeSource(URI uri, boolean stationPage) {
        if (!safeSource(uri, stationPage)) {
            throw new IllegalArgumentException("Unsafe TTC station notice source URI");
        }
    }

    private boolean safeSource(URI uri, boolean stationPage) {
        URI configured = properties.getSitemapUrl();
        if (uri == null || configured == null || !"https".equalsIgnoreCase(uri.getScheme())) return false;
        if (uri.getUserInfo() != null || uri.getPort() != -1) return false;
        if (!configured.getHost().equalsIgnoreCase(uri.getHost())) return false;
        if (uri.getPath() == null) return false;
        return stationPage
            ? uri.getPath().toLowerCase(Locale.ROOT).startsWith("/subway-stations/")
            : uri.getPath().toLowerCase(Locale.ROOT).startsWith("/sitemap");
    }

    private boolean isStationSlug(StationPage page) {
        return page.uri().getPath().toLowerCase(Locale.ROOT).endsWith("-station");
    }

    private String pageSlug(URI uri) {
        String path = uri.getPath();
        String slug = path.substring(path.lastIndexOf('/') + 1);
        return slug.toLowerCase(Locale.ROOT).replaceFirst("-station$", "");
    }

    private String canonicalKey(String value) {
        return value == null ? "" : value.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
    }

    /** Follows the words, so an unchanged notice keeps its first-seen date and a reworded one is new. */
    private String noticeId(String stationId, DetectedNotice notice) {
        return "ttc-page-" + stationId + "-" + sha256(notice.heading() + "\n" + notice.text()).substring(0, 16);
    }

    private String sha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                .digest(value.getBytes(StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable", exception);
        }
    }

    private String concise(RuntimeException exception) {
        String message = exception.getMessage();
        if (message == null || message.isBlank()) return exception.getClass().getSimpleName();
        return message.length() > 1000 ? message.substring(0, 1000) : message;
    }

    private record MappedPage(KnownStation station, StationPage page) {}

    private static final class Counters {
        int discovered;
        int mapped;
        int fetched;
        int unchanged;
        int noticeChanges;
        int failures;

        RunCompletion finish(String status, OffsetDateTime completedAt, String errorMessage) {
            return new RunCompletion(
                status, completedAt, discovered, mapped, fetched, unchanged,
                noticeChanges, failures, errorMessage
            );
        }
    }
}
