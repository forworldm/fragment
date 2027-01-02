package com.example.codepop.application;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountQuery;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.application.account.AccountDraft;
import com.example.codepop.application.account.AccountOperations;
import com.example.codepop.application.category.CategoryOperations;
import com.example.codepop.application.otp.OtpCodeCache;
import com.example.codepop.storage.SqliteAccountStore;
import com.example.codepop.storage.secrets.AesGcmSecretCipher;
import com.example.codepop.storage.secrets.SecretKeyProvider;
import com.example.codepop.totp.TotpParameters;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.time.Instant;
import java.util.Arrays;
import java.util.Collections;
import java.util.UUID;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;

import static org.junit.Assert.*;

public class AccountOperationsTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();

    private static final Instant TIME = Instant.ofEpochMilli(1000);
    private final OtpCodeCache codes = new OtpCodeCache();
    private final AccountOperations operations = new AccountOperations(codes);

    private SqliteAccountStore store(JdbcTestDatabase database) {
        SecretKey key = new SecretKeySpec(new byte[32], "AES");
        return new SqliteAccountStore(database, new AesGcmSecretCipher(new SecretKeyProvider() {
            @Override
            public SecretKey getOrCreate() {
                return key;
            }

            @Override
            public SecretKey getExisting() {
                return key;
            }
        }));
    }

    private AccountDraft draft(String label) {
        return new AccountDraft("Issuer", label, "", null, Collections.emptySet(), TotpParameters.DEFAULT, false);
    }

    @Test
    public void editingAfterReorderKeepsLatestOrderAndCreationTime() throws Exception {
        try (JdbcTestDatabase database = new JdbcTestDatabase(folder.newFile())) {
            SqliteAccountStore store = store(database);
            UUID a = UUID.randomUUID();
            UUID b = UUID.randomUUID();
            operations.create(store, a, draft("a"), new byte[] {1}, TIME);
            operations.create(store, b, draft("b"), new byte[] {2}, TIME);

            operations.reorder(store, Arrays.asList(b, a), TIME.plusMillis(1));
            operations.edit(store, a, draft("renamed"), TIME.plusMillis(2));

            TotpAccount edited = store.loadCatalog().getAccounts().get(a);
            assertEquals("renamed", edited.getLabel());
            assertEquals(1000L, edited.getSortOrder());
            assertEquals(TIME, edited.getCreatedAt());
            assertArrayEquals(new byte[] {1}, store.loadSecret(a));
        }
    }

    @Test
    public void exhaustedAccountOrderIsRenumberedAndNewAccountAppended() throws Exception {
        try (JdbcTestDatabase database = new JdbcTestDatabase(folder.newFile())) {
            SqliteAccountStore store = store(database);
            UUID a = UUID.randomUUID();
            UUID b = UUID.randomUUID();
            operations.create(store, a, draft("z"), new byte[] {1}, TIME);
            TotpAccount existing = store.loadCatalog().getAccounts().get(a);
            store.write(writer -> writer.updateAccount(existing.toBuilder().sortOrder(Long.MAX_VALUE).build()));

            operations.create(store, b, draft("a"), new byte[] {2}, TIME);

            assertEquals(Arrays.asList(a, b),
                    Arrays.asList(store.loadCatalog().search(AccountQuery.builder().build()).get(0).getId(),
                            store.loadCatalog().search(AccountQuery.builder().build()).get(1).getId()));
            assertEquals(1000L, store.loadCatalog().getAccounts().get(b).getSortOrder());
        }
    }

    @Test
    public void groupRenameKeepsReorderAndExhaustedOrderAppends() throws Exception {
        try (JdbcTestDatabase database = new JdbcTestDatabase(folder.newFile())) {
            SqliteAccountStore store = store(database);
            UUID a = UUID.randomUUID();
            UUID b = UUID.randomUUID();
            store.write(writer -> {
                writer.createGroup(new AccountGroup(a, "A", 0, TIME, TIME));
                writer.createGroup(new AccountGroup(b, "B", Long.MAX_VALUE, TIME, TIME));
            });

            CategoryOperations.saveGroup(store, null, "New", TIME);
            assertEquals("New", store.loadCatalog().getOrderedGroups().get(2).getName());

            CategoryOperations.reorderGroups(store, Arrays.asList(b, a), TIME);
            AccountCatalog renamed = CategoryOperations.saveGroup(store, a, "Renamed", TIME);
            assertEquals(1000L, renamed.getGroups().get(a).getSortOrder());
            assertEquals(b, renamed.getOrderedGroups().get(0).getId());
        }
    }
}
