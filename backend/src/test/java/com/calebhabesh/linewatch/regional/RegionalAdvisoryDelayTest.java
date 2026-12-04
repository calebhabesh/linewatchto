package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** Advisories as Metrolinx published them, September to December 2026. */
class RegionalAdvisoryDelayTest {
    @Test
    void incidentsThatHoldOrSlowTrainsAreDelays() {
        assertThat(reported("Lakeshore East - Signal issue at Guildwood GO",
            "Service timing or scope unverified. There is a signal issue at Guildwood GO. Repair personnel are working on "
                + "the problem, but there will be delays between 10 to 15 minutes until the situation is resolved.",
            "regional-le")).isTrue();
        assertThat(reported("Milton – Railway Crossing Issue",
            "All trains travelling through the area are estimated to arrive at their destination 5 minutes later than usual.",
            "regional-mi")).isTrue();
        assertThat(reported("Milton line – Vehicle strike",
            "We have received a report that a train has struck a vehicle east of Lisgar GO. Trains will not be able to move "
                + "through the area until given permission.", "regional-mi")).isTrue();
        assertThat(reported("Milton line - Person struck by a train",
            "A person has been struck by a train at Lisgar GO. Trains cannot move through the area until a full "
                + "investigation is completed.", "regional-mi")).isTrue();
        assertThat(reported("UP Express - Longer wait time between trains",
            "You may have an up to 30 minute wait between UP trains until 5:30 PM due to an equipment issue.",
            "regional-up")).isTrue();
    }

    @Test
    void generalNoticesAndOneTrainChangesAreNot() {
        assertThat(reported("Ride into the new year with FREE service and special train service",
            "Scope and effect uncertain. We’ve added special late-night train service to help you get to and from your "
                + "celebrations safely.", "regional-le")).isFalse();
        assertThat(reported("Streetsville GO - Designated permit parking starting November 1",
            "A section of the parking lot has been designated for permit parking.", "regional-mi")).isFalse();
        assertThat(reported("Train trip modified - Confederation GO 5:50 AM - Union Station 7:17 AM",
            "The Confederation GO 5:50 AM - Union Station 7:17 AM train will end at Burlington GO due to a track "
                + "equipment issue.", "regional-lw")).isFalse();
        assertThat(reported("Nov. 30 – Dec. 13: Service Adjustment",
            "Trains will arrive and depart up to two minutes earlier or later than regularly scheduled.",
            "regional-le")).isFalse();
    }

    @Test
    void endingsPlannedDatesAndOtherLinesAreNot() {
        assertThat(reported("Final - Richmond Hill – Signal issue resolved",
            "Residual delays possible. The signal issue south of Langstaff GO has been resolved.", "regional-rh")).isFalse();
        assertThat(reported("Kitchener - Service resumes",
            "Trains have resumed service. Expect residual delays as we get back to our regular schedule.",
            "regional-ki")).isFalse();
        assertThat(reported("Dec. 5-6: Service adjustments", "Expect delays of up to 10 minutes.", "regional-lw")).isFalse();
        // Tagged Barrie for its riders, but about Lakeshore East.
        assertThat(reported("Lakeshore East - Signal issue", "There will be delays of up to 10 minutes near Rouge Hill GO.",
            "regional-br")).isFalse();
        assertThat(reported("Lakeshore East - Signal issue", "There will be delays of up to 10 minutes near Rouge Hill GO.",
            "regional-le")).isTrue();
        assertThat(reported(null, null, "regional-le")).isFalse();
    }

    private static boolean reported(String title, String description, String lineId) {
        return RegionalAdvisoryDelay.reported(title, description, lineId);
    }
}
