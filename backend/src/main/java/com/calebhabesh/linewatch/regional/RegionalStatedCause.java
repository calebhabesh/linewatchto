package com.calebhabesh.linewatch.regional;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.MatchResult;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The cause a Metrolinx notice states in its own words: "You may have a longer than usual wait ... due
 * to an equipment issue" gives "Equipment issue". Metrolinx files most rail notices as
 * {@code UNKNOWN_CAUSE} even when the text names one, or only under a category ("Train Delay"),
 * which is what happened and not why.
 *
 * <p>For display only. What decides planned work or an incident keeps reading the filed cause and the
 * notice text ({@link RegionalPlannedWork}), so naming a cause never changes how a notice is treated.
 * A notice that states two different causes, or whose words do not reduce to a short phrase, gives
 * none: no cause is shown rather than a doubtful one.
 */
final class RegionalStatedCause {
    private static final int FLAGS = Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE;
    private static final int MAX_LENGTH = 70;
    private static final int MAX_WORDS = 10;

    /** "due to X", but not "due to this issue" (points elsewhere) or "due to arrive" (a time). */
    private static final Pattern BECAUSE = Pattern.compile(
        "(?<!\\bnot )\\b(?:due\\s+to|due(?=\\s+an?\\s)|because\\s+of|as\\s+a\\s+result\\s+of|caused\\s+by|owing\\s+to)\\s+"
            + "(?!(?:this|that|these|those|it|the\\s+(?:above|following))\\b)"
            + "(?!(?:arrive|depart|leave|start|begin|end|open|close|reopen|resume|return|run|be)\\b)"
            + "((?:(?!\\b(?:due\\s+to|because\\s+of|caused\\s+by)\\b)[^.;:!?\\n])+)", FLAGS);

    /** Nouns that name a problem or work on the railway, for statements without "due to". */
    private static final String PROBLEM_NOUN = "(?:issues?|investigation|repairs?|track\\s+work"
        + "|conditions|speed\\s+(?:reductions|restrictions)|struck\\s+by\\s+(?:an?\\s+)?(?:train|vehicle)|vehicle\\s+strike"
        + "|emergency|constraints|traffic|construction|maintenance|flooding|power\\s+outage)";
    /** A word before the noun; "a train with equipment issues" has an equipment issue, not a train issue. */
    private static final String KIND = "(?:(?!(?:with|on|at|in|of|and|to|for)\\b)[\\p{L}][\\p{L}'’-]*\\s+)";
    private static final String PROBLEM = KIND + "{0,4}?" + PROBLEM_NOUN;
    private static final Pattern PROBLEM_ONLY = Pattern.compile(PROBLEM, FLAGS);
    private static final Pattern THERE_IS = Pattern.compile(
        "\\bthere\\s+(?:is|are)\\s+(?:currently\\s+)?(?:an?\\s+|multiple\\s+)?(" + PROBLEM + ")\\b", FLAGS);
    /**
     * "The signal issue between Barrie South GO and Bradford GO has been resolved": a kind of problem,
     * then where it is or what became of it.
     */
    private static final Pattern THE_PROBLEM = Pattern.compile(
        "\\b(?:the|with)\\s+(?:an?\\s+)?(" + KIND + "{1,3}?" + PROBLEM_NOUN
            + ")\\s+(?:between|at|near|has|have|(?:north|south|east|west)\\s+of)\\b", FLAGS);
    private static final String PLANNED = "planned\\s+(?:construction|maintenance|track\\s+work)";
    private static final Pattern PLANNED_WORK = Pattern.compile(
        "\\b(?:(" + PLANNED + ")\\s+is\\s+taking\\s+place|for\\s+(" + PLANNED + "))\\b", FLAGS);
    /** Words before "due to" that make it about something other than the trains. */
    private static final Pattern NOT_THE_TRAINS = Pattern.compile(
        "\\bsubject\\s+to\\s+change\\s*$|\\bbuses\\s+(?:will|may|are)\\b[^.;!?\\n]*\\b(?:longer|delay(?:s|ed)?)\\b[^.;!?\\n]*$", FLAGS);
    private static final Pattern TITLE_PART = Pattern.compile("\\s+[-–—]\\s+|(?<=\\p{L})-\\s+");
    private static final Pattern TITLE_STATUS = Pattern.compile(
        "\\s+(?:(?:has|have)\\s+been\\s+)?(?:resolved|repaired|completed?|cleared)$", FLAGS);

    /** Where a cause ends and the sentence goes on: where, when, what it affects, or what happens next. */
    private static final Pattern TAIL = Pattern.compile(
        "(?:,|\\s[-–—]\\s|\\s+(?:between|near|at|in|from|until|with|affecting|impacting|causing|passing|which|that|while|this|these"
            + "|on(?!\\s+the\\s+tracks?\\b)|(?:north|south|east|west)\\s+of|customers|subscribe|go\\s+(?:trains?|buses)"
            + "|and\\s+(?:is|are|was|were|will|has|have|may|an\\s+additional))\\b).*", FLAGS | Pattern.DOTALL);
    private static final Pattern LEAD = Pattern.compile(
        "^(?:(?:an?|the|our|some)\\s+)*(?:(?:earlier|previous|ongoing|current|upcoming)\\s+)*", FLAGS);
    private static final Pattern TRAIL = Pattern.compile("\\s+(?:earlier|ahead|today|tonight|and|or)$", FLAGS);
    private static final Pattern STRUCK = Pattern.compile(
        "^(?:person|pedestrian)\\s+(?:(?:having|has|have|been|being|was|is)\\s+)*(?:struck|hit)\\s+by\\s+(?:an?\\s+)?(?:earlier\\s+)?train$",
        FLAGS);
    /** What happened to service, not why, a place, or a sentence ("fire alarm was triggered"). */
    private static final Pattern NOT_A_CAUSE = Pattern.compile(
        "\\b(?:delay(?:s|ed)?|cancel\\w*|waits?|waiting|adjusted|(?<!operational )adjustments?|modified|modifications?"
            + "|disruptions?|resum\\w*|holding|bypass\\w*|service\\s+(?:changes?|updates?|advisory|alerts?|information))\\b"
            + "|\\b(?:is|are|was|were|has|have|had|will)\\b|\\b(?:station|GO|line)$", FLAGS);

    /** Filed causes that say why. "Unknown", "Other" and Metrolinx's notice categories do not. */
    private static final Set<String> FILED_CAUSES = Set.of(
        "accident", "strike", "demonstration", "holiday", "weather", "maintenance", "construction",
        "technical problem", "police activity", "medical emergency",
        "operational issue", "crew constraints", "track conditions");

    /** What riders see when neither the words nor the filed cause says why; the interface hides it. */
    static final String UNKNOWN = "Unknown cause";

    private RegionalStatedCause() {}

    /** The one cause the notice states, or null when it states none, two different ones, or none clearly. */
    static String read(String title, String description) {
        List<String> because = new ArrayList<>(labels(BECAUSE, description));
        labels(BECAUSE, title).forEach(label -> add(because, label));
        String titled = titled(title);
        if (because.size() == 1) return because.getFirst();
        if (because.size() > 1) return titled != null && because.stream().anyMatch(titled::equalsIgnoreCase) ? titled : null;
        if (titled != null) return titled;
        List<String> present = new ArrayList<>(labels(THERE_IS, description));
        labels(PLANNED_WORK, description).forEach(label -> add(present, label));
        labels(THE_PROBLEM, description).forEach(label -> add(present, label));
        return present.size() == 1 ? present.getFirst() : null;
    }

    /**
     * A cause phrase as a short label ("an earlier equipment issue on a train ahead" is "Equipment
     * issue"), or null when it is empty, too long to be one cause, or names an effect or a place.
     */
    static String label(String phrase) {
        if (phrase == null) return null;
        String text = phrase.replaceAll("\\s+", " ").strip();
        text = TAIL.matcher(text).replaceFirst("").strip();
        text = LEAD.matcher(text).replaceFirst("").strip();
        for (String before = null; !text.equals(before); ) {
            before = text;
            text = TRAIL.matcher(text).replaceFirst("").strip();
        }
        text = text.replaceAll("^[\\p{P}\\s]+|[\\p{P}\\s]+$", "");
        if (STRUCK.matcher(text).matches()) text = "Person struck by a train";
        if (text.length() < 4 || text.length() > MAX_LENGTH || text.split(" ").length > MAX_WORDS) return null;
        if (NOT_A_CAUSE.matcher(text).find() || text.chars().noneMatch(Character::isLetter)) return null;
        return Character.toUpperCase(text.charAt(0)) + text.substring(1);
    }

    /** The cause riders are shown: the notice's words, else a filed cause that says why, else {@link #UNKNOWN}. */
    static String forRiders(String stated, String filed) {
        if (stated != null && !stated.isBlank()) return stated;
        String text = filed == null ? "" : filed.replace('_', ' ').strip().toLowerCase(Locale.CANADA);
        return FILED_CAUSES.contains(text) ? Character.toUpperCase(text.charAt(0)) + text.substring(1) : UNKNOWN;
    }

    /** "Final - Lakeshore West – Railway Crossing Issue Resolved": the last part, when it names a problem. */
    private static String titled(String title) {
        if (title == null || title.isBlank()) return null;
        String[] parts = TITLE_PART.split(title.strip());
        String last = TITLE_STATUS.matcher(parts[parts.length - 1].strip()).replaceFirst("");
        String label = label(last);
        return label != null && PROBLEM_ONLY.matcher(label).matches() ? sentenceCase(label) : null;
    }

    /** Titles capitalize some causes word by word ("Railway Crossing Issue"); acronyms stay. */
    private static String sentenceCase(String label) {
        Matcher words = Pattern.compile("(?<=\\s)\\p{Lu}\\p{Ll}+").matcher(label);
        return words.replaceAll(word -> word.group().toLowerCase(Locale.CANADA));
    }

    private static List<String> labels(Pattern pattern, String text) {
        List<String> labels = new ArrayList<>();
        if (text == null) return labels;
        int named = -1;
        for (MatchResult match : pattern.matcher(text).results().toList()) {
            // "due to track congestion caused by speed reductions" states one cause, the one it names first.
            if (match.start() == named && match.group().toLowerCase(Locale.CANADA).startsWith("caused")) continue;
            if (NOT_THE_TRAINS.matcher(text.substring(0, match.start())).find()) continue;
            String phrase = match.group(1) != null || match.groupCount() < 2 ? match.group(1) : match.group(2);
            String label = label(phrase);
            if (label == null) continue;
            add(labels, label);
            named = match.end();
        }
        return labels;
    }

    /** Adds a label unless the list has it; of "Construction" and "Planned construction", the fuller one stays. */
    private static void add(List<String> labels, String label) {
        String added = singular(label);
        for (int index = 0; index < labels.size(); index++) {
            String present = singular(labels.get(index));
            if (present.equals(added) || present.endsWith(" " + added)) return;
            if (added.endsWith(" " + present)) {
                labels.set(index, label);
                return;
            }
        }
        labels.add(label);
    }

    private static String singular(String label) {
        return label.toLowerCase(Locale.CANADA).replaceFirst("(?<=[^s])s$", "");
    }
}
