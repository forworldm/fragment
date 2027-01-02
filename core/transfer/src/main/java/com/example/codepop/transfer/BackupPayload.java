package com.example.codepop.transfer;

import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.totp.TotpParameters;

import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.time.DateTimeException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Schema 1 is a length-prefixed big-endian binary payload, always enclosed in authenticated encryption. */
final class BackupPayload {
    private BackupPayload() {
    }

    static byte[] encode(TransferArchive archive, Instant exportedAt) {
        archive.requireOpen();
        if (exportedAt.getNano() % 1_000_000 != 0) {
            throw new IllegalArgumentException("Millisecond precision required");
        }
        try (TransferLimits.WipingBuffer buffer = new TransferLimits.WipingBuffer();
                DataOutputStream out = new DataOutputStream(buffer)) {
            out.writeLong(exportedAt.toEpochMilli());

            out.writeInt(archive.getCatalog().getGroups().size());
            for (AccountGroup group : archive.getCatalog().getGroups().values()) {
                uuid(out, group.getId());
                text(out, group.getName());
                out.writeLong(group.getSortOrder());
                times(out, group.getCreatedAt(), group.getUpdatedAt());
            }

            out.writeInt(archive.getCatalog().getTags().size());
            for (AccountTag tag : archive.getCatalog().getTags().values()) {
                uuid(out, tag.getId());
                text(out, tag.getName());
                times(out, tag.getCreatedAt(), tag.getUpdatedAt());
            }

            List<TotpAccount> accounts = new ArrayList<>(archive.getCatalog().getAccounts().values());
            out.writeInt(accounts.size());
            for (TotpAccount account : accounts) {
                uuid(out, account.getId());
                text(out, account.getIssuer());
                text(out, account.getLabel());
                text(out, account.getNote());
                out.writeBoolean(account.getGroupId() != null);
                if (account.getGroupId() != null) {
                    uuid(out, account.getGroupId());
                }

                List<UUID> tagIds = new ArrayList<>(account.getTagIds());
                out.writeInt(tagIds.size());
                for (UUID tagId : tagIds) {
                    uuid(out, tagId);
                }

                TotpParameters p = account.getParameters();
                text(out, p.getAlgorithm().name());
                out.writeInt(p.getDigits());
                out.writeInt(p.getPeriodSeconds());
                out.writeLong(p.getInitialTime().getEpochSecond());
                out.writeBoolean(account.isPinned());
                out.writeLong(account.getSortOrder());
                times(out, account.getCreatedAt(), account.getUpdatedAt());

                byte[] secret = archive.copySecret(account.getId());

                try {
                    out.writeInt(secret.length);
                    out.write(secret);
                } finally {
                    Arrays.fill(secret, (byte) 0);
                }
            }

            out.flush();
            return buffer.toByteArray();
        } catch (IOException e) {
            throw TransferLimits.invalid();
        }
    }

    static BackupDocument decode(byte[] bytes) {
        try (ArchiveBuilder archive = new ArchiveBuilder();
                DataInputStream in = new DataInputStream(new ByteArrayInputStream(bytes))) {
            Instant exported = Instant.ofEpochMilli(in.readLong());

            int groups = count(in);
            for (int i = 0; i < groups; i++) {
                archive.groups.add(new AccountGroup(uuid(in), text(in), in.readLong(), time(in), time(in)));
            }

            int tags = count(in);
            for (int i = 0; i < tags; i++) {
                archive.tags.add(new AccountTag(uuid(in), text(in), time(in), time(in)));
            }

            int accounts = count(in);
            for (int i = 0; i < accounts; i++) {
                UUID id = uuid(in);
                String issuer = text(in), label = text(in), note = text(in);

                UUID groupId = bool(in) ? uuid(in) : null;
                Set<UUID> tagIds = new LinkedHashSet<>();
                int links = count(in);
                for (int link = 0; link < links; link++) {
                    if (!tagIds.add(uuid(in))) {
                        throw TransferLimits.invalid();
                    }
                }

                TotpParameters parameters = new TotpParameters(OtpAlgorithm.valueOf(text(in)), in.readInt(),
                        in.readInt(), Instant.ofEpochSecond(in.readLong()));
                boolean pinned = bool(in);
                long sortOrder = in.readLong();
                Instant created = time(in), updated = time(in);

                byte[] secret = blob(in, TransferLimits.MAX_SECRET_BYTES);

                try {
                    archive.add(TotpAccount.builder(id, label, created)
                            .issuer(issuer)
                            .note(note)
                            .groupId(groupId)
                            .tagIds(tagIds)
                            .parameters(parameters)
                            .pinned(pinned)
                            .sortOrder(sortOrder)
                            .updatedAt(updated)
                            .build(),
                            secret);
                } finally {
                    Arrays.fill(secret, (byte) 0);
                }
            }

            if (in.read() != -1) {
                throw TransferLimits.invalid();
            }

            return new BackupDocument(exported, archive.build());
        } catch (IOException | IllegalArgumentException | DateTimeException e) {
            throw TransferLimits.invalid();
        }
    }

    private static boolean bool(DataInputStream in) throws IOException {
        int value = in.readUnsignedByte();
        if (value > 1) {
            throw TransferLimits.invalid();
        }

        return value == 1;
    }

    private static int count(DataInputStream in) throws IOException {
        int count = in.readInt();
        if (count < 0 || count > TransferLimits.MAX_ACCOUNTS) {
            throw TransferLimits.invalid();
        }

        return count;
    }

    private static byte[] blob(DataInputStream in, int limit) throws IOException {
        int length = in.readInt();
        if (length < 0 || length > limit || length > in.available()) {
            throw TransferLimits.invalid();
        }

        byte[] value = new byte[length];

        try {
            in.readFully(value);
            return value;
        } catch (IOException e) {
            Arrays.fill(value, (byte) 0);
            throw e;
        }
    }

    private static String text(DataInputStream in) throws IOException {
        byte[] bytes = blob(in, TransferLimits.MAX_TEXT_BYTES);

        try {
            return StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(bytes))
                    .toString();
        } catch (CharacterCodingException e) {
            throw TransferLimits.invalid();
        } finally {
            Arrays.fill(bytes, (byte) 0);
        }
    }

    private static void text(DataOutputStream out, String value) throws IOException {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);

        try {
            if (bytes.length > TransferLimits.MAX_TEXT_BYTES) {
                throw TransferLimits.exceeded();
            }
            out.writeInt(bytes.length);
            out.write(bytes);
        } finally {
            Arrays.fill(bytes, (byte) 0);
        }
    }

    private static UUID uuid(DataInputStream in) throws IOException {
        return new UUID(in.readLong(), in.readLong());
    }

    private static void uuid(DataOutputStream out, UUID id) throws IOException {
        out.writeLong(id.getMostSignificantBits());
        out.writeLong(id.getLeastSignificantBits());
    }

    private static Instant time(DataInputStream in) throws IOException {
        return Instant.ofEpochMilli(in.readLong());
    }

    private static void times(DataOutputStream out, Instant created, Instant updated) throws IOException {
        out.writeLong(created.toEpochMilli());
        out.writeLong(updated.toEpochMilli());
    }
}
