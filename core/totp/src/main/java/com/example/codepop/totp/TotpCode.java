package com.example.codepop.totp;

import java.util.Objects;

/** An immutable code and its validity window, independent of the observation time. */
public final class TotpCode {
    private final String value;
    private final TotpTimeStep timeStep;

    /** Also usable for UI fixtures; validates the code against the step's width. */
    public TotpCode(String value, TotpTimeStep timeStep) {
        Objects.requireNonNull(value, "value");
        this.timeStep = Objects.requireNonNull(timeStep, "timeStep");
        if (value.length() != timeStep.getParameters().getDigits()) {
            throw new IllegalArgumentException("value length must match digits");
        }
        for (int i = 0; i < value.length(); i++) {
            if (value.charAt(i) < '0' || value.charAt(i) > '9') {
                throw new IllegalArgumentException("value must contain only ASCII digits");
            }
        }
        this.value = value;
    }

    /** Returns ASCII digits, preserving leading zeroes. */
    public String getValue() {
        return value;
    }

    public long getCounter() {
        return timeStep.getCounter();
    }

    public TotpTimeStep getTimeStep() {
        return timeStep;
    }

    @Override
    public boolean equals(Object other) {
        if (this == other) {
            return true;
        }
        if (!(other instanceof TotpCode)) {
            return false;
        }
        TotpCode that = (TotpCode) other;
        return value.equals(that.value) && timeStep.equals(that.timeStep);
    }

    @Override
    public int hashCode() {
        return Objects.hash(value, timeStep);
    }

    @Override
    public String toString() {
        return "TotpCode{value=<redacted>, timeStep=" + timeStep + '}';
    }
}
