package com.example.codepop.storage.secrets;

import java.util.UUID;

/** Authenticated encryption bound to the account UUID; never modifies input arrays. */
public interface SecretCipher {
    byte[] encrypt(UUID accountId, byte[] secret);
    byte[] decrypt(UUID accountId, byte[] encrypted);
}
