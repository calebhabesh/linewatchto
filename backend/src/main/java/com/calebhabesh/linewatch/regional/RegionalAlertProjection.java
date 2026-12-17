package com.calebhabesh.linewatch.regional;

import java.time.Instant;
import java.util.List;

/** Projects a retained service window at read time; ingestion time is not service time. */
final class RegionalAlertProjection {
    private RegionalAlertProjection() {}

    /**
     * What riders are shown now. Planned work is upcoming until its window starts, then a suspension that
     * stays planned work. An incident's closure or delay is shown from its start; a closure announced
     * before it starts is an advisory until then, since an unplanned closure is never a Planned Closure.
     * Without a known start, anything is an advisory.
     */
    static RegionalNormalizedAlert at(RegionalNormalizedAlert alert, Instant now) {
        if (alert.activePeriodEnd() != null && !now.isBefore(alert.activePeriodEnd().toInstant())) return null;
        if ("advisory".equals(alert.impactKind())) return alert;
        if (alert.activePeriodStart() == null) return alert.shownAs("advisory", null, List.of());
        boolean planned = "planned-closure".equals(alert.impactKind());
        if (now.isBefore(alert.activePeriodStart().toInstant())) {
            if (planned) return alert;
            return "suspension".equals(alert.impactKind())
                ? alert.shownAs("advisory", alert.activePeriodStart(), List.of()) : null;
        }
        return planned ? alert.shownAs("suspension", alert.activePeriodStart(), alert.affectedSegmentIds()) : alert;
    }
}
