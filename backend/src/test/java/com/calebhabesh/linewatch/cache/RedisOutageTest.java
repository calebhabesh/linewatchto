package com.calebhabesh.linewatch.cache;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.convert.ApplicationConversionService;
import org.springframework.boot.data.redis.autoconfigure.DataRedisAutoConfiguration;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/** The real client and the shipped settings against a Redis that is absent, silent, or cut off. */
class RedisOutageTest {
    /** Far above one 500 ms timeout on a busy machine, far below the 60 s default for one command. */
    private static final Duration BOUNDED = Duration.ofSeconds(5);
    private static final String KEY = "linewatch:dashboard:v1:test";
    private static final String CLOSED_KEY = "linewatch:reliability-closed:v1:ttc:test";

    @Test
    void computesWhenRedisIsAbsentAtStartup() throws Exception {
        int unusedPort;
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            unusedPort = socket.getLocalPort();
        }
        withCache(unusedPort, cache -> assertBounded(() -> assertThat(read(cache, "fresh")).isEqualTo("fresh")));
    }

    @Test
    void manyCallersShareOneTimeoutWhenRedisIsSilentAtStartup() throws Exception {
        try (FakeRedis redis = new FakeRedis()) {
            redis.silent = true;
            withCache(redis.port(), cache -> assertBounded(() -> {
                try (ExecutorService callers = Executors.newFixedThreadPool(50)) {
                    List<Future<String>> answers = new ArrayList<>();
                    for (int caller = 0; caller < 50; caller++) {
                        String key = "caller-" + caller;
                        answers.add(callers.submit(() -> read(cache, key, "fresh")));
                    }
                    for (Future<String> answer : answers) {
                        assertThat(answer.get()).isEqualTo("fresh");
                    }
                }
            }));
        }
    }

    @Test
    void anEvictionMissedWhileRedisWasSilentHappensBeforeAnythingIsReadAgain() throws Exception {
        try (FakeRedis redis = new FakeRedis()) {
            withCache(redis.port(), cache -> {
                assertThat(read(cache, "old")).isEqualTo("old");
                assertThat(readClosed(cache, "old")).isEqualTo("old");
                assertThat(redis.entries).containsKeys(KEY, CLOSED_KEY);

                redis.silent = true;
                assertBounded(() -> {
                    cache.evictDashboard();
                    cache.evictClosedReliabilityRanges("ttc");
                    assertThat(read(cache, "new")).isEqualTo("new");
                });
                assertThat(redis.entries).containsKeys(KEY, CLOSED_KEY);

                redis.silent = false;
                eventually(() -> "\"new\"".equals(redis.entries.get(CLOSED_KEY)), () ->
                    assertThat(readClosed(cache, "new")).isEqualTo("new"));
                assertThat(read(cache, "new")).isEqualTo("new");
            });
        }
    }

    @Test
    void aConnectionLostMidRequestIsReplacedWithoutHelp() throws Exception {
        try (FakeRedis redis = new FakeRedis()) {
            withCache(redis.port(), cache -> {
                assertThat(read(cache, "first")).isEqualTo("first");
                redis.dropNextCommand = true;
                assertBounded(() -> assertThat(read(cache, "second")).isIn("first", "second"));
                redis.entries.clear();
                eventually(() -> redis.entries.containsKey(KEY), () -> read(cache, "third"));
            });
        }
    }

    @Test
    void entriesLeftByAnEarlierProcessAreNotServed() throws Exception {
        try (FakeRedis redis = new FakeRedis()) {
            redis.entries.put(KEY, "\"old\"");
            redis.entries.put(CLOSED_KEY, "\"old\"");
            withCache(redis.port(), cache -> {
                assertThat(read(cache, "new")).isEqualTo("new");
                assertThat(readClosed(cache, "new")).isEqualTo("new");
            });
        }
    }

    private static void withCache(int port, Consumer<DashboardCacheService> test) {
        new ApplicationContextRunner()
            .withInitializer(new ConfigDataApplicationContextInitializer())
            .withInitializer(context ->
                context.getBeanFactory().setConversionService(ApplicationConversionService.getSharedInstance()))
            .withPropertyValues(
                "spring.data.redis.host=127.0.0.1",
                "spring.data.redis.port=" + port,
                "linewatch.cache.redis-retry-delay=PT0.1S")
            .withConfiguration(AutoConfigurations.of(DataRedisAutoConfiguration.class))
            .withUserConfiguration(DashboardCacheConfiguration.class, DashboardCacheService.class)
            .withBean(ObjectMapper.class, () -> JsonMapper.builder().build())
            .run(context -> test.accept(context.getBean(DashboardCacheService.class)));
    }

    private static String read(DashboardCacheService cache, String computed) {
        return read(cache, "test", computed);
    }

    private static String read(DashboardCacheService cache, String key, String computed) {
        return cache.getOrCompute(key, new TypeReference<String>() {}, Duration.ofMinutes(5), () -> computed);
    }

    private static String readClosed(DashboardCacheService cache, String computed) {
        return cache.getOrComputeClosedReliability(
            "ttc", "test", new TypeReference<String>() {}, Duration.ofHours(6), () -> computed);
    }

    private static void assertBounded(ThrowingRunnable work) {
        long startedAt = System.nanoTime();
        try {
            work.run();
        } catch (Exception exception) {
            throw new AssertionError(exception);
        }
        assertThat(Duration.ofNanos(System.nanoTime() - startedAt)).isLessThan(BOUNDED);
    }

    private static void eventually(BooleanSupplier reached, Runnable step) {
        long deadline = System.nanoTime() + Duration.ofSeconds(20).toNanos();
        while (!reached.getAsBoolean()) {
            assertThat(System.nanoTime()).isLessThan(deadline);
            step.run();
            Thread.onSpinWait();
        }
    }

    private interface ThrowingRunnable {
        void run() throws Exception;
    }

    /** The few commands the cache uses. Silent, it accepts connections and commands but answers nothing. */
    private static final class FakeRedis implements AutoCloseable {
        final Map<String, String> entries = new ConcurrentHashMap<>();
        volatile boolean silent;
        volatile boolean dropNextCommand;
        private final List<Socket> connections = new CopyOnWriteArrayList<>();
        private final ServerSocket server = new ServerSocket(0, 100, InetAddress.getLoopbackAddress());

        FakeRedis() throws IOException {
            Thread.ofVirtual().start(() -> {
                try {
                    while (true) {
                        Socket connection = server.accept();
                        connections.add(connection);
                        Thread.ofVirtual().start(() -> serve(connection));
                    }
                } catch (IOException closed) {
                    // The test is over.
                }
            });
        }

        int port() {
            return server.getLocalPort();
        }

        private void serve(Socket connection) {
            try (connection) {
                BufferedReader in = new BufferedReader(
                    new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8));
                String header;
                while ((header = in.readLine()) != null) {
                    List<String> command = new ArrayList<>();
                    for (int part = Integer.parseInt(header.substring(1)); part > 0; part--) {
                        in.readLine();
                        command.add(in.readLine());
                    }
                    if (dropNextCommand) {
                        dropNextCommand = false;
                        return;
                    }
                    while (silent) {
                        Thread.sleep(5);
                    }
                    connection.getOutputStream().write(answer(command).getBytes(StandardCharsets.UTF_8));
                }
            } catch (IOException | InterruptedException closed) {
                // The client went away or the test is over.
            }
        }

        private String answer(List<String> command) {
            return switch (command.getFirst().toUpperCase(Locale.ROOT)) {
                case "HELLO" -> "-ERR unknown command\r\n";
                case "PING" -> "+PONG\r\n";
                case "GET" -> bulk(entries.get(command.get(1)));
                case "SET" -> {
                    entries.put(command.get(1), command.get(2));
                    yield "+OK\r\n";
                }
                case "KEYS" -> {
                    String prefix = command.get(1).replace("*", "");
                    List<String> keys = entries.keySet().stream().filter(key -> key.startsWith(prefix)).toList();
                    yield "*" + keys.size() + "\r\n" + String.join("", keys.stream().map(FakeRedis::bulk).toList());
                }
                case "DEL" -> {
                    command.stream().skip(1).forEach(entries::remove);
                    yield ":" + (command.size() - 1) + "\r\n";
                }
                default -> "+OK\r\n";
            };
        }

        private static String bulk(String value) {
            return value == null ? "$-1\r\n" : "$" + value.length() + "\r\n" + value + "\r\n";
        }

        @Override
        public void close() throws IOException {
            silent = false;
            server.close();
            for (Socket connection : connections) {
                connection.close();
            }
        }
    }
}
