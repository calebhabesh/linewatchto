package com.calebhabesh.linewatch.account;

import com.calebhabesh.linewatch.regional.RegionalActiveSchedule;
import org.springframework.stereotype.Component;

/**
 * Lets requests that route GO/UP commutes wait for the first timetable read after a restart before they open a
 * transaction. Waiting inside one holds a database connection each, and a dozen riders would leave none for
 * anyone else. Returns at once when a timetable is held.
 */
@Component
public class CommuteTimetableGate {
    private final RegionalActiveSchedule activeSchedule;
    private final SavedCommuteRepository commuteRepository;

    public CommuteTimetableGate(RegionalActiveSchedule activeSchedule, SavedCommuteRepository commuteRepository) {
        this.activeSchedule = activeSchedule;
        this.commuteRepository = commuteRepository;
    }

    /** For the account's saved commutes; one with only TTC commutes never waits. */
    public void awaitFor(AccountEntity account) {
        if (!activeSchedule.held() && commuteRepository.existsByAccountIdAndNetworkIdNot(account.getId(), "ttc")) {
            activeSchedule.current();
        }
    }

    /** For a commute about to be saved, on either network. */
    public void await() {
        if (!activeSchedule.held()) activeSchedule.current();
    }
}
