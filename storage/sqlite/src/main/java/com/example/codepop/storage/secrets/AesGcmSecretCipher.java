package com.example.codepop.storage.secrets;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.InvalidKeyException;
import java.security.ProviderException;
import java.util.Arrays;
import java.util.Objects;
import java.util.UUID;

import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Version 1 envelope: version byte, 12-byte IV, then ciphertext with a 128-bit tag. */
public final class AesGcmSecretCipher implements SecretCipher {
    private static final int IV_LENGTH = 12;
    private static final int TAG_BITS = 128;
    private final SecretKeyProvider keys;

    public AesGcmSecretCipher(SecretKeyProvider keys) {
        this.keys = Objects.requireNonNull(keys, "keys");
    }

    @Override
    public byte[] encrypt(UUID accountId, byte[] secret) {
        Objects.requireNonNull(accountId, "accountId");
        Objects.requireNonNull(secret, "secret");
        if (secret.length == 0) { throw new IllegalArgumentException("secret must not be empty"); }
        SecretKey key = key(true);
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            cipher.updateAAD(context(accountId));
            byte[] ciphertext = cipher.doFinal(secret);
            byte[] iv = cipher.getIV();
            if (iv.length != IV_LENGTH) { throw new GeneralSecurityException("Unexpected IV length"); }
            byte[] envelope = new byte[1 + IV_LENGTH + ciphertext.length];
            envelope[0] = 1;
            System.arraycopy(iv, 0, envelope, 1, IV_LENGTH);
            System.arraycopy(ciphertext, 0, envelope, 1 + IV_LENGTH, ciphertext.length);
            return envelope;
        } catch (GeneralSecurityException | ProviderException e) {
            throw new SecretAccessException(SecretAccessException.Reason.KEY_UNAVAILABLE, e);
        }
    }

    @Override
    public byte[] decrypt(UUID accountId, byte[] encrypted) {
        Objects.requireNonNull(accountId, "accountId");
        Objects.requireNonNull(encrypted, "encrypted");
        if (encrypted.length < 1 + IV_LENGTH + TAG_BITS / 8 + 1 || encrypted[0] != 1) {
            throw new SecretAccessException(SecretAccessException.Reason.INVALID_CIPHERTEXT);
        }
        SecretKey key = key(false);
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key,
                    new GCMParameterSpec(TAG_BITS, Arrays.copyOfRange(encrypted, 1, 1 + IV_LENGTH)));
            cipher.updateAAD(context(accountId));
            return cipher.doFinal(encrypted, 1 + IV_LENGTH, encrypted.length - 1 - IV_LENGTH);
        } catch (InvalidKeyException | ProviderException e) {
            throw new SecretAccessException(SecretAccessException.Reason.KEY_UNAVAILABLE, e);
        } catch (GeneralSecurityException e) {
            throw new SecretAccessException(SecretAccessException.Reason.INVALID_CIPHERTEXT, e);
        }
    }

    private SecretKey key(boolean create) {
        try {
            return Objects.requireNonNull(create ? keys.getOrCreate() : keys.getExisting(), "key");
        } catch (GeneralSecurityException | ProviderException e) {
            throw new SecretAccessException(SecretAccessException.Reason.KEY_UNAVAILABLE, e);
        }
    }

    private static byte[] context(UUID accountId) {
        return ("CodePop/account-secret/v1/" + accountId).getBytes(StandardCharsets.UTF_8);
    }
}
