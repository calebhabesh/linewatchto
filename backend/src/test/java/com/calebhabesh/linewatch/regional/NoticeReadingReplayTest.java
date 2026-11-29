package com.calebhabesh.linewatch.regional;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Re-grades the model replies an earlier {@link NoticeReadingEvalTest} run stored in its JSONL, with the
 * current validation, evidence checks, and grades, and no model calls: measures a change to how replies
 * are read before spending quota on a new prompt. Run with {@code -Dnotice.eval.replay=<run.jsonl>};
 * optional {@code -Dnotice.eval.only=...} and {@code -Dnotice.eval.closures=true} filter the replayed
 * cases the same way as live runs.
 */
@EnabledIfSystemProperty(named = "notice.eval.replay", matches = ".+")
class NoticeReadingReplayTest {
    @Test
    void regradesStoredReplies() throws Exception {
        ObjectMapper json = JsonMapper.builder().findAndAddModules().build();
        Path source = Path.of(System.getProperty("notice.eval.replay"));
        Pattern only = Pattern.compile(System.getProperty("notice.eval.only", ""), Pattern.CASE_INSENSITIVE);
        boolean closuresOnly = Boolean.getBoolean("notice.eval.closures");
        Map<String, NoticeReadingCases.Case> cases = NoticeReadingEvalTest.select(NoticeReadingCases.load(), only, closuresOnly)
            .stream().collect(Collectors.toMap(NoticeReadingCases.Case::id, Function.identity()));
        List<NoticeReadingEvalTest.Run> runs = new ArrayList<>();
        List<NoticeReadingCases.Case> read = new ArrayList<>();
        int repeats = 1;
        for (String line : Files.readAllLines(source)) {
            if (line.isBlank()) continue;
            JsonNode row = json.readTree(line);
            NoticeReadingCases.Case notice = cases.get(row.path("id").asText());
            if (notice == null || !row.has("reply")) continue;
            int attempt = row.path("attempt").asInt(1);
            repeats = Math.max(repeats, attempt);
            if (!read.contains(notice)) read.add(notice);
            runs.add(NoticeReadingEvalTest.judge(notice, attempt, row.path("reply")));
        }
        String label = "replay-" + source.getFileName().toString().replaceFirst("\\.jsonl$", "");
        NoticeReadingEvalTest.report(json, label, repeats, read, runs);
    }
}
