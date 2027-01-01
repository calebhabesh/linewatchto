package com.calebhabesh.linewatch.account;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.calebhabesh.linewatch.regional.RegionalActiveSchedule;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class CommuteTimetableGateTest {
    private final RegionalActiveSchedule activeSchedule = mock(RegionalActiveSchedule.class);
    private final SavedCommuteRepository commutes = mock(SavedCommuteRepository.class);
    private final CommuteTimetableGate gate = new CommuteTimetableGate(activeSchedule, commutes);
    private final AccountEntity account = AccountEntity.create(
        "user_1", "rider@example.com", "Rider", "$2a$hash", false, Instant.parse("2026-06-05T14:00:00Z"));

    @Test
    void onlyAccountsWithGoOrUpCommutesWaitForTheFirstTimetable() {
        gate.awaitFor(account);
        verify(activeSchedule, never()).current();

        when(commutes.existsByAccountIdAndNetworkIdNot("user_1", "ttc")).thenReturn(true);
        gate.awaitFor(account);
        verify(activeSchedule).current();
    }

    @Test
    void costsNothingOnceATimetableIsHeld() {
        when(activeSchedule.held()).thenReturn(true);
        gate.awaitFor(account);
        gate.await();
        verify(activeSchedule, never()).current();
        verifyNoInteractions(commutes);
    }
}
