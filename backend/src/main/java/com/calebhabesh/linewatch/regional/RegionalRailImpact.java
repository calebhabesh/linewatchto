package com.calebhabesh.linewatch.regional;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What a notice's own words say happens to trains: the one authority on an event's effect. The words decide
 * it, whoever reads them, because the same wording arrives under several Metrolinx categories and a model
 * reads it several ways or not at all. {@link #stated} sorts a notice into one class and {@link Stated#hold}
 * gives that class its effect; a category or a reading may only place the event, or settle words that leave
 * the effect open. Elevator outages at Rouge Hill, Scarborough, and Port Credit (Nov. 30 to Dec. 14, 2026)
 * were read as no train service and drawn and pushed as closures, while trains passing Lisgar and Meadowvale
 * (Nov. 24) were read as a service adjustment and not shown.
 *
 * <p>Each sentence is read alone and its subject must be trains or their service, because station notices use
 * the same words about other things: an elevator is "out of service", a tunnel is "closed", there is "no
 * elevator access to the train platforms". A wording no pattern knows at most leads Service Notices as an
 * effect-unstated notice, listed in the regional ingestion health report ({@code unconfirmedEffects}). Teach new wordings here, with a graded
 * notice ({@code RegionalEffectAuthorityTest}); no other class should match words to decide an effect.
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
        // "trains will not be able to service", "UP Express service is not running";
        // a train that will not stop at one platform still stops at the station.
        Pattern.compile("\\b" + TRAINS + "\\b.{0,170}?\\b(?:not|unable|cannot|can't|won't)\\b(?: [\\w']+){0,4}? "
            + "(?:run|running|operate|operating|stop|stopping|serve|service|serving|servicing)\\b"
            + "(?! (?:at|on|from|to) (?:the )?(?:platform|track)s?\\b)"),
        Pattern.compile("\\btrains?\\b.{0,90}?\\b(?:bypass|bypasses|bypassing|skip|skipping)\\b"),
        Pattern.compile("\\bbus(?:es)?\\b.{0,40}?\\b(?:replace|replaces|replacing|in place of|instead of)\\b.{0,40}?"
            + "\\b(?:trains?|service)\\b|\\btrains?\\b.{0,40}?\\breplaced (?:by|with)\\b"),
        // "northbound trains will proceed as far as Maple GO", but not "as far as possible", which holds them.
        Pattern.compile("\\btrains?\\b.{0,90}?\\bas far as (?!possible\\b)"),
        // GO's own buses running a rail line's trip stand in for its trains.
        Pattern.compile("\\bgo (?:shuttle )?bus(?:es)?(?: service| shuttles?)? (?:will |are |is )?(?:be )?"
            + "(?:run|runs|running|operate|operates|operating|depart|serve|serving|provided)\\b"),
        Pattern.compile("\\btrains?\\b.{0,60}?\\b(?:run|running|operate|operating|travel)\\b.{0,60}?\\bbetween\\b.*\\bonly\\b"));

    /** Wording that counts only in a sentence about no station facility, or when it names trains itself. */
    private static final List<Pattern> SERVICE_STOPPED = List.of(
        // "no GO Transit service", "no Barrie line service"; never "no elevator access to the train platforms".
        Pattern.compile("\\bno (?!additional\\b)(?:(?!" + FACILITY + "\\b)[\\w']+ ){0,4}?(?:service|trains?)\\b"
            + "(?! (?:platforms?|stations?|impacts?|changes?|disruptions?|adjustments?)\\b)"),
        // Cancelled trips are those trips', which Metrolinx lists one by one; only cancelled service is the line's.
        Pattern.compile("\\b(?:service|trains?|line)\\b.{0,60}?\\bsuspended\\b"
            + "|\\b(?:service|all (?:go |up express )?(?:trains|trips))\\b.{0,40}?\\bcancell?ed\\b"
            + "|\\b(?:suspension|cancellation) of\\b.{0,30}?\\bservice\\b|\\bservice suspension\\b"),
        Pattern.compile("\\b(?:line|corridor|tracks?|railway|rail service)\\b.{0,20}?\\b(?:closed|closures?|impassable)\\b"
            + "|\\bclosures?\\b.{0,30}?\\b(?:line|corridor|tracks?)\\b"));
    /** A closure of nothing in particular: the line's, unless the notice names something else that could close. */
    private static final Pattern BARE_CLOSURE = Pattern.compile("\\bplanned closures?\\b|\\b(?:line )?closed between\\b|\\bline closed\\b");
    /** "Delay" is enough by itself; the softer words ("longer", "wait", "held") must be about the service. */
    private static final Pattern SAYS_DELAY = Pattern.compile("\\bdelay(?:s|ed)?\\b");
    private static final Pattern NAMES_SERVICE = Pattern.compile("\\btrains?\\b|(?<!\\b(?:customer|bus|shuttle) )\\bservice\\b");
    private static final Pattern NAMES_TRAIN = Pattern.compile("\\btrains?\\b(?! (?:platforms?|stations?)\\b)");
    private static final Pattern NAMES_TRAINS = Pattern.compile("\\btrains?\\b|\\bgo transit service\\b");

    private static final Pattern LATE = Pattern.compile(
        "\\bdelay(?:s|ed)?\\b|\\blater than\\b|\\blonger\\b|\\bhold(?:s|ing)?\\b|\\bheld\\b|\\bslow(?:er|ly)?\\b"
            + "|\\breduced (?:speeds?|service)\\b|\\bspeed (?:restriction|reduction)s?\\b|\\bwait\\b"
            + "|\\b(?:minutes?|mins?) (?:later|late|behind)\\b|\\badditional \\d+ minutes\\b");

    /** An incident on the line still open, with nothing said of its trains: "The signal issue is not resolved". */
    private static final Pattern UNRESOLVED = Pattern.compile(
        "\\b(?:signal|switch|tracks?|equipment|crossing|freight|railway|police|fire|vehicle|trespasser)\\b.{0,40}?"
            + "\\b(?:issue|work|repairs?|investigation|activity|strike)\\b.{0,90}?\\b(?:ongoing|not (?:yet )?resolved|unresolved)\\b");

    /** Buses Metrolinx runs, and not another agency's that riders may take. */
    private static final Pattern REPLACEMENT_BUS = Pattern.compile(
        "\\b(?:go|shuttle|express) (?:shuttle )?bus(?:es)?\\b|\\bbus(?:es)? shuttles?\\b|\\bbus(?:es)?\\b.{0,40}?\\breplac");

    /** What a notice's words say about its trains, strongest first; each class has one effect. */
    enum Stated {
        /** No service, service suspended, or buses replacing trains: a closure. */
        SUSPENDED,
        /** Trains pass some stations without stopping: a closure at those stations and nowhere else. */
        SKIPPED,
        /** Trains late, held until it is safe, or slower, and longer waits: a delay. */
        LATE,
        /** Only named trips change, and none is said to be late: an adjustment, not the line's delay. */
        TRIPS,
        /** Words that could mean an impact but do not plainly say one: possible, until a confident reading decides. */
        POSSIBLE,
        /** Nothing about an impact on trains, so none is claimed, whatever the category or a reading says. */
        UNSTATED;

        /** The proposed effect, held to what the words state. */
        String hold(String proposed) {
            return switch (this) {
                case SUSPENDED, SKIPPED -> "no-service";
                case LATE -> "delay";
                case TRIPS -> "trip-cancellation".equals(proposed) ? proposed : "service-adjustment";
                case POSSIBLE, UNSTATED -> severity(proposed) > 0 ? "unknown" : proposed;
            };
        }
    }

    /** How much of riders' service an effect takes away; only a closure and a delay are drawn. */
    static int severity(String effect) {
        return "no-service".equals(effect) ? 2 : "delay".equals(effect) ? 1 : 0;
    }

    /** A train named by its times ("the 23:47 and 00:47 trains", "Milton GO 06:00 - Union Station 07:03"). */
    private static final Pattern NAMED_TRIP = Pattern.compile(
        "\\b\\d{1,2} \\d{2}(?: [ap] ?m)?(?: (?:(?:north|south|east|west)bound|go|up|express)){0,3} (?:trains?|trips?|departures?)\\b"
            + "|\\b\\d{1,2} \\d{2}\\b(?: [ap] ?m)? (?:[\\p{L}']+ ){1,6}(?:go|station|terminal \\d|via station) (?:[\\p{L}]+ )?\\d{1,2} \\d{2}\\b"
            + "|\\bthis (?:train|trip)\\b");
    private static final Pattern TRIP_TITLE = Pattern.compile(
        "\\btrips? modi\\w+\\b|\\bmodified (?:service|trips?)\\b|\\bservice adjust(?:ed|ments?)\\b|\\bservice is adjusted\\b");

    private static final String LINE_WORDS = "(?:go|transit|up|express|train|rail|line|lakeshore|east|west|milton|kitchener"
        + "|barrie|richmond|hill|stouffville|eastbound|westbound|northbound|southbound)";
    private static final List<Pattern> PLAINLY_SUSPENDED = List.of(
        Pattern.compile("\\bno (?:" + LINE_WORDS + " ){1,5}service\\b(?! (?:impacts?|changes?|disruptions?|adjustments?)\\b)"
            + "|\\bno service (?:between|from|to|at|on the|(?:north|south|east|west) of)\\b"),
        Pattern.compile("(?<!\\b(?:bus|shuttle|accessible) )\\bservice\\b(?: (?:on|along|the|" + LINE_WORDS + "))*"
            + " (?:is|has been|will be|remains)(?: (?:still|now|currently|temporarily|partially))* suspended\\b"),
        Pattern.compile("\\b(?:trains|(?:train|up express|go transit) service) (?:are|is|will) not (?:currently )?(?:be )?(?:run|running|operate|operating)\\b"));
    /** Buses in place of trains: the line's, unless the notice is about named trips, whose trains they replace. */
    private static final List<Pattern> BUSES_REPLACE = List.of(Pattern.compile("\\bbus(?:es)? (?:will |are |is )?(?:replace|replaces|replacing) (?:all |the |go |up express )*(?:trains?|service)\\b"
            + "|\\btrains? (?:will be |are |is |service )*replaced (?:by|with) (?:go |shuttle )*bus"));
    private static final List<Pattern> PLAINLY_SKIPPED = List.of(
        Pattern.compile("\\btrains (?:will |are )?(?:be )?(?:temporarily |currently )?(?:bypass|bypassing|skip|skipping)\\b"),
        Pattern.compile("\\btrains\\b(?: [\\w']+){0,5}? (?:will|are|will be) (?:unable to|not be able to|not) (?:stop at|stopping at|serve|service|servicing)\\b"
            + "(?! (?:the )?(?:platform|track)s?\\b)"));
    private static final Pattern DIRECTION = Pattern.compile("\\b(north|south|east|west)bound\\b");
    private static final List<Pattern> PLAINLY_LATE = List.of(
        Pattern.compile("\\btrains (?:cannot|can't|will not be able to|are unable to|are not able to) (?:move|travel|proceed|pass|run)\\b"),
        Pattern.compile("\\btrains (?:will |are )?(?:travel|travelling|proceed|proceeding) as far as possible\\b"),
        Pattern.compile("\\bdelayed (?:by )?(?:up to |about |approximately |between |an? )*\\d+|\\b(?:is|are|be|remains?) (?:currently |still )?delayed\\b"),
        Pattern.compile("\\b(?:will|may|could|might) (?:be|have|experience|see|expect)(?: [\\w']+){0,3}? delays?\\b|\\bexpect(?: [\\w']+){0,3}? delays?\\b"
            + "|\\bdelays? (?:of|between|up to) (?:up to )?\\d+|\\bexperienc\\w+(?: [\\w']+){0,3}? delays?\\b|\\bdelay of (?:up to )?\\d+"
            + "|\\b(?:operating|running|moving) with(?: [\\w']+){0,2}? delays?\\b"),
        Pattern.compile("\\blater than (?:usual|normal|scheduled)\\b|\\b(?:minutes?|mins?) (?:late|behind)\\b"),
        Pattern.compile("\\blonger than (?:usual|normal)(?: [\\w']+)? wait|\\blonger wait|\\b\\d+ minutes? wait\\b|\\bservice has been reduced\\b"
            + "|\\breduced to running every\\b"),
        Pattern.compile("\\btrains?\\b.{0,60}\\b(?:reduced|slower|lower) speeds?\\b|\\btrains?\\b.{0,40}\\b(?:operating|running|moving) slowly\\b"),
        Pattern.compile("\\btrain (?:delays?|delayed|holding)\\b"),
        Pattern.compile("\\btrains? (?:is|are|continues? to) (?:currently |still )?hold(?:ing)?\\b"),
        Pattern.compile("\\b\\d+ minutes? delay(?:ed)?\\b|\\badditional \\d+ minutes? of travel time\\b"));
    /** Says the trouble is over or did not reach trains. */
    private static final Pattern UNAFFECTED = Pattern.compile(
        "\\bno (?:further |additional |more |expected )?delays?\\b|\\bnot (?:be )?(?:delayed|impacted|affected)\\b|\\bearlier (?:or|and) later\\b"
            + "|\\bavoid(?:ing)? delays?\\b");

    /** "Train reinstated - Bramalea GO 06:56 - Union Station 07:35", "Update 1 - Train trip reinstated - ...". */
    private static final Pattern REINSTATED_TITLE = Pattern.compile("\\b(?:train|trip)s? reinstated\\b");

    private static final Pattern SENTENCE = Pattern.compile("(?<!\\bSt)\\.(?=\\s*[\\p{Lu}\\-·•])|[;!?\\n·•]");

    private RegionalRailImpact() {}

    /**
     * The title puts a cancelled train back in service. Metrolinx files it under Train Cancellation, as it filed
     * the cancellation (Nov. 2 and Dec. 4, 2026), but the train runs: its other words say whether part of the way
     * or late.
     */
    static boolean reinstatesTrip(String title) {
        return REINSTATED_TITLE.matcher(words(title)).find();
    }

    /** The notice says trains do not run, do not stop, are replaced by buses, or go only part of the way. */
    static boolean statesClosure(String title, String description) {
        return !closingSentences(title, description).isEmpty();
    }

    /** The sentences that say so, as lower-case words: what else they name is what is closed. */
    static List<String> closingSentences(String title, String description) {
        List<String> sentences = sentences(title, description);
        boolean bareClosure = bareClosureCounts(sentences);
        boolean skippedOneWay = skippedOneWay(sentences);
        return sentences.stream().filter(sentence -> aboutTrains(sentence) && !NAMED_TRIP.matcher(sentence).find()
            && !(skippedOneWay && finds(PLAINLY_SKIPPED, sentence))
            && (stopsTrains(sentence) || bareClosure && BARE_CLOSURE.matcher(sentence).find())).toList();
    }

    /** The sentence does not say trains are unaffected, nor speak only of a station's facilities. */
    private static boolean aboutTrains(String sentence) {
        return !UNAFFECTED.matcher(sentence).find()
            && (!NAMES_FACILITY.matcher(sentence).find() || NAMES_TRAIN.matcher(sentence).find());
    }

    /**
     * Trains passing a station one way still serve it the other way: late for its riders, not closed. The title
     * may leave the direction to the body ("Trains bypassing Lisgar GO ... Eastbound trains are bypassing").
     */
    private static boolean skippedOneWay(List<String> sentences) {
        return sentences.stream().anyMatch(sentence -> finds(PLAINLY_SKIPPED, sentence)
            && DIRECTION.matcher(sentence).results().map(match -> match.group(1)).distinct().count() == 1);
    }

    private static boolean bareClosureCounts(List<String> sentences) {
        return sentences.stream().noneMatch(sentence -> NAMES_FACILITY.matcher(sentence).find());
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

    /** The notice says riders wait or travel longer for trains. */
    static boolean statesDelay(String title, String description) {
        return !delaySentences(title, description).isEmpty();
    }

    /** The sentences that say so, as lower-case words. */
    static List<String> delaySentences(String title, String description) {
        return sentences(title, description).stream().filter(sentence -> aboutTrains(sentence) && mentionsDelay(sentence)).toList();
    }

    private static boolean mentionsDelay(String sentence) {
        return SAYS_DELAY.matcher(sentence).find()
            || LATE.matcher(sentence).find() && NAMES_SERVICE.matcher(sentence).find();
    }

    /** What the notice's words plainly state, strongest first. */
    static Stated stated(String title, String description) {
        Stated strongest = Stated.UNSTATED;
        boolean namesTrips = false;
        boolean busesReplace = false;
        boolean busesReplaceSection = false;
        List<String> sentences = sentences(title, description);
        boolean bareClosure = bareClosureCounts(sentences);
        for (String sentence : sentences) {
            boolean namedTrip = NAMED_TRIP.matcher(sentence).find();
            namesTrips |= namedTrip;
            if (!aboutTrains(sentence)) continue;
            if (!namedTrip && finds(BUSES_REPLACE, sentence)) {
                busesReplace = true;
                busesReplaceSection |= sentence.contains(" between ");
            }
            Stated here = !namedTrip && (finds(PLAINLY_SUSPENDED, sentence)
                    || bareClosure && BARE_CLOSURE.matcher(sentence).find()) ? Stated.SUSPENDED
                : !namedTrip && finds(PLAINLY_SKIPPED, sentence) ? Stated.SKIPPED
                : finds(PLAINLY_LATE, sentence) ? Stated.LATE
                : !namedTrip && (stopsTrains(sentence) || mentionsDelay(sentence) || UNRESOLVED.matcher(sentence).find())
                    ? Stated.POSSIBLE : Stated.UNSTATED;
            if (here.ordinal() < strongest.ordinal()) strongest = here;
        }
        boolean aboutTrips = namesTrips && (TRIP_TITLE.matcher(words(title)).find() || NAMED_TRIP.matcher(words(title)).find());
        if (busesReplaceSection || busesReplace && !aboutTrips) return Stated.SUSPENDED;
        if (strongest == Stated.SKIPPED && skippedOneWay(sentences)) return Stated.LATE;
        return aboutTrips && strongest.ordinal() > Stated.TRIPS.ordinal() ? Stated.TRIPS : strongest;
    }

    /** What follows "trains will not service" in each sentence that says so: the stations trains pass. */
    static List<String> skippedPlaces(String title, String description) {
        List<String> places = new ArrayList<>();
        for (String sentence : sentences(title, description)) {
            if (NAMED_TRIP.matcher(sentence).find()) continue;
            for (Pattern pattern : PLAINLY_SKIPPED) {
                Matcher matcher = pattern.matcher(sentence);
                if (matcher.find()) places.add(sentence.substring(matcher.end()).strip());
            }
        }
        return places;
    }

    private static boolean finds(List<Pattern> patterns, String sentence) {
        return patterns.stream().anyMatch(pattern -> pattern.matcher(sentence).find());
    }

    /** The notice says Metrolinx runs buses for its trains; a local bus riders may take is not that. */
    static boolean statesReplacementBuses(String title, String description) {
        return sentences(title, description).stream().anyMatch(sentence -> REPLACEMENT_BUS.matcher(sentence).find());
    }

    /** Whether the words at least hint at a reading's effect; only a closure and a delay claim anything about trains. */
    static boolean states(String effect, String title, String description) {
        return switch (effect) {
            case "no-service" -> statesClosure(title, description);
            case "delay" -> statesDelay(title, description);
            default -> true;
        };
    }

    private static List<String> sentences(String title, String description) {
        List<String> sentences = new ArrayList<>();
        for (String part : SENTENCE.split((title == null ? "" : title) + "\n" + (description == null ? "" : description))) {
            String words = words(part);
            if (!words.isEmpty()) sentences.add(words);
        }
        return sentences;
    }

    private static String words(String text) {
        return text == null ? "" : text.toLowerCase(Locale.CANADA).replace('’', '\'').replace('‘', '\'')
            .replaceAll("[^\\p{L}\\p{N}']+", " ").strip();
    }
}
