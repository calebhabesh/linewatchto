package com.calebhabesh.linewatch.regional;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Whether a notice's own words say something happens to trains. A closure or a delay is claimed only
 * when they do (or when Metrolinx's structure does, for the classifier), whoever reads the notice:
 * elevator outages at Rouge Hill, Scarborough, and Port Credit (Nov. 30 to Dec. 14, 2026) were read
 * by the model, at high confidence, as no train service at the station, and drawn and pushed as closures.
 *
 * <p>Each sentence is read alone and its subject must be trains or their service, because station
 * notices use the same words about other things: an elevator is "out of service", a tunnel is
 * "closed", there is "no elevator access to the train platforms". These checks are necessary, not
 * sufficient: "the 23:24 train will not run" states a stop too, and other rules keep one train from
 * closing a line. {@code RegionalRailImpactTest} holds them to every graded notice.
 */
final class RegionalRailImpact {
    /** Station equipment and places: what a sentence closes or suspends when it names one. */
    private static final String FACILITY = "(?:elevators?|escalators?|tunnels?|parking|garage|lots?|washrooms?"
        + "|restrooms?|entrances?|stairs?|stairways?|stairwells?|ramps?|buildings?|pedestrian|bridge|loop|waiting"
        + "|platforms?|tickets?|presto|doors?|walkways?|pathways?|coach|coaches|lighting|ambassadors?|wi ?fi)";
    private static final Pattern NAMES_FACILITY = Pattern.compile("\\b" + FACILITY + "\\b");
    private static final String TRAINS = "(?:trains?|(?:train|rail|go|go transit|up express|express|line) service)";

    /** Equipment status and other operators' service, which say nothing about trains. */
    private static final Pattern OTHER_SERVICE = Pattern.compile(
        "\\b(?:out of|back in|returned to|now in) (?:service|order)\\b|\\baccessible service\\b");

    /** Wording whose subject is trains, whatever else the sentence names. */
    private static final List<Pattern> TRAINS_STOPPED = List.of(
        // "trains will not be able to service", "UP Express service is not running", "trains cannot move";
        // a train that will not stop at one platform still stops at the station.
        Pattern.compile("\\b" + TRAINS + "\\b.{0,170}?\\b(?:not|unable|cannot|can't|won't)\\b(?: [\\w']+){0,4}? "
            + "(?:run|running|operate|operating|stop|stopping|serve|service|serving|servicing|move|moving|travel"
            + "|travelling|proceed)\\b(?! (?:at|on|from|to) (?:the )?(?:platform|track)s?\\b)"),
        Pattern.compile("\\btrains?\\b.{0,90}?\\b(?:bypass|bypasses|bypassing|skip|skipping)\\b"),
        Pattern.compile("\\bbus(?:es)?\\b.{0,40}?\\b(?:replace|replaces|replacing|in place of|instead of)\\b.{0,40}?"
            + "\\b(?:trains?|service)\\b|\\btrains?\\b.{0,40}?\\breplaced (?:by|with)\\b"),
        // "trains will travel as far as possible and hold", "northbound trains proceed as far as Maple GO"
        Pattern.compile("\\btrains?\\b.{0,90}?\\bas far as\\b"),
        // GO's own buses running a rail line's trip stand in for its trains.
        Pattern.compile("\\bgo (?:shuttle )?bus(?:es)?(?: service| shuttles?)? (?:will |are |is )?(?:be )?"
            + "(?:run|runs|running|operate|operates|operating|depart|serve|serving|provided)\\b"),
        Pattern.compile("\\btrains?\\b.{0,60}?\\b(?:run|running|operate|operating|travel)\\b.{0,60}?\\bbetween\\b.*\\bonly\\b"));

    /** Wording that counts only in a sentence about no station facility, or when it names trains itself. */
    private static final List<Pattern> SERVICE_STOPPED = List.of(
        // "no GO Transit service", "no Barrie line service"; never "no elevator access to the train platforms".
        Pattern.compile("\\bno (?:(?!" + FACILITY + "\\b)[\\w']+ ){0,4}?(?:service|trains?)\\b"
            + "(?! (?:platforms?|stations?|impacts?|changes?|disruptions?|adjustments?)\\b)"),
        Pattern.compile("\\b(?:service|trains?|trips?|line)\\b.{0,60}?\\b(?:suspended|cancelled|canceled)\\b"
            + "|\\b(?:suspension|cancellation) of\\b.{0,30}?\\b(?:service|trains?)\\b|\\bservice suspension\\b"),
        Pattern.compile("\\b(?:line|corridor|tracks?|railway|rail service)\\b.{0,20}?\\b(?:closed|closures?|impassable)\\b"
            + "|\\bclosures?\\b.{0,30}?\\b(?:line|corridor|tracks?)\\b"));
    /** A closure of nothing in particular: the line's, unless the notice names something else that could close. */
    private static final Pattern BARE_CLOSURE = Pattern.compile("\\bplanned closures?\\b|\\bclosed between\\b");
    private static final Pattern NAMES_TRAINS = Pattern.compile("\\btrains?\\b|\\bgo transit service\\b");

    private static final Pattern LATE = Pattern.compile(
        "\\bdelay(?:s|ed)?\\b|\\blater than\\b|\\blonger\\b|\\bhold(?:s|ing)?\\b|\\bheld\\b|\\bslow(?:er|ly)?\\b"
            + "|\\breduced (?:speeds?|service)\\b|\\bspeed (?:restriction|reduction)s?\\b|\\bwait\\b|\\bhourly\\b"
            + "|\\b(?:minutes?|mins?) (?:later|late|behind)\\b|\\badditional \\d+ minutes\\b");

    /** Buses Metrolinx runs, and not another agency's that riders may take. */
    private static final Pattern REPLACEMENT_BUS = Pattern.compile(
        "\\b(?:go|shuttle|express) (?:shuttle )?bus(?:es)?\\b|\\bbus(?:es)? shuttles?\\b|\\bbus(?:es)?\\b.{0,40}?\\breplac");

    private static final Pattern SENTENCE = Pattern.compile("(?<!\\bSt)\\.(?=\\s*[\\p{Lu}\\-·•])|[;!?\\n·•]");

    private RegionalRailImpact() {}

    /** The notice says trains do not run, do not stop, are replaced by buses, or go only part of the way. */
    static boolean statesClosure(String title, String description) {
        return !closingSentences(title, description).isEmpty();
    }

    /** The sentences that say so, as lower-case words: what else they name is what is closed. */
    static List<String> closingSentences(String title, String description) {
        List<String> sentences = sentences(title, description);
        boolean bareClosureCounts = sentences.stream().noneMatch(sentence -> NAMES_FACILITY.matcher(sentence).find());
        return sentences.stream().filter(sentence -> stopsTrains(sentence)
            || bareClosureCounts && BARE_CLOSURE.matcher(sentence).find()).toList();
    }

    private static boolean stopsTrains(String sentence) {
        String text = OTHER_SERVICE.matcher(sentence).replaceAll(" ");
        if (TRAINS_STOPPED.stream().anyMatch(pattern -> pattern.matcher(text).find())) return true;
        boolean facility = NAMES_FACILITY.matcher(text).find();
        for (Pattern pattern : SERVICE_STOPPED) {
            Matcher matcher = pattern.matcher(text);
            while (matcher.find()) {
                if (!facility || NAMES_TRAINS.matcher(matcher.group()).find()) return true;
            }
        }
        return false;
    }

    /** The notice says riders wait or travel longer, in a sentence about no station facility. */
    static boolean statesDelay(String title, String description) {
        return sentences(title, description).stream()
            .anyMatch(sentence -> LATE.matcher(sentence).find() && !NAMES_FACILITY.matcher(sentence).find());
    }

    /** The notice says Metrolinx runs buses for its trains; a local bus riders may take is not that. */
    static boolean statesReplacementBuses(String title, String description) {
        return sentences(title, description).stream().anyMatch(sentence -> REPLACEMENT_BUS.matcher(sentence).find());
    }

    /** Whether the words back a reading's effect; only a closure and a delay claim anything about trains. */
    static boolean states(String effect, String title, String description) {
        return switch (effect) {
            case "no-service" -> statesClosure(title, description);
            case "delay" -> statesDelay(title, description) || statesClosure(title, description);
            default -> true;
        };
    }

    private static List<String> sentences(String title, String description) {
        List<String> sentences = new ArrayList<>();
        for (String part : SENTENCE.split((title == null ? "" : title) + "\n" + (description == null ? "" : description))) {
            String words = part.toLowerCase(Locale.CANADA).replace('’', '\'').replace('‘', '\'')
                .replaceAll("[^\\p{L}\\p{N}']+", " ").strip();
            if (!words.isEmpty()) sentences.add(words);
        }
        return sentences;
    }
}
