package com.example.codepop.application.transfer;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.storage.SqliteAccountStore;
import com.example.codepop.storage.StorageException;
import com.example.codepop.storage.secrets.SecretAccessException;
import com.example.codepop.totp.TotpParameters;
import com.example.codepop.transfer.BackupCodec;
import com.example.codepop.transfer.GoogleMigrationCodec;
import com.example.codepop.transfer.GoogleMigrationPayload;
import com.example.codepop.transfer.GoogleOtpParameters;
import com.example.codepop.transfer.TotpCliDocument;
import com.example.codepop.transfer.TotpCliEntry;
import com.example.codepop.transfer.TotpCliJsonCodec;
import com.example.codepop.transfer.TransferArchive;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Builds selected account documents for the requested format. */
public final class AccountExportOperations {
    public static final class GoogleIncompatibility {
        public final UUID accountId;
        public final String issuer;
        public final String label;
        public final List<CompatibilityIssue> reasons;

        public GoogleIncompatibility(TotpAccount account, List<CompatibilityIssue> reasons) {
            this.accountId = account.getId();
            this.issuer = account.getIssuer();
            this.label = account.getLabel();
            this.reasons = reasons;
        }
    }

    public static final class ExportSecretException extends RuntimeException {
        public final UUID accountId;
        public final String issuer;
        public final String label;
        public final SecretAccessException cause;

        public ExportSecretException(TotpAccount account, SecretAccessException cause) {
            super("Failed to read secret for export: " + account.getId(), cause);
            this.accountId = account.getId();
            this.issuer = account.getIssuer();
            this.label = account.getLabel();
            this.cause = cause;
        }
    }

    public byte[] exportBackup(SqliteAccountStore store, Collection<UUID> accountIds,
                               char[] password, Instant exportedAt) {
        AccountCatalog full = store.loadCatalog();
        List<TotpAccount> selected = selectAccounts(full, accountIds);
        Set<UUID> groupIds = new LinkedHashSet<>();
        Set<UUID> tagIds = new LinkedHashSet<>();
        for (TotpAccount account : selected) {
            if (account.getGroupId() != null) {
                groupIds.add(account.getGroupId());
            }
            tagIds.addAll(account.getTagIds());
        }
        List<AccountGroup> groups = new ArrayList<>();
        for (AccountGroup g : full.getOrderedGroups()) {
            if (groupIds.contains(g.getId())) {
                groups.add(g);
            }
        }
        List<AccountTag> tags = new ArrayList<>();
        for (AccountTag t : full.getOrderedTags()) {
            if (tagIds.contains(t.getId())) {
                tags.add(t);
            }
        }
        Map<UUID, byte[]> secrets = new LinkedHashMap<>();
        try {
            for (TotpAccount account : selected) {
                secrets.put(account.getId(), loadSecretOrThrow(store, account));
            }
            AccountCatalog subset = new AccountCatalog(selected, groups, tags);
            try (TransferArchive archive = new TransferArchive(subset, secrets)) {
                return new BackupCodec().encode(archive, password, exportedAt);
            }
        } finally {
            for (byte[] secret : secrets.values()) {
                Arrays.fill(secret, (byte) 0);
            }
        }
    }

    public byte[] exportTotpCliJson(SqliteAccountStore store, Collection<UUID> accountIds) {
        AccountCatalog full = store.loadCatalog();
        List<TotpAccount> selected = selectAccounts(full, accountIds);
        List<TotpCliEntry> entries = new ArrayList<>(selected.size());
        try {
            for (TotpAccount account : selected) {
                byte[] secret = loadSecretOrThrow(store, account);
                try {
                    TotpParameters p = account.getParameters();
                    String name = account.getLabel().isEmpty() ? account.getIssuer() : account.getLabel();
                    String issuer = account.getIssuer().isEmpty() ? null : account.getIssuer();
                    entries.add(new TotpCliEntry(
                            name, secret, issuer, p.getAlgorithm().name(),
                            (long) p.getDigits(), (long) p.getPeriodSeconds()));
                } finally {
                    Arrays.fill(secret, (byte) 0);
                }
            }
            try (TotpCliDocument doc = new TotpCliDocument(entries)) {
                return new TotpCliJsonCodec().encode(doc);
            }
        } finally {
            for (TotpCliEntry entry : entries) {
                entry.close();
            }
        }
    }

    public static List<GoogleIncompatibility> checkGoogleCompatibility(
            AccountCatalog catalog, Collection<UUID> accountIds) {
        List<GoogleIncompatibility> result = new ArrayList<>();
        for (TotpAccount account : selectAccounts(catalog, accountIds)) {
            TotpParameters p = account.getParameters();
            List<CompatibilityIssue> reasons = new ArrayList<>();
            if (p.getPeriodSeconds() != 30) {
                reasons.add(new CompatibilityIssue(CompatibilityIssue.Kind.PERIOD, p.getPeriodSeconds()));
            }
            if (p.getInitialTime().getEpochSecond() != 0L) {
                reasons.add(new CompatibilityIssue(CompatibilityIssue.Kind.INITIAL_TIME,
                        p.getInitialTime().getEpochSecond()));
            }
            if (p.getDigits() == 7) {
                reasons.add(new CompatibilityIssue(CompatibilityIssue.Kind.DIGITS, p.getDigits()));
            }
            if (!reasons.isEmpty()) {
                result.add(new GoogleIncompatibility(account, reasons));
            }
        }
        return result;
    }

    public List<String> exportGoogleMigrationUris(
            SqliteAccountStore store, Collection<UUID> accountIds, int batchSize, int batchId) {
        if (batchSize <= 0) {
            throw new IllegalArgumentException("batchSize must be positive");
        }
        AccountCatalog full = store.loadCatalog();
        List<GoogleIncompatibility> incompatibilities = checkGoogleCompatibility(full, accountIds);
        if (!incompatibilities.isEmpty()) {
            throw new IllegalStateException("Selected accounts contain fields unsupported by Google migration format");
        }
        List<TotpAccount> selected = selectAccounts(full, accountIds);
        List<GoogleOtpParameters> allEntries = new ArrayList<>(selected.size());
        GoogleMigrationCodec codec = new GoogleMigrationCodec();
        try {
            for (TotpAccount account : selected) {
                byte[] secret = loadSecretOrThrow(store, account);
                try {
                    TotpParameters p = account.getParameters();
                    int algo;
                    switch (p.getAlgorithm()) {
                        case SHA256:
                            algo = 2;
                            break;
                        case SHA512:
                            algo = 3;
                            break;
                        case SHA1:
                        default:
                            algo = 1;
                            break;
                    }
                    int digits = p.getDigits() == 8 ? 2 : 1;
                    allEntries.add(new GoogleOtpParameters(
                            secret, account.getLabel(), account.getIssuer(), algo, digits, 2, 0L));
                } finally {
                    Arrays.fill(secret, (byte) 0);
                }
            }
            if (allEntries.isEmpty()) {
                return new ArrayList<>();
            }
            int totalBatches = 1 + (allEntries.size() - 1) / batchSize;
            List<String> uris = new ArrayList<>(totalBatches);
            for (int index = 0; index < totalBatches; index++) {
                int from = index * batchSize;
                int to = from + Math.min(batchSize, allEntries.size() - from);
                try (GoogleMigrationPayload payload = new GoogleMigrationPayload(
                        allEntries.subList(from, to), 1, totalBatches, index, batchId)) {
                    uris.add(codec.encode(payload));
                }
            }
            return uris;
        } finally {
            for (GoogleOtpParameters entry : allEntries) {
                entry.close();
            }
        }
    }

    private static byte[] loadSecretOrThrow(SqliteAccountStore store, TotpAccount account) {
        try {
            return store.loadSecret(account.getId());
        } catch (SecretAccessException e) {
            throw new ExportSecretException(account, e);
        }
    }

    private static List<TotpAccount> selectAccounts(AccountCatalog catalog, Collection<UUID> ids) {
        List<TotpAccount> selected = new ArrayList<>();
        Set<UUID> seen = new HashSet<>();
        for (UUID id : ids) {
            if (!seen.add(id)) {
                continue;
            }
            TotpAccount account = catalog.getAccounts().get(id);
            if (account == null) {
                throw new StorageException(StorageException.Reason.NOT_FOUND, "Selected account no longer exists");
            }
            selected.add(account);
        }
        return selected;
    }

}
