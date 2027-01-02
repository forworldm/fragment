package com.example.codepop.transfer;

import java.util.Arrays;
import java.util.Objects;

/** Format fields only. Null optional fields mean unspecified, with no effective defaults. */
public final class TotpCliEntry implements AutoCloseable {
    private final String name;
    private final String issuer;
    private final String algorithm;
    private final Long digits;
    private final Long periodSeconds;
    private final byte[] secret;
    private boolean closed;

    public TotpCliEntry(String name, byte[] secret, String issuer, String algorithm, Long digits, Long periodSeconds) {
        TransferLimits.text(Objects.requireNonNull(name, "name"));
        if (issuer != null) {
            TransferLimits.text(issuer);
        }
        if (algorithm != null) {
            TransferLimits.text(algorithm);
        }
        Objects.requireNonNull(secret, "secret");
        if (secret.length > TransferLimits.MAX_SECRET_BYTES) {
            throw TransferLimits.exceeded();
        }

        this.name = name;
        this.secret = secret.clone();
        this.issuer = issuer;
        this.algorithm = algorithm;
        this.digits = digits;
        this.periodSeconds = periodSeconds;
    }

    public String getName() {
        return name;
    }

    public String getIssuer() {
        return issuer;
    }

    public String getAlgorithm() {
        return algorithm;
    }

    public Long getDigits() {
        return digits;
    }

    public Long getPeriodSeconds() {
        return periodSeconds;
    }

    public byte[] copySecret() {
        if (closed) {
            throw new IllegalStateException("Entry is closed");
        }

        return secret.clone();
    }

    TotpCliEntry copy() {
        if (closed) {
            throw new IllegalStateException("Entry is closed");
        }

        return new TotpCliEntry(name, secret, issuer, algorithm, digits, periodSeconds);
    }

    @Override
    public void close() {
        Arrays.fill(secret, (byte) 0);
        closed = true;
    }
}
