package com.example.codepop.totp;

import java.util.Objects;

/** RFC 4226 counter encoding, dynamic truncation, and decimal formatting. */
public final class HotpGenerator {
    private final Hmac hmac;

    public HotpGenerator(Hmac hmac) {
        this.hmac = Objects.requireNonNull(hmac, "hmac");
    }

    /** Supports counters from zero through Long.MAX_VALUE. */
    public String generate(byte[] secret, long counter, OtpAlgorithm algorithm, int digits) {
        Objects.requireNonNull(secret, "secret");
        Objects.requireNonNull(algorithm, "algorithm");
        if (secret.length == 0) {
            throw new IllegalArgumentException("secret must not be empty");
        }
        if (counter < 0) {
            throw new IllegalArgumentException("counter must be non-negative");
        }
        int modulus = OtpDigits.modulus(digits);

        byte[] message = new byte[8];
        long value = counter;
        for (int i = message.length - 1; i >= 0; i--) {
            message[i] = (byte) value;
            value >>>= 8;
        }
        byte[] digest = hmac.compute(algorithm, secret, message);
        if (digest == null || digest.length != algorithm.getDigestLength()) {
            throw new IllegalStateException("HMAC provider returned an invalid digest length");
        }
        int offset = digest[digest.length - 1] & 0x0f;
        int binary = ((digest[offset] & 0x7f) << 24)
                | ((digest[offset + 1] & 0xff) << 16)
                | ((digest[offset + 2] & 0xff) << 8)
                | (digest[offset + 3] & 0xff);
        String code = Integer.toString(binary % modulus);
        StringBuilder padded = new StringBuilder(digits);
        for (int i = code.length(); i < digits; i++) {
            padded.append('0');
        }
        return padded.append(code).toString();
    }
}
