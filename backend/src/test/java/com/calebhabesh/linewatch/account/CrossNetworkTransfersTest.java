package com.calebhabesh.linewatch.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.calebhabesh.linewatch.regional.RegionalNetworkCatalog;
import java.io.IOException;
import java.io.InputStream;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;

class CrossNetworkTransfersTest {
    @Test
    void everyPointJoinsAGoUpStationToASeededTtcStation() throws IOException {
        String seed;
        try (InputStream input = getClass().getResourceAsStream("/db/migration/V1__station_detail_seed.sql")) {
            seed = new String(input.readAllBytes(), StandardCharsets.UTF_8);
        }
        assertThat(CrossNetworkTransfers.points()).isNotEmpty().allSatisfy(point -> {
            assertThat(RegionalNetworkCatalog.station(point.regionalStationId())).isPresent();
            assertThat(seed).contains("'" + point.ttcStationId() + "'");
            assertThat(point.stationId("regional")).isEqualTo(point.regionalStationId());
            assertThat(point.stationId("ttc")).isEqualTo(point.ttcStationId());
        });
    }

    @Test
    void stationIdsAreNeverPairedByName() {
        // Eglinton GO (Scarborough) and TTC Eglinton (Yonge) are different places; Bloor GO meets Dundas West.
        assertThat(CrossNetworkTransfers.points()).noneMatch(point -> point.regionalStationId().equals("eglinton"));
        assertThat(CrossNetworkTransfers.point("bloor-dundas-west")).hasValueSatisfying(point -> {
            assertThat(point.regionalStationId()).isEqualTo("bloor");
            assertThat(point.ttcStationId()).isEqualTo("dundas-west");
        });
    }

    @Test
    void streetWalksCarryARouteChoicePenalty() {
        assertThat(CrossNetworkTransfers.points()).filteredOn(CrossNetworkTransfers.Point::outdoor)
            .extracting(CrossNetworkTransfers.Point::id)
            .containsExactly("bloor-dundas-west", "danforth-main-street");
        assertThat(CrossNetworkTransfers.points()).allSatisfy(point ->
            assertThat(point.routePenaltySeconds() > 0).isEqualTo(point.outdoor()));
    }

    @Test
    void rejectsAnUnknownGoUpStationOrDuplicateId() {
        String header = "id,name,regional_station_id,ttc_station_id,walk_seconds,outdoor,route_penalty_seconds,source,note\n";
        assertThatThrownBy(() -> CrossNetworkTransfers.parse(new StringReader(header
            + "x,X,nowhere,union,60,false,0,reviewed-estimate,note\n")))
            .hasMessageContaining("unknown GO/UP station");
        assertThatThrownBy(() -> CrossNetworkTransfers.parse(new StringReader(header
            + "x,X,union,union,60,false,0,reviewed-estimate,note\nx,X,kipling,kipling,60,false,0,reviewed-estimate,note\n")))
            .hasMessageContaining("Duplicate");
    }
}
