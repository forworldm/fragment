package com.example.codepop.transfer;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.TotpAccount;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Owns intermediate plaintext arrays even on parsing or validation failure. */
final class ArchiveBuilder implements AutoCloseable {
    final List<TotpAccount> accounts = new ArrayList<>();
    final List<AccountGroup> groups = new ArrayList<>();
    final List<AccountTag> tags = new ArrayList<>();
    private final Map<UUID, byte[]> secrets = new HashMap<>();

    void add(TotpAccount account, byte[] secret) {
        if (accounts.size() == TransferLimits.MAX_ACCOUNTS) {
            throw TransferLimits.exceeded();
        }
        if (secrets.containsKey(account.getId())) {
            throw TransferLimits.invalid();
        }
        secrets.put(account.getId(), secret.clone());
        accounts.add(account);
    }

    TransferArchive build() {
        try {
            return new TransferArchive(new AccountCatalog(accounts, groups, tags), secrets);
        } catch (IllegalArgumentException | NullPointerException e) {
            throw TransferLimits.invalid();
        }
    }

    @Override
    public void close() {
        secrets.values().forEach(value -> Arrays.fill(value, (byte) 0));
        secrets.clear();
    }
}
