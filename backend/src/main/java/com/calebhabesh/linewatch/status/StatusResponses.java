package com.calebhabesh.linewatch.status;

import java.time.OffsetDateTime;
import java.util.List;

public final class StatusResponses {
    private StatusResponses() {}

    public record StatusResponse(GeneratedAtDto generatedAt, List<LineStatusDto> lines) {}
    public record GeneratedAtDto(String time, String date, boolean live, String lastPoll) {}
    /**
     * @param advisories the line's current GO/UP advisories: notices whose timing, scope or effect is not
     *     verified, so they claim no impact. The line lists them as other advisories and its panel shows
     *     them, as a TTC line lists and shows its Reduced Speed Zones. Empty on TTC.
     */
    public record LineStatusDto(
        String id, String number, String name, String route, String color, String status, String statusLabel,
        String summary, String updatedAgo, List<LineAdvisoryDto> advisories
    ) {}

    /** A GO/UP advisory as its line lists it: the notice's title and text, with its window when dated. */
    public record LineAdvisoryDto(
        String id, String title, String description, OffsetDateTime startAt, OffsetDateTime endAt,
        OffsetDateTime updatedAt
    ) {}
}
