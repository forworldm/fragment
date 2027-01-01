package com.example.codepop.totp;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;

/** Immutable validity window. All time-dependent queries require an explicit time. */
public final class TotpTimeStep {
    private final TotpParameters parameters;
    private final long counter;
    private final long validFromEpochSecond;

    private TotpTimeStep(TotpParameters parameters, long counter,
                         long validFromEpochSecond) {
        this.parameters = parameters;
        this.counter = counter;
        this.validFromEpochSecond = validFromEpochSecond;
    }

    public static TotpTimeStep at(Instant time, TotpParameters parameters) {
        Objects.requireNonNull(time, "time");
        Objects.requireNonNull(parameters, "parameters");
        if (time.isBefore(parameters.getInitialTime())) {
            throw new IllegalArgumentException("time must be at or after initialTime");
        }
        long elapsed = time.getEpochSecond() - parameters.getInitialTime().getEpochSecond();
        int period = parameters.getPeriodSeconds();
        long offset = elapsed % period;
        return new TotpTimeStep(parameters, elapsed / period,
                time.getEpochSecond() - offset);
    }

    public TotpParameters getParameters() {
        return parameters;
    }

    public long getCounter() {
        return counter;
    }

    public int getPeriodSeconds() {
        return parameters.getPeriodSeconds();
    }

    public long getValidFromEpochSecond() {
        return validFromEpochSecond;
    }

    /**
     * Exclusive expiry in Unix seconds. This long remains representable even
     * when the mathematical end of the last time step is beyond Instant.MAX.
     */
    public long getValidUntilEpochSecond() {
        return validFromEpochSecond + getPeriodSeconds();
    }

    /** Includes the start and excludes the end; also detects backward clock changes. */
    public boolean isValidAt(Instant time) {
        Objects.requireNonNull(time, "time");
        return time.getEpochSecond() >= validFromEpochSecond && !isExpiredAt(time);
    }

    public boolean isExpiredAt(Instant time) {
        Objects.requireNonNull(time, "time");
        return time.getEpochSecond() >= getValidUntilEpochSecond();
    }

    /**
     * Computes the countdown at the supplied time, clamped to zero after expiry
     * and to the full period before the window starts. Never invokes HMAC.
     */
    public Duration remainingAt(Instant time) {
        Objects.requireNonNull(time, "time");
        if (isExpiredAt(time)) {
            return Duration.ZERO;
        }
        if (time.getEpochSecond() < validFromEpochSecond) {
            return Duration.ofSeconds(getPeriodSeconds());
        }
        return Duration.ofSeconds(getValidUntilEpochSecond() - time.getEpochSecond())
                .minusNanos(time.getNano());
    }

    @Override
    public boolean equals(Object other) {
        if (this == other) {
            return true;
        }
        if (!(other instanceof TotpTimeStep)) {
            return false;
        }
        TotpTimeStep that = (TotpTimeStep) other;
        return counter == that.counter && validFromEpochSecond == that.validFromEpochSecond
                && parameters.equals(that.parameters);
    }

    @Override
    public int hashCode() {
        return Objects.hash(parameters, counter, validFromEpochSecond);
    }

    @Override
    public String toString() {
        return "TotpTimeStep{counter=" + counter + ", periodSeconds=" + getPeriodSeconds()
                + ", validFromEpochSecond=" + validFromEpochSecond + '}';
    }
}
