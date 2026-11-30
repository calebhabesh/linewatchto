package com.calebhabesh.linewatch.ingestion;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * One TTC poll. {@code gtfsRtSupplementComplete} is false when the GTFS-RT service-alert
 * supplement is enabled and any of its feeds could not be read: its records ({@code gtfsrt-} IDs)
 * are then missing because of the outage, not because the alerts ended, so the run keeps their
 * last-good notices. It is true when every feed was read, or when the supplement is turned off
 * (its notices should then end).
 */
public record TtcAlertFeed(
    OffsetDateTime lastUpdated,
    List<TtcFetchedRecord> routes,
    List<TtcFetchedRecord> accessibility,
    List<TtcFetchedRecord> siteWideAnnouncements,
    List<TtcFetchedRecord> generalAnnouncements,
    List<UnparsedRecord> unparsed,
    boolean gtfsRtSupplementComplete
) {
    /** Staging section names, as stored in ttc_alert_source_records.source_section. */
    public static final String ROUTES = "routes";
    public static final String ACCESSIBILITY = "accessibility";
    public static final String SITE_WIDE_ANNOUNCEMENTS = "site-wide-announcements";
    public static final String GENERAL_ANNOUNCEMENTS = "general-announcements";

    /**
     * A record in a valid section whose shape could not be read (for example, a list field sent as
     * text). It is carried to the application step so the run can quarantine it and keep its
     * last-good rows, instead of failing the whole fetch.
     */
    public record UnparsedRecord(String section, String sourceId, String message) {}

    public TtcAlertFeed {
        unparsed = unparsed == null ? List.of() : List.copyOf(unparsed);
    }

    /** A feed whose GTFS-RT supplement, if any, was read in full (or is turned off). */
    public TtcAlertFeed(
        OffsetDateTime lastUpdated,
        List<TtcFetchedRecord> routes,
        List<TtcFetchedRecord> accessibility,
        List<TtcFetchedRecord> siteWideAnnouncements,
        List<TtcFetchedRecord> generalAnnouncements,
        List<UnparsedRecord> unparsed
    ) {
        this(lastUpdated, routes, accessibility, siteWideAnnouncements, generalAnnouncements, unparsed, true);
    }

    public TtcAlertFeed(
        OffsetDateTime lastUpdated,
        List<TtcFetchedRecord> routes,
        List<TtcFetchedRecord> accessibility,
        List<TtcFetchedRecord> siteWideAnnouncements,
        List<TtcFetchedRecord> generalAnnouncements
    ) {
        this(lastUpdated, routes, accessibility, siteWideAnnouncements, generalAnnouncements, List.of());
    }

    public TtcAlertFeed(
        OffsetDateTime lastUpdated,
        List<TtcFetchedRecord> routes,
        List<TtcFetchedRecord> accessibility
    ) {
        this(lastUpdated, routes, accessibility, List.of(), List.of());
    }

    public int fetchedCount() {
        return routes.size()
            + accessibility.size()
            + siteWideAnnouncements.size()
            + generalAnnouncements.size()
            + unparsed.size();
    }
}
