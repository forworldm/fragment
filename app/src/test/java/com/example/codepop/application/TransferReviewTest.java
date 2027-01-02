package com.example.codepop.application;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.application.otp.OtpCodeCache;
import com.example.codepop.application.transfer.AccountExportOperations;
import com.example.codepop.application.transfer.AccountImportOperations;
import com.example.codepop.application.transfer.BatchIssue;
import com.example.codepop.application.transfer.CategoryMapping;
import com.example.codepop.application.transfer.ExportRequest;
import com.example.codepop.application.transfer.ImportCategoryValidator;
import com.example.codepop.application.transfer.ImportDecoder;
import com.example.codepop.application.transfer.ImportEntryDraft;
import com.example.codepop.application.transfer.ImportSession;
import com.example.codepop.storage.SqliteAccountStore;
import com.example.codepop.storage.StorageException;
import com.example.codepop.transfer.BackupCodec;
import com.example.codepop.transfer.BackupDocument;
import com.example.codepop.transfer.GoogleMigrationCodec;
import com.example.codepop.transfer.GoogleMigrationPayload;
import com.example.codepop.transfer.GoogleOtpParameters;
import com.example.codepop.transfer.TotpCliDocument;
import com.example.codepop.transfer.TotpCliEntry;
import com.example.codepop.transfer.TransferArchive;
import com.example.codepop.transfer.TransferException;

import com.example.codepop.storage.secrets.AesGcmSecretCipher;
import com.example.codepop.storage.secrets.SecretKeyProvider;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.Assert.*;

public class TransferReviewTest {
    private static final Instant NOW = Instant.parse("2027-01-02T00:00:00Z");

    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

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

    private AccountCatalog empty() {
        return new AccountCatalog(Collections.emptyList(), Collections.emptyList(), Collections.emptyList());
    }

    @Test
    public void invalidEditableFieldsRemainInvalidUntilExplicitlyRepaired() {
        try (TotpCliEntry raw = new TotpCliEntry("alice", new byte[] {1}, "Work", "SHA1", 5L, 0L);
             TotpCliDocument document = new TotpCliDocument(Collections.singletonList(raw));
             ImportSession session = ImportSession.fromTotpCli(document, empty())) {
            ImportEntryDraft draft = session.getEntries().get(0);
            session.applyStandardDefaultsToMissing(false);
            assertEquals(ImportEntryDraft.Issue.INVALID_DIGITS, draft.blockingIssue());
            assertEquals(Integer.valueOf(-1), draft.periodSeconds);
            draft.digits = 6;
            assertEquals(ImportEntryDraft.Issue.INVALID_PERIOD, draft.blockingIssue());
            draft.periodSeconds = 30;
            assertEquals(ImportEntryDraft.Issue.NONE, draft.blockingIssue());
            assertFalse(draft.selected);
        }
    }

    @Test(timeout = 2000)
    public void batchDiagnosticsScaleWithReceivedParts() {
        try (GoogleMigrationPayload payload = new GoogleMigrationPayload(
                     Collections.emptyList(), 1, Integer.MAX_VALUE, 0, 42);
             ImportSession session = ImportSession.fromGooglePayloads(Collections.singletonList(payload), empty())) {
            assertEquals(1, session.getBatchNotes().size());
            BatchIssue issue = session.getBatchNotes().get(0);
            assertEquals(BatchIssue.Kind.MISSING_PARTS, issue.kind);
            assertEquals(1, issue.actual);
            assertEquals(Integer.MAX_VALUE, issue.expected);
        }
    }

    @Test
    public void exportRequestOwnsSelectionAndPasswordCopies() {
        UUID id = UUID.randomUUID();
        List<UUID> selected = new ArrayList<>(Collections.singletonList(id));
        char[] password = "pass".toCharArray();
        ExportRequest request = new ExportRequest(ExportRequest.Format.BACKUP, selected, 0, password);
        selected.clear();
        Arrays.fill(password, '\0');
        assertEquals(Collections.singletonList(id), request.accountIds);
        assertArrayEquals("pass".toCharArray(), request.copyPassword());
        assertThrows(UnsupportedOperationException.class, () -> request.accountIds.clear());
        request.close();
        assertThrows(IllegalStateException.class, request::copyPassword);
    }

    @Test
    public void existingCategorySelectionDoesNotFollowArchiveRename() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID tagId = UUID.randomUUID();
        UUID first = UUID.randomUUID();
        UUID second = UUID.randomUUID();
        AccountGroup group = new AccountGroup(groupId, "Work", 0, NOW, NOW);
        AccountTag tag = new AccountTag(tagId, "Prod", NOW, NOW);
        List<TotpAccount> accounts = Arrays.asList(
                TotpAccount.builder(first, "alice", NOW).groupId(groupId).tagIds(Collections.singleton(tagId)).build(),
                TotpAccount.builder(second, "bob", NOW).groupId(groupId).tagIds(Collections.singleton(tagId)).build());
        Map<UUID, byte[]> secrets = new HashMap<>();
        secrets.put(first, new byte[] {1});
        secrets.put(second, new byte[] {2});
        byte[] encoded;
        try (TransferArchive archive = new TransferArchive(
                new AccountCatalog(accounts, Collections.singletonList(group), Collections.singletonList(tag)), secrets)) {
            encoded = new BackupCodec().encode(archive, "pass".toCharArray(), NOW);
        }
        try (JdbcTestDatabase database = new JdbcTestDatabase(folder.newFile())) {
            SqliteAccountStore store = store(database);
            store.write(writer -> {
                writer.createGroup(group);
                writer.createTag(tag);
            });
            try (BackupDocument document = new BackupCodec().decode(encoded, "pass".toCharArray());
                 ImportSession session = ImportSession.fromBackup(document, store.loadCatalog())) {
                assertFalse(ImportCategoryValidator.isValid(session, store.loadCatalog()));
                CategoryMapping mappedGroup = session.getGroupMappings().get(0);
                CategoryMapping mappedTag = session.getTagMappings().get(0);
                mappedGroup.action = CategoryMapping.Action.RENAME;
                mappedGroup.customName = "Imported work";
                mappedTag.action = CategoryMapping.Action.RENAME;
                mappedTag.customName = "Imported prod";
                ImportEntryDraft localChoice = session.getEntries().get(0);
                localChoice.groupId = groupId;
                localChoice.tagIds = Collections.singleton(tagId);
                assertTrue(ImportCategoryValidator.isValid(session, store.loadCatalog()));

                new AccountImportOperations(new OtpCodeCache()).applyImport(store, session, NOW);
                TotpAccount keptLocal = store.loadCatalog().getAccounts().get(localChoice.getSourceId());
                assertEquals(groupId, keptLocal.getGroupId());
                assertEquals(Collections.singleton(tagId), keptLocal.getTagIds());
                TotpAccount imported = store.loadCatalog().getAccounts().values().stream()
                        .filter(a -> !a.getId().equals(keptLocal.getId())).findFirst().orElseThrow();
                assertNotEquals(groupId, imported.getGroupId());
                assertFalse(imported.getTagIds().contains(tagId));
            }
        }
    }

    @Test
    public void largeExportBatchSizeDoesNotOverflow() throws Exception {
        try (JdbcTestDatabase database = new JdbcTestDatabase(folder.newFile())) {
            SqliteAccountStore store = store(database);
            List<UUID> ids = Arrays.asList(UUID.randomUUID(), UUID.randomUUID());
            for (UUID id : ids) {
                com.example.codepop.storage.PreparedSecret secret = store.prepareSecret(id, new byte[] {1});
                store.write(writer -> writer.createAccount(TotpAccount.builder(id, "alice", NOW).build(), secret));
            }
            List<String> uris = new AccountExportOperations().exportGoogleMigrationUris(
                    store, ids, Integer.MAX_VALUE, 42);
            assertEquals(1, uris.size());
            try (GoogleMigrationPayload payload = new GoogleMigrationCodec().decode(uris.get(0))) {
                assertEquals(2, payload.getEntries().size());
            }
        }
    }

    @Test
    public void overwriteDoesNotBecomeCreateWhenTargetWasDeleted() throws Exception {
        UUID id = UUID.randomUUID();
        TotpAccount account = TotpAccount.builder(id, "alice", NOW).build();
        byte[] encoded;
        try (TransferArchive archive = new TransferArchive(
                new AccountCatalog(Collections.singletonList(account), Collections.emptyList(), Collections.emptyList()),
                Collections.singletonMap(id, new byte[] {1}))) {
            encoded = new BackupCodec().encode(archive, "pass".toCharArray(), NOW);
        }
        try (JdbcTestDatabase database = new JdbcTestDatabase(folder.newFile())) {
            SqliteAccountStore store = store(database);
            com.example.codepop.storage.PreparedSecret secret = store.prepareSecret(id, new byte[] {2});
            store.write(writer -> writer.createAccount(account, secret));
            try (BackupDocument document = new BackupCodec().decode(encoded, "pass".toCharArray());
                 ImportSession session = ImportSession.fromBackup(document, store.loadCatalog())) {
                ImportEntryDraft draft = session.getEntries().get(0);
                draft.selected = true;
                draft.conflictResolution = ImportEntryDraft.ConflictResolution.OVERWRITE;
                store.write(writer -> writer.deleteAccount(id));
                StorageException error = assertThrows(StorageException.class,
                        () -> new AccountImportOperations(new OtpCodeCache()).applyImport(store, session, NOW));
                assertEquals(StorageException.Reason.NOT_FOUND, error.getReason());
                assertTrue(store.loadCatalog().getAccounts().isEmpty());
            }
        }
    }

    @Test
    public void categoryNameChecksUseNormalizedNamesAcrossDraftAndLocalCategories() {
        try (TotpCliDocument document = new TotpCliDocument(Collections.emptyList());
             ImportSession session = ImportSession.fromTotpCli(document, empty())) {
            CategoryMapping first = new CategoryMapping(CategoryMapping.Kind.GROUP, UUID.randomUUID(),
                    "Work", 0, NOW, NOW, CategoryMapping.Conflict.NONE, null, null);
            CategoryMapping second = new CategoryMapping(CategoryMapping.Kind.GROUP, UUID.randomUUID(),
                    "Other", 1000, NOW, NOW, CategoryMapping.Conflict.NONE, null, null);
            session.getGroupMappings().add(first);
            session.getGroupMappings().add(second);
            assertFalse(ImportCategoryValidator.isNameAvailable(session, empty(), second, "  WORK  "));
            assertTrue(ImportCategoryValidator.isNameAvailable(session, empty(), second, "New"));
            AccountCatalog local = new AccountCatalog(Collections.emptyList(), Collections.singletonList(
                    new AccountGroup(UUID.randomUUID(), "Local", 0, NOW, NOW)), Collections.emptyList());
            assertFalse(ImportCategoryValidator.isNameAvailable(session, local, second, "local"));
        }
    }

    @Test
    public void googleEntryLimitAppliesAcrossPayloads() {
        try (GoogleOtpParameters entry = new GoogleOtpParameters(new byte[] {1}, "alice", "Work", 1, 1, 2, 0);
             GoogleMigrationPayload payload = new GoogleMigrationPayload(
                     Collections.nCopies(10_000, entry), 1, 2, 0, 42)) {
            TransferException failure = assertThrows(TransferException.class,
                    () -> ImportSession.fromGooglePayloads(Arrays.asList(payload, payload), empty()));
            assertEquals(TransferException.Reason.LIMIT_EXCEEDED, failure.getReason());
        }
    }

    @Test
    public void googleDecoderReadsMultipleLinesAndReportsFailingLine() {
        try (GoogleOtpParameters entry = new GoogleOtpParameters(new byte[] {1}, "alice", "Work", 1, 1, 2, 0);
             GoogleMigrationPayload payload = new GoogleMigrationPayload(
                     Collections.singletonList(entry), 1, 2, 0, 42)) {
            String uri = new GoogleMigrationCodec().encode(payload);
            byte[] source = (uri + "\r\n\n" + uri).getBytes(java.nio.charset.StandardCharsets.UTF_8);
            try (ImportSession session = new ImportDecoder().decode(
                    ImportSession.Format.GOOGLE_MIGRATION, source, new char[0], empty())) {
                assertEquals(2, session.getEntries().size());
            }
            ImportDecoder.LineException failure = assertThrows(ImportDecoder.LineException.class,
                    () -> new ImportDecoder().decode(ImportSession.Format.GOOGLE_MIGRATION,
                            (uri + "\ninvalid").getBytes(java.nio.charset.StandardCharsets.UTF_8),
                            new char[0], empty()));
            assertEquals(2, failure.line);
        }
    }
}
