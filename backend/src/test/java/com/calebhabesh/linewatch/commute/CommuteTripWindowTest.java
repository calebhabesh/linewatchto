package com.calebhabesh.linewatch.commute;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class CommuteTripWindowTest {
    private static final int WEEKDAYS = 62;
    private static final int FRIDAY = 32;
    private static final int SATURDAY = 64;

    @Test
    void aLaterPartOfATripIsRiddenLaterBySeconds() {
        CommuteTripWindow window = new CommuteTripWindow(WEEKDAYS, 6 * 60 + 30, 9 * 60 + 30);

        assertThat(window.shiftedBy(3600 + 420)).isEqualTo(new CommuteTripWindow(WEEKDAYS, 7 * 60 + 37, 10 * 60 + 37));
        assertThat(window.shiftedBy(0)).isSameAs(window);
        assertThat(window.shiftedBy(-60)).isSameAs(window);
    }

    @Test
    void aStartPushedPastMidnightMovesToTheNextDay() {
        CommuteTripWindow lateFriday = new CommuteTripWindow(FRIDAY, 23 * 60, 23 * 60 + 45);

        assertThat(lateFriday.shiftedBy(90 * 60)).isEqualTo(new CommuteTripWindow(SATURDAY, 30, 75));
        // Saturday wraps to Sunday.
        assertThat(new CommuteTripWindow(SATURDAY, 23 * 60, 30).shiftedBy(3600))
            .isEqualTo(new CommuteTripWindow(1, 0, 90));
    }

    @Test
    void anAllDayWindowStaysAllDay() {
        CommuteTripWindow allDay = new CommuteTripWindow(WEEKDAYS, null, null);

        assertThat(allDay.shiftedBy(7200)).isSameAs(allDay);
    }
}
