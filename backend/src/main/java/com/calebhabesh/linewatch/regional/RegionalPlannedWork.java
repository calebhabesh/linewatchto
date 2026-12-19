package com.calebhabesh.linewatch.regional;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Whether a GO/UP closure is planned work, the counterpart of a TTC scheduled advisory.
 *
 * <p>Normalization ({@link MetrolinxAlertNormalizer}) asks this once per closure and stores the answer
 * as the kind: {@code planned-closure} for planned work, {@code suspension} for an incident. Alert
 * History, reliability, notice links, commutes and push read the kind and never ask again
 * ({@code RegionalStoredKindTest}).</p>
 *
 * <p>Metrolinx publishes no parent/child link between a planned notice and the closure it
 * becomes. Its category does not say either: weekend construction arrives as
 * "Service Disruption / Information", "E-Ticket", "Train Delay", "Top Red Banner" and "Broadcast
 * Message". So provenance is read from what the notice states:</p>
 *
 * <ul>
 *   <li>It was announced ahead of its window (published at least an hour before it starts), so riders
 *   saw it as a planned advisory before it took effect. This always counts.</li>
 *   <li>Otherwise, unless its text or cause describes an incident (a person struck, a signal issue,
 *   "unplanned" repairs, police activity), its cause is construction or maintenance, it says the work is planned, or its title
 *   states its dates or "this weekend" (day-of reposts: "Today, service is adjusted due to planned
 *   construction.", "Oct. 24-25: Lakeshore West service adjustments" posted on Oct. 24).</li>
 * </ul>
 *
 * <p>Model readings never decide it: every input is deterministic notice text or source timing.</p>
 */
public final class RegionalPlannedWork {
    static final Duration ADVANCE_NOTICE = Duration.ofHours(1);

    private static final Pattern PLANNED_CAUSE = Pattern.compile("(?i)^\\s*(?:construction|maintenance)\\s*$");
    // \b keeps "Unplanned track repairs" (Kitchener, Nov. 13) out: "planned" inside a word is no match.
    private static final Pattern PLANNED_WORDING = Pattern.compile(
        "(?i)\\b(?:planned|scheduled\\s+(?:maintenance|work|construction|service\\s+change)|track\\s*work"
            + "|maintenance\\s+work|construction|this\\s+(?:coming\\s+)?weekend)\\b"
    );
    private static final Pattern INCIDENT_WORDING = Pattern.compile(
        "(?i)\\b(?:unplanned|emergency|police|medical|struck|collision|investigation|trespass\\w*|derail\\w*"
            + "|mechanical|power\\s+(?:outage|failure|issue)|(?:signal|switch|track|crossing|equipment)\\s+(?:issue|problem|failure)s?"
            + "|repair\\s+personnel|operational\\s+issue|crew\\s+constraints?|unexpected|accident"
            + "|technical\\s+problem)\\b"
    );

    private RegionalPlannedWork() {}

    public static boolean planned(
        OffsetDateTime publishedAt,
        OffsetDateTime windowStart,
        String title,
        String description,
        String cause
    ) {
        if (announcedAhead(publishedAt, windowStart)) return true;
        String text = nullToEmpty(title) + " " + nullToEmpty(description);
        if (INCIDENT_WORDING.matcher(text + " " + nullToEmpty(cause)).find()) return false;
        return PLANNED_CAUSE.matcher(nullToEmpty(cause)).matches()
            || PLANNED_WORDING.matcher(text).find()
            || RegionalAlertTextDateParser.statesDates(title);
    }

    public static boolean announcedAhead(OffsetDateTime publishedAt, OffsetDateTime windowStart) {
        return publishedAt != null && windowStart != null
            && !windowStart.isBefore(publishedAt.plus(ADVANCE_NOTICE));
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value.toLowerCase(Locale.CANADA);
    }
}
