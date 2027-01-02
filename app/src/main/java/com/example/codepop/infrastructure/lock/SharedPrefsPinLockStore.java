package com.example.codepop.infrastructure.lock;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.example.codepop.application.lock.PinLockStore;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Stores PIN lock metadata in SharedPreferences with an Android Keystore AES-GCM envelope. */
public final class SharedPrefsPinLockStore implements PinLockStore {
    private static final String PREFS_NAME = "codepop_app_lock";
    private static final String KEY_VERIFIER = "pin_verifier";
    private static final String KEY_BIOMETRIC = "biometric_enabled";
    private static final String KEY_FAILED = "failed_attempts";
    private static final String KEY_LOCKED_UNTIL = "locked_until_ms";
    private static final String KEY_ALIAS = "codepop_pin_lock_v1";
    private static final int IV_LENGTH = 12;

    private final SharedPreferences prefs;

    public SharedPrefsPinLockStore(Context context) {
        this.prefs = context.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    @Override
    public boolean hasVerifier() {
        return prefs.contains(KEY_VERIFIER);
    }

    @Override
    public String readVerifier() {
        try {
            if (!hasVerifier()) {
                return null;
            }
            String wrapped = prefs.getString(KEY_VERIFIER, null);
            if (wrapped == null || wrapped.isEmpty()) {
                throw new Failure();
            }
            byte[] envelope = Base64.decode(wrapped, Base64.NO_WRAP);
            if (envelope.length <= IV_LENGTH) {
                throw new Failure();
            }
            byte[] iv = Arrays.copyOfRange(envelope, 0, IV_LENGTH);
            byte[] ciphertext = Arrays.copyOfRange(envelope, IV_LENGTH, envelope.length);
            SecretKey key = loadKey(false);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
            cipher.updateAAD(KEY_ALIAS.getBytes(StandardCharsets.UTF_8));
            byte[] plain = cipher.doFinal(ciphertext);
            try {
                return new String(plain, StandardCharsets.UTF_8);
            } finally {
                Arrays.fill(plain, (byte) 0);
            }
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            throw new Failure();
        }
    }

    @Override
    public void writeVerifier(String verifier) {
        try {
            SecretKey key = loadKey(true);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            cipher.updateAAD(KEY_ALIAS.getBytes(StandardCharsets.UTF_8));
            byte[] plain = verifier.getBytes(StandardCharsets.UTF_8);
            byte[] ciphertext;
            try {
                ciphertext = cipher.doFinal(plain);
            } finally {
                Arrays.fill(plain, (byte) 0);
            }
            byte[] iv = cipher.getIV();
            byte[] envelope = new byte[iv.length + ciphertext.length];
            System.arraycopy(iv, 0, envelope, 0, iv.length);
            System.arraycopy(ciphertext, 0, envelope, iv.length, ciphertext.length);
            commit(prefs.edit()
                    .putString(KEY_VERIFIER, Base64.encodeToString(envelope, Base64.NO_WRAP))
                    .putInt(KEY_FAILED, 0)
                    .putLong(KEY_LOCKED_UNTIL, 0L));
        } catch (GeneralSecurityException | IOException e) {
            throw new Failure();
        }
    }

    @Override
    public boolean isBiometricEnabled() {
        return prefs.getBoolean(KEY_BIOMETRIC, false);
    }

    @Override
    public void setBiometricEnabled(boolean enabled) {
        commit(prefs.edit().putBoolean(KEY_BIOMETRIC, enabled));
    }

    @Override
    public int getFailedAttempts() {
        return prefs.getInt(KEY_FAILED, 0);
    }

    @Override
    public long getLockedUntilMs() {
        return prefs.getLong(KEY_LOCKED_UNTIL, 0L);
    }

    @Override
    public void saveFailureState(int failedAttempts, long lockedUntilMs) {
        commit(prefs.edit()
                .putInt(KEY_FAILED, failedAttempts)
                .putLong(KEY_LOCKED_UNTIL, lockedUntilMs));
    }

    @Override
    public void clearAll() {
        commit(prefs.edit().clear());
    }

    private static void commit(SharedPreferences.Editor editor) {
        if (!editor.commit()) {
            throw new Failure();
        }
    }

    private static SecretKey loadKey(boolean create) throws GeneralSecurityException, IOException {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            return (SecretKey) keyStore.getKey(KEY_ALIAS, null);
        }
        if (!create) {
            throw new Failure();
        }

        KeyGenerator generator = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }
}
