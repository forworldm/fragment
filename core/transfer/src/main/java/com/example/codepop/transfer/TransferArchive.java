package com.example.codepop.transfer;

import com.example.codepop.accounts.AccountCatalog;

import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/** Validated complete metadata plus owned plaintext secrets. Close promptly after use. */
public final class TransferArchive implements AutoCloseable {
    private final AccountCatalog catalog;
    private final Map<UUID, byte[]> secrets = new HashMap<>();
    private boolean closed;

    public TransferArchive(AccountCatalog catalog, Map<UUID, byte[]> secrets) {
        this.catalog = Objects.requireNonNull(catalog, "catalog");
        Objects.requireNonNull(secrets, "secrets");
        if (catalog.getAccounts().size() > TransferLimits.MAX_ACCOUNTS
                || catalog.getGroups().size() > TransferLimits.MAX_ACCOUNTS
                || catalog.getTags().size() > TransferLimits.MAX_ACCOUNTS) {
            throw TransferLimits.exceeded();
        }
        if (!catalog.getAccounts().keySet().equals(secrets.keySet())) {
            throw new IllegalArgumentException("Exactly one secret per account is required");
        }

        catalog.getGroups().values().forEach(group -> TransferLimits.text(group.getName()));
        catalog.getTags().values().forEach(tag -> TransferLimits.text(tag.getName()));
        catalog.getAccounts().values().forEach(account -> {
            TransferLimits.text(account.getIssuer());
            TransferLimits.text(account.getLabel());
            TransferLimits.text(account.getNote());
        });

        long totalSecretBytes = 0;
        for (byte[] secret : secrets.values()) {
            totalSecretBytes += Objects.requireNonNull(secret, "secret").length;
            if (totalSecretBytes > TransferLimits.MAX_INPUT_BYTES) {
                throw TransferLimits.exceeded();
            }
        }
        try {
            secrets.forEach((id, secret) -> {
                Objects.requireNonNull(secret, "secret");
                if (secret.length == 0 || secret.length > TransferLimits.MAX_SECRET_BYTES) {
                    throw new IllegalArgumentException("Invalid secret length");
                }
                this.secrets.put(id, secret.clone());
            });
        } catch (RuntimeException | Error e) {
            close();
            throw e;
        }
    }

    public AccountCatalog getCatalog() {
        return catalog;
    }

    /** Caller owns the returned copy and must erase it when finished. */
    public synchronized byte[] copySecret(UUID id) {
        if (closed) {
            throw new IllegalStateException("Transfer archive is closed");
        }

        byte[] value = secrets.get(Objects.requireNonNull(id, "id"));
        if (value == null) {
            throw new IllegalArgumentException("Unknown account ID");
        }

        return value.clone();
    }

    public synchronized void requireOpen() {
        if (closed) {
            throw new IllegalStateException("Transfer archive is closed");
        }
    }

    @Override
    public synchronized void close() {
        secrets.values().forEach(value -> Arrays.fill(value, (byte) 0));
        secrets.clear();
        closed = true;
    }

    @Override
    public String toString() {
        return "TransferArchive{accounts=" + catalog.getAccounts().size() + '}';
    }
}
