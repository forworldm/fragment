package com.example.codepop.storage;

import com.example.codepop.storage.secrets.AesGcmSecretCipher;
import com.example.codepop.storage.secrets.SecretAccessException;
import com.example.codepop.storage.secrets.SecretKeyProvider;

import org.junit.Test;

import java.security.ProviderException;
import java.util.Arrays;
import java.util.UUID;

import javax.crypto.SecretKey;

import static org.junit.Assert.*;

public class AesGcmSecretCipherTest {
    @Test
    public void roundTripUsesIndependentIvsAndPreservesInputs() throws Exception {
        TestKeys keys = new TestKeys();
        AesGcmSecretCipher cipher = keys.cipher();
        UUID id = UUID.randomUUID();
        byte[] raw = {0, 1, -1, 2, 3};
        byte[] input = raw.clone();
        byte[] first = cipher.encrypt(id, raw);
        byte[] saved = first.clone();
        byte[] second = cipher.encrypt(id, raw);
        assertFalse(Arrays.equals(first, second));
        assertArrayEquals(raw, cipher.decrypt(id, first));
        assertArrayEquals(input, raw);
        assertArrayEquals(saved, first);
        byte[] decoded = cipher.decrypt(id, first);
        decoded[0] = 9;
        assertArrayEquals(input, cipher.decrypt(id, first));
    }

    @Test
    public void rejectsWrongAccountAndChangedEnvelope() throws Exception {
        AesGcmSecretCipher cipher = new TestKeys().cipher();
        UUID id = UUID.randomUUID();
        byte[] encrypted = cipher.encrypt(id, new byte[] {1});
        assertInvalid(() -> cipher.decrypt(UUID.randomUUID(), encrypted));
        for (int position : new int[] {0, 1, encrypted.length - 1}) {
            byte[] changed = encrypted.clone();
            changed[position] ^= 1;
            assertInvalid(() -> cipher.decrypt(id, changed));
        }
        assertInvalid(() -> cipher.decrypt(id, new byte[0]));
        assertInvalid(() -> cipher.decrypt(id, Arrays.copyOf(encrypted, 20)));
        assertInvalid(() -> cipher.decrypt(id, Arrays.copyOf(encrypted, encrypted.length - 1)));
    }

    @Test
    public void missingKeyDoesNotGenerateAReplacementDuringRead() throws Exception {
        TestKeys keys = new TestKeys();
        AesGcmSecretCipher cipher = keys.cipher();
        UUID id = UUID.randomUUID();
        byte[] encrypted = cipher.encrypt(id, new byte[] {1, 2});
        int creates = keys.creates;
        keys.available = false;
        SecretAccessException failure = assertThrows(SecretAccessException.class,
                () -> cipher.decrypt(id, encrypted));
        assertEquals(SecretAccessException.Reason.KEY_UNAVAILABLE, failure.getReason());
        assertEquals(creates, keys.creates);
        assertEquals(1, keys.reads);
        assertEquals(SecretAccessException.Reason.KEY_UNAVAILABLE, assertThrows(SecretAccessException.class,
                () -> cipher.encrypt(id, new byte[] {1})).getReason());
    }

    @Test
    public void providerRuntimeFailureIsReportedAsKeyUnavailable() throws Exception {
        UUID id = UUID.randomUUID();
        byte[] encrypted = new TestKeys().cipher().encrypt(id, new byte[] {1});
        AesGcmSecretCipher cipher = new AesGcmSecretCipher(new SecretKeyProvider() {
            @Override public SecretKey getOrCreate() { throw new ProviderException("Test provider unavailable"); }
            @Override public SecretKey getExisting() { throw new ProviderException("Test provider unavailable"); }
        });
        assertEquals(SecretAccessException.Reason.KEY_UNAVAILABLE, assertThrows(SecretAccessException.class,
                () -> cipher.encrypt(id, new byte[] {1})).getReason());
        assertEquals(SecretAccessException.Reason.KEY_UNAVAILABLE, assertThrows(SecretAccessException.class,
                () -> cipher.decrypt(id, encrypted)).getReason());
    }

    @Test
    public void rejectsInvalidInputsBeforeKeyAccess() throws Exception {
        TestKeys keys = new TestKeys();
        AesGcmSecretCipher cipher = keys.cipher();
        UUID id = UUID.randomUUID();
        assertThrows(NullPointerException.class, () -> cipher.encrypt(null, new byte[] {1}));
        assertThrows(NullPointerException.class, () -> cipher.encrypt(id, null));
        assertThrows(IllegalArgumentException.class, () -> cipher.encrypt(id, new byte[0]));
        assertThrows(NullPointerException.class, () -> cipher.decrypt(null, new byte[30]));
        assertThrows(NullPointerException.class, () -> cipher.decrypt(id, null));
        assertEquals(0, keys.creates);
        assertEquals(0, keys.reads);
    }

    private static void assertInvalid(Runnable action) {
        assertEquals(SecretAccessException.Reason.INVALID_CIPHERTEXT,
                assertThrows(SecretAccessException.class, action::run).getReason());
    }
}
