package com.example.codepop.storage;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.storage.sql.SqlRow;
import com.example.codepop.storage.sql.SqlSession;
import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.totp.TotpParameters;

import java.time.DateTimeException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Reads metadata only. Ciphertext is intentionally absent from these queries. */
final class CatalogReader {
    private CatalogReader() { }

    static AccountCatalog read(SqlSession session) {
        try {
            return readMetadata(session);
        } catch (IllegalArgumentException | NullPointerException | ArithmeticException | DateTimeException e) {
            throw new StorageException(StorageException.Reason.INVALID_DATA, "Invalid stored account metadata", e);
        }
    }

    private static AccountCatalog readMetadata(SqlSession session) {
        List<AccountGroup> groups = new ArrayList<>();
        for (SqlRow row : session.query("SELECT * FROM account_groups")) {
            AccountGroup group = new AccountGroup(uuid(row.text("id")), row.text("name"),
                    row.integer("sort_order"), time(row, "created_at_ms"), time(row, "updated_at_ms"));
            requireNameKey(group.getNameKey(), row.text("name_key"));
            groups.add(group);
        }
        List<AccountTag> tags = new ArrayList<>();
        for (SqlRow row : session.query("SELECT * FROM account_tags")) {
            AccountTag tag = new AccountTag(uuid(row.text("id")), row.text("name"),
                    time(row, "created_at_ms"), time(row, "updated_at_ms"));
            requireNameKey(tag.getNameKey(), row.text("name_key"));
            tags.add(tag);
        }
        Map<UUID, Set<UUID>> links = new HashMap<>();
        for (SqlRow row : session.query("SELECT account_id, tag_id FROM account_tag_links")) {
            links.computeIfAbsent(uuid(row.text("account_id")), ignored -> new HashSet<>())
                    .add(uuid(row.text("tag_id")));
        }
        List<TotpAccount> accounts = new ArrayList<>();
        for (SqlRow row : session.query("SELECT * FROM totp_accounts")) {
            UUID id = uuid(row.text("id"));
            Set<UUID> tagIds = links.remove(id);
            long pinned = row.integer("pinned");
            if (pinned != 0 && pinned != 1) {
                throw new StorageException(StorageException.Reason.INVALID_DATA, "Invalid stored pinned flag");
            }
            accounts.add(TotpAccount.builder(id, row.text("label"), time(row, "created_at_ms"))
                    .issuer(row.text("issuer")).note(row.text("note"))
                    .groupId(row.text("group_id") == null ? null : uuid(row.text("group_id")))
                    .tagIds(tagIds == null ? Collections.emptySet() : tagIds)
                    .parameters(new TotpParameters(OtpAlgorithm.valueOf(row.text("algorithm")),
                            Math.toIntExact(row.integer("digits")), Math.toIntExact(row.integer("period_seconds")),
                            Instant.ofEpochSecond(row.integer("initial_time_seconds"))))
                    .pinned(pinned == 1).sortOrder(row.integer("sort_order"))
                    .updatedAt(time(row, "updated_at_ms")).build());
        }
        if (!links.isEmpty()) {
            throw new StorageException(StorageException.Reason.INVALID_DATA, "Tag link references a missing account");
        }
        return new AccountCatalog(accounts, groups, tags);
    }

    private static UUID uuid(String text) {
        UUID id = UUID.fromString(text);
        if (!id.toString().equals(text)) {
            throw new StorageException(StorageException.Reason.INVALID_DATA, "Non-canonical stored UUID");
        }
        return id;
    }

    private static Instant time(SqlRow row, String column) { return Instant.ofEpochMilli(row.integer(column)); }

    private static void requireNameKey(String expected, String stored) {
        if (!expected.equals(stored)) {
            throw new StorageException(StorageException.Reason.INVALID_DATA,
                    "Stored name key differs; explicit migration is required");
        }
    }
}
