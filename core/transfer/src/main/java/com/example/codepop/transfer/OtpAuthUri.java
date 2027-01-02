package com.example.codepop.transfer;

import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/** Parsed otpauth:// Key URI DTO; does not apply defaults or filter OTP types. */
public final class OtpAuthUri implements AutoCloseable {
    private final String type;
    private final String issuer;
    private final String label;
    private final byte[] secret;
    private final String algorithm;
    private final Integer digits;
    private final Integer periodSeconds;
    private final Long counter;
    private final Map<String, String> extraParameters;
    private boolean closed;

    public OtpAuthUri(
            String type,
            String issuer,
            String label,
            byte[] secret,
            String algorithm,
            Integer digits,
            Integer periodSeconds,
            Long counter,
            Map<String, String> extraParameters
    ) {
        this.type = type == null ? "" : type;
        this.issuer = issuer == null ? "" : issuer;
        this.label = label == null ? "" : label;
        this.secret = secret == null ? new byte[0] : secret.clone();
        this.algorithm = algorithm;
        this.digits = digits;
        this.periodSeconds = periodSeconds;
        this.counter = counter;
        this.extraParameters = extraParameters == null
                ? Collections.emptyMap()
                : Collections.unmodifiableMap(new LinkedHashMap<>(extraParameters));
    }

    public String getType() {
        requireOpen();
        return type;
    }

    public String getIssuer() {
        requireOpen();
        return issuer;
    }

    public String getLabel() {
        requireOpen();
        return label;
    }

    public byte[] copySecret() {
        requireOpen();
        return secret.clone();
    }

    public String getAlgorithm() {
        requireOpen();
        return algorithm;
    }

    public Integer getDigits() {
        requireOpen();
        return digits;
    }

    public Integer getPeriodSeconds() {
        requireOpen();
        return periodSeconds;
    }

    public Long getCounter() {
        requireOpen();
        return counter;
    }

    public Map<String, String> getExtraParameters() {
        requireOpen();
        return extraParameters;
    }

    private void requireOpen() {
        if (closed) {
            throw new IllegalStateException("OtpAuthUri is closed");
        }
    }

    @Override
    public void close() {
        Arrays.fill(secret, (byte) 0);
        closed = true;
    }
}
