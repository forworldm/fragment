package com.example.codepop.storage.secrets;

import java.security.GeneralSecurityException;

import javax.crypto.SecretKey;

/** Android uses Keystore; JVM tests supply an ordinary generated AES key. */
public interface SecretKeyProvider {
    SecretKey getOrCreate() throws GeneralSecurityException;

    /** Must fail if the key is absent, without creating a replacement. */
    SecretKey getExisting() throws GeneralSecurityException;
}
