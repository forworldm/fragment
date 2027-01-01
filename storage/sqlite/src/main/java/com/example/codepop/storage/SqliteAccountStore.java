package com.example.codepop.storage;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.storage.secrets.SecretAccessException;
import com.example.codepop.storage.secrets.SecretCipher;
import com.example.codepop.storage.sql.SqlDatabase;
import com.example.codepop.storage.sql.SqlRow;

import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Consumer;

/**
 * Synchronous SQLite persistence. Call on a worker thread. The caller owns the
 * database lifetime; no Android, executor, observer, or wall-clock dependency.
 */
public final class SqliteAccountStore {
    private final SqlDatabase database;
    private final SecretCipher cipher;
    private final Object preparationOwner = new Object();
    private final ThreadLocal<Boolean> writing = new ThreadLocal<>();

    public SqliteAccountStore(SqlDatabase database, SecretCipher cipher) {
        this.database = Objects.requireNonNull(database, "database");
        this.cipher = Objects.requireNonNull(cipher, "cipher");
        database.transaction(session -> { SqliteSchema.initialize(session); return null; });
    }

    /** Returns a complete consistent metadata snapshot without reading any secret row. */
    public AccountCatalog loadCatalog() { return database.transaction(CatalogReader::read); }

    /** Encrypts before acquiring a database transaction; retains no plaintext. */
    public PreparedSecret prepareSecret(UUID accountId, byte[] secret) {
        if (Boolean.TRUE.equals(writing.get())) {
            throw new IllegalStateException("Prepare secrets before entering the write callback");
        }
        Objects.requireNonNull(accountId, "accountId");
        return new PreparedSecret(preparationOwner, accountId, cipher.encrypt(accountId, secret));
    }

    /** Multiple edits, including account and secret creation, commit or roll back together. */
    public void write(Consumer<AccountWriter> action) {
        Objects.requireNonNull(action, "action");
        database.transaction(session -> {
            AccountWriter writer = new AccountWriter(session, preparationOwner);
            writing.set(true);
            try {
                action.accept(writer);
                writer.requireSuccessful();
                return null;
            } finally {
                writer.invalidate();
                writing.remove();
            }
        });
    }

    /** Returns a newly owned plaintext array; the caller should erase it after use. */
    public byte[] loadSecret(UUID accountId) {
        Objects.requireNonNull(accountId, "accountId");
        byte[] encrypted = database.transaction(session -> {
            List<SqlRow> rows = session.query("SELECT s.encrypted_secret AS encrypted_secret FROM totp_accounts a "
                    + "LEFT JOIN account_secrets s ON a.id = s.account_id WHERE a.id = ?", accountId.toString());
            if (rows.isEmpty()) {
                throw new SecretAccessException(SecretAccessException.Reason.ACCOUNT_NOT_FOUND);
            }
            byte[] blob = rows.get(0).bytes("encrypted_secret");
            if (blob == null) { throw new SecretAccessException(SecretAccessException.Reason.MISSING_SECRET); }
            return blob;
        });
        return cipher.decrypt(accountId, encrypted);
    }
}
