package com.example.codepop.transfer;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.totp.TotpParameters;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

final class TestArchives {
    static final Instant TIME = Instant.ofEpochMilli(-1234);
    static final byte[] SECRET = {1, 2, 3, 4, -1, -5};

    static UUID id(long value) {
        return new UUID(0, value);
    }

    static TransferArchive standard(int count) {
        List<TotpAccount> accounts = new ArrayList<>();

        Map<UUID, byte[]> secrets = new HashMap<>();

        for (int i = 0; i < count; i++) {
            TotpAccount account =
                    TotpAccount.builder(id(i + 1), "Issuer:alice+" + i + "@example.com", TIME)
                            .issuer("发行方" + i)
                            .sortOrder(i)
                            .parameters(TotpParameters.of(OtpAlgorithm.values()[i % 3], i % 2 == 0 ? 6 : 8, 30))
                            .build();
            accounts.add(account);
            secrets.put(account.getId(), SECRET);
        }

        return new TransferArchive(
                new AccountCatalog(accounts, Collections.emptyList(), Collections.emptyList()), secrets);
    }

    static TransferArchive full() {
        AccountGroup group = new AccountGroup(id(100), "工作", Long.MIN_VALUE, TIME, TIME.minusMillis(1));
        AccountGroup empty = new AccountGroup(id(101), "Empty", Long.MAX_VALUE, TIME, TIME);

        AccountTag first = new AccountTag(id(200), "生产", TIME, TIME);
        AccountTag last = new AccountTag(id(201), "Server", TIME, TIME.plusMillis(1));

        TotpAccount account =
                TotpAccount.builder(id(1), "alice", TIME)
                        .issuer("发行方")
                        .note("备注\n' ? 😀")
                        .groupId(group.getId())
                        .tagIds(Arrays.asList(first.getId(), last.getId()))
                        .pinned(true)
                        .sortOrder(Long.MAX_VALUE)
                        .updatedAt(TIME.minusMillis(1))
                        .parameters(new TotpParameters(OtpAlgorithm.SHA512, 7, 45, Instant.ofEpochSecond(123)))
                        .build();
        TotpAccount loose =
                TotpAccount.builder(id(2), "", TIME).issuer("Issuer only").sortOrder(Long.MIN_VALUE).build();

        Map<UUID, byte[]> secrets = new HashMap<>();
        secrets.put(account.getId(), SECRET);
        secrets.put(loose.getId(), new byte[] {9});
        return new TransferArchive(new AccountCatalog(Arrays.asList(account, loose), Arrays.asList(empty, group),
                                           Arrays.asList(first, last)),
                secrets);
    }

    static void same(TransferArchive expected, TransferArchive actual) {
        org.junit.Assert.assertEquals(expected.getCatalog().getAccounts(), actual.getCatalog().getAccounts());
        org.junit.Assert.assertEquals(expected.getCatalog().getGroups(), actual.getCatalog().getGroups());
        org.junit.Assert.assertEquals(expected.getCatalog().getTags(), actual.getCatalog().getTags());

        for (UUID id : expected.getCatalog().getAccounts().keySet()) {
            byte[] a = expected.copySecret(id), b = actual.copySecret(id);

            try {
                org.junit.Assert.assertArrayEquals(a, b);
            } finally {
                Arrays.fill(a, (byte) 0);
                Arrays.fill(b, (byte) 0);
            }
        }
    }
}
