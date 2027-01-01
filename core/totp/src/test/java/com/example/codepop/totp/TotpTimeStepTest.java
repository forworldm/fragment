package com.example.codepop.totp;

import org.junit.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

public class TotpTimeStepTest {
    @Test
    public void exposesSubsecondCountdownAndExclusiveWindow() {
        TotpTimeStep step = TotpTimeStep.at(Instant.ofEpochSecond(59, 750_000_000),
                TotpParameters.DEFAULT);
        assertEquals(1, step.getCounter());
        assertEquals(30, step.getPeriodSeconds());
        assertEquals(30, step.getValidFromEpochSecond());
        assertEquals(60, step.getValidUntilEpochSecond());
        assertEquals(Duration.ofSeconds(30), step.remainingAt(Instant.ofEpochSecond(30)));
        assertEquals(Duration.ofSeconds(5), step.remainingAt(Instant.ofEpochSecond(55)));
        assertEquals(Duration.ofMillis(250), step.remainingAt(Instant.ofEpochSecond(59, 750_000_000)));
        assertEquals(Duration.ofNanos(1), step.remainingAt(Instant.ofEpochSecond(59, 999_999_999)));
        assertTrue(step.isValidAt(Instant.ofEpochSecond(30)));
        assertFalse(step.isExpiredAt(Instant.ofEpochSecond(59, 999_999_999)));
        assertFalse(step.isValidAt(Instant.ofEpochSecond(60)));
        assertTrue(step.isExpiredAt(Instant.ofEpochSecond(60)));
        assertEquals(Duration.ZERO, step.remainingAt(Instant.ofEpochSecond(60)));
        assertEquals(Duration.ZERO, step.remainingAt(Instant.MAX));

        TotpTimeStep boundary = TotpTimeStep.at(Instant.ofEpochSecond(60), TotpParameters.DEFAULT);
        assertEquals(2, boundary.getCounter());
        assertEquals(60, boundary.getValidFromEpochSecond());
        assertEquals(90, boundary.getValidUntilEpochSecond());
        assertEquals(Duration.ofSeconds(30), boundary.remainingAt(Instant.ofEpochSecond(60)));
    }

    @Test
    public void uiTicksCountDownAndRegenerateOnlyWhenTheCodeIsInvalid() {
        AtomicInteger calls = new AtomicInteger();
        TotpGenerator generator = new TotpGenerator(new HotpGenerator((algorithm, secret, message) -> {
            calls.incrementAndGet();
            return new byte[20];
        }));
        TotpCode current = null;
        for (int second = 30; second <= 90; second++) {
            Instant now = Instant.ofEpochSecond(second);
            if (current == null || !current.getTimeStep().isValidAt(now)) {
                current = generator.generate(new byte[]{1}, now);
            }
            assertEquals(second / 30, current.getCounter());
            assertEquals(Duration.ofSeconds(30 - second % 30), current.getTimeStep().remainingAt(now));
            assertEquals(second / 30, calls.get());
        }
        assertEquals(3, calls.get());
    }

    @Test
    public void refreshesAtTheActualTimeAfterPauseOrClockChanges() {
        AtomicInteger calls = new AtomicInteger();
        TotpGenerator generator = new TotpGenerator(new HotpGenerator((algorithm, secret, message) -> {
            calls.incrementAndGet();
            return new byte[20];
        }));
        long[] timestamps = {35, 36, 125, 126, 34};
        long[] counters = {1, 1, 4, 4, 1};
        int[] expectedCalls = {1, 1, 2, 2, 3};
        TotpCode current = null;
        for (int i = 0; i < timestamps.length; i++) {
            Instant now = Instant.ofEpochSecond(timestamps[i]);
            if (current == null || !current.getTimeStep().isValidAt(now)) {
                current = generator.generate(new byte[]{1}, now);
            }
            assertEquals(counters[i], current.getCounter());
            assertEquals(expectedCalls[i], calls.get());
        }
    }

    @Test
    public void timeBeforeTheWindowIsInvalidAndCountdownIsClamped() {
        TotpTimeStep step = TotpTimeStep.at(Instant.ofEpochSecond(35), TotpParameters.DEFAULT);
        assertFalse(step.isValidAt(Instant.ofEpochSecond(29, 999_999_999)));
        assertFalse(step.isExpiredAt(Instant.ofEpochSecond(29, 999_999_999)));
        assertEquals(Duration.ofSeconds(30), step.remainingAt(Instant.MIN));
        assertEquals(Duration.ofSeconds(30), step.remainingAt(Instant.ofEpochSecond(29, 999_999_999)));
    }

    @Test
    public void millisecondsMustBeConvertedExplicitly() {
        Instant time = Instant.ofEpochMilli(59_750);
        TotpTimeStep step = TotpTimeStep.at(time, TotpParameters.DEFAULT);
        assertEquals(1, step.getCounter());
        assertEquals(Duration.ofMillis(250), step.remainingAt(time));
    }

    @Test
    public void customEpochAndMaximumPeriodRemainExact() {
        TotpParameters parameters = new TotpParameters(OtpAlgorithm.SHA1, 6,
                Integer.MAX_VALUE, Instant.ofEpochSecond(100));
        TotpTimeStep step = TotpTimeStep.at(Instant.ofEpochSecond(100, 1), parameters);
        assertEquals(Duration.ofSeconds(Integer.MAX_VALUE).minusNanos(1),
                step.remainingAt(Instant.ofEpochSecond(100, 1)));
        assertEquals(100L + Integer.MAX_VALUE, step.getValidUntilEpochSecond());
    }

    @Test
    public void expiryBeyondInstantMaxDoesNotOverflow() {
        TotpParameters parameters = TotpParameters.of(OtpAlgorithm.SHA1, 6, 1);
        TotpTimeStep step = TotpTimeStep.at(Instant.MAX, parameters);
        assertEquals(Instant.MAX.getEpochSecond() + 1, step.getValidUntilEpochSecond());
        assertEquals(Duration.ofNanos(1), step.remainingAt(Instant.MAX));
        assertTrue(step.isValidAt(Instant.MAX));
        assertFalse(step.isExpiredAt(Instant.MAX));
    }

    @Test
    public void rejectsTimeBeforeEpochAndNulls() {
        assertThrows(IllegalArgumentException.class,
                () -> TotpTimeStep.at(Instant.EPOCH.minusNanos(1), TotpParameters.DEFAULT));
        assertThrows(NullPointerException.class, () -> TotpTimeStep.at(null, TotpParameters.DEFAULT));
        assertThrows(NullPointerException.class, () -> TotpTimeStep.at(Instant.EPOCH, null));
        TotpTimeStep step = TotpTimeStep.at(Instant.EPOCH, TotpParameters.DEFAULT);
        assertThrows(NullPointerException.class, () -> step.remainingAt(null));
        assertThrows(NullPointerException.class, () -> step.isValidAt(null));
        assertThrows(NullPointerException.class, () -> step.isExpiredAt(null));
    }
}
