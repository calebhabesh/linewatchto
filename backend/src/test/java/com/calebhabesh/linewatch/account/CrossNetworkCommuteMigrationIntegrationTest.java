package com.calebhabesh.linewatch.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

/** V100: cross-network commutes name each end's network and one transfer point; others name none. */
class CrossNetworkCommuteMigrationIntegrationTest {
    @Test
    void acceptsCrossNetworkRowsOnlyWithBothNetworksAndATransferPoint() {
        String url = System.getProperty("spring.datasource.url", System.getenv().getOrDefault(
            "SPRING_DATASOURCE_URL", "jdbc:postgresql://127.0.0.1:5434/linewatch_test"));
        var address = java.net.URI.create(url.substring("jdbc:".length()));
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(address.getHost(), address.getPort()), 1000);
        } catch (Exception exception) {
            Assumptions.abort("PostgreSQL test database is unavailable");
        }
        var ds = new DriverManagerDataSource(
            url,
            System.getProperty("spring.datasource.username", System.getenv().getOrDefault("SPRING_DATASOURCE_USERNAME", "linewatch")),
            System.getProperty("spring.datasource.password", System.getenv().getOrDefault("SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password"))
        );
        Flyway.configure().dataSource(ds).load().migrate();
        var jdbc = new NamedParameterJdbcTemplate(ds);
        var transactions = new TransactionTemplate(new DataSourceTransactionManager(ds));

        transactions.executeWithoutResult(transaction -> {
            transaction.setRollbackOnly();
            jdbc.update("""
                insert into accounts (id, email, display_name, created_at)
                values ('acct_v100', 'v100@example.test', 'V100', now())
                """, Map.of());
            insert(jdbc, "c_ttc", "ttc", "finch", "union", null, null, null);
            insert(jdbc, "c_cross", "cross", "milton", "dundas", "regional", "ttc", "union");
            assertThat(jdbc.queryForObject("""
                select origin_network_id || '>' || destination_network_id || '@' || transfer_point_id || ':' || transfer_point_chosen
                from saved_commutes where id = 'c_cross'
                """, Map.of(), String.class)).isEqualTo("regional>ttc@union:false");
        });

        for (Object[] invalid : new Object[][] {
            {"cross", "regional", "regional", "union"},
            {"cross", "regional", "ttc", null},
            {"cross", null, "ttc", "union"},
            {"ttc", "regional", "ttc", null},
            {"ttc", null, null, "union"},
            {"cross", "regional", "bus", "union"},
        }) {
            assertThatThrownBy(() -> transactions.executeWithoutResult(transaction -> {
                transaction.setRollbackOnly();
                jdbc.update("""
                    insert into accounts (id, email, display_name, created_at)
                    values ('acct_v100', 'v100@example.test', 'V100', now())
                    """, Map.of());
                insert(jdbc, "c_bad", (String) invalid[0], "milton", "dundas",
                    (String) invalid[1], (String) invalid[2], (String) invalid[3]);
            })).isInstanceOf(DataIntegrityViolationException.class);
        }
    }

    private static void insert(
        NamedParameterJdbcTemplate jdbc, String id, String networkId, String origin, String destination,
        String originNetworkId, String destinationNetworkId, String transferPointId
    ) {
        var params = new java.util.HashMap<String, Object>();
        params.put("id", id);
        params.put("network", networkId);
        params.put("origin", origin);
        params.put("destination", destination);
        params.put("originNetwork", originNetworkId);
        params.put("destinationNetwork", destinationNetworkId);
        params.put("transfer", transferPointId);
        jdbc.update("""
            insert into saved_commutes (
                id, account_id, label, network_id, origin_station_id, destination_station_id,
                origin_network_id, destination_network_id, transfer_point_id, created_at, updated_at
            ) values (
                :id, 'acct_v100', :id, :network, :origin, :destination,
                :originNetwork, :destinationNetwork, :transfer, now(), now()
            )
            """, params);
    }
}
