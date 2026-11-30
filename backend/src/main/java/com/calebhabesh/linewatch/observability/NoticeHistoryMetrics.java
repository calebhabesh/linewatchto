package com.calebhabesh.linewatch.observability;

import com.calebhabesh.linewatch.noticehistory.NoticeHistoryRecorder;
import io.micrometer.core.instrument.FunctionCounter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.binder.MeterBinder;
import org.springframework.stereotype.Component;

/**
 * Notice history recorder failures (plan 18 N2). A failure never fails ingestion, so this counter
 * and the recorder's warning log line (which names the network) are the only signs of one.
 */
@Component
public class NoticeHistoryMetrics implements MeterBinder {
    private final NoticeHistoryRecorder recorder;

    public NoticeHistoryMetrics(NoticeHistoryRecorder recorder) {
        this.recorder = recorder;
    }

    @Override
    public void bindTo(MeterRegistry registry) {
        FunctionCounter.builder(
                "linewatch_notice_history_recorder_failures",
                recorder,
                NoticeHistoryRecorder::failureCount
            )
            .description("Notice history recordings that failed and were rolled back since startup (ingestion still applied)")
            .register(registry);
    }
}
