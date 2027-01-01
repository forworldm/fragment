package com.example.codepop.storage;

import java.util.Objects;
import java.util.UUID;

/** Opaque encrypted payload prepared outside a write transaction for one store and account. */
public final class PreparedSecret {
    private final Object owner;
    private final UUID accountId;
    private final byte[] encrypted;

    PreparedSecret(Object owner, UUID accountId, byte[] encrypted) {
        this.owner = Objects.requireNonNull(owner, "owner");
        this.accountId = Objects.requireNonNull(accountId, "accountId");
        this.encrypted = Objects.requireNonNull(encrypted, "encrypted").clone();
        if (encrypted.length == 0) { throw new IllegalArgumentException("encrypted payload must not be empty"); }
    }

    public UUID getAccountId() { return accountId; }

    byte[] encryptedFor(Object owner, UUID accountId) {
        if (this.owner != owner || !this.accountId.equals(accountId)) {
            throw new IllegalArgumentException("Prepared secret belongs to a different store or account");
        }
        return encrypted.clone();
    }
}
