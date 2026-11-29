package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/**
 * Keeps the graded notice set ({@link NoticeReadingCases}) well formed and checks the deterministic
 * running-section parser against it: a clean parse wins any disagreement with a model reading, so it
 * must never close what the graded answer leaves open.
 */
class NoticeReadingCasesTest {
    private static final List<NoticeReadingCases.Case> CASES = NoticeReadingCases.load();
    private static final Set<String> PLACE_KINDS = Set.of("sections", "listed", "corridor", "none", "not-corridor", "any");

    @Test
    void everyCaseIsAGradedNoticeOnCatalogStations() {
        assertThat(CASES).hasSizeGreaterThanOrEqualTo(150);
        Set<String> ids = new HashSet<>();
        Set<String> texts = new HashSet<>();
        for (NoticeReadingCases.Case notice : CASES) {
            assertThat(ids.add(notice.id())).as("unique id %s", notice.id()).isTrue();
            assertThat(texts.add(String.join("|", notice.lines()) + notice.title() + notice.description()))
                .as("distinct text %s", notice.id()).isTrue();
            assertThat(notice.description()).as(notice.id()).isNotBlank();
            assertThat(notice.lines()).as(notice.id()).isNotEmpty()
                .allSatisfy(lineId -> assertThat(RegionalNetworkCatalog.route(lineId)).as(lineId).isPresent());
            List<String> stations = notice.input().candidateStationIds();
            assertThat(notice.tagged()).as(notice.id()).allSatisfy(station -> assertThat(stations).contains(station));
            if (notice.skipped() != null) {
                assertThat(notice.skipped()).as(notice.id()).isNotEmpty().allSatisfy(station -> assertThat(stations).contains(station));
            }
            assertThat(notice.accept()).as(notice.id()).isNotEmpty();
            for (NoticeReadingCases.Accept accept : notice.accept()) {
                assertThat(accept.effects()).as(notice.id()).isNotEmpty()
                    .allSatisfy(effect -> assertThat(RegionalAlertExtraction.EFFECTS).contains(effect));
                if (accept.replacements() != null) {
                    assertThat(accept.replacements()).as(notice.id()).isNotEmpty()
                        .allSatisfy(value -> assertThat(RegionalAlertExtraction.REPLACEMENTS).contains(value));
                }
                assertThat(accept.places()).as(notice.id()).isNotEmpty();
                for (NoticeReadingCases.Place place : accept.places()) {
                    assertThat(PLACE_KINDS).as(notice.id()).contains(place.kind());
                    for (List<String> section : place.sections()) {
                        assertThat(section).as(notice.id()).hasSize(2).doesNotHaveDuplicates();
                        assertThat(RegionalSpans.route(notice.lines(), section)).as("%s %s", notice.id(), section).isPresent();
                    }
                    assertThat(place.stations()).as(notice.id()).allSatisfy(station -> assertThat(stations).contains(station));
                }
            }
        }
    }

    @Test
    void gradesSectionsInAnyOrderAndAWholeLineSectionAsTheCorridor() {
        NoticeReadingCases.Case kitchener = byId("go-524165-");
        assertThat(grade(kitchener, reading("no-service", "segment-span", List.of("stratford", "mount-pleasant", "mount-dennis", "union"), "go-bus")).correct()).isTrue();
        assertThat(grade(kitchener, reading("no-service", "segment-span", List.of("union", "mount-dennis"), "go-bus")).reason())
            .startsWith("place sections [[union, mount-dennis]]");
        // An unknown replacement leaves the classifier's value, so it is never wrong; a stated wrong one is.
        assertThat(grade(kitchener, reading("no-service", "segment-span", List.of("union", "mount-dennis", "mount-pleasant", "stratford"), "unknown")).correct()).isTrue();
        assertThat(grade(kitchener, reading("no-service", "segment-span", List.of("union", "mount-dennis", "mount-pleasant", "stratford"), "none")).correct()).isFalse();

        NoticeReadingCases.Case stouffvilleBuses = byId("go-530059-");
        assertThat(grade(stouffvilleBuses, reading("no-service", "segment-span", List.of("old-elm", "union"), "go-bus")).correct()).isTrue();
        assertThat(grade(stouffvilleBuses, reading("delay", "corridor", List.of(), "go-bus")).reason()).startsWith("effect delay");
    }

    @Test
    void everyCleanRunningSectionParseClosesWhatTheGradedReadingCloses() {
        List<String> checked = new ArrayList<>();
        for (NoticeReadingCases.Case notice : CASES) {
            RegionalRunningSections.Reading parse = RegionalRunningSections.read(notice.description(), notice.lines());
            if (!parse.clean() || parse.closed().isEmpty()) continue;
            NoticeReadingCases.Grade grade = grade(notice, reading("no-service", "segment-span", parse.closed(), "unknown"));
            assertThat(grade.correct()).as("%s: %s", notice.id(), grade.reason()).isTrue();
            checked.add(notice.id());
        }
        // Kitchener and Barrie weekends, Lakeshore West person-struck and weekends, Lakeshore East,
        // Stouffville to Unionville and to Scarborough.
        assertThat(checked).hasSizeGreaterThanOrEqualTo(15);
    }

    @Test
    void closureSelectionKeepsOnlyClosureCasesAndComposesWithRegex() {
        Pattern all = Pattern.compile("", Pattern.CASE_INSENSITIVE);
        List<NoticeReadingCases.Case> closures = NoticeReadingEvalTest.select(CASES, all, true);
        assertThat(closures).hasSizeGreaterThanOrEqualTo(50).hasSizeLessThan(CASES.size());
        assertThat(closures).allSatisfy(notice ->
            assertThat(notice.accept().stream().anyMatch(accept -> accept.effects().contains("no-service"))).isTrue());
        Set<String> closureIds = closures.stream().map(NoticeReadingCases.Case::id).collect(java.util.stream.Collectors.toSet());
        assertThat(CASES.stream().filter(notice -> !closureIds.contains(notice.id())).toList()).allSatisfy(notice ->
            assertThat(notice.accept().stream().anyMatch(accept -> accept.effects().contains("no-service"))).isFalse());

        List<NoticeReadingCases.Case> stouffvilleClosures = NoticeReadingEvalTest.select(
            CASES, Pattern.compile("Stouffville", Pattern.CASE_INSENSITIVE), true);
        assertThat(stouffvilleClosures).isNotEmpty().allSatisfy(notice -> {
            assertThat(closureIds).contains(notice.id());
            assertThat((notice.id() + "\n" + notice.title() + "\n" + notice.description()).toLowerCase())
                .contains("stouffville");
        });
    }

    @Test
    void twoReadAgreementCountsPreventedErrorsAndLostCorrectReadings() {
        NoticeReadingCases.Case notice = byId("go-524165-");
        RegionalAlertExtraction right = reading("no-service", "segment-span",
            List.of("union", "mount-dennis", "mount-pleasant", "stratford"), "go-bus");
        RegionalAlertExtraction wrong = reading("no-service", "segment-span", List.of("union", "mount-dennis"), "go-bus");
        RegionalAlertExtraction otherWrong = reading("service-adjustment", "corridor", List.of(), "go-bus");

        Map<String, List<NoticeReadingEvalTest.Run>> byCase = new LinkedHashMap<>();
        // Both reads agree on the right answer (supplied out of attempt order to verify attempt sorting).
        byCase.put("agree-right", List.of(
            new NoticeReadingEvalTest.Run(notice, 2, "correct", right, null, null, null, true),
            new NoticeReadingEvalTest.Run(notice, 1, "correct", right, null, null, null, true)));
        // First read wrong, second read differs -> prevented by two-read agreement.
        byCase.put("disagree-wrong", List.of(
            new NoticeReadingEvalTest.Run(notice, 1, "wrong", wrong, "bad", null, null, false),
            new NoticeReadingEvalTest.Run(notice, 2, "wrong", otherWrong, "bad", null, null, false)));
        // First read right, second read differs -> correct reading lost.
        byCase.put("disagree-right", List.of(
            new NoticeReadingEvalTest.Run(notice, 1, "correct", right, null, null, null, true),
            new NoticeReadingEvalTest.Run(notice, 2, "wrong", wrong, "bad", null, null, false)));
        // Both reads agree on the same wrong answer -> still shown wrong.
        byCase.put("agree-wrong", List.of(
            new NoticeReadingEvalTest.Run(notice, 1, "wrong", wrong, "bad", null, null, false),
            new NoticeReadingEvalTest.Run(notice, 2, "wrong", wrong, "bad", null, null, false)));

        assertThat(NoticeReadingEvalTest.twoReadAgreement(byCase))
            .isEqualTo(new NoticeReadingEvalTest.PairAgreement(4, 2, 2, 1, 1));
    }

    private static NoticeReadingCases.Grade grade(NoticeReadingCases.Case notice, RegionalAlertExtraction reading) {
        return NoticeReadingCases.grade(notice, reading);
    }

    private static RegionalAlertExtraction reading(String effect, String scope, List<String> spans, String replacement) {
        return new RegionalAlertExtraction(effect, scope, spans, List.of(), replacement, List.of(), null, "high");
    }

    private static NoticeReadingCases.Case byId(String prefix) {
        return CASES.stream().filter(notice -> notice.id().startsWith(prefix)).findFirst().orElseThrow();
    }
}
