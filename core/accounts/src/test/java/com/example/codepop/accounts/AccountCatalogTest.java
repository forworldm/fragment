package com.example.codepop.accounts;

import org.junit.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

import static org.junit.Assert.*;

public class AccountCatalogTest {
    private static final Instant TIME = Instant.ofEpochMilli(1000);
    private final AccountGroup work = new AccountGroup(id(100), "工作", 0, TIME, TIME);
    private final AccountGroup personal = new AccountGroup(id(101), "个人", 1, TIME, TIME);
    private final AccountTag prod = new AccountTag(id(200), "生产", TIME, TIME);
    private final AccountTag server = new AccountTag(id(201), "Server", TIME, TIME);
    private final TotpAccount aws = TotpAccount.builder(id(1), "alice@example.com", TIME)
            .issuer("AWS").note("资产-01").groupId(work.getId())
            .tagIds(Arrays.asList(prod.getId(), server.getId())).sortOrder(30).build();
    private final TotpAccount git = TotpAccount.builder(id(2), "bob", TIME.plusMillis(1))
            .issuer("GitHub").groupId(work.getId()).tagIds(Collections.singleton(server.getId()))
            .pinned(true).sortOrder(20).build();
    private final TotpAccount bank = TotpAccount.builder(id(3), "charlie", TIME.plusMillis(2))
            .issuer("Bank").groupId(personal.getId()).sortOrder(10).build();
    private final TotpAccount loose = TotpAccount.builder(id(4), "delta", TIME.plusMillis(3))
            .issuer("AWS").tagIds(Collections.singleton(prod.getId())).sortOrder(40).build();

    private AccountCatalog catalog() {
        return new AccountCatalog(Arrays.asList(aws, git, bank, loose),
                Arrays.asList(work, personal), Arrays.asList(prod, server));
    }

    private static UUID id(long value) { return new UUID(0, value); }

    private static List<UUID> ids(List<TotpAccount> accounts) {
        return accounts.stream().map(TotpAccount::getId).collect(Collectors.toList());
    }

    @Test
    public void distinguishesAllUngroupedAndSpecificGroup() {
        AccountCatalog catalog = catalog();
        assertEquals(Arrays.asList(git.getId(), bank.getId(), aws.getId(), loose.getId()),
                ids(catalog.search(AccountQuery.builder().build())));
        assertEquals(Collections.singletonList(loose.getId()),
                ids(catalog.search(AccountQuery.builder().group(GroupFilter.ungrouped()).build())));
        assertEquals(Arrays.asList(git.getId(), aws.getId()),
                ids(catalog.search(AccountQuery.builder().group(GroupFilter.inGroup(work.getId())).build())));
        assertTrue(catalog.search(AccountQuery.builder().group(GroupFilter.inGroup(id(999))).build()).isEmpty());
    }

    @Test
    public void supportsTagIntersectionUnionAndEmptySelections() {
        AccountCatalog catalog = catalog();
        List<UUID> both = Arrays.asList(prod.getId(), server.getId());
        assertEquals(Collections.singletonList(aws.getId()), ids(catalog.search(
                AccountQuery.builder().tags(both, AccountQuery.TagMatch.ALL).build())));
        assertEquals(Arrays.asList(git.getId(), aws.getId(), loose.getId()), ids(catalog.search(
                AccountQuery.builder().tags(both, AccountQuery.TagMatch.ANY).build())));
        for (AccountQuery.TagMatch mode : AccountQuery.TagMatch.values()) {
            assertEquals(4, catalog.search(AccountQuery.builder().tags(Collections.emptySet(), mode).build()).size());
        }
        assertTrue(catalog.search(AccountQuery.builder()
                .tags(Arrays.asList(prod.getId(), id(999)), AccountQuery.TagMatch.ALL).build()).isEmpty());
        assertEquals(Arrays.asList(aws.getId(), loose.getId()), ids(catalog.search(AccountQuery.builder()
                .tags(Arrays.asList(prod.getId(), id(999)), AccountQuery.TagMatch.ANY).build())));
    }

    @Test
    public void textTermsMatchAcrossFieldsAndAllFiltersIntersect() {
        AccountCatalog catalog = catalog();
        AccountQuery query = AccountQuery.builder().keyword(" ＡＷＳ\t生产 工作 资产 alice ")
                .group(GroupFilter.inGroup(work.getId()))
                .tags(Collections.singleton(server.getId()), AccountQuery.TagMatch.ALL).build();
        assertEquals(Collections.singletonList(aws.getId()), ids(catalog.search(query)));
        assertTrue(catalog.search(AccountQuery.builder().keyword("AWS missing").build()).isEmpty());
        assertEquals(Collections.singletonList(git.getId()), ids(catalog.search(
                AccountQuery.builder().keyword("server").pinnedOnly(true).build())));
        assertEquals(4, catalog.search(AccountQuery.builder().keyword("　\n ").build()).size());
        assertTrue(catalog.search(AccountQuery.builder().keyword("%").build()).isEmpty());
    }

    @Test
    public void sortIsDeterministicWithPinnedFirstAndStableTieBreaks() {
        AccountCatalog catalog = catalog();
        assertEquals(Arrays.asList(git.getId(), loose.getId(), bank.getId(), aws.getId()),
                ids(catalog.search(AccountQuery.builder().sort(AccountQuery.Sort.NEWEST).build())));
        assertEquals(Arrays.asList(git.getId(), aws.getId(), loose.getId(), bank.getId()),
                ids(catalog.search(AccountQuery.builder().sort(AccountQuery.Sort.ISSUER).build())));
        assertEquals(Arrays.asList(git.getId(), aws.getId(), bank.getId(), loose.getId()),
                ids(catalog.search(AccountQuery.builder().sort(AccountQuery.Sort.LABEL).build())));
        TotpAccount first = TotpAccount.builder(id(500), "same", TIME).sortOrder(Long.MAX_VALUE).build();
        TotpAccount second = TotpAccount.builder(id(501), "same", TIME).sortOrder(Long.MAX_VALUE).build();
        TotpAccount before = TotpAccount.builder(id(502), "same", TIME).sortOrder(Long.MIN_VALUE).build();
        AccountCatalog tied = new AccountCatalog(Arrays.asList(second, first, before),
                Collections.emptyList(), Collections.emptyList());
        assertEquals(Arrays.asList(before.getId(), first.getId(), second.getId()),
                ids(tied.search(AccountQuery.builder().build())));
    }

    @Test
    public void issuerSortKeepsEmptyIssuerFirstAndDoesNotAddSearchRelevance() {
        TotpAccount noIssuer = TotpAccount.builder(id(10), "Zebra", TIME).note("aws").build();
        TotpAccount exactIssuer = TotpAccount.builder(id(11), "Alpha", TIME).issuer("AWS").build();
        AccountCatalog catalog = new AccountCatalog(Arrays.asList(exactIssuer, noIssuer),
                Collections.emptyList(), Collections.emptyList());
        assertEquals(Arrays.asList(noIssuer.getId(), exactIssuer.getId()), ids(catalog.search(
                AccountQuery.builder().keyword("aws").sort(AccountQuery.Sort.ISSUER).build())));
    }

    @Test
    public void renamedClassificationIsSearchableInNewSnapshotWithoutChangingAccount() {
        AccountCatalog old = catalog();
        AccountTag renamed = new AccountTag(prod.getId(), "正式环境", TIME, TIME.plusMillis(1));
        AccountGroup movedName = new AccountGroup(work.getId(), "公司", 0, TIME, TIME.plusMillis(1));
        AccountCatalog updated = new AccountCatalog(old.getAccounts().values(),
                Arrays.asList(movedName, personal), Arrays.asList(renamed, server));
        assertEquals(Collections.singletonList(aws.getId()), ids(updated.search(
                AccountQuery.builder().keyword("公司 正式").build())));
        assertTrue(updated.search(AccountQuery.builder().keyword("生产").build()).isEmpty());
        assertEquals(2, old.search(AccountQuery.builder().keyword("生产").build()).size());
        assertSame(aws, updated.getAccounts().get(aws.getId()));
    }

    @Test
    public void rejectsDuplicateIdsNamesAndDanglingReferences() {
        assertThrows(IllegalArgumentException.class, () -> new AccountCatalog(Arrays.asList(loose, loose),
                Collections.emptyList(), Collections.singleton(prod)));
        assertThrows(IllegalArgumentException.class, () -> new AccountCatalog(Collections.emptyList(),
                Arrays.asList(work, work), Collections.emptyList()));
        assertThrows(IllegalArgumentException.class, () -> new AccountCatalog(Collections.emptyList(),
                Collections.emptyList(), Arrays.asList(prod, prod)));
        assertThrows(IllegalArgumentException.class, () -> new AccountCatalog(Collections.emptyList(),
                Arrays.asList(work, new AccountGroup(id(300), "　工作　", 0, TIME, TIME)), Collections.emptyList()));
        assertThrows(IllegalArgumentException.class, () -> new AccountCatalog(Collections.emptyList(),
                Collections.emptyList(), Arrays.asList(server, new AccountTag(id(300), "ＳＥＲＶＥＲ", TIME, TIME))));
        assertThrows(IllegalArgumentException.class, () -> new AccountCatalog(Collections.singleton(aws),
                Collections.emptyList(), Arrays.asList(prod, server)));
        assertThrows(IllegalArgumentException.class, () -> new AccountCatalog(Collections.singleton(aws),
                Collections.singleton(work), Collections.singleton(prod)));
    }

    @Test
    public void duplicateAccountNamesAndSeparateClassificationNamespacesAreLegal() {
        TotpAccount copy = TotpAccount.builder(id(9), aws.getLabel(), TIME).issuer(aws.getIssuer()).build();
        AccountCatalog catalog = new AccountCatalog(Arrays.asList(aws, copy), Collections.singleton(work),
                Arrays.asList(prod, server, new AccountTag(work.getId(), work.getName(), TIME, TIME)));
        assertEquals(2, catalog.search(AccountQuery.builder().keyword("alice").build()).size());
    }

    @Test
    public void snapshotAndQueryResultsAreIsolatedFromCallerMutation() {
        List<TotpAccount> input = new ArrayList<>(Collections.singleton(bank));
        List<AccountGroup> groups = new ArrayList<>(Collections.singleton(personal));
        AccountCatalog catalog = new AccountCatalog(input, groups, Collections.emptyList());
        input.clear();
        groups.clear();
        assertEquals(1, catalog.getAccounts().size());
        assertThrows(UnsupportedOperationException.class, () -> catalog.getAccounts().clear());
        assertThrows(UnsupportedOperationException.class, () -> catalog.getGroups().clear());
        assertThrows(UnsupportedOperationException.class, () -> catalog.getTags().clear());
        assertThrows(UnsupportedOperationException.class, () -> catalog.search(AccountQuery.builder().build()).clear());
        assertThrows(NullPointerException.class, () -> catalog.search(null));
    }

    @Test
    public void classifiesAndSearchesFiveHundredAccountsWithoutAnyKeyMaterial() {
        List<TotpAccount> accounts = new ArrayList<>();
        List<UUID> expected = new ArrayList<>();
        for (int i = 0; i < 500; i++) {
            boolean production = i % 3 == 0;
            UUID group = i % 2 == 0 ? work.getId() : personal.getId();
            TotpAccount account = TotpAccount.builder(id(1000 + i), "user-" + i, TIME)
                    .issuer("Cloud").note("资产编号-" + i).groupId(group).sortOrder(i)
                    .tagIds(production ? Collections.singleton(prod.getId()) : Collections.emptySet()).build();
            accounts.add(account);
            if (production && group.equals(work.getId())) { expected.add(account.getId()); }
        }
        Collections.reverse(accounts);
        AccountCatalog catalog = new AccountCatalog(accounts, Arrays.asList(work, personal), Collections.singleton(prod));
        AccountQuery query = AccountQuery.builder().keyword("cloud 工作 生产")
                .group(GroupFilter.inGroup(work.getId()))
                .tags(Collections.singleton(prod.getId()), AccountQuery.TagMatch.ALL).build();
        assertEquals(expected, ids(catalog.search(query)));
        assertEquals(1, catalog.search(AccountQuery.builder().keyword("资产编号-499").build()).size());
    }
}
