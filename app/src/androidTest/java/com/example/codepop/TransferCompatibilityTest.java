package com.example.codepop;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.transfer.BackupCodec;
import com.example.codepop.transfer.BackupDocument;
import com.example.codepop.transfer.GoogleMigrationCodec;
import com.example.codepop.transfer.GoogleMigrationPayload;
import com.example.codepop.transfer.GoogleOtpParameters;
import com.example.codepop.transfer.TransferArchive;
import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.totp.TotpParameters;

import org.junit.Test;

import java.time.Instant;
import java.util.Arrays;
import java.util.Collections;
import java.util.UUID;

import static org.junit.Assert.*;

/** Checks provider behavior on API 24+ without installing or registering third-party crypto providers. */
public class TransferCompatibilityTest {
    @Test
    public void passwordBackupPreservesUnicodeAndNondefaultTotpSettings() {
        AccountGroup group = new AccountGroup(UUID.randomUUID(), "工作", 4, Instant.EPOCH, Instant.EPOCH);
        TotpAccount account = TotpAccount.builder(UUID.randomUUID(), "alice😀", Instant.EPOCH)
                .groupId(group.getId())
                .note("notes")
                .pinned(true)
                .parameters(TotpParameters.of(OtpAlgorithm.SHA512, 7, 45))
                .build();
        char[] password = "test-only-迁移-password😀".toCharArray();

        try (TransferArchive archive =
                        new TransferArchive(new AccountCatalog(Collections.singleton(account),
                                                    Collections.singleton(group), Collections.emptyList()),
                                Collections.singletonMap(account.getId(), new byte[] {1, 2}))) {
            byte[] encoded = new BackupCodec().encode(archive, password, Instant.EPOCH);

            try (BackupDocument restored = new BackupCodec().decode(encoded, password)) {
                assertEquals(archive.getCatalog().getAccounts(), restored.getArchive().getCatalog().getAccounts());
                assertEquals(archive.getCatalog().getGroups(), restored.getArchive().getCatalog().getGroups());

                byte[] secret = restored.getArchive().copySecret(account.getId());

                try {
                    assertArrayEquals(new byte[] {1, 2}, secret);
                } finally {
                    Arrays.fill(secret, (byte) 0);
                }
            }
        } finally {
            Arrays.fill(password, '\0');
        }
    }

    @Test
    public void migrationUrisUseStandardBase64AndBatchFieldsOnAndroid() {
        byte[] secret = {(byte) 0xfb, (byte) 0xef, (byte) 0xfb};
        GoogleMigrationCodec codec = new GoogleMigrationCodec();

        try (GoogleOtpParameters entry = new GoogleOtpParameters(secret, "Issuer:alice", "Issuer", 1, 1, 2, 0);
                GoogleMigrationPayload payload =
                        new GoogleMigrationPayload(Collections.singletonList(entry), 1, 10, 7, -1234)) {
            try (GoogleMigrationPayload result = codec.decode(codec.encode(payload))) {
                assertEquals(10, result.getBatchSize());
                assertEquals(7, result.getBatchIndex());
                assertEquals(-1234, result.getBatchId());
                assertEquals(entry.getName(), result.getEntries().get(0).getName());

                byte[] decoded = result.getEntries().get(0).copySecret();

                try {
                    assertArrayEquals(secret, decoded);
                } finally {
                    Arrays.fill(decoded, (byte) 0);
                }
            }
        }
    }
}
