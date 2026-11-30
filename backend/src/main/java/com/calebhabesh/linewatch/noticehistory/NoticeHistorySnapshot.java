package com.calebhabesh.linewatch.noticehistory;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.OffsetDateTime;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * One notice as a Service Notices panel lists it in this poll. {@code key} is the panel's notice
 * ID; {@code memberKeys} are every panel ID the same notice could appear under (merged variants, a
 * GTFS-RT twin), so an occurrence continues when the panel's ID for it changes.
 */
public record NoticeHistorySnapshot(
    String key,
    Set<String> memberKeys,
    String sourceSystem,
    String sourceId,
    String mode,
    String routeType,
    String category,
    String timing,
    String title,
    String description,
    String location,
    String effect,
    String cause,
    String direction,
    List<String> routeIds,
    List<Stop> stops,
    OffsetDateTime activePeriodStart,
    OffsetDateTime activePeriodEnd,
    OffsetDateTime sourceUpdatedAt,
    String url
) {
    public static final String MODE_RAIL = "rail";
    public static final String MODE_SURFACE = "surface";
    public static final String TIMING_LIVE = "live";
    public static final String TIMING_PLANNED = "planned";

    public record Stop(String stopId, String stopName) {}

    public NoticeHistorySnapshot {
        Set<String> members = new LinkedHashSet<>();
        members.add(key);
        if (memberKeys != null) members.addAll(memberKeys);
        memberKeys = Set.copyOf(members);
        routeIds = routeIds == null ? List.of() : List.copyOf(routeIds);
        stops = stops == null ? List.of() : List.copyOf(stops);
        description = description == null ? "" : description;
        location = location == null ? "" : location;
    }

    /**
     * SHA-256 over what a rider can read in the notice. The key, source system and source update
     * time are left out: a panel ID switching to a merged twin, or a provider re-stamping an
     * unchanged notice, is not an update. Nothing here depends on the poll time.
     */
    public String fingerprint() {
        StringBuilder text = new StringBuilder();
        for (Object field : List.of(
            nullable(mode), nullable(routeType), nullable(category), nullable(timing), nullable(title),
            description.strip(), location.strip(), nullable(effect), nullable(cause), nullable(direction),
            String.join("\u001e", routeIds),
            String.join("\u001e", stops.stream().map(stop -> nullable(stop.stopId()) + "\u001d" + nullable(stop.stopName())).toList()),
            instant(activePeriodStart), instant(activePeriodEnd), nullable(url)
        )) {
            text.append(field).append('\u001f');
        }
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(text.toString().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException(exception);
        }
    }

    private static String nullable(String value) {
        return value == null ? "\u0000" : value.strip();
    }

    private static String instant(OffsetDateTime value) {
        return value == null ? "\u0000" : value.toInstant().toString();
    }
}
