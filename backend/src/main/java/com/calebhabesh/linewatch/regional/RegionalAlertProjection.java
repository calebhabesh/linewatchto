package com.calebhabesh.linewatch.regional;

import java.time.Instant;
import java.util.List;

/** Projects a retained service window at read time; ingestion time is not service time. */
final class RegionalAlertProjection {
    private RegionalAlertProjection() {}

    /**
     * What riders are shown now. Planned work is upcoming until its window starts, then a suspension that
     * stays planned work. An incident's closure or delay is shown from its start; an incident announced
     * before it starts is never shown as a Planned Closure. Legacy advisories and alerts without a start
     * time are hidden.
     */
    static RegionalNormalizedAlert at(RegionalNormalizedAlert alert, Instant now) {
        if (alert.activePeriodEnd() != null && !now.isBefore(alert.activePeriodEnd().toInstant())) return null;
        if ("advisory".equals(alert.impactKind()) || alert.activePeriodStart() == null) return null;
        boolean planned = "planned-closure".equals(alert.impactKind());
        if (now.isBefore(alert.activePeriodStart().toInstant())) {
            return planned ? alert : null;
        }
        return planned ? alert.shownAs("suspension", alert.activePeriodStart(), alert.affectedSegmentIds()) : alert;
    }
}
