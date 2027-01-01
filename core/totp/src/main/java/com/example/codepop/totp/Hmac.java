package com.example.codepop.totp;

/** Port implemented by the crypto infrastructure layer. */
public interface Hmac {
    /**
     * Returns the full HMAC digest. Implementations must not modify or retain
     * the input arrays and must support concurrent calls.
     */
    byte[] compute(OtpAlgorithm algorithm, byte[] secret, byte[] message);
}
