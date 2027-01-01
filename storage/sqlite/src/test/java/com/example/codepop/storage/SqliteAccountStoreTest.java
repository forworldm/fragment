package com.example.codepop.storage;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountQuery;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.GroupFilter;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.storage.secrets.SecretAccessException;
import com.example.codepop.storage.secrets.SecretCipher;
import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.totp.TotpParameters;

import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.time.Instant;
import java.util.Arrays;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.Assert.*;

public class SqliteAccountStoreTest {
    private static final Instant TIME = Instant.ofEpochMilli(-1234);
    private static final byte[] SECRET = "test-only-raw-totp-key-0123456789".getBytes(StandardCharsets.UTF_8);
    private final AccountGroup work = new AccountGroup(id(100), "工作", Long.MIN_VALUE, TIME, TIME);
    private final AccountGroup empty = new AccountGroup(id(101), "Empty", Long.MAX_VALUE, TIME, TIME);
    private final AccountTag prod = new AccountTag(id(200), "生产", TIME, TIME);
    private final AccountTag server = new AccountTag(id(201), "Server", TIME, TIME);
    private final TotpAccount account = TotpAccount.builder(id(1), "alice@example.com", TIME)
            .issuer("ＡＷＳ").note("备注 ' ? ; DROP TABLE totp_accounts; --")
            .groupId(work.getId()).tagIds(Arrays.asList(prod.getId(), server.getId()))
            .parameters(new TotpParameters(OtpAlgorithm.SHA512, 8, 45, Instant.ofEpochSecond(123)))
            .pinned(true).sortOrder(Long.MAX_VALUE).updatedAt(TIME.minusMillis(1)).build();

    @Rule public TemporaryFolder temporary = new TemporaryFolder();
    private File file;
    private JdbcTestDatabase database;
    private SqliteAccountStore store;
    private TestKeys keys;
    private PreparedSecret prepared;

    private static UUID id(long value) { return new UUID(0, value); }

    @Before
    public void open() throws Exception {
        file = temporary.newFile("accounts.db");
        keys = new TestKeys();
        database = new JdbcTestDatabase(file);
        store = new SqliteAccountStore(database, keys.cipher());
        prepared = store.prepareSecret(account.getId(), SECRET);
    }

    @After
    public void close() { database.close(); }

    private void seed() {
        store.write(writer -> {
            writer.createGroup(work);
            writer.createGroup(empty);
            writer.createTag(prod);
            writer.createTag(server);
            writer.createAccount(account, prepared);
        });
    }

    private void reopen() throws Exception {
        database.close();
        database = new JdbcTestDatabase(file);
        store = new SqliteAccountStore(database, keys.cipher());
    }

    private byte[] encryptedSecret() {
        return database.transaction(session -> session.query(
                "SELECT encrypted_secret FROM account_secrets WHERE account_id = ?", account.getId().toString())
                .get(0).bytes("encrypted_secret"));
    }

    private long count(String table) {
        // All callers use table names declared in this test, never user input.
        return database.transaction(session -> session.query("SELECT count(*) AS n FROM " + table).get(0).integer("n"));
    }

    @Test
    public void persistsEveryFieldAndSecretAcrossCloseAndReopen() throws Exception {
        seed();
        AccountCatalog original = store.loadCatalog();
        byte[] ciphertext = encryptedSecret();
        assertFalse(Arrays.equals(SECRET, ciphertext));
        reopen();
        AccountCatalog loaded = store.loadCatalog();
        assertEquals(original.getAccounts(), loaded.getAccounts());
        assertEquals(original.getGroups(), loaded.getGroups());
        assertEquals(original.getTags(), loaded.getTags());
        assertEquals(account, loaded.getAccounts().get(account.getId()));
        assertEquals(Arrays.asList(work, empty), loaded.getOrderedGroups());
        assertEquals(Arrays.asList(server, prod), loaded.getAccountTags(account.getId()));
        assertArrayEquals(ciphertext, encryptedSecret());
        assertArrayEquals(SECRET, store.loadSecret(account.getId()));
        assertFalse(new String(Files.readAllBytes(file.toPath()), StandardCharsets.ISO_8859_1)
                .contains(new String(SECRET, StandardCharsets.ISO_8859_1)));
    }

    @Test
    public void renamesAndReordersCategoriesWithoutDeletingLinksOrSecrets() {
        seed();
        byte[] ciphertext = encryptedSecret();
        AccountGroup renamed = new AccountGroup(work.getId(), "公司", 20, TIME, TIME.plusMillis(1));
        AccountTag renamedTag = new AccountTag(prod.getId(), "0 Production", TIME, TIME.plusMillis(1));
        store.write(writer -> { writer.updateGroup(renamed); writer.updateTag(renamedTag); });
        AccountCatalog loaded = store.loadCatalog();
        assertEquals(account, loaded.getAccounts().get(account.getId()));
        assertEquals(Arrays.asList(renamedTag, server), loaded.getAccountTags(account.getId()));
        assertEquals(1, loaded.search(AccountQuery.builder().keyword("公司 production").build()).size());
        assertEquals(2, count("account_tag_links"));
        assertArrayEquals(ciphertext, encryptedSecret());
        assertArrayEquals(SECRET, store.loadSecret(account.getId()));
    }

    @Test
    public void updatesAccountAndReplacesTagSetWithoutTouchingSecret() {
        seed();
        byte[] ciphertext = encryptedSecret();
        TotpAccount updated = account.toBuilder().issuer("GitHub").label("bob").note("")
                .groupId(null).tagIds(Collections.singleton(server.getId()))
                .parameters(TotpParameters.DEFAULT).pinned(false).sortOrder(Long.MIN_VALUE)
                .updatedAt(TIME.plusMillis(1)).build();
        store.write(writer -> writer.updateAccount(updated));
        assertEquals(updated, store.loadCatalog().getAccounts().get(account.getId()));
        assertEquals(1, count("account_tag_links"));
        assertArrayEquals(ciphertext, encryptedSecret());
        assertArrayEquals(SECRET, store.loadSecret(account.getId()));
    }

    @Test
    public void deletionRulesPreserveAccountsAndCascadeOnlyOwnedRows() {
        seed();
        store.write(writer -> { writer.deleteGroup(work.getId()); writer.deleteTag(prod.getId()); });
        TotpAccount loaded = store.loadCatalog().getAccounts().get(account.getId());
        assertNull(loaded.getGroupId());
        assertEquals(Collections.singleton(server.getId()), loaded.getTagIds());
        assertArrayEquals(SECRET, store.loadSecret(account.getId()));
        assertEquals(1, count("account_tag_links"));
        store.write(writer -> writer.deleteAccount(account.getId()));
        assertEquals(0, count("totp_accounts"));
        assertEquals(0, count("account_secrets"));
        assertEquals(0, count("account_tag_links"));
        assertEquals(1, count("account_groups"));
        assertEquals(1, count("account_tags"));
        store.write(writer -> {
            writer.deleteAccount(account.getId()); writer.deleteGroup(work.getId()); writer.deleteTag(prod.getId());
        });
    }

    @Test
    public void callbackFailureRollsBackAllPriorEdits() {
        assertThrows(IllegalStateException.class, () -> store.write(writer -> {
            writer.createGroup(work);
            writer.createTag(prod);
            throw new IllegalStateException("Abort test transaction");
        }));
        assertEquals(0, count("account_groups"));
        assertEquals(0, count("account_tags"));
        seed();
        byte[] ciphertext = encryptedSecret();
        PreparedSecret replacement = store.prepareSecret(account.getId(), new byte[] {9});
        assertThrows(IllegalStateException.class, () -> store.write(writer -> {
            writer.replaceSecret(account.getId(), replacement);
            writer.deleteTag(prod.getId());
            throw new IllegalStateException("Abort replacement");
        }));
        assertArrayEquals(ciphertext, encryptedSecret());
        assertEquals(2, count("account_tag_links"));
    }

    @Test
    public void brokenForeignKeyRollsBackAccountSecretAndCategories() {
        assertReason(StorageException.Reason.INVALID_REFERENCE, () -> store.write(writer -> {
            writer.createGroup(work);
            writer.createTag(prod);
            writer.createAccount(account, prepared);
        }));
        assertEquals(0, count("account_groups"));
        assertEquals(0, count("account_tags"));
        assertEquals(0, count("totp_accounts"));
        assertEquals(0, count("account_tag_links"));
        assertEquals(0, count("account_secrets"));
    }

    @Test
    public void failedTagReplacementRestoresPreviousMetadataAndLinks() {
        seed();
        database.transaction(session -> {
            session.execute("CREATE TRIGGER reject_server_link BEFORE INSERT ON account_tag_links "
                    + "WHEN NEW.tag_id = '" + server.getId() + "' "
                    + "BEGIN SELECT RAISE(ABORT, 'Test link failure'); END");
            return null;
        });
        TotpAccount invalid = account.toBuilder().label("changed")
                .tagIds(Collections.singleton(server.getId())).build();
        assertReason(StorageException.Reason.CONSTRAINT_VIOLATION,
                () -> store.write(writer -> writer.updateAccount(invalid)));
        assertEquals(account, store.loadCatalog().getAccounts().get(account.getId()));
        assertEquals(2, count("account_tag_links"));
        assertArrayEquals(SECRET, store.loadSecret(account.getId()));
    }

    @Test
    public void caughtOperationFailureStillRollsBackTransaction() {
        seed();
        assertThrows(StorageException.class, () -> store.write(writer -> {
            writer.deleteTag(prod.getId());
            try { writer.updateGroup(null); } catch (NullPointerException expected) { /* Deliberately caught. */ }
        }));
        assertEquals(2, store.loadCatalog().getTags().size());
        assertEquals(2, count("account_tag_links"));
        assertThrows(StorageException.class, () -> store.write(writer -> {
            writer.deleteTag(prod.getId());
            try { writer.createTag(server); } catch (StorageException expected) { /* Deliberately caught. */ }
        }));
        assertEquals(2, count("account_tag_links"));
    }

    @Test
    public void rejectsDuplicateIdsAndNormalizedNamesWithoutReplaceSideEffects() {
        seed();
        byte[] ciphertext = encryptedSecret();
        PreparedSecret replacement = store.prepareSecret(account.getId(), new byte[] {9});
        assertReason(StorageException.Reason.DUPLICATE_ID,
                () -> store.write(writer -> writer.createAccount(account, replacement)));
        AccountTag duplicateName = new AccountTag(id(203), "ＳＥＲＶＥＲ", TIME, TIME);
        assertReason(StorageException.Reason.DUPLICATE_NAME, () -> store.write(writer -> writer.createTag(duplicateName)));
        AccountGroup duplicateGroup = new AccountGroup(id(103), " 工作 ", 0, TIME, TIME);
        assertReason(StorageException.Reason.DUPLICATE_NAME, () -> store.write(writer -> writer.createGroup(duplicateGroup)));
        AccountGroup conflictingRename = new AccountGroup(work.getId(), empty.getName(), 0, TIME, TIME);
        assertReason(StorageException.Reason.DUPLICATE_NAME,
                () -> store.write(writer -> writer.updateGroup(conflictingRename)));
        assertEquals(account, store.loadCatalog().getAccounts().get(account.getId()));
        assertEquals(2, count("account_tag_links"));
        assertArrayEquals(ciphertext, encryptedSecret());
    }

    @Test
    public void missingUpdatesFailAndDeletesRemainIdempotent() {
        assertReason(StorageException.Reason.NOT_FOUND, () -> store.write(writer -> writer.updateAccount(account)));
        assertReason(StorageException.Reason.NOT_FOUND, () -> store.write(writer -> writer.updateGroup(work)));
        assertReason(StorageException.Reason.NOT_FOUND, () -> store.write(writer -> writer.updateTag(prod)));
        assertReason(StorageException.Reason.NOT_FOUND,
                () -> store.write(writer -> writer.replaceSecret(account.getId(), prepared)));
        assertEquals(0, count("account_secrets"));
        assertEquals(SecretAccessException.Reason.ACCOUNT_NOT_FOUND,
                assertThrows(SecretAccessException.class, () -> store.loadSecret(account.getId())).getReason());
    }

    @Test
    public void metadataLoadingNeverQueriesOrDecryptsSecrets() {
        seed();
        SecretCipher forbidden = new SecretCipher() {
            @Override public byte[] encrypt(UUID id, byte[] raw) { throw new AssertionError("Unexpected encryption"); }
            @Override public byte[] decrypt(UUID id, byte[] blob) { throw new AssertionError("Unexpected decryption"); }
        };
        SqliteAccountStore metadataOnly = new SqliteAccountStore(database, forbidden);
        database.queries.clear();
        assertEquals(account, metadataOnly.loadCatalog().getAccounts().get(account.getId()));
        assertFalse(database.queries.stream().anyMatch(sql -> sql.contains("account_secrets")));
        keys.available = false;
        assertEquals(account, store.loadCatalog().getAccounts().get(account.getId()));
        assertEquals(SecretAccessException.Reason.KEY_UNAVAILABLE,
                assertThrows(SecretAccessException.class, () -> store.loadSecret(account.getId())).getReason());
    }

    @Test
    public void missingAndCorruptSecretsHavePerAccountErrorsAndCanBeReplaced() {
        seed();
        database.transaction(session -> {
            session.execute("DELETE FROM account_secrets WHERE account_id = ?", account.getId().toString());
            return null;
        });
        assertEquals(SecretAccessException.Reason.MISSING_SECRET,
                assertThrows(SecretAccessException.class, () -> store.loadSecret(account.getId())).getReason());
        assertEquals(account, store.loadCatalog().getAccounts().get(account.getId()));
        store.write(writer -> writer.replaceSecret(account.getId(), prepared));
        assertArrayEquals(SECRET, store.loadSecret(account.getId()));
        byte[] corrupt = encryptedSecret();
        corrupt[corrupt.length - 1] ^= 1;
        database.transaction(session -> {
            session.execute("UPDATE account_secrets SET encrypted_secret = ? WHERE account_id = ?",
                    corrupt, account.getId().toString());
            return null;
        });
        assertEquals(SecretAccessException.Reason.INVALID_CIPHERTEXT,
                assertThrows(SecretAccessException.class, () -> store.loadSecret(account.getId())).getReason());
        assertEquals(account, store.loadCatalog().getAccounts().get(account.getId()));
        PreparedSecret replacement = store.prepareSecret(account.getId(), new byte[] {7, 8});
        store.write(writer -> writer.replaceSecret(account.getId(), replacement));
        assertArrayEquals(new byte[] {7, 8}, store.loadSecret(account.getId()));
    }

    @Test
    public void preparationFailureDoesNotChangeDatabaseRows() {
        seed();
        byte[] ciphertext = encryptedSecret();
        keys.available = false;
        assertThrows(SecretAccessException.class, () -> store.prepareSecret(account.getId(), SECRET));
        assertThrows(SecretAccessException.class, () -> store.prepareSecret(id(2), SECRET));
        assertEquals(1, count("totp_accounts"));
        assertArrayEquals(ciphertext, encryptedSecret());
        assertThrows(IllegalArgumentException.class,
                () -> store.prepareSecret(account.getId(), new byte[0]));
        assertArrayEquals(ciphertext, encryptedSecret());
    }

    @Test
    public void mismatchedNameKeysRequireMigrationWithoutRewritingStoredValues() {
        seed();
        database.transaction(session -> {
            session.execute("UPDATE account_tags SET name_key = ? WHERE id = ?", "old-key", prod.getId().toString());
            return null;
        });
        assertReason(StorageException.Reason.INVALID_DATA, store::loadCatalog);
        assertEquals("old-key", database.transaction(session -> session.query(
                "SELECT name_key FROM account_tags WHERE id = ?", prod.getId().toString()).get(0).text("name_key")));
        assertArrayEquals(SECRET, store.loadSecret(account.getId()));
    }

    @Test
    public void newerSchemaIsRejectedWithoutDestroyingData() {
        seed();
        database.transaction(session -> { session.execute("PRAGMA user_version = 999"); return null; });
        assertReason(StorageException.Reason.UNSUPPORTED_SCHEMA, () -> new SqliteAccountStore(database, keys.cipher()));
        assertEquals(999, (long) database.transaction(session ->
                session.query("PRAGMA user_version").get(0).integer("user_version")));
        assertEquals(1, count("totp_accounts"));
        assertEquals(1, count("account_secrets"));
    }

    @Test
    public void databaseChecksRejectInvalidConfigurationAndDanglingReferences() {
        seed();
        for (String assignment : Arrays.asList("digits = 5", "digits = 9", "digits = 6.5", "period_seconds = 0",
                "period_seconds = 2147483648", "initial_time_seconds = -1", "initial_time_seconds = 9223372036854775807",
                "pinned = 2", "algorithm = 'MD5'",
                "group_id = 'missing'", "issuer = '', label = ''")) {
            assertReason(StorageException.Reason.CONSTRAINT_VIOLATION, () -> database.transaction(session -> {
                session.execute("UPDATE totp_accounts SET " + assignment);
                return null;
            }));
        }
        assertEquals(account, store.loadCatalog().getAccounts().get(account.getId()));
        assertArrayEquals(SECRET, store.loadSecret(account.getId()));
    }

    @Test
    public void nonCanonicalStoredIdsAreNotSilentlyReinterpreted() {
        database.transaction(session -> {
            session.execute("INSERT INTO account_groups VALUES (?, ?, ?, ?, ?, ?)",
                    "1-1-1-1-1", "Name", "name", 0, 0, 0);
            return null;
        });
        assertReason(StorageException.Reason.INVALID_DATA, store::loadCatalog);
    }

    @Test
    public void preparedSecretCommitsWithoutKeyProviderCallsAndCannotCrossAccountsOrStores() {
        keys.available = false;
        seed();
        assertEquals(account, store.loadCatalog().getAccounts().get(account.getId()));
        assertEquals(1, keys.creates);
        assertEquals(0, keys.reads);
        keys.available = true;
        assertArrayEquals(SECRET, store.loadSecret(account.getId()));
        TotpAccount other = TotpAccount.builder(id(2), "other", TIME).build();
        assertThrows(IllegalArgumentException.class, () -> store.write(writer -> writer.createAccount(other, prepared)));
        SqliteAccountStore otherStore = new SqliteAccountStore(database, keys.cipher());
        PreparedSecret foreign = otherStore.prepareSecret(account.getId(), new byte[] {9});
        assertThrows(IllegalArgumentException.class,
                () -> store.write(writer -> writer.replaceSecret(account.getId(), foreign)));
        assertArrayEquals(SECRET, store.loadSecret(account.getId()));
        assertEquals(1, count("totp_accounts"));
    }

    @Test
    public void preparingInsideWriteCallbackIsRejectedBeforeKeyAccess() {
        int before = keys.creates;
        assertThrows(IllegalStateException.class, () -> store.write(writer -> {
            writer.createGroup(work);
            store.prepareSecret(account.getId(), SECRET);
        }));
        assertEquals(before, keys.creates);
        assertEquals(0, count("account_groups"));
        PreparedSecret afterFailure = store.prepareSecret(account.getId(), SECRET);
        assertEquals(account.getId(), afterFailure.getAccountId());
    }

    @Test
    public void validCategoryRenamesAndUpdatesDoNotConflictWithTheirOwnNames() {
        seed();
        store.write(writer -> { writer.updateGroup(work); writer.updateTag(server); writer.updateAccount(account); });
        assertEquals(account, store.loadCatalog().getAccounts().get(account.getId()));
        AccountTag conflict = new AccountTag(prod.getId(), "ＳＥＲＶＥＲ", TIME, TIME);
        assertReason(StorageException.Reason.DUPLICATE_NAME, () -> store.write(writer -> writer.updateTag(conflict)));
        assertReason(StorageException.Reason.DUPLICATE_ID, () -> store.write(writer -> writer.createGroup(work)));
        assertReason(StorageException.Reason.DUPLICATE_ID, () -> store.write(writer -> writer.createTag(server)));
        TotpAccount invalidGroup = account.toBuilder().groupId(id(999)).build();
        assertReason(StorageException.Reason.INVALID_REFERENCE,
                () -> store.write(writer -> writer.updateAccount(invalidGroup)));
        TotpAccount invalidTag = account.toBuilder().tagIds(Collections.singleton(id(999))).build();
        assertReason(StorageException.Reason.INVALID_REFERENCE,
                () -> store.write(writer -> writer.updateAccount(invalidTag)));
    }

    @Test
    public void whitespaceOnlyRowsAreRejectedAtTheModelMappingBoundary() {
        database.transaction(session -> {
            session.execute("INSERT INTO account_groups VALUES (?, ?, ?, ?, ?, ?)",
                    id(800).toString(), "　 ", "legacy", 0, 0, 0);
            return null;
        });
        assertReason(StorageException.Reason.INVALID_DATA, store::loadCatalog);
        assertEquals(1, count("account_groups"));
    }

    @Test
    public void bulkTransactionsPreserveDuplicateAccountNamesAndStableOrdering() throws Exception {
        List<TotpAccount> accounts = new ArrayList<>();
        Map<UUID, PreparedSecret> secrets = new HashMap<>();
        for (int i = 149; i >= 0; i--) {
            TotpAccount item = TotpAccount.builder(id(1000 + i), "same-name", TIME)
                    .groupId(i % 2 == 0 ? work.getId() : null).sortOrder(i)
                    .tagIds(i % 3 == 0 ? Arrays.asList(prod.getId(), server.getId()) : Collections.emptySet())
                    .parameters(TotpParameters.of(OtpAlgorithm.values()[i % 3], 6 + i % 3, 30 + i)).build();
            accounts.add(item);
            secrets.put(item.getId(), store.prepareSecret(item.getId(), SECRET));
        }
        store.write(writer -> {
            writer.createGroup(work); writer.createGroup(empty); writer.createTag(prod); writer.createTag(server);
            for (TotpAccount item : accounts) {
                writer.createAccount(item, secrets.get(item.getId()));
            }
        });
        reopen();
        AccountCatalog catalog = store.loadCatalog();
        assertEquals(150, catalog.countAccounts(GroupFilter.all()));
        assertEquals(75, catalog.countAccounts(GroupFilter.inGroup(work.getId())));
        assertEquals(75, catalog.countAccounts(GroupFilter.ungrouped()));
        assertEquals(50, catalog.countAccountsWithTag(prod.getId()));
        assertEquals(id(1000), catalog.search(AccountQuery.builder().build()).get(0).getId());
        assertEquals(id(1149), catalog.search(AccountQuery.builder().build()).get(149).getId());
        for (int i = 0; i < 150; i++) {
            assertEquals(TotpParameters.of(OtpAlgorithm.values()[i % 3], 6 + i % 3, 30 + i),
                    catalog.getAccounts().get(id(1000 + i)).getParameters());
        }
        assertArrayEquals(SECRET, store.loadSecret(id(1149)));
    }

    private static void assertReason(StorageException.Reason reason, Runnable action) {
        assertEquals(reason, assertThrows(StorageException.class, action::run).getReason());
    }
}
