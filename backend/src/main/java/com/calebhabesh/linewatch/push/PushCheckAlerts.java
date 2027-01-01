package com.calebhabesh.linewatch.push;

import com.calebhabesh.linewatch.alert.TtcDashboardReadModel;
import com.calebhabesh.linewatch.regional.RegionalNormalizedAlert;
import java.util.List;
import java.util.Optional;
import java.util.function.Supplier;
import org.springframework.util.function.SingletonSupplier;

/**
 * The alerts a group of accounts in one push check is judged against. Each network is read once, when
 * an account first needs it; a read that fails is tried again by the next account. Freshness comes from
 * the same read, so alerts missing from a stale read are never taken as cleared.
 */
record PushCheckAlerts(
    Supplier<TtcDashboardReadModel> ttc,
    Supplier<Optional<List<RegionalNormalizedAlert>>> regional
) {
    static PushCheckAlerts readOnce(
        Supplier<TtcDashboardReadModel> ttc,
        Supplier<Optional<List<RegionalNormalizedAlert>>> regional
    ) {
        return new PushCheckAlerts(SingletonSupplier.of(ttc), SingletonSupplier.of(regional));
    }

    boolean freshForLine(String lineId) {
        return PushCandidateResolver.isRegionalLine(lineId) ? regional.get().isPresent() : ttc.get().dashboardLive();
    }
}
