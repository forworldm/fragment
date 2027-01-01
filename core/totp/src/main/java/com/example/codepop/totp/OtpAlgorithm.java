package com.example.codepop.totp;

/** Algorithms supported by RFC 6238, independent of any crypto provider. */
public enum OtpAlgorithm {
    SHA1(20), SHA256(32), SHA512(64);

    private final int digestLength;

    OtpAlgorithm(int digestLength) {
        this.digestLength = digestLength;
    }

    public int getDigestLength() {
        return digestLength;
    }
}
