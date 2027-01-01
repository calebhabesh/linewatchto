package com.calebhabesh.linewatch.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class SavedCommuteControllerTest {
    private final SavedCommuteController controller = new SavedCommuteController(
        mock(AccountService.class),
        mock(SavedCommuteService.class)
    );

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
