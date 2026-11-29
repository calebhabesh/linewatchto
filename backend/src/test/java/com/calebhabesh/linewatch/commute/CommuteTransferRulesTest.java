package com.calebhabesh.linewatch.commute;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.calebhabesh.linewatch.regional.RegionalNetworkCatalog;
import java.io.IOException;
import java.io.StringReader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

class CommuteTransferRulesTest {
    private final CommuteTransferRules rules = new CommuteTransferRules();

    @Test
    void stGeorgeUniversityToBloorCorrectsTheFeedsElevatorDetour() {
        var transfer = new CommuteTransferRules.Transfer("ttc", "st-george", "line-1", "southbound", "line-2", "westbound");

        assertThat(rules.match(transfer, true)).hasValueSatisfying(rule -> {
            assertThat(rule.walkSeconds()).isEqualTo(30);
            assertThat(rule.source()).isEqualTo("reviewed-estimate");
        });
        // Bloor to University is published correctly: no correction.
        assertThat(rules.match(new CommuteTransferRules.Transfer(
            "ttc", "st-george", "line-2", "westbound", "line-1", "northbound"), true)).isEmpty();
    }

    @Test
    void spadinaCarriesARouteChoicePenaltyBesideItsWalk() {
        var transfer = new CommuteTransferRules.Transfer("ttc", "spadina", "line-2", "eastbound", "line-1", "northbound");

        assertThat(rules.match(transfer, false)).hasValueSatisfying(rule -> assertThat(rule.walkSeconds()).isEqualTo(180));
        assertThat(rules.penaltySeconds(transfer)).isEqualTo(180);
        assertThat(rules.penaltySeconds(new CommuteTransferRules.Transfer(
            "ttc", "bloor-yonge", "line-2", "eastbound", "line-1", "southbound"))).isZero();
    }

    @Test
    void unionKeepsMetrolinxsPublishedMinimumBetweenGoTrainsAndLongerForUp() {
        var goToGo = new CommuteTransferRules.Transfer("regional", "union", "regional-lw", "*", "regional-le", "*");
        var upToGo = new CommuteTransferRules.Transfer("regional", "union", "regional-up", "*", "regional-le", "*");
        var elsewhere = new CommuteTransferRules.Transfer("regional", "bloor", "regional-up", "*", "regional-ki", "*");

        assertThat(rules.match(goToGo, false).orElseThrow().source()).isEqualTo("metrolinx-gtfs-transfers");
        assertThat(rules.match(goToGo, false).orElseThrow().walkSeconds()).isEqualTo(300);
        assertThat(rules.match(upToGo, false).orElseThrow().walkSeconds()).isEqualTo(480);
        assertThat(rules.match(elsewhere, false).orElseThrow().stationId()).isEqualTo("*");
    }

    @Test
    void everyRuleNamesAMappedStationAndLine() throws IOException {
        Set<String> ttcStations = new HashSet<>();
        Set<String> ttcLines = Set.of("line-1", "line-2", "line-4", "line-5", "line-6");
        // Station-line seed rows: ('spadina', 'line-1', ...).
        Pattern station = Pattern.compile("\\('([a-z0-9_]+(?:-[a-z0-9_]+)*)',\\s*'line-[1-6]'");
        try (Stream<Path> migrations = Files.list(migrationDirectory())) {
            for (Path migration : migrations.toList()) {
                Matcher matcher = station.matcher(Files.readString(migration));
                while (matcher.find()) {
                    ttcStations.add(matcher.group(1));
                }
            }
        }
        Set<String> regionalStations = new HashSet<>();
        RegionalNetworkCatalog.stations().forEach(summary -> regionalStations.add(summary.id()));
        Set<String> regionalLines = new HashSet<>();
        RegionalNetworkCatalog.routes().forEach(route -> regionalLines.add(route.id()));

        assertThat(ttcStations).contains("spadina", "st-george", "kennedy");
        for (CommuteTransferRules.Rule rule : rules.rules()) {
            boolean ttc = "ttc".equals(rule.networkId());
            Set<String> stations = ttc ? ttcStations : regionalStations;
            Set<String> lines = ttc ? ttcLines : regionalLines;
            assertThat("*".equals(rule.stationId()) || stations.contains(rule.stationId())).as(rule.toString()).isTrue();
            assertThat("*".equals(rule.fromLineId()) || lines.contains(rule.fromLineId())).as(rule.toString()).isTrue();
            assertThat("*".equals(rule.toLineId()) || lines.contains(rule.toLineId())).as(rule.toString()).isTrue();
            assertThat(rule.note()).as(rule.toString()).isNotBlank();
        }
    }

    @Test
    void rejectsRowsThatWouldSilentlyMisroute() {
        String header = "network_id,station_id,from_line_id,from_direction,to_line_id,to_direction,walk_seconds,route_penalty_seconds,replaces_feed,source,note\n";

        assertThatThrownBy(() -> CommuteTransferRules.parse(new StringReader(header
            + "ttc,*,*,*,*,*,120,0,false,guess,\"x\"\n"
            + "regional,*,*,*,*,*,300,0,false,reviewed-estimate,\"x\"\n")))
            .hasMessageContaining("unknown source");
        assertThatThrownBy(() -> CommuteTransferRules.parse(new StringReader(header
            + "ttc,spadina,line-1,*,line-2,*,180,0,false,reviewed-estimate,\"x\"\n")))
            .hasMessageContaining("default");
        assertThatThrownBy(() -> CommuteTransferRules.parse(new StringReader(header
            + "ttc,*,*,up,*,*,120,0,false,reviewed-estimate,\"x\"\n")))
            .hasMessageContaining("direction");
    }

    private static Path migrationDirectory() {
        Path backendRelative = Path.of("src/main/resources/db/migration");
        return Files.isDirectory(backendRelative) ? backendRelative : Path.of("backend/src/main/resources/db/migration");
    }
}
