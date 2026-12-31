package com.calebhabesh.linewatch.push;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class PushDedupeKeysTest {
    private static final String EVENT_ID = "push_event_" + "0".repeat(32);

    @Test
    void keysThatFitAreUnchangedUpToTheLimit() {
        String atLimit = "k".repeat(512);

        assertThat(PushDedupeKeys.fit(atLimit)).isEqualTo(atLimit);
        assertThat(PushDedupeKeys.cleared("key")).isEqualTo("key|cleared");
        assertThat(PushDedupeKeys.occurrence("key", EVENT_ID)).isEqualTo("key|after|" + EVENT_ID);
        assertThat(PushDedupeKeys.cleared("k".repeat(504))).isEqualTo("k".repeat(504) + "|cleared");
    }

    @Test
    void longerKeysKeepAPrefixAndADigestOfTheWholeKey() {
        String first = "k".repeat(512) + "a";
        String second = "k".repeat(512) + "b";

        // Pinned: a different result after a deploy would send the push again.
        assertThat(PushDedupeKeys.fit(first)).isEqualTo("k".repeat(376) + "|sha256:76c5b16285e9117c61fe9ec79d7a8c3012c05d7118f6ca7303c50213b13d8375");
        assertThat(PushDedupeKeys.fit(second)).hasSameSizeAs(PushDedupeKeys.fit(first)).isNotEqualTo(PushDedupeKeys.fit(first));
        assertThat(PushDedupeKeys.fit(PushDedupeKeys.fit(first))).isEqualTo(PushDedupeKeys.fit(first));
    }

    @Test
    void aShortenedKeyHasRoomForItsSuffixes() {
        String shortened = PushDedupeKeys.fit("k".repeat(900));

        assertThat(PushDedupeKeys.cleared(PushDedupeKeys.occurrence(shortened, EVENT_ID)))
            .isEqualTo(shortened + "|after|" + EVENT_ID + "|cleared")
            .hasSizeLessThanOrEqualTo(512);
    }

    @Test
    void suffixesOnAKeyAtTheLimitStayDistinct() {
        String atLimit = "k".repeat(512);

        assertThat(java.util.Set.of(
            atLimit, PushDedupeKeys.cleared(atLimit), PushDedupeKeys.occurrence(atLimit, EVENT_ID),
            PushDedupeKeys.cleared(PushDedupeKeys.occurrence(atLimit, EVENT_ID))
        )).hasSize(4).allMatch(key -> key.length() <= 512);
    }
}
