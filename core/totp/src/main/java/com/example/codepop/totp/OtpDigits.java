package com.example.codepop.totp;

/** Shared decimal-width policy for HOTP and TOTP. */
final class OtpDigits {
    private OtpDigits() {
    }

    static void validate(int digits) {
        if (digits < 6 || digits > 8) {
            throw new IllegalArgumentException("digits must be between 6 and 8");
        }
    }

    static int modulus(int digits) {
        validate(digits);
        int modulus = 1;
        for (int i = 0; i < digits; i++) {
            modulus *= 10;
        }
        return modulus;
    }
}
