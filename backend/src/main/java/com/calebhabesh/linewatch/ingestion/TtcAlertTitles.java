package com.calebhabesh.linewatch.ingestion;

import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * TTC Live Alerts publishes a subway alert's wording twice. {@code headerText} carries the line
 * label and the whole text ("Line 1 Yonge-University: There will be no subway service between
 * Bloor-Yonge and Osgoode stations, starting 11:59 p.m., nightly ..."); {@code title} carries the
 * text after the label, cut at its next colon ("... Osgoode stations, starting 11"). The colon is
 * usually a clock time's, sometimes a lead-in's ("Please note:").
 *
 * <p>Riders read the complete wording ({@link #displayTitle}). Push keeps the title's complete
 * clauses ({@link #notificationTitle}), since it states a closure's dates and hours on lines of
 * its own.
 */
public final class TtcAlertTitles {
    private static final Pattern WHITESPACE = Pattern.compile("[\\s\\u00A0]+");
    // The longest line label seen is "Line 1 Yonge-University" (23 characters).
    private static final int MAX_LABEL_LENGTH = 80;
    /** A title cut inside its closing start time: "..., starting 11" or "... starting at 11". */
    public static final Pattern DANGLING_START = Pattern.compile(
        "(?i)[,\\s]+starting(?:\\s+at)?\\s+\\d{1,2}\\s*$"
    );
    // A sentence ends before a capitalised word, but not after "St" or "Mt" ("St. Clair").
    private static final Pattern SENTENCE_END = Pattern.compile(
        "(?<!\\bSt)(?<!\\bMt)[.!?](?=\\s+[A-Z])"
    );
    private static final Pattern TERMINAL_PUNCTUATION = Pattern.compile("[.!?)\"'”]$");
    // An hour left without its minutes: "starting 11", "will end nightly at 11".
    private static final Pattern CLOCK_HOUR_END = Pattern.compile(
        "(?i)\\b(?:at|starting|beginning|until|till|from|after|before|by|to)\\s+\\d{1,2}$"
    );
    private static final Pattern LAST_WORD = Pattern.compile("([A-Za-z]+)$");
    // Lead-ins TTC writes before a colon.
    private static final Set<String> LEAD_IN_WORDS = Set.of(
        "note", "notes", "update", "reminder", "attention", "important", "effective"
    );

    private TtcAlertTitles() {}

    /**
     * TTC's complete wording for {@code title}: {@code headerText} without its line label, when the
     * title is a shorter leading part of it that ends on a word boundary. Null when the header is
     * missing, does not continue the title, or adds no words.
     */
    public static String fullTitle(String title, String headerText) {
        String cutTitle = collapse(title);
        String header = collapse(headerText);
        if (cutTitle.isEmpty() || header.length() <= cutTitle.length()) {
            return null;
        }
        String text = header.startsWith(cutTitle) ? header : withoutLabel(header, cutTitle);
        if (text == null || text.length() <= cutTitle.length()) {
            return null;
        }
        String continuation = text.substring(cutTitle.length());
        if (Character.isLetterOrDigit(continuation.charAt(0))
            && Character.isLetterOrDigit(cutTitle.charAt(cutTitle.length() - 1))) {
            return null;
        }
        if (continuation.chars().noneMatch(Character::isLetterOrDigit)) {
            return null;
        }
        return text;
    }

    /** What riders read: the complete wording when TTC published one, else the title. */
    public static String displayTitle(String title, String fullTitle) {
        return isBlank(fullTitle) ? title : fullTitle;
    }

    /**
     * The title's complete clauses, for push. A title cut inside its start time loses that clause
     * ("..., starting 11"); one cut after complete sentences keeps them ("... Shuttle buses are
     * running. Please note"). With nothing complete left ("Starting at 11"), the complete wording.
     */
    public static String notificationTitle(String title, String fullTitle) {
        if (isBlank(title)) {
            return title;
        }
        String trimmed = collapse(title);
        String withoutStart = withoutDanglingStart(trimmed);
        if (isBlank(fullTitle)) {
            return withoutStart.isEmpty() ? trimmed : withoutStart;
        }
        if (!isCutAtColon(trimmed, fullTitle)) {
            return trimmed;
        }
        if (!withoutStart.isEmpty() && !withoutStart.equals(trimmed)) {
            return withoutStart;
        }
        String sentences = completeSentences(trimmed);
        return sentences.isEmpty() ? fullTitle : sentences;
    }

    /**
     * Whether {@code title} reads as cut at a colon: it does not end a sentence and ends on a
     * clock hour ("starting 11") or a lead-in ("Please note"). Health reports active titles that
     * look like this but have no complete wording, so a new cut shows there first.
     */
    public static boolean looksCutOff(String title) {
        String trimmed = collapse(title);
        if (trimmed.isEmpty() || TERMINAL_PUNCTUATION.matcher(trimmed).find()) {
            return false;
        }
        if (CLOCK_HOUR_END.matcher(trimmed).find()) {
            return true;
        }
        Matcher lastWord = LAST_WORD.matcher(trimmed);
        return lastWord.find() && LEAD_IN_WORDS.contains(lastWord.group(1).toLowerCase(Locale.ROOT));
    }

    /** The title without a closing ", starting 11" clause; empty when nothing else remains. */
    public static String withoutDanglingStart(String title) {
        String trimmed = collapse(title);
        Matcher matcher = DANGLING_START.matcher(trimmed);
        if (!matcher.find()) {
            return trimmed;
        }
        return trimmed.substring(0, matcher.start()).replaceFirst("[\\s,;:]+$", "").trim();
    }

    private static boolean isCutAtColon(String title, String fullTitle) {
        String full = collapse(fullTitle);
        return full.length() > title.length()
            && full.startsWith(title)
            && full.charAt(title.length()) == ':';
    }

    private static String completeSentences(String title) {
        Matcher matcher = SENTENCE_END.matcher(title);
        int end = -1;
        while (matcher.find()) {
            end = matcher.end();
        }
        return end < 0 ? "" : title.substring(0, end).trim();
    }

    private static String withoutLabel(String header, String title) {
        int colon = header.indexOf(':');
        if (colon <= 0 || colon > MAX_LABEL_LENGTH) {
            return null;
        }
        String rest = header.substring(colon + 1).trim();
        return rest.startsWith(title) ? rest : null;
    }

    private static String collapse(String value) {
        return value == null ? "" : WHITESPACE.matcher(value).replaceAll(" ").trim();
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
