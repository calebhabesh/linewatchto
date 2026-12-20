package com.calebhabesh.linewatch.streetcarposition;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class VehicleOccupancyTest {

    @Test
    void namesTheTtcsThreeLevelsInRidersWords() {
        assertThat(VehicleOccupancy.fromStatus("EMPTY")).isEqualTo("not-busy");
        assertThat(VehicleOccupancy.fromStatus("FEW_SEATS_AVAILABLE")).isEqualTo("few-seats");
        assertThat(VehicleOccupancy.fromStatus("FULL")).isEqualTo("full");
    }

    @Test
    void leavesOutLevelsTheTtcDoesNotPublishRatherThanGuessing() {
        assertThat(VehicleOccupancy.fromStatus(null)).isNull();
        assertThat(VehicleOccupancy.fromStatus("NO_DATA_AVAILABLE")).isNull();
        assertThat(VehicleOccupancy.fromStatus("STANDING_ROOM_ONLY")).isNull();
        assertThat(VehicleOccupancy.fromStatus("MANY_SEATS_AVAILABLE")).isNull();
    }
}
