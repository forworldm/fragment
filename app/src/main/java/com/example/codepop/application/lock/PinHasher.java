package com.example.codepop.application.lock;

import java.nio.ByteBuffer;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

/** Salted PBKDF2-HMAC-SHA512 verifier for fixed-length numeric PINs. */
public final class PinHasher {
    public static final int PIN_LENGTH = 6;
    private static final byte VERSION = 1;
    private static final int SALT_LENGTH = 16;
    private static final int HASH_LENGTH = 32;
    // Protected by Android Keystore AES-GCM and exponential cooldown, so 10k keeps unlock responsive.
    private static final int ITERATIONS = 10_000;
    private static final int MAX_ITERATIONS = 500_000;

    private PinHasher() {
    }

    public static boolean isValidPinFormat(char[] pin) {
        if (pin == null || pin.length != PIN_LENGTH) {
            return false;
        }
        for (char c : pin) {
            if (c < '0' || c > '9') {
                return false;
            }
        }
        return true;
    }

    public static String hash(char[] pin) {
        if (!isValidPinFormat(pin)) {
            throw new IllegalArgumentException("PIN must be " + PIN_LENGTH + " ASCII digits");
        }
        byte[] salt = new byte[SALT_LENGTH];
        new SecureRandom().nextBytes(salt);
        byte[] derived = derive(pin, salt, ITERATIONS);
        try {
            byte[] packed = ByteBuffer.allocate(1 + SALT_LENGTH + 4 + HASH_LENGTH)
                    .put(VERSION)
                    .put(salt)
                    .putInt(ITERATIONS)
                    .put(derived)
                    .array();
            return Base64.getEncoder().encodeToString(packed);
        } finally {
            Arrays.fill(derived, (byte) 0);
        }
    }

    public static boolean verify(char[] pin, String encodedVerifier) {
        if (!isValidPinFormat(pin) || encodedVerifier == null || encodedVerifier.isEmpty()) {
            return false;
        }
        byte[] packed;
        try {
            packed = Base64.getDecoder().decode(encodedVerifier);
        } catch (IllegalArgumentException e) {
            return false;
        }
        if (packed.length != 1 + SALT_LENGTH + 4 + HASH_LENGTH) {
            return false;
        }
        ByteBuffer buffer = ByteBuffer.wrap(packed);
        if (buffer.get() != VERSION) {
            return false;
        }
        byte[] salt = new byte[SALT_LENGTH];
        buffer.get(salt);
        int iterations = buffer.getInt();
        if (iterations < 1 || iterations > MAX_ITERATIONS) {
            return false;
        }
        byte[] expected = new byte[HASH_LENGTH];
        buffer.get(expected);

        byte[] actual = derive(pin, salt, iterations);
        try {
            return MessageDigest.isEqual(expected, actual);
        } finally {
            Arrays.fill(actual, (byte) 0);
            Arrays.fill(expected, (byte) 0);
        }
    }

    private static byte[] derive(char[] pin, byte[] salt, int iterations) {
        PBEKeySpec spec = new PBEKeySpec(pin, salt, iterations, HASH_LENGTH * 8);
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA512")
                    .generateSecret(spec).getEncoded();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("PBKDF2WithHmacSHA512 is unavailable", e);
        } finally {
            spec.clearPassword();
        }
    }
}
