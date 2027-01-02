package com.example.codepop.transfer;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.nio.ByteBuffer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.TotpAccount;

import static org.junit.Assert.*;

public class BackupCodecTest {
    private static final char[] PASSWORD = "test-only-迁移-password😀".toCharArray();

    @Test
    public void encryptedBackupRoundTripsAllMetadataAndSecretsWithIndependentSaltAndIv() {
        BackupCodec codec = new BackupCodec();
        char[] password = PASSWORD.clone();

        try (TransferArchive archive = TestArchives.full()) {
            byte[] first = codec.encode(archive, password, TestArchives.TIME);
            byte[] second = codec.encode(archive, password, TestArchives.TIME);

            assertFalse(Arrays.equals(first, second));
            assertArrayEquals(PASSWORD, password);

            try (BackupDocument restored = codec.decode(first, password)) {
                assertEquals(TestArchives.TIME, restored.getExportedAt());

                TestArchives.same(archive, restored.getArchive());
            }

            ByteBuffer header = ByteBuffer.wrap(first);
            assertEquals(0x4350424b, header.getInt());
            assertEquals((short) 1, header.getShort());
            assertEquals((byte) 1, header.get());
            assertEquals(220_000, header.getInt());
            assertFalse(new String(first, java.nio.charset.StandardCharsets.ISO_8859_1).contains("alice"));
        } finally {
            Arrays.fill(password, '\0');
        }
    }

    @Test
    public void wrongPasswordAndChangedAuthenticatedHeaderOrBodyAreRejected() {
        BackupCodec codec = new BackupCodec();

        try (TransferArchive archive = TestArchives.standard(1)) {
            byte[] bytes = codec.encode(archive, PASSWORD, Instant.EPOCH);

            assertAuthenticationFailure(() -> codec.decode(bytes, "wrong-password".toCharArray()));
            for (int position : new int[] {11, 30, bytes.length - 1}) {
                byte[] changed = bytes.clone();
                changed[position] ^= 1;

                assertAuthenticationFailure(() -> codec.decode(changed, PASSWORD));
            }
        }
    }

    @Test
    public void invalidVersionAndKdfCostAreRejectedBeforeDerivation() {
        byte[] bytes = new byte[60];
        ByteBuffer.wrap(bytes).putInt(0x4350424b).putShort((short) 1).put((byte) 1).putInt(Integer.MAX_VALUE);
        assertEquals(TransferException.Reason.INVALID_FORMAT,
                assertThrows(TransferException.class, () -> new BackupCodec().decode(bytes, PASSWORD)).getReason());

        ByteBuffer.wrap(bytes).putInt(0x4350424b).putShort((short) 1).put((byte) 1).putInt(219_999);
        assertEquals(TransferException.Reason.INVALID_FORMAT,
                assertThrows(TransferException.class, () -> new BackupCodec().decode(bytes, PASSWORD)).getReason());

        ByteBuffer.wrap(bytes).putInt(0x4350424b).putShort((short) 1).put((byte) 1).putInt(440_001);
        assertEquals(TransferException.Reason.INVALID_FORMAT,
                assertThrows(TransferException.class, () -> new BackupCodec().decode(bytes, PASSWORD)).getReason());

        bytes[6] = 2;
        assertEquals(TransferException.Reason.UNSUPPORTED_VERSION,
                assertThrows(TransferException.class, () -> new BackupCodec().decode(bytes, PASSWORD)).getReason());

        bytes[5] = 2;
        bytes[6] = 1;
        assertEquals(TransferException.Reason.UNSUPPORTED_VERSION,
                assertThrows(TransferException.class, () -> new BackupCodec().decode(bytes, PASSWORD)).getReason());
        assertThrows(TransferException.class, () -> new BackupCodec().decode(new byte[0], PASSWORD));
        assertThrows(IllegalArgumentException.class, () -> new BackupCodec().decode(bytes, new char[0]));
        assertThrows(IllegalArgumentException.class, () -> new BackupCodec().decode(bytes, new char[] {'\ud800'}));
    }

    @Test
    public void binaryPayloadRejectsTruncationTrailingDataAndInvalidCounts() {
        try (TransferArchive archive = TestArchives.full()) {
            byte[] plain = BackupPayload.encode(archive, TestArchives.TIME);

            try (BackupDocument restored = BackupPayload.decode(plain)) {
                TestArchives.same(archive, restored.getArchive());
            }

            assertThrows(TransferException.class, () -> BackupPayload.decode(Arrays.copyOf(plain, plain.length - 1)));
            assertThrows(TransferException.class, () -> BackupPayload.decode(Arrays.copyOf(plain, plain.length + 1)));

            ByteBuffer.wrap(plain).putInt(8, Integer.MAX_VALUE);

            assertThrows(TransferException.class, () -> BackupPayload.decode(plain));

            Arrays.fill(plain, (byte) 0);
        }
    }

    @Test
    public void streamRoundTripAndClosedArchiveBehaviorAreExplicit() throws Exception {
        BackupCodec codec = new BackupCodec();
        TransferArchive archive = TestArchives.standard(0);
        byte[] encoded = codec.encode(archive, PASSWORD, Instant.EPOCH);
        BackupDocument doc = codec.decode(new ByteArrayInputStream(encoded), PASSWORD);

        assertTrue(doc.getArchive().getCatalog().getAccounts().isEmpty());

        doc.close();

        assertThrows(IllegalStateException.class, doc::getArchive);

        archive.close();

        assertThrows(IllegalStateException.class, () -> codec.encode(archive, PASSWORD, Instant.EPOCH));
    }

    @Test
    public void nativeCodecRetainsCallerProvidedCollectionOrderWithoutSorting() {
        try (TransferArchive original = TestArchives.full()) {
            List<TotpAccount> accounts = new ArrayList<>(original.getCatalog().getAccounts().values());
            Collections.reverse(accounts);
            Map<UUID, byte[]> secrets = new HashMap<>();
            accounts.forEach(account -> secrets.put(account.getId(), original.copySecret(account.getId())));

            try (TransferArchive source =
                            new TransferArchive(new AccountCatalog(accounts, original.getCatalog().getGroups().values(),
                                                        original.getCatalog().getTags().values()),
                                    secrets)) {
                byte[] bytes = BackupPayload.encode(source, TestArchives.TIME);

                try (BackupDocument decoded = BackupPayload.decode(bytes)) {
                    assertEquals(new ArrayList<>(source.getCatalog().getAccounts().keySet()),
                            new ArrayList<>(decoded.getArchive().getCatalog().getAccounts().keySet()));

                    assertEquals(new ArrayList<>(source.getCatalog().getGroups().keySet()),
                            new ArrayList<>(decoded.getArchive().getCatalog().getGroups().keySet()));

                    assertEquals(new ArrayList<>(source.getCatalog().getTags().keySet()),
                            new ArrayList<>(decoded.getArchive().getCatalog().getTags().keySet()));
                } finally {
                    Arrays.fill(bytes, (byte) 0);
                }
            } finally {
                secrets.values().forEach(secret -> Arrays.fill(secret, (byte) 0));
            }
        }
    }

    private static void assertAuthenticationFailure(Runnable action) {
        TransferException failure = assertThrows(TransferException.class, action::run);

        assertEquals(TransferException.Reason.AUTHENTICATION_FAILED, failure.getReason());
        assertNull(failure.getCause());
    }
}
