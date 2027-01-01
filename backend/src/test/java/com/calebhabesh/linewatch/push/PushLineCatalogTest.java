package com.calebhabesh.linewatch.push;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class PushLineCatalogTest {
    @Test
    void usesAvailableLineNumberWithoutInventingAnUnknownLineName() {
        assertThat(PushLineCatalog.identity("line-3", "3")).isEqualTo("Line 3");
        assertThat(PushLineCatalog.identity("unknown", null)).isEqualTo("TTC");
    }
}
