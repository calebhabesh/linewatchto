package com.calebhabesh.linewatch.account;

import com.calebhabesh.linewatch.commute.CommuteImpactService;
import com.calebhabesh.linewatch.commute.CommuteResponses;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * A cross-network leg's status from its parts' statuses. Each part is matched only by its own
 * network's source, and a part whose source is missing or stale ({@code unavailable}) is unknown,
 * not clear: the leg is clear only when every part is, a known current impact that reaches the leg's
 * trips still shows as affected, and otherwise an unknown part makes the leg unavailable (what is on
 * the other part stays listed). Travel time adds the parts' times and extra-time ranges over the whole path.
 */
final class CrossNetworkLegs {
    private static final int MAX_EXTRA_SECONDS = 3600;

    private CrossNetworkLegs() {}

    record PartImpact(String networkId, CommuteResponses.ImpactResponse impact) {}

    /** A part with no ride (the walk from the commute's end) has nothing to match and claims nothing. */
    static CommuteResponses.ImpactResponse walkOnlyImpact() {
        return new CommuteResponses.ImpactResponse(
            "clear", "clear", "Clear", "No ride on this network.", List.of(),
            new CommuteResponses.TravelTimeEstimateResponse("standard", 0, 0, 0, 0, 0, "high", "No ride on this network."));
    }

    static CommuteResponses.ImpactResponse impact(CommuteResponses.PathResponse path, List<PartImpact> parts) {
        if (path == null || !path.available()) {
            return new CommuteResponses.ImpactResponse(
                "unavailable", "unavailable", "Route unavailable",
                path == null ? "LineWatchTO could not compute a route for this commute." : path.summary(),
                List.of(),
                new CommuteResponses.TravelTimeEstimateResponse("unavailable", 0, null, null, null, null, "none",
                    "Travel time estimate unavailable because no route path could be computed."));
        }
        List<CommuteResponses.MatchedImpactResponse> matches = new ArrayList<>();
        List<PartImpact> unknown = new ArrayList<>();
        for (PartImpact part : parts) {
            CommuteResponses.ImpactResponse impact = part.impact();
            if (impact == null || "unavailable".equals(impact.status())) {
                unknown.add(part);
            }
            if (impact != null && impact.matchedImpacts() != null) {
                matches.addAll(impact.matchedImpacts());
            }
        }
        List<CommuteResponses.MatchedImpactResponse> counted = matches.stream()
            .filter(match -> !match.ignoredByRule())
            .toList();
        boolean hasCurrent = counted.stream().anyMatch(CommuteResponses.MatchedImpactResponse::reachesTripNow);
        String unknownDetail = unknown.stream()
            .map(part -> SavedCommuteRoutes.networkName(part.networkId()) + " impacts are unavailable"
                + (part.impact() == null || part.impact().detail() == null ? "." : ": " + part.impact().detail()))
            .reduce((left, right) -> left + " " + right).orElse("");
        CommuteResponses.TravelTimeEstimateResponse estimate = travelTime(path, parts);

        if (hasCurrent) {
            return new CommuteResponses.ImpactResponse(
                "affected", topSeverity(counted), "Affected now",
                join(detail(counted, true), unknownDetail), matches, estimate);
        }
        if (!unknown.isEmpty()) {
            return new CommuteResponses.ImpactResponse(
                "unavailable", "unavailable", "Impact data unavailable",
                join(counted.isEmpty() ? "" : detail(counted, false), unknownDetail), matches, estimate);
        }
        if (counted.stream().anyMatch(CommuteImpactService::plannedForTrips)) {
            return new CommuteResponses.ImpactResponse(
                "planned", topSeverity(counted), "Planned impact", detail(counted, false), matches, estimate);
        }
        if (!counted.isEmpty()) {
            return new CommuteResponses.ImpactResponse(
                "live", topSeverity(counted), CommuteImpactService.LIVE_LABEL, CommuteImpactService.LIVE_DETAIL, matches, estimate);
        }
        return new CommuteResponses.ImpactResponse(
            "clear", "clear", matches.isEmpty() ? "Clear" : "Clear by filters",
            matches.isEmpty()
                ? "No active or planned LineWatch impacts match this route."
                : "No monitored LineWatch impacts match this route. " + matches.size() + " route "
                    + (matches.size() == 1 ? "impact is" : "impacts are") + " ignored by this commute's route filters.",
            matches, estimate);
    }

    /**
     * The leg's typical time is the whole path's; each part adds its own extra time for impacts on
     * it, so a delay on one network does not scale with the other network's ride.
     */
    static CommuteResponses.TravelTimeEstimateResponse travelTime(
        CommuteResponses.PathResponse path,
        List<PartImpact> parts
    ) {
        int baseline = Math.max(0, path.estimatedTravelSeconds());
        int extraLow = 0;
        int extraHigh = 0;
        boolean low = false;
        CommuteResponses.TravelTimeEstimateResponse unreliable = null;
        boolean unknown = false;
        for (PartImpact part : parts) {
            CommuteResponses.TravelTimeEstimateResponse estimate = part.impact() == null ? null : part.impact().travelTimeEstimate();
            if (part.impact() == null || "unavailable".equals(part.impact().status())) unknown = true;
            if (estimate == null) {
                low = true;
                continue;
            }
            if ("unreliable".equals(estimate.status()) && unreliable == null) unreliable = estimate;
            extraLow += estimate.extraLowSeconds() == null ? 0 : estimate.extraLowSeconds();
            extraHigh += estimate.extraHighSeconds() == null ? 0 : estimate.extraHighSeconds();
            low |= !"high".equals(estimate.confidence()) && !"medium".equals(estimate.confidence());
        }
        if (unreliable != null) {
            String reason = unreliable.summary() == null ? "" : unreliable.summary().replaceFirst("^Typical commute: about \\d+ min\\. ?", "");
            return new CommuteResponses.TravelTimeEstimateResponse(
                "unreliable", baseline, null, null, null, null, "low",
                "Typical commute: " + duration(baseline) + "." + (reason.isBlank() ? "" : " " + reason));
        }
        extraLow = Math.min(extraLow, MAX_EXTRA_SECONDS);
        extraHigh = Math.min(Math.max(extraHigh, extraLow), MAX_EXTRA_SECONDS);
        String unknownNote = unknown ? " Current disruption data for part of this route is unavailable." : "";
        if (extraHigh <= 0) {
            return new CommuteResponses.TravelTimeEstimateResponse(
                "standard", baseline, baseline, baseline, 0, 0, low ? "low" : "high",
                (low ? "Planning estimate: " : "Typical commute: ") + duration(baseline) + ". No extra time estimated."
                    + unknownNote);
        }
        return new CommuteResponses.TravelTimeEstimateResponse(
            "estimated", baseline, baseline + extraLow, baseline + extraHigh, extraLow, extraHigh, low ? "low" : "medium",
            "Typical commute: " + duration(baseline) + ". With current impacts: "
                + range(baseline + extraLow, baseline + extraHigh, "about ") + ". Extra time: "
                + range(extraLow, extraHigh, "+") + "." + unknownNote);
    }

    private static String topSeverity(List<CommuteResponses.MatchedImpactResponse> matches) {
        return matches.stream()
            .map(CommuteResponses.MatchedImpactResponse::severity)
            .max(Comparator.comparingInt(CrossNetworkLegs::severityPriority))
            .orElse("planned");
    }

    private static int severityPriority(String severity) {
        return switch (severity == null ? "" : severity) {
            case "suspended" -> 5;
            case "major" -> 4;
            case "minor" -> 3;
            case "planned" -> 2;
            case "clear" -> 1;
            default -> 0;
        };
    }

    private static String detail(List<CommuteResponses.MatchedImpactResponse> matches, boolean hasCurrent) {
        long current = matches.stream().filter(match -> "current".equals(match.status())).count();
        long planned = matches.stream().filter(match -> "planned".equals(match.status())).count();
        if (hasCurrent) {
            String currentPart = current == 1 ? "1 current impact matches this route" : current + " current impacts match this route";
            return planned == 0 ? currentPart + "." : currentPart + ", plus " + planned + " planned " + (planned == 1 ? "impact" : "impacts") + ".";
        }
        return planned == 1 ? "1 upcoming planned impact matches this route." : planned + " upcoming planned impacts match this route.";
    }

    private static String join(String first, String second) {
        if (first == null || first.isBlank()) return second;
        if (second == null || second.isBlank()) return first;
        return first + " " + second;
    }

    private static String duration(int seconds) {
        return "about " + minutes(seconds) + " min";
    }

    private static String range(int lowSeconds, int highSeconds, String prefix) {
        int lowMinutes = minutes(lowSeconds);
        int highMinutes = minutes(highSeconds);
        return lowMinutes == highMinutes ? prefix + lowMinutes + " min" : prefix + lowMinutes + "-" + highMinutes + " min";
    }

    private static int minutes(int seconds) {
        return seconds <= 0 ? 0 : Math.max(1, Math.round(seconds / 60.0f));
    }
}
