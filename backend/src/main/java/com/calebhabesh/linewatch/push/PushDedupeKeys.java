package com.calebhabesh.linewatch.push;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/**
 * Keeps push_notification_events.dedupe_key within its column. A commute key lists every affected
 * segment and station, so a long closure outgrows it. A key that fits is never changed: rewriting
 * one already stored would send its push again.
 */
final class PushDedupeKeys {
    static final int MAX_LENGTH = 512;
    private static final String CLEARED_SUFFIX = "|cleared";
    private static final String OCCURRENCE_SEPARATOR = "|after|";
    private static final String DIGEST_SEPARATOR = "|sha256:";
    /** Leaves a shortened key room for an occurrence ("|after|push_event_" and 32 digits) and "|cleared". */
    private static final int SUFFIX_ROOM = 64;
    private static final int PREFIX_LENGTH = MAX_LENGTH - SUFFIX_ROOM - DIGEST_SEPARATOR.length() - 64;

    private PushDedupeKeys() {}

    /** The key itself when it fits, else a readable prefix and the SHA-256 of the whole key. */
    static String fit(String key) {
        if (key == null || key.length() <= MAX_LENGTH) {
            return key;
        }
        return key.substring(0, PREFIX_LENGTH) + DIGEST_SEPARATOR + sha256(key);
    }

    static String cleared(String activeKey) {
        return fit(activeKey + CLEARED_SUFFIX);
    }

    static String occurrence(String key, String clearedEventId) {
        return fit(key + OCCURRENCE_SEPARATOR + clearedEventId);
    }

    private static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(
                MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("Could not shorten push dedupe key", exception);
        }
    }
}
