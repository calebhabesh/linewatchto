package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * The effect riders are shown belongs to a notice's words, not to whoever read them. Metrolinx files one
 * wording under several categories, and a model reads one wording several ways or not at all, so each graded
 * notice ({@link NoticeReadingCases}) is put through every way Metrolinx files a train notice and every
 * effect, place and confidence a reading can have. Whatever the mix, no notice may claim an effect its
 * graders did not accept, and none graded as a closure or delay may show riders nothing.
 *
 * <p>When a new notice fails here, change what its words are taken to mean in {@link RegionalRailImpact},
 * not the category, phrase or reading that happened to be wrong this time.
 */
class RegionalEffectAuthorityTest {
    private static final ObjectMapper MAPPER = JsonMapper.builder().findAndAddModules().build();
    private static final OffsetDateTime NOW = NoticeReadingCases.NOW;

    /** What riders would be told: an effect on trains, only that one is possible, or nothing. */
    private enum Claim { CLOSURE, DELAY, POSSIBLE, NOTHING }

    @Test
    void noCategoryOrReadingGivesANoticeAnEffectItsWordsDoNotState() {
        Map<String, TreeSet<String>> wrong = new TreeMap<>();
        for (NoticeReadingCases.Case notice : NoticeReadingCases.load()) {
            Set<Claim> accepted = accepted(notice);
            for (NoticeReadingCases.Filing filing : NoticeReadingCases.FILINGS) {
                RegionalAlertClassification classified = NoticeReadingCases.classify(notice, filing);
                for (RegionalAlertExtraction reading : readings(notice)) {
                    Claim claim = claim(RegionalAlertExtractionPolicy.refine(classified, reading, "m"));
                    if (claim == Claim.POSSIBLE || accepted.contains(claim)) continue;
                    wrong.computeIfAbsent(notice.id() + " is graded " + accepted + " but shows " + claim, key -> new TreeSet<>())
                        .add(filing.subcategory() + " read as " + (reading == null ? "nothing"
                            : reading.effect() + " (" + reading.confidence() + ")"));
                }
            }
        }
        assertThat(wrong).isEmpty();
    }

    /** A reading may settle only what the words leave open; it never changes an effect they state. */
    @Test
    void onePlainlyStatedWordingHasOneEffectWhoeverReadsIt() {
        for (NoticeReadingCases.Case notice : NoticeReadingCases.load()) {
            RegionalRailImpact.Stated stated = RegionalRailImpact.stated(notice.title(), notice.description());
            if (stated == RegionalRailImpact.Stated.POSSIBLE || stated == RegionalRailImpact.Stated.UNSTATED) continue;
            // Late trains on a line whose words also hint at a closure: a reading may find the closure.
            if (stated == RegionalRailImpact.Stated.LATE
                && RegionalRailImpact.statesClosure(notice.title(), notice.description())) continue;
            Set<Claim> claims = new TreeSet<>();
            for (NoticeReadingCases.Filing filing : NoticeReadingCases.FILINGS) {
                RegionalAlertClassification classified = NoticeReadingCases.classify(notice, filing);
                for (RegionalAlertExtraction reading : readings(notice)) {
                    claims.add(claim(RegionalAlertExtractionPolicy.refine(classified, reading, "m")));
                }
            }
            assertThat(claims).as("%s (%s)", notice.id(), stated).hasSize(1);
        }
    }

    /**
     * The place is the words' too. Where the classifier draws a place the graders accept, no reading may draw one they
     * do not: a reading that shrinks the place without words that bound it (Dec. 15, "not running to or from Union
     * Station" read as Union only) leaves every rider outside the smaller place unwarned. A reading that finds a
     * closure where the classifier saw a delay places it itself: the delay's place may be where trains still run.
     */
    @Test
    void noReadingMovesAnAcceptedPlaceToOneTheWordsDoNotState() {
        Map<String, TreeSet<String>> wrong = new TreeMap<>();
        for (NoticeReadingCases.Case notice : NoticeReadingCases.load()) {
            for (NoticeReadingCases.Filing filing : NoticeReadingCases.FILINGS) {
                RegionalAlertClassification classified = NoticeReadingCases.classify(notice, filing);
                if (!placeAccepted(notice, classified)) continue;
                for (RegionalAlertExtraction reading : readings(notice)) {
                    RegionalAlertClassification shown = RegionalAlertExtractionPolicy.refine(classified, reading, "m");
                    if (!shown.serviceEffect().equals(classified.serviceEffect()) || placeAccepted(notice, shown)
                        || !RegionalAlertExtractionPolicy.narrower(classified, shown)) continue;
                    wrong.computeIfAbsent(notice.id() + " drawn at " + place(shown) + " instead of " + place(classified),
                        key -> new TreeSet<>()).add(filing.subcategory() + " read as " + NoticeReadingCases.place(reading));
                }
            }
        }
        assertThat(wrong).isEmpty();
    }

    /** Dec. 15: buses only between Malton and Pearson and riders sent to Kitchener trains, read by Gemini as Union only. */
    @Test
    void theDecemberFifteenthUpOutageClosesTheWholeLineWhateverTheReading() {
        NoticeReadingCases.Case notice = NoticeReadingCases.load().stream()
            .filter(value -> value.id().startsWith("up-536659-")).findFirst().orElseThrow();
        List<String> wholeLine = RegionalNetworkCatalog.segmentIds("regional-up", List.of());
        MetrolinxAlertNormalizer normalizer = new MetrolinxAlertNormalizer(MAPPER, Clock.fixed(Instant.from(NOW), ZoneOffset.UTC));
        RegionalAlertExtraction gemini = new RegionalAlertExtraction("no-service", "listed-stations", List.of(),
            List.of("union"), "go-bus", List.of(), null, "high");
        for (NoticeReadingCases.Filing filing : NoticeReadingCases.FILINGS) {
            RegionalAlertClassification classified = NoticeReadingCases.classify(notice, filing);
            for (RegionalAlertExtraction reading : java.util.stream.Stream.concat(java.util.stream.Stream.of(gemini),
                readings(notice).stream()).toList()) {
                RegionalAlertClassification shown = RegionalAlertExtractionPolicy.refine(classified, reading, "m");
                assertThat(normalizer.normalize(new MetrolinxFeed(NOW, List.of(), Map.of()), List.of(shown)))
                    .as("%s read as %s", filing.subcategory(), reading == null ? "nothing" : NoticeReadingCases.place(reading))
                    .singleElement().satisfies(alert -> {
                        assertThat(alert.impactKind()).isEqualTo("suspension");
                        assertThat(alert.affectedSegmentIds()).containsExactlyInAnyOrderElementsOf(wholeLine);
                    });
            }
        }
    }

    /** Whether the graders accept the classification's place for its effect. */
    private static boolean placeAccepted(NoticeReadingCases.Case notice, RegionalAlertClassification classification) {
        return RegionalRailImpact.severity(classification.serviceEffect()) > 0
            && NoticeReadingCases.grade(notice, drawn(classification)).correct();
    }

    private static String place(RegionalAlertClassification classification) {
        return NoticeReadingCases.place(drawn(classification));
    }

    /** The classification's effect and place, as a reading, to grade. */
    private static RegionalAlertExtraction drawn(RegionalAlertClassification classification) {
        List<String> listed = !"listed-stations".equals(classification.scope()) ? List.of()
            : classification.impacts().stream().filter(impact -> "listed-stations".equals(impact.scope()))
                .map(RegionalAlertClassification.Impact::stationIds).findFirst().orElse(classification.stationIds());
        return new RegionalAlertExtraction(classification.serviceEffect(), classification.scope(),
            "segment-span".equals(classification.scope()) ? classification.spanStationIds() : List.of(), listed,
            "unknown", List.of(), null, "high");
    }

    /** Caution is for words that leave the effect open, so it must stay rare among notices that plainly mean nothing. */
    @Test
    void fewNoticesWithNoImpactShowAPossibleOne() {
        List<String> possible = new ArrayList<>();
        int harmless = 0;
        for (NoticeReadingCases.Case notice : NoticeReadingCases.load()) {
            if (!accepted(notice).equals(Set.of(Claim.NOTHING))) continue;
            harmless++;
            if (claim(NoticeReadingCases.classify(notice, NoticeReadingCases.INFORMATION)) == Claim.POSSIBLE) possible.add(notice.id());
        }
        assertThat(harmless).isGreaterThan(50);
        assertThat(possible).as("of %d", harmless).hasSizeLessThanOrEqualTo(3);
    }

    /** The category alone claims nothing riders are shown as an alert, and the notice is listed for review and Service Notices. */
    @Test
    void aCategoryTheWordsDoNotBackProducesNoAlertAndIsListedForReview() {
        NoticeReadingCases.Case notice = NoticeReadingCases.load().stream()
            .filter(value -> value.id().startsWith("go-530035-")).findFirst().orElseThrow();
        MetrolinxAlertNormalizer normalizer = new MetrolinxAlertNormalizer(MAPPER, Clock.fixed(Instant.from(NOW), ZoneOffset.UTC));
        RegionalAlertClassification classified = NoticeReadingCases.classify(notice, NoticeReadingCases.FILINGS.getFirst());

        assertThat(RegionalAlertExtractionPolicy.unconfirmed(classified)).isTrue();
        assertThat(normalizer.normalize(new MetrolinxFeed(NOW, List.of(), Map.of()), List.of(classified))).isEmpty();
        assertThat(normalizer.unconfirmedEffects()).containsExactly(new MetrolinxAlertNormalizer.UnconfirmedEffect(
            classified.canonicalEventId(), notice.title(), "delay", "source category"));
    }

    /** "GO trains are unable to service Langstaff GO", with shuttle buses from Richmond Hill, closes Langstaff only. */
    @Test
    void trainsPassingAStationCloseThatStationWhateverAReadingPlaces() {
        NoticeReadingCases.Case notice = NoticeReadingCases.load().stream()
            .filter(value -> value.id().startsWith("go-528328-")).findFirst().orElseThrow();
        RegionalAlertClassification classified = NoticeReadingCases.classify(notice, NoticeReadingCases.FILINGS.getFirst());
        for (RegionalAlertExtraction reading : readings(notice)) {
            RegionalAlertClassification shown = RegionalAlertExtractionPolicy.refine(classified, reading, "m");
            assertThat(shown.scope()).isEqualTo("listed-stations");
            assertThat(shown.impacts()).allSatisfy(impact -> assertThat(impact.stationIds()).containsExactly("langstaff"));
        }
    }

    private static Set<Claim> accepted(NoticeReadingCases.Case notice) {
        Set<Claim> accepted = new TreeSet<>();
        for (NoticeReadingCases.Accept accept : notice.accept()) {
            for (String effect : accept.effects()) {
                accepted.add("service-recovering".equals(effect) ? Claim.POSSIBLE : claim(effect));
            }
        }
        return accepted;
    }

    private static Claim claim(String effect) {
        return "no-service".equals(effect) ? Claim.CLOSURE : "delay".equals(effect) ? Claim.DELAY : Claim.NOTHING;
    }

    private static Claim claim(RegionalAlertClassification classification) {
        Claim claim = claim(classification.serviceEffect());
        if (claim != Claim.NOTHING) return claim;
        return "service-recovering".equals(classification.serviceEffect())
            || classification.impacts().stream().anyMatch(impact -> impact.uncertainty() != null) ? Claim.POSSIBLE : Claim.NOTHING;
    }

    /** No reading, then every effect at every place and confidence a validated reading can have. */
    private static List<RegionalAlertExtraction> readings(NoticeReadingCases.Case notice) {
        List<String> line = RegionalNetworkCatalog.route(notice.lines().getFirst()).orElseThrow().stationIds();
        List<RegionalAlertExtraction> readings = new ArrayList<>();
        readings.add(null);
        for (String effect : RegionalAlertExtraction.EFFECTS) {
            for (String scope : RegionalAlertExtraction.SCOPES) {
                for (String confidence : RegionalAlertExtraction.CONFIDENCES) {
                    readings.add(new RegionalAlertExtraction(effect, scope,
                        "segment-span".equals(scope) ? List.of(line.get(1), line.get(2)) : List.of(),
                        "listed-stations".equals(scope) ? List.of(line.get(1)) : List.of(),
                        "unknown", List.of(), null, confidence));
                }
            }
        }
        return readings;
    }
}
