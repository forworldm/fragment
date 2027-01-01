package com.example.codepop.storage;

import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.storage.sql.SqlRow;
import com.example.codepop.storage.sql.SqlSession;

import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * Mutation scope supplied by SqliteAccountStore.write(). All operations form one
 * transaction. Any failed operation poisons the scope, even if its exception is
 * caught by the caller. No automatic clock, ID generation, or thread switching.
 */
public final class AccountWriter {
    private final SqlSession session;
    private final Object preparationOwner;
    private final Thread owner = Thread.currentThread();
    private boolean active = true;
    private boolean failed;

    AccountWriter(SqlSession session, Object preparationOwner) {
        this.session = session;
        this.preparationOwner = preparationOwner;
    }

    public void createGroup(AccountGroup group) {
        mutate(() -> {
            requireNew("SELECT id FROM account_groups WHERE id = ?", group.getId());
            requireUniqueName("SELECT id FROM account_groups WHERE name_key = ?", group.getNameKey(), group.getId());
            session.execute("INSERT INTO account_groups "
                        + "(id, name, name_key, sort_order, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)",
                group.getId().toString(), group.getName(), group.getNameKey(), group.getSortOrder(),
                group.getCreatedAt().toEpochMilli(), group.getUpdatedAt().toEpochMilli());
        });
    }

    public void updateGroup(AccountGroup group) {
        mutate(() -> {
            requireGroup(group.getId());
            requireUniqueName("SELECT id FROM account_groups WHERE name_key = ?", group.getNameKey(), group.getId());
            session.execute("UPDATE account_groups SET name = ?, name_key = ?, sort_order = ?, "
                            + "created_at_ms = ?, updated_at_ms = ? WHERE id = ?", group.getName(),
                    group.getNameKey(), group.getSortOrder(), group.getCreatedAt().toEpochMilli(),
                    group.getUpdatedAt().toEpochMilli(), group.getId().toString());
        });
    }

    /** Idempotent; accounts become ungrouped through the foreign key. */
    public void deleteGroup(UUID id) {
        mutate(() -> session.execute("DELETE FROM account_groups WHERE id = ?", requiredId(id)));
    }

    public void createTag(AccountTag tag) {
        mutate(() -> {
            requireNew("SELECT id FROM account_tags WHERE id = ?", tag.getId());
            requireUniqueName("SELECT id FROM account_tags WHERE name_key = ?", tag.getNameKey(), tag.getId());
            session.execute("INSERT INTO account_tags "
                        + "(id, name, name_key, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?)",
                tag.getId().toString(), tag.getName(), tag.getNameKey(),
                tag.getCreatedAt().toEpochMilli(), tag.getUpdatedAt().toEpochMilli());
        });
    }

    public void updateTag(AccountTag tag) {
        mutate(() -> {
            requireTag(tag.getId());
            requireUniqueName("SELECT id FROM account_tags WHERE name_key = ?", tag.getNameKey(), tag.getId());
            session.execute("UPDATE account_tags SET name = ?, name_key = ?, created_at_ms = ?, "
                            + "updated_at_ms = ? WHERE id = ?", tag.getName(), tag.getNameKey(),
                    tag.getCreatedAt().toEpochMilli(), tag.getUpdatedAt().toEpochMilli(), tag.getId().toString());
        });
    }

    /** Idempotent; only tag links cascade, never accounts or secrets. */
    public void deleteTag(UUID id) {
        mutate(() -> session.execute("DELETE FROM account_tags WHERE id = ?", requiredId(id)));
    }

    /** Metadata, all tag links, and the encrypted secret are inserted atomically. */
    public void createAccount(TotpAccount account, PreparedSecret secret) {
        mutate(() -> {
            byte[] encrypted = secret.encryptedFor(preparationOwner, account.getId());
            requireNew("SELECT id FROM totp_accounts WHERE id = ?", account.getId());
            requireReferences(account);
            session.execute("INSERT INTO totp_accounts (issuer, label, note, group_id, algorithm, digits, "
                    + "period_seconds, initial_time_seconds, pinned, sort_order, created_at_ms, updated_at_ms, id) "
                    + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", accountValues(account));
            insertTagLinks(account);
            insertSecret(account.getId(), encrypted);
        });
    }

    /** Updates metadata and replaces the tag membership; leaves the secret unchanged. */
    public void updateAccount(TotpAccount account) {
        mutate(() -> {
            requireAccount(account.getId());
            requireReferences(account);
            session.execute("UPDATE totp_accounts SET issuer = ?, label = ?, note = ?, group_id = ?, "
                    + "algorithm = ?, digits = ?, period_seconds = ?, initial_time_seconds = ?, "
                    + "pinned = ?, sort_order = ?, created_at_ms = ?, updated_at_ms = ? WHERE id = ?",
                    accountValues(account));
            session.execute("DELETE FROM account_tag_links WHERE account_id = ?", account.getId().toString());
            insertTagLinks(account);
        });
    }

    /** Can also repair a missing secret row for an existing account. */
    public void replaceSecret(UUID accountId, PreparedSecret secret) {
        mutate(() -> {
            byte[] encrypted = secret.encryptedFor(preparationOwner, accountId);
            requireAccount(accountId);
            session.execute("DELETE FROM account_secrets WHERE account_id = ?", accountId.toString());
            insertSecret(accountId, encrypted);
        });
    }

    /** Idempotent; secret and tag links cascade in the same transaction. */
    public void deleteAccount(UUID id) {
        mutate(() -> session.execute("DELETE FROM totp_accounts WHERE id = ?", requiredId(id)));
    }

    void requireSuccessful() {
        requireActive();
        if (failed) {
            throw new StorageException(StorageException.Reason.TRANSACTION_ABORTED,
                    "A failed operation requires transaction rollback");
        }
    }

    void invalidate() { active = false; }

    private void mutate(Runnable action) {
        requireSuccessful();
        try {
            action.run();
        } catch (RuntimeException | Error e) {
            failed = true;
            throw e;
        }
    }

    private void requireActive() {
        if (!active || owner != Thread.currentThread()) {
            throw new IllegalStateException("Writer is valid only on its transaction callback thread");
        }
    }

    private static String requiredId(UUID id) { return Objects.requireNonNull(id, "id").toString(); }

    private void requireAccount(UUID id) {
        requirePresent(!session.query("SELECT id FROM totp_accounts WHERE id = ?", requiredId(id)).isEmpty());
    }

    private void requireGroup(UUID id) {
        requirePresent(!session.query("SELECT id FROM account_groups WHERE id = ?", requiredId(id)).isEmpty());
    }

    private void requireTag(UUID id) {
        requirePresent(!session.query("SELECT id FROM account_tags WHERE id = ?", requiredId(id)).isEmpty());
    }

    private static void requirePresent(boolean present) {
        if (!present) { throw new StorageException(StorageException.Reason.NOT_FOUND, "Entity does not exist"); }
    }

    private void requireNew(String query, UUID id) {
        if (!session.query(query, requiredId(id)).isEmpty()) {
            throw new StorageException(StorageException.Reason.DUPLICATE_ID, "Entity ID already exists");
        }
    }

    private void requireUniqueName(String query, String key, UUID id) {
        List<SqlRow> rows = session.query(query, key);
        if (!rows.isEmpty() && !rows.get(0).text("id").equals(id.toString())) {
            throw new StorageException(StorageException.Reason.DUPLICATE_NAME, "Normalized name already exists");
        }
    }

    private void requireReferences(TotpAccount account) {
        if (account.getGroupId() != null) {
            requireReference("SELECT id FROM account_groups WHERE id = ?", account.getGroupId());
        }
        for (UUID tagId : account.getTagIds()) {
            requireReference("SELECT id FROM account_tags WHERE id = ?", tagId);
        }
    }

    private void requireReference(String query, UUID id) {
        if (session.query(query, id.toString()).isEmpty()) {
            throw new StorageException(StorageException.Reason.INVALID_REFERENCE, "Referenced category does not exist");
        }
    }

    private void insertTagLinks(TotpAccount account) {
        for (UUID tagId : account.getTagIds()) {
            session.execute("INSERT INTO account_tag_links (account_id, tag_id) VALUES (?, ?)",
                    account.getId().toString(), tagId.toString());
        }
    }

    private void insertSecret(UUID id, byte[] encrypted) {
        session.execute("INSERT INTO account_secrets (account_id, encrypted_secret) VALUES (?, ?)",
                id.toString(), encrypted);
    }

    private static Object[] accountValues(TotpAccount account) {
        return new Object[] { account.getIssuer(), account.getLabel(), account.getNote(),
                account.getGroupId() == null ? null : account.getGroupId().toString(),
                account.getParameters().getAlgorithm().name(), account.getParameters().getDigits(),
                account.getParameters().getPeriodSeconds(), account.getParameters().getInitialTime().getEpochSecond(),
                account.isPinned() ? 1 : 0, account.getSortOrder(), account.getCreatedAt().toEpochMilli(),
                account.getUpdatedAt().toEpochMilli(), account.getId().toString() };
    }
}
