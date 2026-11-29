package com.calebhabesh.linewatch.regional;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class RegionalReadingEvidenceTest {
    private static final RegionalAlertExtractionInput KITCHENER = new RegionalAlertExtractionInput("go-530816",
        List.of("regional-ki"), "Nov. 14-15: Service adjustments",
        "On Saturday, Nov. 14 and Sunday, Nov. 15, GO trains will run between Mount Pleasant and Mount Dennis GO.There "
            + "will be select GO buses running between Stratford or Kitchener GO and Hwy 407 Bus Terminal.There will be no "
            + "GO Transit service at Bloor GO.Service will be adjusted on Friday, Nov. 13.", List.of("bloor"));
    private static final RegionalAlertExtractionInput STOUFFVILLE = new RegionalAlertExtractionInput("go-534591",
        List.of("regional-st"), "Dec. 12 and 13: Service adjustments",
        "On Saturday, Dec. 12 and Sunday, Dec. 13, planned construction is taking place on the Stouffville line. GO trains "
            + "will run between Old Elm/Mount Joy GO and Scarborough GO. Lakeshore East hourly train service to Union "
            + "Station will be available at Scarborough GO.", List.of());

    @Test
    void acceptsRunningSectionsTheNoticeStatesWhateverItsSpacing() {
        // "Mount Dennis GO.There" runs two sentences together; the quote may add the missing space.
        assertThat(check(KITCHENER, """
            {"effect":"no-service","scope":"segment-span","runningSections":[{"from":"mount-pleasant","to":"mount-dennis",
             "quote":"GO trains will run between Mount Pleasant and Mount Dennis GO. "}],"spans":[],
             "replacement":"go-bus","confidence":"high"}
            """)).isNull();
        // Scarborough stands for Kennedy on the Stouffville line; Old Elm is one of the alternative ends.
        assertThat(check(STOUFFVILLE, """
            {"effect":"no-service","scope":"segment-span","runningSections":[{"from":"old-elm","to":"kennedy",
             "quote":"GO trains will run between Old Elm/Mount Joy GO and Scarborough GO"}],"confidence":"high"}
            """)).isNull();
    }

    @Test
    void readsAVerblessClauseByItsSentenceAndAWholeLineClosureByTheLineItNames() {
        RegionalAlertExtractionInput lakeshore = new RegionalAlertExtractionInput("go-528075", List.of("regional-lw"),
            "Oct. 17-18: Lakeshore West service adjustments", "GO trains will run between Niagara Falls GO and "
                + "Aldershot GO, and between Oakville GO and Union Station. There will be no GO train service between "
                + "Aldershot and Oakville GO.", List.of());
        assertThat(check(lakeshore, """
            {"effect":"no-service","scope":"segment-span","runningSections":[
              {"from":"niagara-falls","to":"aldershot","quote":"GO trains will run between Niagara Falls GO and Aldershot GO"},
              {"from":"oakville","to":"union","quote":"and between Oakville GO and Union Station"}],"confidence":"high"}
            """)).isNull();
        RegionalAlertExtractionInput stouffville = new RegionalAlertExtractionInput("go-526594", List.of("regional-st"),
            "Sept. 26-27: Stouffville line service adjustments", "On Sept. 26 and 27, GO buses replace train service, on "
                + "the Stouffville line, due to planned construction.", List.of());
        assertThat(check(stouffville, """
            {"effect":"no-service","scope":"segment-span","spans":[{"from":"old-elm","to":"union",
             "quote":"GO buses replace train service, on the Stouffville line"}],"confidence":"high"}
            """)).isNull();
        // Naming the line supports the whole line only, not a part of it.
        assertThat(check(stouffville, """
            {"effect":"no-service","scope":"segment-span","spans":[{"from":"old-elm","to":"unionville",
             "quote":"GO buses replace train service, on the Stouffville line"}],"confidence":"high"}
            """)).isEqualTo("span-quote-missing-station");
    }

    @Test
    void rejectsPlacesTheNoticeDoesNotState() {
        // Nov. 14-15: closed between Georgetown and Kitchener, a station the notice never names.
        assertThat(check(KITCHENER, """
            {"effect":"no-service","scope":"segment-span","spans":[{"from":"georgetown","to":"kitchener",
             "quote":"no GO train service between Georgetown and Kitchener"}],"confidence":"high"}
            """)).isEqualTo("span-quote-not-in-notice");
        assertThat(check(KITCHENER, """
            {"effect":"delay","scope":"segment-span","spans":[{"from":"georgetown","to":"kitchener",
             "quote":"select GO buses running between Stratford or Kitchener GO"}],"confidence":"high"}
            """)).isEqualTo("span-quote-missing-station");
        // The same weekend closed at the bus stops: those words say where buses run, not where trains stop.
        assertThat(check(KITCHENER, """
            {"effect":"no-service","scope":"segment-span","spans":[{"from":"kitchener","to":"stratford",
             "quote":"There will be select GO buses running between Stratford or Kitchener GO and Hwy 407 Bus Terminal"}],
             "confidence":"high"}
            """)).isEqualTo("span-quote-not-closed");
        assertThat(check(KITCHENER, """
            {"effect":"no-service","scope":"segment-span","runningSections":[{"from":"stratford","to":"kitchener",
             "quote":"select GO buses running between Stratford or Kitchener GO"}],"confidence":"high"}
            """)).isEqualTo("running-quote-not-running");
        // Dec. 12-13: the running section itself read as closed.
        assertThat(check(STOUFFVILLE, """
            {"effect":"no-service","scope":"segment-span","spans":[{"from":"old-elm","to":"kennedy",
             "quote":"GO trains will run between Old Elm/Mount Joy GO and Scarborough GO"}],"confidence":"high"}
            """)).isEqualTo("span-quote-not-closed");
        assertThat(check(STOUFFVILLE, """
            {"effect":"no-service","scope":"segment-span","spans":[{"from":"union","to":"kennedy",
             "quote":"There will be no GO train service between Union and Kennedy"}],"confidence":"high"}
            """)).isEqualTo("span-quote-not-in-notice");
    }

    @Test
    void listsStationsByTheirOwnWordsOrMetrolinxsTags() {
        assertThat(check(KITCHENER, """
            {"effect":"no-service","scope":"listed-stations","listedStations":[{"station":"bloor",
             "quote":"No GO train service at this station."}],"confidence":"high"}
            """)).isNull();
        assertThat(check(KITCHENER, """
            {"effect":"no-service","scope":"listed-stations","listedStations":[{"station":"weston",
             "quote":"There will be no GO Transit service at Bloor GO"}],"confidence":"high"}
            """)).isEqualTo("listed-quote-missing-station");
    }

    private static String check(RegionalAlertExtractionInput input, String json) {
        JsonNode reply = JsonMapper.builder().build().readTree(json);
        RegionalAlertExtraction.Validation validation = RegionalAlertExtraction.validate(reply, input);
        assertThat(validation.valid()).as(validation.rejection()).isTrue();
        return RegionalReadingEvidence.check(reply, validation.extraction(), input);
    }
}
