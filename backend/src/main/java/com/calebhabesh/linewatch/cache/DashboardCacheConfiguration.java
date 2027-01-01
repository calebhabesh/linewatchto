package com.calebhabesh.linewatch.cache;

import io.lettuce.core.ClientOptions.DisconnectedBehavior;
import io.lettuce.core.resource.Delay;
import java.time.Duration;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.data.redis.autoconfigure.ClientResourcesBuilderCustomizer;
import org.springframework.boot.data.redis.autoconfigure.LettuceClientOptionsBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;

@Configuration
@EnableConfigurationProperties(DashboardCacheProperties.class)
public class DashboardCacheConfiguration {
    /** Replaces Spring Boot's template, so every Redis user fails fast. */
    @Bean
    StringRedisTemplate stringRedisTemplate(
        RedisConnectionFactory connectionFactory,
        @Value("${linewatch.cache.redis-retry-delay:PT1S}") Duration retryDelay
    ) {
        return new FailFastRedisTemplate(connectionFactory, retryDelay);
    }

    /** By default commands sent while disconnected wait for the connection to come back. */
    @Bean
    LettuceClientOptionsBuilderCustomizer rejectRedisCommandsWhileDisconnected() {
        return options -> options.disconnectedBehavior(DisconnectedBehavior.REJECT_COMMANDS);
    }

    /** By default the wait between reconnection attempts grows to 30 seconds. */
    @Bean
    ClientResourcesBuilderCustomizer reconnectToRedisPromptly(
        @Value("${linewatch.cache.redis-retry-delay:PT1S}") Duration retryDelay
    ) {
        return resources -> resources.reconnectDelay(
            Delay.exponential(0, Math.max(1, retryDelay.toMillis()), TimeUnit.MILLISECONDS, 2));
    }
}
