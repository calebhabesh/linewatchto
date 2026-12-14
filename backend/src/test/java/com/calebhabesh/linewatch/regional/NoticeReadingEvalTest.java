package com.calebhabesh.linewatch.regional;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Opt-in accuracy run of the live model reader over the graded notice set ({@link NoticeReadingCases}).
 * It needs a Gemini key, so it never runs in CI; run it before any {@code PROMPT_VERSION} bump and to
 * compare models or thinking levels (see docs/testing.md, "Model reading eval").
 *
 * <p>{@code LINEWATCH_NOTICE_EVAL_KEY} holds the key (never printed). System properties:
 * {@code notice.eval.model} (default: the configured model), {@code notice.eval.thinking} (default:
 * the model's own), {@code notice.eval.repeats} (1), {@code notice.eval.pause} (ms between requests,
 * 4000), {@code notice.eval.only} (regex over id, title and text), {@code notice.eval.closures} (only
 * cases where a closure is a correct reading), {@code notice.eval.out} (report directory,
 * target/notice-eval). The report counts correct readings, wrong readings the policy would apply, and
 * what riders would be shown after the policy rules the notice text decides; with {@code repeats >= 2}
 * it also reports case-level consistency and a two-agreeing-reads simulation.
 */
@EnabledIfEnvironmentVariable(named = "LINEWATCH_NOTICE_EVAL_KEY", matches = ".+")
class NoticeReadingEvalTest {
    private static final Set<String> APPLIED_EFFECTS = Set.of("no-service", "delay", "service-adjustment");

    /**
     * {@code shown} is what the policy would show riders from this reading, as far as the notice text
     * tells (see {@link #shown}): null when the reading would not be applied, else whether that is correct.
     */
    record Run(NoticeReadingCases.Case notice, int attempt, String outcome, RegionalAlertExtraction reading,
        String detail, Boolean skippedAgrees, JsonNode reply, Boolean shown) {
        Run(NoticeReadingCases.Case notice, int attempt, String outcome, RegionalAlertExtraction reading,
            String detail, Boolean skippedAgrees, JsonNode reply) {
            this(notice, attempt, outcome, reading, detail, skippedAgrees, reply, null);
        }

        boolean wouldApply() {
            return reading != null && !outcome.startsWith("unsupported") && reading.highConfidence()
                && APPLIED_EFFECTS.contains(reading.effect());
        }

        String signature() {
            if (reading == null) return outcome + " " + detail;
            return reading.effect() + " " + NoticeReadingCases.place(reading) + " " + reading.replacement() + " "
                + reading.confidence();
        }
    }

    @Test
    void readsEveryGradedNotice() throws Exception {
        ObjectMapper json = JsonMapper.builder().findAndAddModules().build();
        RegionalAlertExtractionProperties properties = new RegionalAlertExtractionProperties();
        properties.setEnabled(true);
        properties.setApiKey(System.getenv("LINEWATCH_NOTICE_EVAL_KEY"));
        properties.setModel(System.getProperty("notice.eval.model", properties.getModel()));
        properties.setThinkingLevel(System.getProperty("notice.eval.thinking", ""));
        int repeats = Math.max(1, Integer.getInteger("notice.eval.repeats", 1));
        long pause = Long.getLong("notice.eval.pause", 4000L);
        Pattern only = Pattern.compile(System.getProperty("notice.eval.only", ""), Pattern.CASE_INSENSITIVE);
        boolean closuresOnly = Boolean.getBoolean("notice.eval.closures");
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(10));
        factory.setReadTimeout(Duration.ofSeconds(120));
        GeminiAlertExtractionClient client = new GeminiAlertExtractionClient(
            RestClient.builder().requestFactory(factory).build(), json, properties);

        List<NoticeReadingCases.Case> cases = select(NoticeReadingCases.load(), only, closuresOnly);
        List<Run> runs = new ArrayList<>();
        // Each reading is appended as it arrives, so a run stopped by quota keeps what it read.
        Path partial = Path.of(System.getProperty("notice.eval.out", "target/notice-eval")).resolve("partial.jsonl");
        Files.createDirectories(partial.getParent());
        Files.deleteIfExists(partial);
        for (NoticeReadingCases.Case notice : cases) {
            for (int attempt = 1; attempt <= repeats; attempt++) {
                Run run = read(client, notice, attempt);
                runs.add(run);
                Files.writeString(partial, row(json, run) + "\n", java.nio.file.StandardOpenOption.CREATE,
                    java.nio.file.StandardOpenOption.APPEND);
                System.out.printf("EVAL %-26s #%d %-8s %s%n", notice.id(), attempt, run.outcome(),
                    run.reading() == null ? run.detail() : run.signature() + (run.detail() == null ? "" : " | " + run.detail()));
                Thread.sleep(pause);
            }
        }
        String thinking = properties.getThinkingLevel().isEmpty() ? "default" : properties.getThinkingLevel();
        report(json, properties.getModel() + "-" + thinking, repeats, cases, runs);
    }

    private Run read(GeminiAlertExtractionClient client, NoticeReadingCases.Case notice, int attempt) throws InterruptedException {
        RegionalAlertExtractionInput input = notice.input();
        for (int tries = 1; ; tries++) {
            try {
                return judge(notice, attempt, client.extract(input));
            } catch (RegionalAlertExtractionClient.ExtractionException failure) {
                if (!failure.retryable() || tries >= 6) return new Run(notice, attempt, "failed", null, failure.code(), null, null);
                // A daily quota asks to wait until midnight Pacific; stop rather than hang.
                if (failure.retryAfter() != null && failure.retryAfter().toMinutes() > 2) {
                    throw new IllegalStateException("Gemini quota exhausted for " + failure.retryAfter().toHours()
                        + " h; partial results are in partial.jsonl");
                }
                Duration wait = failure.retryAfter() != null ? failure.retryAfter().plusSeconds(1) : Duration.ofSeconds(20L * tries);
                Thread.sleep(wait.toMillis());
            }
        }
    }

    /** Validates, checks the evidence of, and grades one model reply as production would use it. */
    static Run judge(NoticeReadingCases.Case notice, int attempt, JsonNode reply) {
        RegionalAlertExtractionInput input = notice.input();
        RegionalAlertExtraction.Validation validation = RegionalAlertExtraction.validate(reply, input);
        if (!validation.valid()) return new Run(notice, attempt, "rejected", null, validation.rejection(), null, reply);
        NoticeReadingCases.Grade grade = NoticeReadingCases.grade(notice, validation.extraction());
        // A reading whose quotes do not back its places is rejected in production; record whether it was right.
        String unsupported = RegionalReadingEvidence.check(reply, validation.extraction(), input);
        if (unsupported != null) {
            return new Run(notice, attempt, grade.correct() ? "unsupported-correct" : "unsupported-wrong",
                validation.extraction(), "evidence:" + unsupported + (grade.correct() ? "" : "; " + grade.reason()),
                grade.skippedAgrees(), reply);
        }
        return new Run(notice, attempt, grade.correct() ? "correct" : "wrong", validation.extraction(),
            grade.reason(), grade.skippedAgrees(), reply, shown(notice, validation.extraction()));
    }

    /**
     * Whether what riders would see from an applied reading is correct, or null when the policy would
     * not apply it. Replays the rules the notice text decides: high confidence and a decidable effect,
     * a closure or delay the words state and a whole-line closure only where they state one, one-train
     * notices never becoming whole-line or closures, and a clean running section keeping its sections
     * and its closure. Rules that need the classification's structure (resolution notices,
     * structured trip cancellations, timetable announcements, the station facility category) are not.
     */
    static Boolean shown(NoticeReadingCases.Case notice, RegionalAlertExtraction reading) {
        if (!reading.highConfidence() || !APPLIED_EFFECTS.contains(reading.effect())) return null;
        boolean corridor = "corridor".equals(reading.scope())
            || "segment-span".equals(reading.scope()) && NoticeReadingCases.coversLine(notice.lines(), reading.spans());
        if (MetrolinxAlertNormalizer.namesOneTrip(notice.title(), List.of(), notice.lines())
            && (corridor || "no-service".equals(reading.effect()))) return null;
        RegionalRunningSections.Reading parse = RegionalRunningSections.read(notice.description(), notice.lines());
        boolean locked = parse.clean() && !parse.closed().isEmpty();
        if (locked && "service-adjustment".equals(reading.effect())) return null;
        if (!locked && !RegionalRailImpact.states(reading.effect(), notice.title(), notice.description())) return null;
        if (!locked && "no-service".equals(reading.effect()) && "corridor".equals(reading.scope())
            && !RegionalReadingEvidence.closesWholeLine(notice.title(), notice.description(), notice.lines())) return null;
        RegionalAlertExtraction used = locked && "no-service".equals(reading.effect())
            ? new RegionalAlertExtraction("no-service", "segment-span", parse.closed(), List.of(), reading.replacement(),
                reading.skippedStations(), reading.statedWindow(), reading.confidence())
            : reading;
        return NoticeReadingCases.grade(notice, used).correct();
    }

    /** Writes the summary and per-run JSONL; {@code label} names the model and thinking level. */
    static void report(ObjectMapper json, String label, int repeats,
        List<NoticeReadingCases.Case> cases, List<Run> runs) throws IOException {
        String stamp = DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'").format(Instant.now().atOffset(ZoneOffset.UTC));
        Path directory = Path.of(System.getProperty("notice.eval.out", "target/notice-eval"));
        Files.createDirectories(directory);
        String name = label + "-" + RegionalAlertExtractionClient.PROMPT_VERSION + "-" + stamp;

        StringBuilder lines = new StringBuilder();
        for (Run run : runs) lines.append(row(json, run)).append('\n');
        Files.writeString(directory.resolve(name + ".jsonl"), lines);

        long correct = runs.stream().filter(run -> "correct".equals(run.outcome())).count();
        long wrong = runs.stream().filter(run -> "wrong".equals(run.outcome())).count();
        long rejected = runs.stream().filter(run -> "rejected".equals(run.outcome())).count();
        long unsupportedWrong = runs.stream().filter(run -> "unsupported-wrong".equals(run.outcome())).count();
        long unsupportedCorrect = runs.stream().filter(run -> "unsupported-correct".equals(run.outcome())).count();
        long failed = runs.stream().filter(run -> "failed".equals(run.outcome())).count();
        long applied = runs.stream().filter(Run::wouldApply).count();
        long appliedWrong = runs.stream().filter(run -> run.wouldApply() && "wrong".equals(run.outcome())).count();
        long shown = runs.stream().filter(run -> run.shown() != null).count();
        long shownWrong = runs.stream().filter(run -> Boolean.FALSE.equals(run.shown())).count();
        long skippedCases = runs.stream().filter(run -> run.skippedAgrees() != null).count();
        long skippedAgree = runs.stream().filter(run -> Boolean.TRUE.equals(run.skippedAgrees())).count();
        Map<String, List<Run>> byCase = new LinkedHashMap<>();
        runs.forEach(run -> byCase.computeIfAbsent(run.notice().id(), id -> new ArrayList<>()).add(run));
        long inconsistent = byCase.values().stream()
            .filter(list -> list.stream().map(Run::signature).distinct().count() > 1).count();
        long read = correct + wrong + unsupportedWrong + unsupportedCorrect;

        StringBuilder md = new StringBuilder();
        md.append("# Notice reading eval\n\n");
        md.append("- Reader: `").append(label).append("`, prompt `").append(RegionalAlertExtractionClient.PROMPT_VERSION)
            .append("`\n");
        md.append("- Cases: ").append(cases.size()).append(", repeats: ").append(repeats).append(", runs: ").append(runs.size()).append('\n');
        md.append("- Correct: ").append(correct).append(" (").append(percent(correct, read)).append(" of valid readings)")
            .append(", wrong: ").append(wrong).append(", rejected: ").append(rejected).append(", failed: ").append(failed).append('\n');
        md.append("- Rejected for evidence (quotes do not back the places): ").append(unsupportedWrong + unsupportedCorrect)
            .append(", of which wrong readings caught: ").append(unsupportedWrong).append(", correct readings lost: ")
            .append(unsupportedCorrect).append('\n');
        md.append("- Would apply (high confidence, decidable effect): ").append(applied)
            .append("; of those wrong: ").append(appliedWrong).append(" (").append(percent(appliedWrong, applied)).append(")\n");
        md.append("- Shown to riders after the policy rules the text decides: ").append(shown)
            .append("; of those wrong: ").append(shownWrong).append(" (").append(percent(shownWrong, shown)).append(")\n");
        md.append("- Skipped stops agree: ").append(skippedAgree).append(" of ").append(skippedCases).append('\n');
        if (repeats > 1) {
            md.append("- Cases whose repeats differ: ").append(inconsistent).append(" of ").append(byCase.size()).append('\n');
            PairAgreement agreement = twoReadAgreement(byCase);
            md.append("- Two agreeing reads shown: ").append(agreement.pairShown())
                .append("; of those wrong: ").append(agreement.pairWrong())
                .append(" (").append(percent(agreement.pairWrong(), agreement.pairShown())).append(")")
                .append("; single-read shown: ").append(agreement.singleShown())
                .append(" (wrong: ").append(agreement.singleWrong()).append(")")
                .append("; correct readings lost: ").append(agreement.correctLost()).append('\n');
        }
        md.append("\n## Not correct\n\n| Case | Run | Outcome | Applies | Shown wrong | Reading | Why |\n|---|---|---|---|---|---|---|\n");
        for (Run run : runs) {
            if ("correct".equals(run.outcome())) continue;
            md.append("| ").append(run.notice().id()).append(" | ").append(run.attempt()).append(" | ").append(run.outcome())
                .append(" | ").append(run.wouldApply() ? "yes" : "no").append(" | ")
                .append(Boolean.FALSE.equals(run.shown()) ? "**yes**" : "").append(" | ")
                .append(run.reading() == null ? "" : run.signature()).append(" | ")
                .append(run.detail() == null ? "" : run.detail().replace("|", "/")).append(" |\n");
        }
        if (repeats > 1) {
            md.append("\n## Inconsistent across repeats\n\n");
            byCase.forEach((id, list) -> {
                if (list.stream().map(Run::signature).distinct().count() > 1) {
                    md.append("- ").append(id).append(": ").append(String.join(" / ", list.stream().map(Run::signature).toList())).append('\n');
                }
            });
        }
        Path summary = directory.resolve(name + ".md");
        Files.writeString(summary, md);
        System.out.println(md);
        System.out.println("EVAL report " + summary.toAbsolutePath());
    }

    private static String row(ObjectMapper json, Run run) {
        ObjectNode row = json.createObjectNode();
        row.put("id", run.notice().id());
        row.put("attempt", run.attempt());
        row.put("outcome", run.outcome());
        row.put("wouldApply", run.wouldApply());
        if (run.shown() != null) row.put("shownCorrect", run.shown());
        row.put("reading", run.reading() == null ? null : run.signature());
        row.put("detail", run.detail());
        if (run.skippedAgrees() != null) row.put("skippedAgrees", run.skippedAgrees());
        // The model's own reply, before validation, to see how a wrong reading arose.
        if (run.reply() != null) row.set("reply", run.reply());
        return json.writeValueAsString(row);
    }

    /**
     * Filters graded cases by regex ({@code notice.eval.only}) and, when {@code closuresOnly} is set
     * ({@code notice.eval.closures=true}), keeps only cases where a closure is a correct reading.
     */
    static List<NoticeReadingCases.Case> select(List<NoticeReadingCases.Case> cases, Pattern only, boolean closuresOnly) {
        return cases.stream()
            .filter(notice -> only.matcher(notice.id() + "\n" + notice.title() + "\n" + notice.description()).find())
            .filter(notice -> !closuresOnly || notice.accept().stream().anyMatch(accept -> accept.effects().contains("no-service")))
            .toList();
    }

    /** Simulates applying a reading only when two independent reads agree on effect, place and replacement. */
    record PairAgreement(long singleShown, long singleWrong, long pairShown, long pairWrong, long correctLost) {}

    static PairAgreement twoReadAgreement(Map<String, List<Run>> byCase) {
        long singleShown = 0;
        long singleWrong = 0;
        long pairShown = 0;
        long pairWrong = 0;
        long correctLost = 0;
        for (List<Run> list : byCase.values()) {
            if (list.size() < 2) continue;
            List<Run> ordered = list.stream().sorted(Comparator.comparingInt(Run::attempt)).toList();
            Run first = ordered.get(0);
            Run second = ordered.get(1);
            if (first.shown() != null) {
                singleShown++;
                if (Boolean.FALSE.equals(first.shown())) singleWrong++;
            }
            if (first.shown() != null && second.shown() != null && first.signature().equals(second.signature())) {
                pairShown++;
                if (Boolean.FALSE.equals(first.shown())) pairWrong++;
            } else if (Boolean.TRUE.equals(first.shown())) {
                correctLost++;
            }
        }
        return new PairAgreement(singleShown, singleWrong, pairShown, pairWrong, correctLost);
    }

    private static String percent(long part, long whole) {
        return whole == 0 ? "n/a" : String.format("%.1f%%", 100.0 * part / whole);
    }
}
