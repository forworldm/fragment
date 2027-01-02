package com.example.codepop.application.transfer;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.SearchText;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.totp.TotpParameters;
import com.example.codepop.transfer.BackupDocument;
import com.example.codepop.transfer.GoogleMigrationPayload;
import com.example.codepop.transfer.GoogleOtpParameters;
import com.example.codepop.transfer.TotpCliDocument;
import com.example.codepop.transfer.TotpCliEntry;
import com.example.codepop.transfer.TransferException;
import com.example.codepop.transfer.TransferLimits;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Holds decoded import drafts for explicit user review before anything is written to storage. */
public final class ImportSession implements AutoCloseable {
    public enum Format { CPBK_V1, TOTP_CLI_JSON, GOOGLE_MIGRATION }

    private final Format format;
    private final Instant exportedAt;
    private final List<ImportEntryDraft> entries = new ArrayList<>();
    private final List<CategoryMapping> groupMappings = new ArrayList<>();
    private final List<CategoryMapping> tagMappings = new ArrayList<>();
    private final List<BatchIssue> batchNotes = new ArrayList<>();

    private ImportSession(Format format, Instant exportedAt) {
        this.format = format;
        this.exportedAt = exportedAt;
    }

    public Format getFormat() { return format; }
    public Instant getExportedAt() { return exportedAt; }
    public List<ImportEntryDraft> getEntries() { return entries; }
    public List<CategoryMapping> getGroupMappings() { return groupMappings; }
    public List<CategoryMapping> getTagMappings() { return tagMappings; }
    public List<BatchIssue> getBatchNotes() { return batchNotes; }

    public int countSelected() {
        int count = 0;
        for (ImportEntryDraft entry : entries) {
            if (entry.selected && entry.conflictResolution != ImportEntryDraft.ConflictResolution.SKIP) {
                count++;
            }
        }
        return count;
    }

    public int countSelectedBlocked() {
        int count = 0;
        for (ImportEntryDraft entry : entries) {
            if (entry.selected && entry.conflictResolution != ImportEntryDraft.ConflictResolution.SKIP
                    && entry.blockingIssue() != ImportEntryDraft.Issue.NONE) {
                count++;
            }
        }
        return count;
    }

    public int countMissingStandardDefaults() {
        int count = 0;
        for (ImportEntryDraft entry : entries) {
            if (entry.hasUnfixableSourceIssue()) {
                continue;
            }
            if (entry.algorithm == null || entry.digits == null
                    || entry.periodSeconds == null || entry.initialTimeSeconds == null) {
                count++;
            }
        }
        return count;
    }

    /** Explicitly fills ONLY missing standard TOTP parameters upon user action. */
    public int applyStandardDefaultsToMissing(boolean selectedOnly) {
        int updated = 0;
        for (ImportEntryDraft entry : entries) {
            if (selectedOnly && !entry.selected) {
                continue;
            }
            if (entry.hasUnfixableSourceIssue()) {
                continue;
            }
            boolean changed = false;
            if (entry.algorithm == null) {
                entry.algorithm = OtpAlgorithm.SHA1;
                changed = true;
            }
            if (entry.digits == null) {
                entry.digits = 6;
                changed = true;
            }
            if (entry.periodSeconds == null) {
                entry.periodSeconds = 30;
                changed = true;
            }
            if (entry.initialTimeSeconds == null) {
                entry.initialTimeSeconds = 0L;
                changed = true;
            }
            if (changed) {
                updated++;
            }
        }
        return updated;
    }

    public static ImportSession fromTotpCli(TotpCliDocument document, AccountCatalog existing) {
        ImportSession session = new ImportSession(Format.TOTP_CLI_JSON, null);
        Set<String> existingIdentities = identitySet(existing);
        for (TotpCliEntry raw : document.getEntries()) {
            byte[] secret = raw.copySecret();
            try {
                ImportEntryDraft.Issue issue = ImportEntryDraft.Issue.NONE;
                StringBuilder summary = new StringBuilder();
                OtpAlgorithm algorithm = null;
                if (raw.getAlgorithm() != null) {
                    algorithm = parseCliAlgorithm(raw.getAlgorithm());
                    if (algorithm == null) {
                        issue = ImportEntryDraft.Issue.UNSUPPORTED_ALGORITHM;
                    }
                    summary.append("algorithm=").append(raw.getAlgorithm());
                }
                Integer digits = null;
                if (raw.getDigits() != null) {
                    long d = raw.getDigits();
                    digits = d >= Integer.MIN_VALUE && d <= Integer.MAX_VALUE ? (int) d : -1;
                    if ((d < 6 || d > 8) && issue == ImportEntryDraft.Issue.NONE) {
                        issue = ImportEntryDraft.Issue.INVALID_DIGITS;
                    }
                    appendPart(summary, "digits=" + d);
                }
                Integer period = null;
                if (raw.getPeriodSeconds() != null) {
                    long p = raw.getPeriodSeconds();
                    period = p > 0 && p <= Integer.MAX_VALUE ? (int) p : -1;
                    if ((p <= 0 || p > Integer.MAX_VALUE) && issue == ImportEntryDraft.Issue.NONE) {
                        issue = ImportEntryDraft.Issue.INVALID_PERIOD;
                    }
                    appendPart(summary, "period_sec=" + p);
                }
                if (secret.length == 0 && issue == ImportEntryDraft.Issue.NONE) {
                    issue = ImportEntryDraft.Issue.EMPTY_SECRET;
                }
                String issuer = raw.getIssuer() == null ? "" : raw.getIssuer();
                String label = raw.getName();
                boolean possibleDup = existingIdentities.contains(identityKey(issuer, label));
                // Do not invent T0 or missing algorithm/digits/period; user confirms explicitly in review UI.
                session.entries.add(new ImportEntryDraft(
                        null, secret, summary.toString(), issue, false, possibleDup,
                        issuer, label, "", algorithm, digits, period, null));
            } finally {
                Arrays.fill(secret, (byte) 0);
            }
        }
        return session;
    }

    public static ImportSession fromGooglePayloads(
            List<GoogleMigrationPayload> payloads,
            AccountCatalog existing
    ) {
        ImportSession session = new ImportSession(Format.GOOGLE_MIGRATION, null);
        Set<String> existingIdentities = identitySet(existing);
        inspectGoogleBatches(payloads, session.batchNotes);

        int total = 0;
        for (GoogleMigrationPayload payload : payloads) {
            total += payload.getEntries().size();
            if (total > TransferLimits.MAX_ACCOUNTS) {
                session.close();
                throw new TransferException(
                        TransferException.Reason.LIMIT_EXCEEDED);
            }
            for (GoogleOtpParameters raw : payload.getEntries()) {
                byte[] secret = raw.copySecret();
                try {
                    ImportEntryDraft.Issue issue = ImportEntryDraft.Issue.NONE;
                    StringBuilder summary = new StringBuilder();
                    summary.append("type=").append(googleTypeLabel(raw.getType()));
                    if (raw.getType() == 1) {
                        summary.append(", counter=").append(raw.getCounter());
                    }
                    if (raw.getType() != 0 && raw.getType() != 2) {
                        issue = ImportEntryDraft.Issue.INVALID_SOURCE_TYPE;
                    }

                    OtpAlgorithm algorithm = null;
                    switch (raw.getAlgorithm()) {
                        case 0:
                            summary.append(", algorithm=UNSPECIFIED(0)");
                            break;
                        case 1:
                            algorithm = OtpAlgorithm.SHA1;
                            summary.append(", algorithm=SHA1");
                            break;
                        case 2:
                            algorithm = OtpAlgorithm.SHA256;
                            summary.append(", algorithm=SHA256");
                            break;
                        case 3:
                            algorithm = OtpAlgorithm.SHA512;
                            summary.append(", algorithm=SHA512");
                            break;
                        default:
                            summary.append(", algorithm=").append(raw.getAlgorithm());
                            if (issue == ImportEntryDraft.Issue.NONE) {
                                issue = ImportEntryDraft.Issue.UNSUPPORTED_ALGORITHM;
                            }
                            break;
                    }

                    Integer digits = null;
                    switch (raw.getDigits()) {
                        case 0:
                            summary.append(", digits=UNSPECIFIED(0)");
                            break;
                        case 1:
                            digits = 6;
                            summary.append(", digits=6");
                            break;
                        case 2:
                            digits = 8;
                            summary.append(", digits=8");
                            break;
                        default:
                            digits = -1;
                            summary.append(", digits=").append(raw.getDigits());
                            if (issue == ImportEntryDraft.Issue.NONE) {
                                issue = ImportEntryDraft.Issue.INVALID_DIGITS;
                            }
                            break;
                    }

                    if (secret.length == 0 && issue == ImportEntryDraft.Issue.NONE) {
                        issue = ImportEntryDraft.Issue.EMPTY_SECRET;
                    }

                    boolean possibleDup = existingIdentities.contains(identityKey(raw.getIssuer(), raw.getName()));
                    // Google Migration has no period or T0 fields; keep them null until explicitly confirmed.
                    session.entries.add(new ImportEntryDraft(
                            null, secret, summary.toString(), issue, false, possibleDup,
                            raw.getIssuer(), raw.getName(), "", algorithm, digits, null, null));
                } finally {
                    Arrays.fill(secret, (byte) 0);
                }
            }
        }
        return session;
    }

    public static ImportSession fromBackup(BackupDocument document, AccountCatalog existing) {
        AccountCatalog source = document.getArchive().getCatalog();
        ImportSession session = new ImportSession(Format.CPBK_V1, document.getExportedAt());
        Set<String> existingIdentities = identitySet(existing);

        Map<String, AccountGroup> groupsByKey = new HashMap<>();
        for (AccountGroup g : existing.getGroups().values()) {
            groupsByKey.put(g.getNameKey(), g);
        }
        for (AccountGroup g : source.getOrderedGroups()) {
            AccountGroup sameId = existing.getGroups().get(g.getId());
            AccountGroup sameName = groupsByKey.get(g.getNameKey());
            if (sameId != null) {
                session.groupMappings.add(new CategoryMapping(
                        CategoryMapping.Kind.GROUP, g.getId(), g.getName(), g.getSortOrder(),
                        g.getCreatedAt(), g.getUpdatedAt(), CategoryMapping.Conflict.SAME_ID,
                        sameId.getId(), sameId.getName()));
            } else if (sameName != null) {
                session.groupMappings.add(new CategoryMapping(
                        CategoryMapping.Kind.GROUP, g.getId(), g.getName(), g.getSortOrder(),
                        g.getCreatedAt(), g.getUpdatedAt(), CategoryMapping.Conflict.SAME_NAME,
                        sameName.getId(), sameName.getName()));
            } else {
                session.groupMappings.add(new CategoryMapping(
                        CategoryMapping.Kind.GROUP, g.getId(), g.getName(), g.getSortOrder(),
                        g.getCreatedAt(), g.getUpdatedAt(), CategoryMapping.Conflict.NONE, null, null));
            }
        }

        Map<String, AccountTag> tagsByKey = new HashMap<>();
        for (AccountTag t : existing.getTags().values()) {
            tagsByKey.put(t.getNameKey(), t);
        }
        for (AccountTag t : source.getOrderedTags()) {
            AccountTag sameId = existing.getTags().get(t.getId());
            AccountTag sameName = tagsByKey.get(t.getNameKey());
            if (sameId != null) {
                session.tagMappings.add(new CategoryMapping(
                        CategoryMapping.Kind.TAG, t.getId(), t.getName(), 0L,
                        t.getCreatedAt(), t.getUpdatedAt(), CategoryMapping.Conflict.SAME_ID,
                        sameId.getId(), sameId.getName()));
            } else if (sameName != null) {
                session.tagMappings.add(new CategoryMapping(
                        CategoryMapping.Kind.TAG, t.getId(), t.getName(), 0L,
                        t.getCreatedAt(), t.getUpdatedAt(), CategoryMapping.Conflict.SAME_NAME,
                        sameName.getId(), sameName.getName()));
            } else {
                session.tagMappings.add(new CategoryMapping(
                        CategoryMapping.Kind.TAG, t.getId(), t.getName(), 0L,
                        t.getCreatedAt(), t.getUpdatedAt(), CategoryMapping.Conflict.NONE, null, null));
            }
        }

        for (TotpAccount account : source.getAccounts().values()) {
            byte[] secret = document.getArchive().copySecret(account.getId());
            try {
                boolean idConflict = existing.getAccounts().containsKey(account.getId());
                boolean possibleDup = !idConflict
                        && existingIdentities.contains(identityKey(account.getIssuer(), account.getLabel()));
                TotpParameters p = account.getParameters();
                ImportEntryDraft draft = new ImportEntryDraft(
                        account.getId(), secret, "", ImportEntryDraft.Issue.NONE,
                        idConflict, possibleDup, account.getIssuer(), account.getLabel(), account.getNote(),
                        p.getAlgorithm(), p.getDigits(), p.getPeriodSeconds(), p.getInitialTime().getEpochSecond());
                draft.groupId = account.getGroupId() == null ? null : session.groupMappings.stream()
                        .filter(m -> m.sourceId.equals(account.getGroupId()))
                        .findFirst().orElseThrow().referenceId;
                for (UUID id : account.getTagIds()) {
                    draft.tagIds.add(session.tagMappings.stream()
                            .filter(m -> m.sourceId.equals(id)).findFirst().orElseThrow().referenceId);
                }
                draft.pinned = account.isPinned();
                draft.explicitSortOrder = account.getSortOrder();
                draft.explicitCreatedAt = account.getCreatedAt();
                draft.explicitUpdatedAt = account.getUpdatedAt();
                session.entries.add(draft);
            } finally {
                Arrays.fill(secret, (byte) 0);
            }
        }
        return session;
    }

    private static void inspectGoogleBatches(List<GoogleMigrationPayload> payloads, List<BatchIssue> notes) {
        Map<Integer, Set<Integer>> seenIndices = new HashMap<>();
        Map<Integer, Integer> expectedSizes = new HashMap<>();
        for (GoogleMigrationPayload payload : payloads) {
            int size = payload.getBatchSize();
            if (size <= 1) {
                continue;
            }
            int batchId = payload.getBatchId();
            Integer prevSize = expectedSizes.putIfAbsent(batchId, size);
            if (prevSize != null && prevSize != size) {
                notes.add(new BatchIssue(BatchIssue.Kind.SIZE_MISMATCH, batchId, prevSize, size));
                if (size > prevSize) {
                    expectedSizes.put(batchId, size);
                }
            }
            int index = payload.getBatchIndex();
            if (index < 0 || index >= size) {
                notes.add(new BatchIssue(BatchIssue.Kind.INVALID_INDEX, batchId, index, size));
            }
            Set<Integer> indices = seenIndices.computeIfAbsent(batchId, k -> new HashSet<>());
            if (!indices.add(index)) {
                notes.add(new BatchIssue(BatchIssue.Kind.DUPLICATE_INDEX, batchId, index, size));
            }
        }
        for (Map.Entry<Integer, Integer> entry : expectedSizes.entrySet()) {
            int batchId = entry.getKey();
            int size = entry.getValue();
            Set<Integer> indices = seenIndices.getOrDefault(batchId, new HashSet<>());
            int validCount = 0;
            for (int idx : indices) {
                if (idx >= 0 && idx < size) {
                    validCount++;
                }
            }
            if (validCount < size) {
                notes.add(new BatchIssue(BatchIssue.Kind.MISSING_PARTS, batchId, validCount, size));
            }
        }
    }

    private static OtpAlgorithm parseCliAlgorithm(String raw) {
        String normalized = raw.trim().toLowerCase(Locale.ROOT);
        if (normalized.equals("sha1") || normalized.equals("sha-1")) {
            return OtpAlgorithm.SHA1;
        }
        if (normalized.equals("sha256") || normalized.equals("sha-256")) {
            return OtpAlgorithm.SHA256;
        }
        if (normalized.equals("sha512") || normalized.equals("sha-512")) {
            return OtpAlgorithm.SHA512;
        }
        return null;
    }

    private static String googleTypeLabel(int type) {
        switch (type) {
            case 0: return "UNSPECIFIED(0)";
            case 1: return "HOTP(1)";
            case 2: return "TOTP(2)";
            default: return "UNKNOWN(" + type + ")";
        }
    }

    private static void appendPart(StringBuilder sb, String part) {
        if (sb.length() > 0) {
            sb.append(", ");
        }
        sb.append(part);
    }

    private static Set<String> identitySet(AccountCatalog catalog) {
        Set<String> keys = new HashSet<>();
        for (TotpAccount account : catalog.getAccounts().values()) {
            keys.add(identityKey(account.getIssuer(), account.getLabel()));
        }
        return keys;
    }

    private static String identityKey(String issuer, String label) {
        return SearchText.normalize(issuer == null ? "" : issuer)
                + "\0" + SearchText.normalize(label == null ? "" : label);
    }

    @Override
    public void close() {
        for (ImportEntryDraft entry : entries) {
            entry.close();
        }
    }
}
