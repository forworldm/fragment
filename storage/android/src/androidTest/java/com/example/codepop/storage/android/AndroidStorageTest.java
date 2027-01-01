package com.example.codepop.storage.android;

import android.content.Context;
import android.content.ContextWrapper;
import android.database.sqlite.SQLiteDatabase;

import androidx.test.platform.app.InstrumentationRegistry;

import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.storage.SqliteAccountStore;
import com.example.codepop.storage.PreparedSecret;
import com.example.codepop.storage.StorageException;
import com.example.codepop.storage.secrets.AesGcmSecretCipher;
import com.example.codepop.storage.secrets.SecretAccessException;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.io.DataInputStream;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.time.Instant;
import java.util.Collections;
import java.util.UUID;

import static org.junit.Assert.*;

/** Exercises the small Android-only SQLite/Keystore boundary on a device. */
public class AndroidStorageTest {
    private AndroidSqliteDatabase database;
    private SqliteAccountStore store;
    private AndroidSecretKeyProvider keys;
    private Context context;
    private File file;
    private String alias;

    @Before
    public void open() throws Exception {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        file = File.createTempFile("storage-test-", ".db", context.getNoBackupFilesDir());
        alias = "codepop.test." + UUID.randomUUID();
        keys = new AndroidSecretKeyProvider(alias);
        database = new AndroidSqliteDatabase(context, file);
        store = new SqliteAccountStore(database, new AesGcmSecretCipher(keys));
    }

    @After
    public void close() throws Exception {
        if (database != null) { database.close(); }
        if (file != null) { SQLiteDatabase.deleteDatabase(file); }
        if (alias != null) {
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore"); keyStore.load(null);
            keyStore.deleteEntry(alias);
        }
    }

    @Test
    public void realSqliteAndKeystorePersistAndKeepForeignKeyBehavior() {
        AccountGroup group = new AccountGroup(UUID.randomUUID(), "工作", 0, Instant.EPOCH, Instant.EPOCH);
        AccountTag tag = new AccountTag(UUID.randomUUID(), "Server", Instant.EPOCH, Instant.EPOCH);
        TotpAccount account = TotpAccount.builder(UUID.randomUUID(), "alice", Instant.EPOCH)
                .groupId(group.getId()).tagIds(Collections.singleton(tag.getId())).build();
        byte[] secret = {1, 2, 3, 4};
        PreparedSecret prepared = store.prepareSecret(account.getId(), secret);
        store.write(writer -> { writer.createGroup(group); writer.createTag(tag); writer.createAccount(account, prepared); });
        database.close();
        database = new AndroidSqliteDatabase(context, file);
        store = new SqliteAccountStore(database, new AesGcmSecretCipher(keys));
        assertEquals(account, store.loadCatalog().getAccounts().get(account.getId()));
        assertArrayEquals(secret, store.loadSecret(account.getId()));
        AccountGroup renamed = new AccountGroup(group.getId(), "公司", 1, Instant.EPOCH, Instant.EPOCH);
        store.write(writer -> writer.updateGroup(renamed));
        assertEquals(account, store.loadCatalog().getAccounts().get(account.getId()));
        store.write(writer -> { writer.deleteGroup(group.getId()); writer.deleteTag(tag.getId()); });
        TotpAccount ungrouped = store.loadCatalog().getAccounts().get(account.getId());
        assertNull(ungrouped.getGroupId());
        assertTrue(ungrouped.getTagIds().isEmpty());
        assertArrayEquals(secret, store.loadSecret(account.getId()));
    }

    @Test
    public void caughtSqliteConstraintFailureStillRollsBack() {
        AccountTag tag = new AccountTag(UUID.randomUUID(), "Server", Instant.EPOCH, Instant.EPOCH);
        assertThrows(StorageException.class, () -> database.transaction(session -> {
            session.execute("INSERT INTO account_tags VALUES (?, ?, ?, ?, ?)",
                    tag.getId().toString(), tag.getName(), tag.getNameKey(), 0, 0);
            try {
                session.execute("INSERT INTO account_tags VALUES (?, ?, ?, ?, ?)",
                        tag.getId().toString(), tag.getName(), tag.getNameKey(), 0, 0);
            } catch (StorageException expected) {
                assertEquals(StorageException.Reason.CONSTRAINT_VIOLATION, expected.getReason());
            }
            return null;
        }));
        assertTrue(store.loadCatalog().getTags().isEmpty());
    }

    @Test
    public void readingMissingKeystoreKeyDoesNotCreateIt() throws Exception {
        assertThrows(GeneralSecurityException.class, keys::getExisting);
        assertNotNull(keys.getOrCreate());
        assertNotNull(keys.getExisting());
    }

    @Test
    public void actualSqliteChecksAndSecretStatesKeepTypedErrors() {
        TotpAccount account = TotpAccount.builder(UUID.randomUUID(), "alice", Instant.EPOCH).build();
        PreparedSecret prepared = store.prepareSecret(account.getId(), new byte[] {1});
        store.write(writer -> writer.createAccount(account, prepared));
        assertEquals(StorageException.Reason.CONSTRAINT_VIOLATION, assertThrows(StorageException.class,
                () -> database.transaction(session -> {
                    session.execute("UPDATE totp_accounts SET digits = 5"); return null;
                })).getReason());
        database.transaction(session -> {
            session.execute("UPDATE account_secrets SET encrypted_secret = ?", new byte[] {0}); return null;
        });
        assertEquals(SecretAccessException.Reason.INVALID_CIPHERTEXT,
                assertThrows(SecretAccessException.class, () -> store.loadSecret(account.getId())).getReason());
        database.transaction(session -> { session.execute("DELETE FROM account_secrets"); return null; });
        assertEquals(SecretAccessException.Reason.MISSING_SECRET,
                assertThrows(SecretAccessException.class, () -> store.loadSecret(account.getId())).getReason());
        assertEquals(account, store.loadCatalog().getAccounts().get(account.getId()));
    }

    @Test
    public void corruptDatabaseFileIsPreserved() throws Exception {
        File corrupt = File.createTempFile("corrupt-test-", ".db", context.getNoBackupFilesDir());
        byte[] contents = new byte[512]; contents[0] = 1;
        try (FileOutputStream output = new FileOutputStream(corrupt)) { output.write(contents); }
        AndroidSqliteDatabase bad = new AndroidSqliteDatabase(context, corrupt);
        try {
            assertEquals(StorageException.Reason.CORRUPT_DATABASE, assertThrows(StorageException.class,
                    () -> new SqliteAccountStore(bad, new AesGcmSecretCipher(keys))).getReason());
            assertEquals(contents.length, corrupt.length());
            byte[] after = new byte[contents.length];
            try (DataInputStream input = new DataInputStream(new FileInputStream(corrupt))) { input.readFully(after); }
            assertArrayEquals(contents, after);
        } finally { bad.close(); SQLiteDatabase.deleteDatabase(corrupt); }
    }

    @Test
    public void publicFactoryUsesContextStoragePathAndKeyAliasAcrossReopen() throws Exception {
        File directory = new File(context.getNoBackupFilesDir(), "factory-test-" + UUID.randomUUID());
        assertTrue(directory.mkdir());
        String packageName = context.getPackageName() + ".test." + UUID.randomUUID();
        Context isolated = new ContextWrapper(context) {
            @Override public Context getApplicationContext() { return this; }
            @Override public File getNoBackupFilesDir() { return directory; }
            @Override public String getPackageName() { return packageName; }
        };
        TotpAccount account = TotpAccount.builder(UUID.randomUUID(), "factory", Instant.EPOCH).build();
        try {
            try (AndroidAccountStorage storage = AndroidAccountStorage.open(isolated)) {
                PreparedSecret prepared = storage.getStore().prepareSecret(account.getId(), new byte[] {4, 5});
                storage.getStore().write(writer -> writer.createAccount(account, prepared));
            }
            assertTrue(new File(directory, "codepop-accounts.db").isFile());
            try (AndroidAccountStorage storage = AndroidAccountStorage.open(isolated)) {
                assertEquals(account, storage.getStore().loadCatalog().getAccounts().get(account.getId()));
                assertArrayEquals(new byte[] {4, 5}, storage.getStore().loadSecret(account.getId()));
            }
        } finally {
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore"); keyStore.load(null);
            keyStore.deleteEntry(packageName + ".accounts.v1");
            SQLiteDatabase.deleteDatabase(new File(directory, "codepop-accounts.db"));
            assertTrue(directory.delete());
        }
    }
}
