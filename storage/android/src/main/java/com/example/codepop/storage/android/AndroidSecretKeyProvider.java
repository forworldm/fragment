package com.example.codepop.storage.android;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import com.example.codepop.storage.secrets.SecretKeyProvider;

import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyStore;

import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

/** Creates a non-exportable AES key; decryption never silently generates a replacement. */
final class AndroidSecretKeyProvider implements SecretKeyProvider {
    private static final Object KEY_LOCK = new Object();
    private final String alias;

    AndroidSecretKeyProvider(String alias) { this.alias = alias; }

    @Override
    public SecretKey getOrCreate() throws GeneralSecurityException {
        synchronized (KEY_LOCK) {
            KeyStore store = load();
            if (store.containsAlias(alias)) { return existing(store); }
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(alias,
                    KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).setRandomizedEncryptionRequired(true).build());
            return generator.generateKey();
        }
    }

    @Override
    public SecretKey getExisting() throws GeneralSecurityException {
        synchronized (KEY_LOCK) { return existing(load()); }
    }

    private SecretKey existing(KeyStore store) throws GeneralSecurityException {
        java.security.Key key = store.getKey(alias, null);
        if (!(key instanceof SecretKey)) { throw new GeneralSecurityException("Storage key is unavailable"); }
        return (SecretKey) key;
    }

    private static KeyStore load() throws GeneralSecurityException {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        try { store.load(null); }
        catch (IOException e) { throw new GeneralSecurityException("Cannot load Android Keystore", e); }
        return store;
    }
}
