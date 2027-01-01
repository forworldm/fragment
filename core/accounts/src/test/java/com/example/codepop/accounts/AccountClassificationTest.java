package com.example.codepop.accounts;

import org.junit.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import java.util.UUID;

import static org.junit.Assert.*;

public class AccountClassificationTest {
    private static final Instant TIME = Instant.ofEpochMilli(1000);

    private static UUID id(long value) { return new UUID(0, value); }

    private static AccountGroup group(long id, String name, long order) {
        return new AccountGroup(id(id), name, order, TIME, TIME);
    }

    private static AccountTag tag(long id, String name) {
        return new AccountTag(id(id), name, TIME, TIME);
    }

    @Test
    public void classificationOrderSurvivesShuffledEntitiesAndTagLinks() {
        AccountGroup first = group(100, "First", Long.MIN_VALUE);
        AccountGroup alpha = group(101, "ａｌｐｈａ", 0);
        AccountGroup beta = group(102, "Beta", 0);
        AccountGroup last = group(103, "Last", Long.MAX_VALUE);
        AccountTag a = tag(200, "ａｌｐｈａ");
        AccountTag b = tag(201, "Beta");
        AccountTag unused = tag(202, "Gamma");
        AccountTag z = tag(203, "Ｚｅｂｒａ");
        Random random = new Random(0);
        for (int attempt = 0; attempt < 20; attempt++) {
            List<AccountGroup> groups = new ArrayList<>(Arrays.asList(first, alpha, beta, last));
            List<AccountTag> tags = new ArrayList<>(Arrays.asList(a, b, unused, z));
            List<UUID> links = new ArrayList<>(Arrays.asList(z.getId(), a.getId(), b.getId()));
            Collections.shuffle(groups, random);
            Collections.shuffle(tags, random);
            Collections.shuffle(links, random);
            TotpAccount linked = TotpAccount.builder(id(1), "linked", TIME)
                    .groupId(alpha.getId()).tagIds(links).build();
            TotpAccount untagged = TotpAccount.builder(id(2), "untagged", TIME).build();
            List<TotpAccount> accounts = new ArrayList<>(Arrays.asList(linked, untagged));
            Collections.shuffle(accounts, random);
            AccountCatalog catalog = new AccountCatalog(accounts, groups, tags);

            assertEquals(Arrays.asList(first, alpha, beta, last), catalog.getOrderedGroups());
            assertEquals(Arrays.asList(a, b, unused, z), catalog.getOrderedTags());
            assertEquals(Arrays.asList(a, b, z), catalog.getAccountTags(linked.getId()));
            List<AccountTag> fromGlobalOrder = new ArrayList<>(catalog.getOrderedTags());
            fromGlobalOrder.removeIf(tag -> !linked.getTagIds().contains(tag.getId()));
            assertEquals(fromGlobalOrder, catalog.getAccountTags(linked.getId()));
            assertTrue(catalog.getAccountTags(untagged.getId()).isEmpty());
        }
    }

    @Test
    public void editsChangeOrderOnlyInNewSnapshotAndKeepLinks() {
        AccountGroup first = group(100, "First", 0);
        AccountGroup second = group(101, "Second", 1);
        AccountTag a = tag(200, "Alpha");
        AccountTag z = tag(201, "Zebra");
        TotpAccount account = TotpAccount.builder(id(1), "linked", TIME)
                .groupId(second.getId()).tagIds(Arrays.asList(a.getId(), z.getId())).build();
        AccountCatalog old = new AccountCatalog(Collections.singleton(account),
                Arrays.asList(first, second), Arrays.asList(a, z));
        List<AccountTag> oldAccountTags = old.getAccountTags(account.getId());
        AccountGroup moved = new AccountGroup(second.getId(), second.getName(), -1,
                TIME, TIME.plusMillis(1));
        AccountTag renamed = new AccountTag(z.getId(), "0 Zebra", TIME, TIME.plusMillis(1));
        AccountCatalog updated = new AccountCatalog(old.getAccounts().values(),
                Arrays.asList(first, moved), Arrays.asList(a, renamed));

        assertEquals(Arrays.asList(moved, first), updated.getOrderedGroups());
        assertEquals(Arrays.asList(renamed, a), updated.getOrderedTags());
        assertEquals(Arrays.asList(renamed, a), updated.getAccountTags(account.getId()));
        assertSame(account, updated.getAccounts().get(account.getId()));
        assertEquals(Arrays.asList(first, second), old.getOrderedGroups());
        assertEquals(Arrays.asList(a, z), old.getOrderedTags());
        assertEquals(Arrays.asList(a, z), oldAccountTags);
        assertEquals(Arrays.asList(a, z), old.getAccountTags(account.getId()));
    }

    @Test
    public void countsCoverFullSnapshotAndDistinctMemberships() {
        AccountGroup work = group(100, "Work", 0);
        AccountGroup empty = group(101, "Empty", 1);
        AccountTag shared = tag(200, "Shared");
        AccountTag other = tag(201, "Other");
        AccountTag unused = tag(202, "Unused");
        TotpAccount first = TotpAccount.builder(id(1), "first", TIME).groupId(work.getId())
                .pinned(true).tagIds(Arrays.asList(shared.getId(), other.getId(), shared.getId())).build();
        TotpAccount second = TotpAccount.builder(id(2), "second", TIME).groupId(work.getId())
                .tagIds(Collections.singleton(shared.getId())).build();
        TotpAccount ungrouped = TotpAccount.builder(id(3), "ungrouped", TIME).build();
        AccountCatalog catalog = new AccountCatalog(Arrays.asList(first, second, ungrouped),
                Arrays.asList(work, empty), Arrays.asList(shared, other, unused));

        assertEquals(3, catalog.countAccounts(GroupFilter.all()));
        assertEquals(2, catalog.countAccounts(GroupFilter.inGroup(work.getId())));
        assertEquals(1, catalog.countAccounts(GroupFilter.ungrouped()));
        assertEquals(0, catalog.countAccounts(GroupFilter.inGroup(empty.getId())));
        assertEquals(0, catalog.countAccounts(GroupFilter.inGroup(id(999))));
        assertEquals(2, catalog.countAccountsWithTag(shared.getId()));
        assertEquals(1, catalog.countAccountsWithTag(other.getId()));
        assertEquals(0, catalog.countAccountsWithTag(unused.getId()));
        assertEquals(0, catalog.countAccountsWithTag(id(999)));
        assertEquals(1, catalog.search(AccountQuery.builder().keyword("first").pinnedOnly(true).build()).size());
        assertEquals(3, catalog.countAccounts(GroupFilter.all()));
        assertEquals(2, catalog.countAccountsWithTag(shared.getId()));
    }

    @Test
    public void classificationViewsAreImmutableAndIsolatedFromInputChanges() {
        AccountGroup group = group(100, "Work", 0);
        AccountTag tag = tag(200, "Tag");
        TotpAccount account = TotpAccount.builder(id(1), "linked", TIME)
                .groupId(group.getId()).tagIds(Collections.singleton(tag.getId())).build();
        List<AccountGroup> groups = new ArrayList<>(Collections.singleton(group));
        List<AccountTag> tags = new ArrayList<>(Collections.singleton(tag));
        AccountCatalog catalog = new AccountCatalog(Collections.singleton(account), groups, tags);
        groups.clear();
        tags.clear();

        assertEquals(Collections.singletonList(group), catalog.getOrderedGroups());
        assertEquals(Collections.singletonList(tag), catalog.getOrderedTags());
        assertEquals(Collections.singletonList(tag), catalog.getAccountTags(account.getId()));
        assertThrows(UnsupportedOperationException.class, () -> catalog.getOrderedGroups().clear());
        assertThrows(UnsupportedOperationException.class, () -> catalog.getOrderedTags().clear());
        assertThrows(UnsupportedOperationException.class, () -> catalog.getAccountTags(account.getId()).clear());
    }

    @Test
    public void emptySnapshotAndInvalidArgumentsHaveExplicitBehavior() {
        AccountCatalog catalog = new AccountCatalog(Collections.emptyList(),
                Collections.emptyList(), Collections.emptyList());
        assertTrue(catalog.getOrderedGroups().isEmpty());
        assertTrue(catalog.getOrderedTags().isEmpty());
        assertEquals(0, catalog.countAccounts(GroupFilter.all()));
        assertEquals(0, catalog.countAccounts(GroupFilter.ungrouped()));
        assertEquals(0, catalog.countAccounts(GroupFilter.inGroup(id(100))));
        assertEquals(0, catalog.countAccountsWithTag(id(200)));
        assertThrows(IllegalArgumentException.class, () -> catalog.getAccountTags(id(1)));
        assertThrows(NullPointerException.class, () -> catalog.getAccountTags(null));
        assertThrows(NullPointerException.class, () -> catalog.countAccounts(null));
        assertThrows(NullPointerException.class, () -> catalog.countAccountsWithTag(null));
    }
}
