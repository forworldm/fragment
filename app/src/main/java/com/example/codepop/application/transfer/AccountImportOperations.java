package com.example.codepop.application.transfer;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountQuery;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.application.order.ReorderPlanner;
import com.example.codepop.application.otp.OtpCodeCache;
import com.example.codepop.storage.AccountWriter;
import com.example.codepop.storage.PreparedSecret;
import com.example.codepop.storage.SqliteAccountStore;
import com.example.codepop.storage.StorageException;
import com.example.codepop.totp.TotpParameters;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Commits reviewed account and category decisions atomically. */
public final class AccountImportOperations {
    public static final class ImportSummary {
        public final int createdAccounts;
        public final int overwrittenAccounts;
        public final int skippedEntries;
        public final int createdGroups;
        public final int createdTags;

        public ImportSummary(int createdAccounts, int overwrittenAccounts, int skippedEntries,
                             int createdGroups, int createdTags) {
            this.createdAccounts = createdAccounts;
            this.overwrittenAccounts = overwrittenAccounts;
            this.skippedEntries = skippedEntries;
            this.createdGroups = createdGroups;
            this.createdTags = createdTags;
        }
    }

    private final OtpCodeCache codeCache;

    public AccountImportOperations(OtpCodeCache codeCache) {
        this.codeCache = codeCache;
    }

    public ImportSummary applyImport(SqliteAccountStore store, ImportSession session, Instant now) {
        List<ImportEntryDraft> toApply = selectEntries(session);
        if (toApply.isEmpty()) {
            return new ImportSummary(0, 0, session.getEntries().size(), 0, 0);
        }
        AccountCatalog latest = store.loadCatalog();
        ImportCategoryValidator.requireValid(session, latest);
        Ordering ordering = planOrdering(latest, toApply);
        List<PreparedWrite> preparedWrites = prepareWrites(store, latest, toApply, ordering.nextSort);

        Set<UUID> referencedGroups = new HashSet<>();
        Set<UUID> referencedTags = new HashSet<>();
        for (ImportEntryDraft entry : toApply) {
            referencedGroups.add(entry.groupId);
            referencedTags.addAll(entry.tagIds);
        }
        int[] createdCategories = new int[2];
        store.write(writer -> {
            if (ordering.exhausted) {
                List<TotpAccount> sorted = latest.search(
                        AccountQuery.builder().build());
                for (int i = 0; i < sorted.size(); i++) {
                    writer.updateAccount(sorted.get(i).toBuilder()
                            .sortOrder(i * 1000L).updatedAt(now).build());
                }
            }

            Map<UUID, UUID> groupIdMap = writeGroups(writer, session, latest,
                    referencedGroups, createdCategories);
            Map<UUID, UUID> tagIdMap = writeTags(writer, session, latest,
                    referencedTags, createdCategories);

            for (PreparedWrite item : preparedWrites) {
                ImportEntryDraft draft = item.entry;
                UUID resolvedGroup = draft.groupId == null ? null
                        : groupIdMap.getOrDefault(draft.groupId, draft.groupId);
                Set<UUID> resolvedTags = new LinkedHashSet<>();
                for (UUID tagId : draft.tagIds) {
                    resolvedTags.add(tagIdMap.getOrDefault(tagId, tagId));
                }
                TotpParameters params = new TotpParameters(
                        draft.algorithm, draft.digits, draft.periodSeconds,
                        Instant.ofEpochSecond(draft.initialTimeSeconds));
                Instant createdAt = draft.explicitCreatedAt != null ? draft.explicitCreatedAt : now;
                Instant updatedAt = draft.explicitUpdatedAt != null ? draft.explicitUpdatedAt : now;
                TotpAccount account = TotpAccount.builder(item.targetId, draft.label, createdAt)
                        .issuer(draft.issuer)
                        .note(draft.note)
                        .groupId(resolvedGroup)
                        .tagIds(resolvedTags)
                        .parameters(params)
                        .pinned(draft.pinned)
                        .sortOrder(item.sortOrder)
                        .updatedAt(updatedAt)
                        .build();
                if (item.overwrite) {
                    writer.updateAccount(account);
                    writer.replaceSecret(item.targetId, item.secret);
                } else {
                    writer.createAccount(account, item.secret);
                }
            }
        });

        int overwritten = 0;
        for (PreparedWrite item : preparedWrites) {
            if (item.overwrite) {
                codeCache.invalidate(item.targetId);
                overwritten++;
            }
        }
        return new ImportSummary(preparedWrites.size() - overwritten, overwritten,
                session.getEntries().size() - toApply.size(), createdCategories[0], createdCategories[1]);
    }

    private static List<ImportEntryDraft> selectEntries(ImportSession session) {
        List<ImportEntryDraft> selected = new ArrayList<>();
        for (ImportEntryDraft entry : session.getEntries()) {
            if (!entry.selected || entry.conflictResolution == ImportEntryDraft.ConflictResolution.SKIP) {
                continue;
            }
            if (entry.blockingIssue() != ImportEntryDraft.Issue.NONE) {
                throw new IllegalStateException("Selected entry has unresolved issue");
            }
            selected.add(entry);
        }
        return selected;
    }

    private static Ordering planOrdering(AccountCatalog latest, List<ImportEntryDraft> entries) {
        long appendCount = entries.stream().filter(e -> e.explicitSortOrder == null).count();
        List<Long> accountOrders = new ArrayList<>(latest.getAccounts().size());
        for (TotpAccount account : latest.getAccounts().values()) {
            accountOrders.add(account.getSortOrder());
        }
        boolean exhausted = appendCount > 0 && ReorderPlanner.isAppendExhausted(accountOrders);
        if (!exhausted && appendCount > 0) {
            long candidateNext = ReorderPlanner.nextSortOrder(accountOrders);
            if ((Long.MAX_VALUE - candidateNext) / 1000L < appendCount - 1) {
                exhausted = true;
            }
        }
        boolean accountsExhausted = exhausted;
        long nextSort = appendCount == 0 ? 0 : accountsExhausted
                ? latest.getAccounts().size() * 1000L
                : ReorderPlanner.nextSortOrder(accountOrders);

        return new Ordering(accountsExhausted, nextSort);
    }

    private static List<PreparedWrite> prepareWrites(SqliteAccountStore store,
            AccountCatalog latest, List<ImportEntryDraft> toApply, long nextSort) {
        List<PreparedWrite> preparedWrites = new ArrayList<>(toApply.size());

        for (ImportEntryDraft entry : toApply) {
            boolean overwrite = entry.conflictResolution == ImportEntryDraft.ConflictResolution.OVERWRITE;
            if (overwrite && !latest.getAccounts().containsKey(entry.getSourceId())) {
                throw new StorageException(StorageException.Reason.NOT_FOUND,
                        "Overwrite target no longer exists");
            }
            UUID targetId;
            if (overwrite) {
                targetId = entry.getSourceId();
            } else if (entry.getSourceId() != null && !latest.getAccounts().containsKey(entry.getSourceId())) {
                targetId = entry.getSourceId();
            } else {
                targetId = UUID.randomUUID();
            }

            long sortOrder = entry.explicitSortOrder != null ? entry.explicitSortOrder : nextSort;
            if (entry.explicitSortOrder == null) {
                nextSort += 1000L;
            }
            byte[] rawSecret = entry.copySecret();
            PreparedSecret prepared;
            try {
                prepared = store.prepareSecret(targetId, rawSecret);
            } finally {
                Arrays.fill(rawSecret, (byte) 0);
            }
            preparedWrites.add(new PreparedWrite(entry, targetId, overwrite, sortOrder, prepared));
        }

        return preparedWrites;
    }

    private static Map<UUID, UUID> writeGroups(AccountWriter writer,
            ImportSession session, AccountCatalog latest, Set<UUID> referencedGroups, int[] createdCategories) {
        Map<UUID, UUID> groupIdMap = new HashMap<>();
        for (CategoryMapping mapping : session.getGroupMappings()) {
            if (!referencedGroups.contains(mapping.referenceId)) {
                continue;
            }
            if (mapping.action == CategoryMapping.Action.REUSE_EXISTING) {
                groupIdMap.put(mapping.referenceId, mapping.existingId);
            } else {
                UUID newGroupId = latest.getGroups().containsKey(mapping.sourceId)
                        ? UUID.randomUUID() : mapping.sourceId;
                AccountGroup created = new AccountGroup(newGroupId, mapping.effectiveName(),
                        mapping.sortOrder, mapping.createdAt, mapping.updatedAt);
                writer.createGroup(created);
                groupIdMap.put(mapping.referenceId, newGroupId);
                createdCategories[0]++;
            }
        }
        return groupIdMap;
    }

    private static Map<UUID, UUID> writeTags(AccountWriter writer,
            ImportSession session, AccountCatalog latest, Set<UUID> referencedTags, int[] createdCategories) {
        Map<UUID, UUID> tagIdMap = new HashMap<>();
        for (CategoryMapping mapping : session.getTagMappings()) {
            if (!referencedTags.contains(mapping.referenceId)) {
                continue;
            }
            if (mapping.action == CategoryMapping.Action.REUSE_EXISTING) {
                tagIdMap.put(mapping.referenceId, mapping.existingId);
            } else {
                UUID newTagId = latest.getTags().containsKey(mapping.sourceId)
                        ? UUID.randomUUID() : mapping.sourceId;
                AccountTag created = new AccountTag(newTagId, mapping.effectiveName(),
                        mapping.createdAt, mapping.updatedAt);
                writer.createTag(created);
                tagIdMap.put(mapping.referenceId, newTagId);
                createdCategories[1]++;
            }
        }
        return tagIdMap;
    }

    private static final class Ordering {
        final boolean exhausted;
        final long nextSort;

        Ordering(boolean exhausted, long nextSort) {
            this.exhausted = exhausted;
            this.nextSort = nextSort;
        }
    }

    private static final class PreparedWrite {
        final ImportEntryDraft entry;
        final UUID targetId;
        final boolean overwrite;
        final long sortOrder;
        final PreparedSecret secret;

        PreparedWrite(ImportEntryDraft entry, UUID targetId, boolean overwrite,
                      long sortOrder, PreparedSecret secret) {
            this.entry = entry;
            this.targetId = targetId;
            this.overwrite = overwrite;
            this.sortOrder = sortOrder;
            this.secret = secret;
        }
    }
}
