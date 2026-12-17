package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Whether a GO/UP closure is planned work or an incident is decided once, when it is normalized, and
 * stored as its kind: {@code planned-closure} or {@code suspension} (plan 20, G1). Alert History,
 * reliability, notice links, commutes and push read the kind; none asks {@link RegionalPlannedWork} again.
 */
class RegionalStoredKindTest {
    private static final ObjectMapper MAPPER = JsonMapper.builder().findAndAddModules().build();
    private static final Set<String> CLOSURES = Set.of("suspension", "planned-closure");

    /**
     * Every graded notice that may close service is graded planned work or an incident, and is stored so
     * whichever way Metrolinx files it. The Dec. 15 UP Express outages, the Dec. 1 Lakeshore East track
     * repairs and the Nov. 20 West Harbour fire investigation were once stored as planned closures.
     */
    @Test
    void everyGradedClosureIsStoredAsTheWorkItsWordsDescribe() {
        Map<String, Set<String>> wrong = new TreeMap<>();
        Set<String> checked = new TreeSet<>();
        for (NoticeReadingCases.Case notice : NoticeReadingCases.load()) {
            boolean closes = notice.accept().stream().anyMatch(accept -> accept.effects().contains("no-service"));
            if (!closes) {
                assertThat(notice.work()).as("%s may not close service, so it is graded no work", notice.id()).isNull();
                continue;
            }
            assertThat(notice.work()).as("%s may close service: grade it planned or incident", notice.id())
                .isIn("planned", "incident");
            String expected = "planned".equals(notice.work()) ? "planned-closure" : "suspension";
            for (NoticeReadingCases.Filing filing : NoticeReadingCases.FILINGS) {
                for (String kind : storedClosureKinds(notice, filing)) {
                    checked.add(notice.id());
                    if (!expected.equals(kind)) {
                        wrong.computeIfAbsent(notice.id() + " (" + notice.work() + ") stored as " + kind,
                            key -> new TreeSet<>()).add(filing.subcategory());
                    }
                }
            }
        }
        assertThat(wrong).isEmpty();
        assertThat(checked).contains("up-536651-19e06b13", "up-536659-9f6494c0", "go-535177-9e73c1ff",
            "go-533936-89817bd8", "go-524711-e6219b8f", "up-530170-6624fffe");
    }

    /** The other features read the stored kind; only normalization asks whether work is planned. */
    @Test
    void onlyNormalizationDecidesWhetherWorkIsPlanned() throws IOException {
        Pattern call = Pattern.compile("RegionalPlannedWork\\s*\\.\\s*planned\\s*\\(");
        Path root = Files.exists(Path.of("src/main/java")) ? Path.of("src/main/java") : Path.of("backend/src/main/java");
        try (Stream<Path> files = Files.walk(root)) {
            List<String> callers = files.filter(path -> path.toString().endsWith(".java"))
                .filter(path -> call.matcher(read(path)).find())
                .map(path -> path.getFileName().toString())
                .toList();
            assertThat(callers).containsExactly("MetrolinxAlertNormalizer.java");
        }
    }

    /** Normalized while the notice's first closure is in effect, so none of its windows has ended. */
    private static Set<String> storedClosureKinds(NoticeReadingCases.Case notice, NoticeReadingCases.Filing filing) {
        MetrolinxFeed feed = NoticeReadingCases.feed(notice, filing);
        RegionalAlertClassification event = NoticeReadingCases.classify(notice, filing);
        OffsetDateTime at = event.impacts().stream()
            .filter(impact -> "no-service".equals(impact.serviceEffect()) && impact.start() != null)
            .map(RegionalAlertClassification.Impact::start)
            .min(OffsetDateTime::compareTo).orElse(NoticeReadingCases.NOW).plusMinutes(1);
        Set<String> kinds = new TreeSet<>();
        new MetrolinxAlertNormalizer(MAPPER, Clock.fixed(at.toInstant(), ZoneOffset.UTC))
            .normalize(feed, List.of(event)).stream()
            .map(RegionalNormalizedAlert::impactKind).filter(CLOSURES::contains).forEach(kinds::add);
        return kinds;
    }

    private static String read(Path path) {
        try {
            return Files.readString(path);
        } catch (IOException exception) {
            throw new IllegalStateException(exception);
        }
    }
}
