package com.example.codepop.application.account;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountQuery;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.application.order.ReorderPlanner;
import com.example.codepop.application.otp.OtpCodeCache;
import com.example.codepop.storage.PreparedSecret;
import com.example.codepop.storage.SqliteAccountStore;
import com.example.codepop.storage.StorageException;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

/** Account commands executed on the application's serialized storage worker. */
public final class AccountOperations {
    private final OtpCodeCache codes;

    public AccountOperations(OtpCodeCache codes) {
        this.codes = codes;
    }

    public void create(SqliteAccountStore store, UUID id, AccountDraft draft, byte[] secret, Instant now) {
        PreparedSecret prepared;
        try {
            prepared = store.prepareSecret(id, secret);
        } finally {
            Arrays.fill(secret, (byte) 0);
        }

        List<TotpAccount> ordered = store.loadCatalog().search(AccountQuery.builder().build());
        List<Long> orders = new ArrayList<>();
        ordered.forEach(account -> orders.add(account.getSortOrder()));
        boolean exhausted = ReorderPlanner.isAppendExhausted(orders);
        long nextOrder = exhausted ? ordered.size() * 1000L : ReorderPlanner.nextSortOrder(orders);
        TotpAccount created = draft.create(id, now, nextOrder);

        store.write(writer -> {
            if (exhausted) {
                for (int i = 0; i < ordered.size(); i++) {
                    writer.updateAccount(ordered.get(i).toBuilder().sortOrder(i * 1000L).updatedAt(now).build());
                }
            }
            writer.createAccount(created, prepared);
        });
    }

    public void edit(SqliteAccountStore store, UUID id, AccountDraft draft, Instant now) {
        TotpAccount latest = store.loadCatalog().getAccounts().get(id);
        if (latest == null) {
            throw new StorageException(StorageException.Reason.NOT_FOUND, "Account no longer exists");
        }

        TotpAccount updated = draft.applyTo(latest, now);
        store.write(writer -> writer.updateAccount(updated));
        if (!latest.getParameters().equals(updated.getParameters())) {
            codes.invalidate(id);
        }
    }

    public void replaceSecret(SqliteAccountStore store, UUID id, byte[] secret) {
        PreparedSecret prepared;
        try {
            prepared = store.prepareSecret(id, secret);
        } finally {
            Arrays.fill(secret, (byte) 0);
        }
        store.write(writer -> writer.replaceSecret(id, prepared));
        codes.invalidate(id);
    }

    public void delete(SqliteAccountStore store, UUID id) {
        store.write(writer -> writer.deleteAccount(id));
        codes.invalidate(id);
    }

    public AccountCatalog reorder(SqliteAccountStore store, List<UUID> ids, Instant now) {
        List<TotpAccount> ordered = store.loadCatalog().search(AccountQuery.builder().build());
        List<TotpAccount> updates = ReorderPlanner.planAccountUpdatesByIds(ordered, ids, now);
        store.write(writer -> updates.forEach(writer::updateAccount));
        return store.loadCatalog();
    }
}
