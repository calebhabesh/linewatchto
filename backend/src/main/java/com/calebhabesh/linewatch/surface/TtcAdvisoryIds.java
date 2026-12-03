package com.calebhabesh.linewatch.surface;

import com.calebhabesh.linewatch.ingestion.TtcAlertRecord;
import com.calebhabesh.linewatch.ingestion.TtcFetchedRecord;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Gives TTC's planned route changes IDs that stay with the notice. The GTFS-RT feeds number them by
 * position (100, 101, ... for buses, 200, 201, ... for streetcars), so when one is added or removed the
 * rest move up or down and an ID passes to another route's notice. Between Nov. 13 and Dec. 3 the 82
 * Rosedale change was 107, 109, 114 and 120. Alert History then showed one notice several times, with
 * "updates" that were other routes' notices, and a View link could open the wrong one.
 *
 * <p>Each change has its own page on ttc.ca, and no two listed at once have shared one, so the page
 * identifies it. Alerts keep their own five-digit IDs, which they share with TTC Live Alerts.
 */
public final class TtcAdvisoryIds {
    static final String PREFIX = SurfaceServiceNoticeMerger.GTFS_RT_PREFIX + "advisory-";
    private static final Pattern POSITION_ID = Pattern.compile(
        Pattern.quote(SurfaceServiceNoticeMerger.GTFS_RT_PREFIX) + "\\d{1,3}");
    private static final Pattern ADVISORY_PAGE = Pattern.compile(
        "^https?://(?:www\\.)?ttc\\.ca/(service-advisories/[^?#]+?)/*(?:[?#].*)?$", Pattern.CASE_INSENSITIVE);

    private TtcAdvisoryIds() {}

    /** The records of every GTFS-RT feed read in this poll, with each planned change under its own ID. */
    public static List<TtcFetchedRecord> stable(List<TtcFetchedRecord> records) {
        Map<String, Integer> recordsByPage = new HashMap<>();
        for (TtcFetchedRecord fetched : records) {
            String page = positionedPage(fetched.record());
            if (page != null) recordsByPage.merge(page, 1, Integer::sum);
        }
        if (recordsByPage.isEmpty()) return records;
        return records.stream().map(fetched -> {
            String page = positionedPage(fetched.record());
            if (page == null) return fetched;
            // Not seen so far: several notices on one page are told apart by what they say.
            String identity = recordsByPage.get(page) == 1 ? page : String.join("\n", page,
                nullToEmpty(fetched.record().route()), nullToEmpty(fetched.record().title()),
                nullToEmpty(fetched.record().description()));
            return new TtcFetchedRecord(fetched.record().withId(PREFIX + hash(identity)), fetched.rawPayload());
        }).toList();
    }

    /** The ttc.ca page of a planned change, or null for any other link. */
    public static String advisoryPage(String url) {
        if (url == null) return null;
        Matcher page = ADVISORY_PAGE.matcher(url.strip());
        return page.matches() ? page.group(1).toLowerCase(Locale.ROOT) : null;
    }

    private static String positionedPage(TtcAlertRecord record) {
        return record.id() != null && POSITION_ID.matcher(record.id()).matches() ? advisoryPage(record.url()) : null;
    }

    private static String hash(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest, 0, 8);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException(exception);
        }
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value;
    }
}
