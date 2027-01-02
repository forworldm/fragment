package com.example.codepop.transfer;

import java.util.Arrays;
import java.util.Objects;

/** Raw protobuf values, including unknown enum numbers and HOTP counters. */
public final class GoogleOtpParameters implements AutoCloseable {
    private final byte[] secret;
    private final String name;
    private final String issuer;
    private final int algorithm;
    private final int digits;
    private final int type;
    private final long counter;
    private boolean closed;

    public GoogleOtpParameters(
            byte[] secret, String name, String issuer, int algorithm, int digits, int type, long counter) {
        Objects.requireNonNull(secret, "secret");
        TransferLimits.text(Objects.requireNonNull(name, "name"));
        TransferLimits.text(Objects.requireNonNull(issuer, "issuer"));
        if (secret.length > TransferLimits.MAX_SECRET_BYTES) {
            throw TransferLimits.exceeded();
        }

        this.secret = secret.clone();
        this.name = name;
        this.issuer = issuer;
        this.algorithm = algorithm;
        this.digits = digits;
        this.type = type;
        this.counter = counter;
    }

    public String getName() {
        return name;
    }

    public String getIssuer() {
        return issuer;
    }

    public int getAlgorithm() {
        return algorithm;
    }

    public int getDigits() {
        return digits;
    }

    public int getType() {
        return type;
    }

    public long getCounter() {
        return counter;
    }

    public byte[] copySecret() {
        requireOpen();
        return secret.clone();
    }

    GoogleOtpParameters copy() {
        requireOpen();
        return new GoogleOtpParameters(secret, name, issuer, algorithm, digits, type, counter);
    }

    private void requireOpen() {
        if (closed) {
            throw new IllegalStateException("Entry is closed");
        }
    }

    @Override
    public void close() {
        Arrays.fill(secret, (byte) 0);
        closed = true;
    }
}
