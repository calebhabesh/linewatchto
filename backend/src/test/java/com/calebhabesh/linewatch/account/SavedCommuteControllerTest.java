package com.calebhabesh.linewatch.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class SavedCommuteControllerTest {
    private final AccountService accountService = mock(AccountService.class);
    private final SavedCommuteService savedCommuteService = mock(SavedCommuteService.class);
    private final CommuteTimetableGate timetableGate = mock(CommuteTimetableGate.class);
    private final SavedCommuteController controller =
        new SavedCommuteController(accountService, savedCommuteService, timetableGate);
    private final AccountEntity account = AccountEntity.create("user_1", "rider@example.com", "Rider", "$2a$hash", false, Instant.parse("2026-06-05T14:00:00Z"));

    @Test
    void duplicateNameResponseIncludesConflictCodeAndFormMessage() {
        var response = controller.handleAccountException(new AccountException(
            org.springframework.http.HttpStatus.CONFLICT,
            "commute_name_exists",
            "Commute name already exists. Choose a different name."
        ));
        assertThat(response.getStatusCode()).isEqualTo(org.springframework.http.HttpStatus.CONFLICT);
        assertThat(response.getBody()).isEqualTo(new AccountErrorResponse(
            "commute_name_exists",
            "Commute name already exists. Choose a different name."
        ));
    }

    @Test
    void listUsesCurrentSessionAccount() {
        AccountResponses.SavedCommuteListResponse expected = new AccountResponses.SavedCommuteListResponse(List.of());
        when(accountService.requireAccount("raw-token")).thenReturn(account);
        when(savedCommuteService.list(account)).thenReturn(expected);

        AccountResponses.SavedCommuteListResponse response = controller.list("raw-token");

        assertThat(response).isEqualTo(expected);
        var order = org.mockito.Mockito.inOrder(timetableGate, savedCommuteService);
        order.verify(timetableGate).awaitFor(account);
        order.verify(savedCommuteService).list(account);
    }

    @Test
    void deleteUsesCurrentSessionAccount() {
        when(accountService.requireAccount("raw-token")).thenReturn(account);

        controller.delete("raw-token", "commute_1");

        verify(savedCommuteService).delete(account, "commute_1");
    }

    @Test
    void updateNotificationRuleUsesCurrentSessionAccount() {
        SavedCommuteService.SavedCommuteNotificationRuleRequest request =
            new SavedCommuteService.SavedCommuteNotificationRuleRequest(
                true,
                62,
                8 * 60,
                9 * 60,
                true,
                false,
                new SavedCommuteService.SavedCommuteNotificationEventTypesRequest(
                    true,
                    true,
                    false,
                    true,
                    true
                )
            );
        AccountResponses.SavedCommuteResponse expected = new AccountResponses.SavedCommuteResponse(
            "commute_1",
            "Morning commute",
            "queen",
            "Queen",
            "bloor-yonge",
            "Bloor-Yonge",
            "Queen -> Bloor-Yonge",
            false,
            null,
            null,
            null,
            null,
            new AccountResponses.SavedCommuteNotificationRuleResponse(
                true,
                62,
                480,
                540,
                true,
                false,
                new AccountResponses.SavedCommuteNotificationEventTypesResponse(
                    true,
                    true,
                    false,
                    true,
                    true
                )
            ),
            Instant.parse("2026-06-05T14:00:00Z"),
            Instant.parse("2026-06-05T14:30:00Z")
        );
        when(accountService.requireAccount("raw-token")).thenReturn(account);
        when(savedCommuteService.updateNotificationRule(account, "commute_1", request)).thenReturn(expected);

        AccountResponses.SavedCommuteResponse response = controller.updateNotificationRule("raw-token", "commute_1", request);

        assertThat(response).isEqualTo(expected);
        verify(savedCommuteService).updateNotificationRule(account, "commute_1", request);
    }

    @Test
    void requestBodiesBindTheViaStationThroughTheCanonicalConstructor() {
        JsonMapper mapper = JsonMapper.builder().findAndAddModules().build();

        var create = mapper.readValue("""
            {"originStationId":"dupont","destinationStationId":"bathurst","networkId":"ttc","viaStationId":"spadina"}
            """, SavedCommuteService.CreateSavedCommuteRequest.class);
        var update = mapper.readValue("""
            {"label":"Work","viaStationId":""}
            """, SavedCommuteService.UpdateSavedCommuteRequest.class);
        var untouched = mapper.readValue("""
            {"label":"Work"}
            """, SavedCommuteService.UpdateSavedCommuteRequest.class);

        assertThat(create.viaStationId()).isEqualTo("spadina");
        assertThat(create.networkId()).isEqualTo("ttc");
        // An empty value clears the via station; an absent one keeps it.
        assertThat(update.viaStationId()).isEmpty();
        assertThat(untouched.viaStationId()).isNull();
    }

    @Test
    void requestBodiesBindEachEndsNetworkAndTheTransferPoint() {
        JsonMapper mapper = JsonMapper.builder().findAndAddModules().build();

        var create = mapper.readValue("""
            {"originStationId":"milton","originNetworkId":"regional","destinationStationId":"dundas",
             "destinationNetworkId":"ttc","transferPointId":"kipling"}
            """, SavedCommuteService.CreateSavedCommuteRequest.class);
        var update = mapper.readValue("""
            {"label":"Work","originNetworkId":"ttc","destinationNetworkId":"ttc","transferPointId":""}
            """, SavedCommuteService.UpdateSavedCommuteRequest.class);
        var untouched = mapper.readValue("""
            {"label":"Work"}
            """, SavedCommuteService.UpdateSavedCommuteRequest.class);

        assertThat(create.originNetworkId()).isEqualTo("regional");
        assertThat(create.destinationNetworkId()).isEqualTo("ttc");
        assertThat(create.transferPointId()).isEqualTo("kipling");
        assertThat(create.networkId()).isNull();
        assertThat(update.originNetworkId()).isEqualTo("ttc");
        // An empty transfer picks the fastest; an absent one keeps a transfer the rider picked.
        assertThat(update.transferPointId()).isEmpty();
        assertThat(untouched.transferPointId()).isNull();
        assertThat(untouched.originNetworkId()).isNull();
    }
}
