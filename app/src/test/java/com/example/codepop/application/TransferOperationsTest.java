package com.example.codepop.application;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.application.otp.OtpCodeCache;
import com.example.codepop.application.transfer.CategoryMapping;
import com.example.codepop.application.transfer.ImportEntryDraft;
import com.example.codepop.application.transfer.ImportSession;
import com.example.codepop.application.transfer.AccountImportOperations;
import com.example.codepop.application.transfer.AccountExportOperations;
import com.example.codepop.storage.PreparedSecret;
import com.example.codepop.storage.SqliteAccountStore;
import com.example.codepop.storage.secrets.AesGcmSecretCipher;
import com.example.codepop.storage.secrets.SecretAccessException;
import com.example.codepop.storage.secrets.SecretKeyProvider;
import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.totp.TotpCode;
import com.example.codepop.totp.TotpParameters;
import com.example.codepop.totp.TotpTimeStep;
import com.example.codepop.transfer.BackupCodec;
import com.example.codepop.transfer.BackupDocument;
import com.example.codepop.transfer.GoogleMigrationCodec;
import com.example.codepop.transfer.GoogleMigrationPayload;
import com.example.codepop.transfer.GoogleOtpParameters;
import com.example.codepop.transfer.TotpCliDocument;
import com.example.codepop.transfer.TotpCliEntry;
import com.example.codepop.transfer.TotpCliJsonCodec;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.time.Instant;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;

import static org.junit.Assert.*;

public class TransferOperationsTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();

    private static final Instant T1 = Instant.ofEpochSecond(1_700_000_000L);
    private static final Instant T2 = Instant.ofEpochSecond(1_700_000_100L);

    private SqliteAccountStore openStore(JdbcTestDatabase database) {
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

    private void putAccount(SqliteAccountStore store, TotpAccount account, byte[] secret) {
        PreparedSecret prepared = store.prepareSecret(account.getId(), secret);
        store.write(writer -> writer.createAccount(account, prepared));
    }

    @Test
    public void totpCliImportKeepsMissingFieldsNullAndPreservesUnsupportedEntries() throws Exception {
        try (JdbcTestDatabase db = new JdbcTestDatabase(folder.newFile())) {
            SqliteAccountStore store = openStore(db);
            AccountCatalog empty = store.loadCatalog();

            List<TotpCliEntry> rawEntries = Arrays.asList(
                    new TotpCliEntry("GitHub:alice", new byte[] {1, 2, 3}, null, null, null, null),
                    new TotpCliEntry("Legacy", new byte[] {4, 5}, "Corp", "md5", 6L, 30L),
                    new TotpCliEntry("Empty", new byte[0], "Zero", "sha1", 6L, 30L),
                    new TotpCliEntry("BadDigits", new byte[] {6}, "Seven", "sha256", 5L, 30L),
                    new TotpCliEntry("BadPeriod", new byte[] {7}, "ZeroP", "sha1", 6L, 0L)
            );
            try (TotpCliDocument doc = new TotpCliDocument(rawEntries);
                 ImportSession session = ImportSession.fromTotpCli(doc, empty)) {
                assertEquals(5, session.getEntries().size());

                ImportEntryDraft minimal = session.getEntries().get(0);
                assertNull(minimal.algorithm);
                assertNull(minimal.digits);
                assertNull(minimal.periodSeconds);
                assertNull(minimal.initialTimeSeconds);
                assertEquals(ImportEntryDraft.Issue.MISSING_ALGORITHM, minimal.blockingIssue());
                assertFalse(minimal.selected);
                assertTrue(minimal.canSplitLabelOnColon());
                assertTrue(minimal.splitLabelOnColon());
                assertEquals("GitHub", minimal.issuer);
                assertEquals("alice", minimal.label);

                assertEquals(ImportEntryDraft.Issue.UNSUPPORTED_ALGORITHM, session.getEntries().get(1).blockingIssue());
                assertEquals(ImportEntryDraft.Issue.EMPTY_SECRET, session.getEntries().get(2).blockingIssue());
                assertEquals(ImportEntryDraft.Issue.INVALID_DIGITS, session.getEntries().get(3).blockingIssue());
                assertEquals(ImportEntryDraft.Issue.INVALID_PERIOD, session.getEntries().get(4).blockingIssue());

                assertEquals(3, session.countMissingStandardDefaults());
                assertEquals(3, session.applyStandardDefaultsToMissing(false));
                assertEquals(OtpAlgorithm.SHA1, minimal.algorithm);
                assertEquals(Integer.valueOf(6), minimal.digits);
                assertEquals(Integer.valueOf(30), minimal.periodSeconds);
                assertEquals(Long.valueOf(0L), minimal.initialTimeSeconds);
                assertEquals(ImportEntryDraft.Issue.NONE, minimal.blockingIssue());

                minimal.selected = true;
                AccountImportOperations importOps = new AccountImportOperations(new OtpCodeCache());
                AccountImportOperations.ImportSummary summary = importOps.applyImport(store, session, T1);
                assertEquals(1, summary.createdAccounts);
                assertEquals(4, summary.skippedEntries);
                assertEquals(1, store.loadCatalog().getAccounts().size());
            } finally {
                for (TotpCliEntry entry : rawEntries) {
                    entry.close();
                }
            }
        }
    }

    @Test
    public void googleMigrationDetectsBatchIssuesAndPreservesRawProblems() throws Exception {
        try (JdbcTestDatabase db = new JdbcTestDatabase(folder.newFile())) {
            SqliteAccountStore store = openStore(db);
            GoogleOtpParameters totp = new GoogleOtpParameters(new byte[] {1, 2}, "alice", "GitHub", 1, 1, 2, 0L);
            GoogleOtpParameters hotp = new GoogleOtpParameters(new byte[] {3, 4}, "counter", "Bank", 1, 1, 1, 9L);
            GoogleOtpParameters md5 = new GoogleOtpParameters(new byte[] {5}, "old", "Old", 4, 1, 2, 0L);
            GoogleOtpParameters empty = new GoogleOtpParameters(new byte[0], "empty", "Zero", 1, 1, 2, 0L);

            try (GoogleMigrationPayload p0 = new GoogleMigrationPayload(
                    Arrays.asList(totp, hotp), 1, 3, 0, 42);
                 GoogleMigrationPayload p1Dup = new GoogleMigrationPayload(
                         Arrays.asList(md5, empty), 1, 2, 0, 42);
                 ImportSession session = ImportSession.fromGooglePayloads(
                         Arrays.asList(p0, p1Dup), store.loadCatalog())) {
                assertEquals(3, session.getBatchNotes().size());
                assertEquals(4, session.getEntries().size());

                ImportEntryDraft draft0 = session.getEntries().get(0);
                assertEquals(OtpAlgorithm.SHA1, draft0.algorithm);
                assertEquals(Integer.valueOf(6), draft0.digits);
                assertNull(draft0.periodSeconds);
                assertNull(draft0.initialTimeSeconds);
                assertEquals(ImportEntryDraft.Issue.MISSING_PERIOD, draft0.blockingIssue());

                assertEquals(ImportEntryDraft.Issue.INVALID_SOURCE_TYPE, session.getEntries().get(1).blockingIssue());
                assertTrue(session.getEntries().get(1).getRawSummary().contains("HOTP(1)"));
                assertEquals(ImportEntryDraft.Issue.UNSUPPORTED_ALGORITHM, session.getEntries().get(2).blockingIssue());
                assertEquals(ImportEntryDraft.Issue.EMPTY_SECRET, session.getEntries().get(3).blockingIssue());

                assertEquals(1, session.applyStandardDefaultsToMissing(false));
                assertEquals(Integer.valueOf(30), draft0.periodSeconds);
                assertEquals(Long.valueOf(0L), draft0.initialTimeSeconds);
                assertEquals(ImportEntryDraft.Issue.NONE, draft0.blockingIssue());
            } finally {
                totp.close();
                hotp.close();
                md5.close();
                empty.close();
            }
        }
    }

    @Test
    public void backupRoundTripSupportsConflictStrategiesAndUnreferencedCategorySkipping() throws Exception {
        OtpCodeCache cache = new OtpCodeCache();
        AccountImportOperations importOps = new AccountImportOperations(cache);
        AccountExportOperations exportOps = new AccountExportOperations();
        byte[] backupBytes;
        UUID gWorkSrc = UUID.randomUUID();
        UUID gSkippedSrc = UUID.randomUUID();
        UUID tProdSrc = UUID.randomUUID();
        UUID tSkippedSrc = UUID.randomUUID();
        UUID accOverwriteId = UUID.randomUUID();
        UUID accCreateNewId = UUID.randomUUID();
        UUID accSkippedId = UUID.randomUUID();

        try (JdbcTestDatabase srcDb = new JdbcTestDatabase(folder.newFile())) {
            SqliteAccountStore srcStore = openStore(srcDb);
            srcStore.write(writer -> {
                writer.createGroup(new AccountGroup(gWorkSrc, "Work", 10L, T1, T1));
                writer.createGroup(new AccountGroup(gSkippedSrc, "Unused", 20L, T1, T1));
                writer.createTag(new AccountTag(tProdSrc, "Prod", T1, T1));
                writer.createTag(new AccountTag(tSkippedSrc, "Hidden", T1, T1));
            });
            TotpParameters custom = new TotpParameters(OtpAlgorithm.SHA256, 7, 45, Instant.ofEpochSecond(120L));
            putAccount(srcStore, TotpAccount.builder(accOverwriteId, "alice", T1)
                    .issuer("GitHub").note("backup-note").groupId(gWorkSrc)
                    .tagIds(Collections.singleton(tProdSrc)).parameters(custom)
                    .pinned(true).sortOrder(500L).updatedAt(T2).build(), new byte[] {9, 9, 9});
            putAccount(srcStore, TotpAccount.builder(accCreateNewId, "bob", T1)
                    .issuer("AWS").groupId(gWorkSrc).parameters(TotpParameters.DEFAULT)
                    .sortOrder(1500L).updatedAt(T2).build(), new byte[] {8, 8, 8});
            putAccount(srcStore, TotpAccount.builder(accSkippedId, "carol", T1)
                    .issuer("Skip").groupId(gSkippedSrc).tagIds(Collections.singleton(tSkippedSrc))
                    .parameters(TotpParameters.DEFAULT).sortOrder(2500L).updatedAt(T2).build(), new byte[] {7, 7, 7});

            backupBytes = exportOps.exportBackup(srcStore,
                    Arrays.asList(accOverwriteId, accCreateNewId, accSkippedId),
                    "pass-phrase".toCharArray(), T2);
        }

        try (JdbcTestDatabase dstDb = new JdbcTestDatabase(folder.newFile())) {
            SqliteAccountStore dstStore = openStore(dstDb);
            UUID existingWorkId = UUID.randomUUID();
            dstStore.write(writer -> {
                writer.createGroup(new AccountGroup(existingWorkId, "work", 0L, T1, T1));
                writer.createTag(new AccountTag(tProdSrc, "ExistingProd", T1, T1));
            });
            putAccount(dstStore, TotpAccount.builder(accOverwriteId, "old-alice", T1)
                    .issuer("GitHub").groupId(existingWorkId).parameters(TotpParameters.DEFAULT)
                    .sortOrder(0L).updatedAt(T1).build(), new byte[] {1, 1, 1});
            long token = cache.tryBeginLoad(accOverwriteId);
            cache.completeLoad(accOverwriteId, token,
                    new TotpCode("123456", TotpTimeStep.at(T1, TotpParameters.DEFAULT)));

            try (BackupDocument decoded = new BackupCodec().decode(backupBytes, "pass-phrase".toCharArray());
                 ImportSession session = ImportSession.fromBackup(decoded, dstStore.loadCatalog())) {
                assertEquals(2, session.getGroupMappings().size());
                CategoryMapping workMap = session.getGroupMappings().stream()
                        .filter(m -> m.sourceId.equals(gWorkSrc)).findFirst().orElseThrow();
                assertEquals(CategoryMapping.Conflict.SAME_NAME, workMap.conflict);
                assertEquals(CategoryMapping.Action.UNDECIDED, workMap.action);
                workMap.action = CategoryMapping.Action.REUSE_EXISTING;

                CategoryMapping prodTagMap = session.getTagMappings().stream()
                        .filter(m -> m.sourceId.equals(tProdSrc)).findFirst().orElseThrow();
                assertEquals(CategoryMapping.Conflict.SAME_ID, prodTagMap.conflict);
                prodTagMap.action = CategoryMapping.Action.RENAME;
                prodTagMap.customName = "ImportedProd";

                ImportEntryDraft overwriteDraft = session.getEntries().stream()
                        .filter(e -> accOverwriteId.equals(e.getSourceId())).findFirst().orElseThrow();
                assertTrue(overwriteDraft.isIdConflict());
                assertEquals(ImportEntryDraft.ConflictResolution.SKIP, overwriteDraft.conflictResolution);
                overwriteDraft.selected = true;
                overwriteDraft.conflictResolution = ImportEntryDraft.ConflictResolution.OVERWRITE;

                ImportEntryDraft skippedDraft = session.getEntries().stream()
                        .filter(e -> accSkippedId.equals(e.getSourceId())).findFirst().orElseThrow();
                skippedDraft.selected = false;

                AccountImportOperations.ImportSummary summary = importOps.applyImport(dstStore, session, T2);
                assertEquals(1, summary.createdAccounts);
                assertEquals(1, summary.overwrittenAccounts);
                assertEquals(1, summary.skippedEntries);
                assertEquals(0, summary.createdGroups);
                assertEquals(1, summary.createdTags);

                assertNull(cache.getCode(accOverwriteId));

                AccountCatalog after = dstStore.loadCatalog();
                assertEquals(1, after.getGroups().size());
                assertEquals(2, after.getTags().size());
                TotpAccount overwritten = after.getAccounts().get(accOverwriteId);
                assertEquals("alice", overwritten.getLabel());
                assertEquals("backup-note", overwritten.getNote());
                assertEquals(existingWorkId, overwritten.getGroupId());
                assertEquals(OtpAlgorithm.SHA256, overwritten.getParameters().getAlgorithm());
                assertEquals(7, overwritten.getParameters().getDigits());
                assertEquals(45, overwritten.getParameters().getPeriodSeconds());
                assertEquals(120L, overwritten.getParameters().getInitialTime().getEpochSecond());
                assertTrue(overwritten.isPinned());
                assertEquals(500L, overwritten.getSortOrder());
                assertEquals(T1, overwritten.getCreatedAt());
                assertEquals(T2, overwritten.getUpdatedAt());
                assertArrayEquals(new byte[] {9, 9, 9}, dstStore.loadSecret(accOverwriteId));

                UUID importedTagId = overwritten.getTagIds().iterator().next();
                assertNotEquals(tProdSrc, importedTagId);
                assertEquals("ImportedProd", after.getTags().get(importedTagId).getName());
            }
        }
    }

    @Test
    public void exportChecksGoogleCompatibilityAndAbortsOnMissingSecret() throws Exception {
        AccountExportOperations exportOps = new AccountExportOperations();
        try (JdbcTestDatabase db = new JdbcTestDatabase(folder.newFile())) {
            SqliteAccountStore store = openStore(db);
            UUID compatibleId = UUID.randomUUID();
            UUID incompatibleId = UUID.randomUUID();
            UUID missingSecretId = UUID.randomUUID();
            putAccount(store, TotpAccount.builder(compatibleId, "ok", T1)
                    .issuer("GitHub").parameters(TotpParameters.DEFAULT).build(), new byte[] {1, 2, 3, 4});
            putAccount(store, TotpAccount.builder(incompatibleId, "bad", T1)
                    .issuer("Custom").parameters(new TotpParameters(
                            OtpAlgorithm.SHA256, 7, 45, Instant.ofEpochSecond(60L))).build(),
                    new byte[] {5, 6, 7});
            putAccount(store, TotpAccount.builder(missingSecretId, "broken", T1).issuer("Ghost").build(),
                    new byte[] {1});
            databaseDeleteSecret(db, missingSecretId);

            List<AccountExportOperations.GoogleIncompatibility> issues = AccountExportOperations.checkGoogleCompatibility(
                    store.loadCatalog(), Arrays.asList(compatibleId, incompatibleId));
            assertEquals(1, issues.size());
            assertEquals(incompatibleId, issues.get(0).accountId);
            assertEquals(3, issues.get(0).reasons.size());

            assertThrows(IllegalStateException.class, () ->
                    exportOps.exportGoogleMigrationUris(store, Collections.singletonList(incompatibleId), 10, 1));

            List<String> uris = exportOps.exportGoogleMigrationUris(
                    store, Collections.singletonList(compatibleId), 10, 77);
            assertEquals(1, uris.size());
            try (GoogleMigrationPayload decoded = new GoogleMigrationCodec().decode(uris.get(0))) {
                assertEquals(77, decoded.getBatchId());
                assertEquals(1, decoded.getEntries().size());
                assertEquals("GitHub", decoded.getEntries().get(0).getIssuer());
            }

            AccountExportOperations.ExportSecretException backupFail = assertThrows(
                    AccountExportOperations.ExportSecretException.class, () ->
                            exportOps.exportBackup(store, Collections.singletonList(missingSecretId),
                                    "secret".toCharArray(), T1));
            assertEquals(missingSecretId, backupFail.accountId);
            assertEquals("Ghost", backupFail.issuer);
            assertEquals("broken", backupFail.label);
            assertEquals(SecretAccessException.Reason.MISSING_SECRET, backupFail.cause.getReason());

            assertThrows(AccountExportOperations.ExportSecretException.class, () ->
                    exportOps.exportTotpCliJson(store, Collections.singletonList(missingSecretId)));
            assertThrows(AccountExportOperations.ExportSecretException.class, () ->
                    exportOps.exportGoogleMigrationUris(store, Collections.singletonList(missingSecretId), 10, 1));

            byte[] json = exportOps.exportTotpCliJson(store, Collections.singletonList(compatibleId));
            try (TotpCliDocument cliDoc = new TotpCliJsonCodec().decode(json)) {
                assertEquals(1, cliDoc.getEntries().size());
                assertEquals("ok", cliDoc.getEntries().get(0).getName());
            }
        }
    }

    @Test
    public void importingMultipleExternalItemsNearMaxSortOrderRenumberSafely() throws Exception {
        try (JdbcTestDatabase db = new JdbcTestDatabase(folder.newFile())) {
            SqliteAccountStore store = openStore(db);
            UUID existingId = UUID.randomUUID();
            putAccount(store, TotpAccount.builder(existingId, "max", T1)
                    .issuer("Z").sortOrder(Long.MAX_VALUE - 1500L).build(), new byte[] {1});

            List<TotpCliEntry> raw = Arrays.asList(
                    new TotpCliEntry("a1", new byte[] {2}, "A", "sha1", 6L, 30L),
                    new TotpCliEntry("a2", new byte[] {3}, "B", "sha1", 6L, 30L)
            );
            try (TotpCliDocument doc = new TotpCliDocument(raw);
                 ImportSession session = ImportSession.fromTotpCli(doc, store.loadCatalog())) {
                session.applyStandardDefaultsToMissing(false);
                for (ImportEntryDraft d : session.getEntries()) {
                    d.selected = true;
                }
                AccountImportOperations importOps = new AccountImportOperations(new OtpCodeCache());
                AccountImportOperations.ImportSummary summary = importOps.applyImport(store, session, T2);
                assertEquals(2, summary.createdAccounts);
                assertEquals(3, store.loadCatalog().getAccounts().size());
            } finally {
                for (TotpCliEntry entry : raw) {
                    entry.close();
                }
            }
        }
    }

    private static void databaseDeleteSecret(JdbcTestDatabase db, UUID accountId) {
        db.execute("DELETE FROM account_secrets WHERE account_id = ?", accountId.toString());
    }
}
