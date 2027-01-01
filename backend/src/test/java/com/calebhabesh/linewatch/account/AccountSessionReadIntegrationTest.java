package com.calebhabesh.linewatch.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.calebhabesh.linewatch.LinewatchApplication;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.hibernate.resource.jdbc.spi.StatementInspector;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.server.servlet.context.ServletWebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/** How signed-in requests read the session and account, over HTTP against PostgreSQL in a schema of its own. */
class AccountSessionReadIntegrationTest {
    private static final List<String> PROTECTED_READS =
        List.of("/api/account/stations", "/api/account/commutes", "/api/account/push/config");

    private static String url;
    private static String username;
    private static String password;
    private static String schema;
    private static ConfigurableApplicationContext context;
    private static int port;
    private static JdbcTemplate jdbc;
    private static AccountService accounts;

    private final HttpClient client = HttpClient.newHttpClient();
    private String accountId;
    private String token;

    @BeforeAll
    static void start() throws Exception {
        url = setting("spring.datasource.url", "SPRING_DATASOURCE_URL", "jdbc:postgresql://127.0.0.1:5434/linewatch_test");
        username = setting("spring.datasource.username", "SPRING_DATASOURCE_USERNAME", "linewatch");
        password = setting("spring.datasource.password", "SPRING_DATASOURCE_PASSWORD", "linewatch_dev_password");
        String name = "account_session_" + UUID.randomUUID().toString().replace("-", "");
        try {
            execute("CREATE SCHEMA " + name);
        } catch (SQLException exception) {
            Assumptions.abort("PostgreSQL test database is unavailable");
        }
        schema = name;
        context = new SpringApplicationBuilder(LinewatchApplication.class).run(
            "--server.port=0", "--management.server.port=0",
            "--spring.datasource.url=" + url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema + ",public",
            "--spring.datasource.username=" + username, "--spring.datasource.password=" + password,
            "--spring.flyway.default-schema=" + schema,
            "--spring.jpa.properties.hibernate.default_schema=" + schema,
            "--spring.jpa.properties.hibernate.session_factory.statement_inspector=" + RecordedSql.class.getName(),
            "--linewatch.ingestion.alerts.enabled=false", "--linewatch.ingestion.metrolinx.enabled=false",
            "--linewatch.arrivals.enabled=false", "--linewatch.arrivals.gtfs-import-enabled=false",
            "--linewatch.arrivals.gtfs-refresh-enabled=false", "--linewatch.regional.arrivals.enabled=false",
            "--linewatch.regional.arrivals.schedule-enabled=false", "--linewatch.regional.train-markers.enabled=false",
            "--linewatch.surface-arrivals.ttc-enabled=false", "--linewatch.surface-arrivals.regional-enabled=false",
            "--linewatch.station-notices.monitor.enabled=false", "--linewatch.performance.ttc.enabled=false",
            "--linewatch.push.enabled=false", "--linewatch.maintenance.cleanup.enabled=false",
            "--linewatch.cache.dashboard.enabled=false", "--linewatch.auth.rate-limit.enabled=false"
        );
        port = ((ServletWebServerApplicationContext) context).getWebServer().getPort();
        jdbc = context.getBean(JdbcTemplate.class);
        accounts = context.getBean(AccountService.class);
    }

    @AfterAll
    static void stop() throws Exception {
        if (context != null) context.close();
        if (schema != null) execute("DROP SCHEMA " + schema + " CASCADE");
    }

    @BeforeEach
    void signIn() {
        accountId = "user_" + UUID.randomUUID().toString().replace("-", "");
        token = "token-" + UUID.randomUUID();
        jdbc.update("insert into accounts (id, email, display_name, demo, created_at, email_verified_at) values (?, ?, 'Rider', false, now(), now())",
            accountId, accountId + "@example.test");
        addSession(token, accountId, Duration.ofDays(365));
        RecordedSql.STATEMENTS.clear();
    }

    @AfterEach
    void leaveRequest() {
        RequestContextHolder.resetRequestAttributes();
    }

    @Test
    void signedInReadsLoadTheSessionAndAccountInOneStatement() throws Exception {
        for (String path : PROTECTED_READS) {
            RecordedSql.STATEMENTS.clear();
            assertThat(get(path).statusCode()).as(path).isEqualTo(200);
            assertThat(accountStatements()).as(path).singleElement().asString().contains("user_sessions", "accounts");
        }
    }

    @Test
    void readsRejectRevokedExpiredUnverifiedAndDeletedAccountsOnTheNextRequest() throws Exception {
        assertEveryReadAnswers(200);
        jdbc.update("update accounts set email_verified_at = null where id = ?", accountId);
        assertEveryReadAnswers(401);
        jdbc.update("update accounts set email_verified_at = now() where id = ?", accountId);
        assertEveryReadAnswers(200);
        jdbc.update("update user_sessions set expires_at = now() - interval '1 second' where account_id = ?", accountId);
        assertEveryReadAnswers(401);
        jdbc.update("update user_sessions set expires_at = now() + interval '365 days' where account_id = ?", accountId);
        assertEveryReadAnswers(200);
        jdbc.update("delete from user_sessions where account_id = ?", accountId);
        assertEveryReadAnswers(401);
        addSession(token, accountId, Duration.ofDays(365));
        assertEveryReadAnswers(200);
        jdbc.update("delete from accounts where id = ?", accountId);
        assertEveryReadAnswers(401);
    }

    @Test
    void aWriteHeldOpenWhileItsSessionIsRevokedIsRejected() throws Exception {
        byte[] body = "{\"endpoint\":\"https://fcm.googleapis.com/fcm/send/x\"}".getBytes(StandardCharsets.UTF_8);
        try (Socket socket = new Socket("127.0.0.1", port)) {
            socket.setSoTimeout(10_000);
            var out = socket.getOutputStream();
            out.write(("POST /api/account/push/subscription/status HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
                + "Content-Type: application/json\r\nAuthorization: Bearer " + token + "\r\nContent-Length: " + body.length
                + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            out.flush();
            Instant deadline = Instant.now().plusSeconds(10);
            while (accountStatements().isEmpty() && Instant.now().isBefore(deadline)) Thread.sleep(5);
            assertThat(accountStatements()).as("the session was checked before the body arrived").isNotEmpty();
            jdbc.update("delete from user_sessions where account_id = ?", accountId);
            out.write(body);
            out.flush();
            assertThat(new String(socket.getInputStream().readAllBytes(), StandardCharsets.UTF_8)).startsWith("HTTP/1.1 401");
        }
    }

    @Test
    void aReadRenewsAnOldSessionOnceAndSendsOneCookie() throws Exception {
        jdbc.update("update user_sessions set expires_at = now() + interval '300 days' where account_id = ?", accountId);

        HttpResponse<String> renewed = get("/api/account/stations");

        assertThat(renewed.statusCode()).isEqualTo(200);
        assertThat(renewed.headers().allValues("set-cookie")).singleElement().asString().contains("Max-Age=31536000");
        assertThat(jdbc.queryForObject("select expires_at > now() + interval '364 days' from user_sessions where account_id = ?",
            Boolean.class, accountId)).isTrue();
        assertThat(get("/api/account/stations").headers().allValues("set-cookie")).isEmpty();
    }

    @Test
    void linkingGoogleSavesTheLoginTimeEvenWhenTheRequestAlreadyHoldsTheAccount() {
        enterProtectedRead();
        VerifiedGoogleIdentity google =
            new VerifiedGoogleIdentity("subject-" + accountId, accountId + "@example.test", true, "Rider");

        assertThat(accounts.linkGoogle(token, google).user().googleLinked()).isTrue();
        assertThat(lastLogin()).isCloseTo(Instant.now(), within());

        // Linking the same Google account again takes another path and must save the time too.
        jdbc.update("update accounts set last_login_at = null where id = ?", accountId);
        accounts.linkGoogle(token, google);
        assertThat(lastLogin()).isCloseTo(Instant.now(), within());
    }

    @Test
    void anotherTokenInTheSameRequestIsReadFromTheDatabase() {
        String otherId = accountId + "_b";
        jdbc.update("insert into accounts (id, email, display_name, demo, created_at, email_verified_at) values (?, ?, 'Other', false, now(), now())",
            otherId, otherId + "@example.test");
        addSession(token + "-b", otherId, Duration.ofDays(365));
        enterProtectedRead();

        assertThat(accounts.requireAccount(token + "-b").getId()).isEqualTo(otherId);
        assertThat(accounts.requireAccount(token).getId()).isEqualTo(accountId);
        assertThatThrownBy(() -> accounts.requireAccount("unknown")).isInstanceOf(AccountException.class);
    }

    @Test
    void outsideARequestNothingIsReusedAndAnUnknownSessionIsStillUnauthorized() {
        assertThat(accounts.renewSessionBeforeProtectedRequest(token)).isFalse();
        jdbc.update("delete from user_sessions where account_id = ?", accountId);
        assertThatThrownBy(() -> accounts.requireAccount(token)).isInstanceOf(AccountException.class);
    }

    @Test
    void signingOutEndsTheSessionAndDeletesOnlyDemoAccounts() {
        accounts.logout(token);
        assertThat(rows("user_sessions", "account_id")).isZero();
        assertThat(rows("accounts", "id")).isOne();

        jdbc.update("update accounts set demo = true where id = ?", accountId);
        addSession(token, accountId, Duration.ofDays(365));
        accounts.logout(token);
        assertThat(rows("user_sessions", "account_id")).isZero();
        assertThat(rows("accounts", "id")).isZero();
    }

    /** Runs the real pre-handler for a signed-in GET on this thread, leaving its request in scope. */
    private void enterProtectedRead() {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/account/stations");
        request.addHeader("Authorization", "Bearer " + token);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        context.getBean(AccountSessionCookieInterceptor.class).preHandle(request, new MockHttpServletResponse(), new Object());
    }

    private void assertEveryReadAnswers(int status) throws Exception {
        for (String path : PROTECTED_READS) assertThat(get(path).statusCode()).as(path).isEqualTo(status);
    }

    private HttpResponse<String> get(String path) throws Exception {
        return client.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
            .timeout(Duration.ofSeconds(10)).header("Authorization", "Bearer " + token).build(),
            HttpResponse.BodyHandlers.ofString());
    }

    private void addSession(String rawToken, String owner, Duration life) {
        jdbc.update("insert into user_sessions (id, account_id, token_hash, created_at, expires_at) values (?, ?, ?, now(), now() + make_interval(secs => ?))",
            "session_" + UUID.randomUUID(), owner, new SessionTokenService().hashToken(rawToken), (double) life.toSeconds());
    }

    private Instant lastLogin() {
        var value = jdbc.queryForObject("select last_login_at from accounts where id = ?", java.sql.Timestamp.class, accountId);
        return value == null ? Instant.EPOCH : value.toInstant();
    }

    private static org.assertj.core.data.TemporalUnitOffset within() {
        return org.assertj.core.api.Assertions.within(1, ChronoUnit.MINUTES);
    }

    private int rows(String table, String column) {
        return jdbc.queryForObject("select count(*) from " + table + " where " + column + " = ?", Integer.class, accountId);
    }

    private static List<String> accountStatements() {
        return RecordedSql.STATEMENTS.stream()
            .filter(sql -> sql.contains(".user_sessions") || sql.contains(".accounts")).toList();
    }

    private static void execute(String sql) throws SQLException {
        try (var connection = DriverManager.getConnection(url, username, password);
             var statement = connection.createStatement()) {
            statement.execute(sql);
        }
    }

    private static String setting(String property, String environment, String fallback) {
        return System.getProperty(property, System.getenv().getOrDefault(environment, fallback));
    }

    /** Keeps the SQL text only; Hibernate never passes the values, so no token hash is recorded. */
    public static class RecordedSql implements StatementInspector {
        static final List<String> STATEMENTS = new CopyOnWriteArrayList<>();

        @Override
        public String inspect(String sql) {
            STATEMENTS.add(sql);
            return sql;
        }
    }
}
