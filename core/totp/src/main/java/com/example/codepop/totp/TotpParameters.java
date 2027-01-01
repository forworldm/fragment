package com.example.codepop.totp;

import java.time.Instant;
import java.util.Objects;

/** Immutable TOTP settings with an explicit instant for the initial epoch. */
public final class TotpParameters {
    public static final TotpParameters DEFAULT =
            new TotpParameters(OtpAlgorithm.SHA1, 6, 30, Instant.EPOCH);

    private final OtpAlgorithm algorithm;
    private final int digits;
    private final int periodSeconds;
    private final Instant initialTime;

    public TotpParameters(OtpAlgorithm algorithm, int digits, int periodSeconds,
                          Instant initialTime) {
        this.algorithm = Objects.requireNonNull(algorithm, "algorithm");
        OtpDigits.validate(digits);
        if (periodSeconds <= 0) {
            throw new IllegalArgumentException("periodSeconds must be positive");
        }
        Objects.requireNonNull(initialTime, "initialTime");
        if (initialTime.isBefore(Instant.EPOCH) || initialTime.getNano() != 0) {
            throw new IllegalArgumentException("initialTime must be a non-negative whole second");
        }
        this.digits = digits;
        this.periodSeconds = periodSeconds;
        this.initialTime = initialTime;
    }

    /** Creates the usual configuration whose initial epoch is Unix time zero. */
    public static TotpParameters of(OtpAlgorithm algorithm, int digits, int periodSeconds) {
        return new TotpParameters(algorithm, digits, periodSeconds, Instant.EPOCH);
    }

    public OtpAlgorithm getAlgorithm() {
        return algorithm;
    }

    public int getDigits() {
        return digits;
    }

    public int getPeriodSeconds() {
        return periodSeconds;
    }

    public Instant getInitialTime() {
        return initialTime;
    }

    @Override
    public boolean equals(Object other) {
        if (this == other) {
            return true;
        }
        if (!(other instanceof TotpParameters)) {
            return false;
        }
        TotpParameters that = (TotpParameters) other;
        return algorithm == that.algorithm && digits == that.digits
                && periodSeconds == that.periodSeconds && initialTime.equals(that.initialTime);
    }

    @Override
    public int hashCode() {
        return Objects.hash(algorithm, digits, periodSeconds, initialTime);
    }

    @Override
    public String toString() {
        return "TotpParameters{algorithm=" + algorithm + ", digits=" + digits
                + ", periodSeconds=" + periodSeconds + ", initialTime=" + initialTime + '}';
    }
}
