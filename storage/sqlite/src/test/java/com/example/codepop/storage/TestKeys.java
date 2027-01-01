package com.example.codepop.storage;

import com.example.codepop.storage.secrets.AesGcmSecretCipher;
import com.example.codepop.storage.secrets.SecretKeyProvider;

import java.security.GeneralSecurityException;

import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

final class TestKeys implements SecretKeyProvider {
    private final SecretKey key;
    boolean available = true;
    int creates;
    int reads;

    TestKeys() throws GeneralSecurityException {
        KeyGenerator generator = KeyGenerator.getInstance("AES");
        generator.init(256);
        key = generator.generateKey();
    }

    AesGcmSecretCipher cipher() { return new AesGcmSecretCipher(this); }

    @Override
    public SecretKey getOrCreate() throws GeneralSecurityException {
        creates++;
        return requireKey();
    }

    @Override
    public SecretKey getExisting() throws GeneralSecurityException {
        reads++;
        return requireKey();
    }

    private SecretKey requireKey() throws GeneralSecurityException {
        if (!available) { throw new GeneralSecurityException("Test key unavailable"); }
        return key;
    }
}
