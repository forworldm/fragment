package com.example.codepop.ui.common;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountQuery;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.GroupFilter;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.totp.TotpCode;
import com.example.codepop.totp.TotpParameters;
import com.example.codepop.totp.TotpTimeStep;
import com.example.codepop.application.otp.OtpCodeCache;

import com.example.codepop.application.order.ReorderPlanner;
import org.junit.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.junit.Assert.*;

public class UiHelpersTest {
    private static final Instant TIME = Instant.ofEpochMilli(1000);

    private static UUID id(long value) {
        return new UUID(0, value);
    }

    @Test
    public void formatsCodesAndIdentityTitles() {
        assertEquals("123 456", OtpFormatter.formatDisplay("123456"));
        assertEquals("123 4567", OtpFormatter.formatDisplay("1234567"));
        assertEquals("1234 5678", OtpFormatter.formatDisplay("12345678"));
        assertEquals("", OtpFormatter.formatDisplay(null));

        assertEquals(0, OtpFormatter.remainingSecondsCeil(0));
        assertEquals(1, OtpFormatter.remainingSecondsCeil(1));
        assertEquals(1, OtpFormatter.remainingSecondsCeil(1_000_000_000L));
        assertEquals(2, OtpFormatter.remainingSecondsCeil(1_000_000_001L));

        TotpAccount full = TotpAccount.builder(id(1), "alice", TIME).issuer("AWS").build();
        assertEquals("AWS", OtpFormatter.primaryTitle(full));
        assertEquals("alice", OtpFormatter.secondarySubtitle(full));

        TotpAccount issuerOnly = TotpAccount.builder(id(2), "", TIME).issuer("GitHub").build();
        assertEquals("GitHub", OtpFormatter.primaryTitle(issuerOnly));
        assertEquals("", OtpFormatter.secondarySubtitle(issuerOnly));

        TotpAccount labelOnly = TotpAccount.builder(id(3), "ops@corp", TIME).build();
        assertEquals("ops@corp", OtpFormatter.primaryTitle(labelOnly));
        assertEquals("", OtpFormatter.secondarySubtitle(labelOnly));
    }

    @Test
    public void progressPermilleHandlesMaximumValidPeriodWithoutOverflow() {
        long maxPeriodNanos = Duration.ofSeconds(Integer.MAX_VALUE).toNanos();
        assertEquals(1000, OtpFormatter.progressPermille(maxPeriodNanos, maxPeriodNanos));
        assertEquals(500, OtpFormatter.progressPermille(maxPeriodNanos / 2, maxPeriodNanos));
        assertEquals(0, OtpFormatter.progressPermille(0, maxPeriodNanos));
        assertEquals(0, OtpFormatter.progressPermille(-10, maxPeriodNanos));
        assertEquals(0, OtpFormatter.progressPermille(100, 0));
    }

    @Test
    public void detectsAndCleansBase32SeparatorsExplicitly() {
        assertFalse(SecretInputHelper.hasSeparators("JBSWY3DPEHPK3PXP"));
        assertTrue(SecretInputHelper.hasSeparators("JBSW Y3DP-EHPK\t3PXP"));
        assertTrue(SecretInputHelper.hasSeparators("　JBSW"));
        assertEquals("JBSWY3DPEHPK3PXP", SecretInputHelper.stripSeparators("JBSW Y3DP-EHPK\n3PXP"));
    }

    @Test
    public void moveItemMatchesRecyclerViewShiftSemantics() {
        List<String> items = new ArrayList<>(Arrays.asList("A", "B", "C", "D"));
        assertTrue(ReorderPlanner.moveItem(items, 0, 3));
        assertEquals(Arrays.asList("B", "C", "D", "A"), items);
        assertTrue(ReorderPlanner.moveItem(items, 3, 1));
        assertEquals(Arrays.asList("B", "A", "C", "D"), items);
        assertFalse(ReorderPlanner.moveItem(items, 1, 1));
        assertFalse(ReorderPlanner.moveItem(items, -1, 2));
        assertFalse(ReorderPlanner.moveItem(items, 0, 4));
    }

    @Test
    public void nextSortOrderNeverWrapsNegative() {
        assertEquals(0L, ReorderPlanner.nextSortOrder(Collections.emptyList()));
        assertEquals(0L, ReorderPlanner.nextSortOrder(Arrays.asList(-100L, -5L)));
        assertEquals(2000L, ReorderPlanner.nextSortOrder(Arrays.asList(0L, 1000L)));
        assertTrue(ReorderPlanner.isAppendExhausted(Collections.singleton(Long.MAX_VALUE)));
        assertThrows(
                IllegalStateException.class, () -> ReorderPlanner.nextSortOrder(Collections.singleton(Long.MAX_VALUE)));
        assertTrue(ReorderPlanner.isAppendExhausted(Collections.singleton(Long.MAX_VALUE - 10L)));
    }

    @Test
    public void reorderPlannerByIdsPreservesPinnedPartitionsAndFreshFields() {
        TotpAccount p1 = TotpAccount.builder(id(1), "p1-renamed", TIME).pinned(true).sortOrder(0).build();
        TotpAccount p2 = TotpAccount.builder(id(2), "p2", TIME).pinned(true).sortOrder(1000).build();
        TotpAccount u1 = TotpAccount.builder(id(3), "u1", TIME).sortOrder(0).build();
        TotpAccount u2 = TotpAccount.builder(id(4), "u2", TIME).sortOrder(1000).build();
        TotpAccount u3 = TotpAccount.builder(id(5), "u3", TIME).sortOrder(2000).build();

        Instant updated = TIME.plusMillis(50);
        // Even if caller passes cross-partition ID order, pinned and unpinned partitions stay separate.
        List<TotpAccount> updates = ReorderPlanner.planAccountUpdatesByIds(
                Arrays.asList(p1, p2, u1, u2, u3),
                Arrays.asList(u3.getId(), p2.getId(), u1.getId(), p1.getId()),
                updated
        );
        // p2 -> 0, p1 -> 1000 (keeps fresh label "p1-renamed"); u3 -> 0, u1 -> 2000
        assertEquals(4, updates.size());
        assertEquals(id(2), updates.get(0).getId());
        assertEquals(0L, updates.get(0).getSortOrder());
        assertEquals(id(1), updates.get(1).getId());
        assertEquals("p1-renamed", updates.get(1).getLabel());
        assertEquals(1000L, updates.get(1).getSortOrder());
        assertEquals(id(5), updates.get(2).getId());
        assertEquals(0L, updates.get(2).getSortOrder());
        assertEquals(id(3), updates.get(3).getId());
        assertEquals(2000L, updates.get(3).getSortOrder());

        AccountGroup g1 = new AccountGroup(id(10), "One-renamed", 0, TIME, TIME);
        AccountGroup g2 = new AccountGroup(id(11), "Two", 1000, TIME, TIME);
        List<AccountGroup> groupUpdates = ReorderPlanner.planGroupUpdatesByIds(
                Arrays.asList(g1, g2), Arrays.asList(g2.getId(), g1.getId()), updated);
        assertEquals(2, groupUpdates.size());
        assertEquals(id(11), groupUpdates.get(0).getId());
        assertEquals(0L, groupUpdates.get(0).getSortOrder());
        assertEquals(id(10), groupUpdates.get(1).getId());
        assertEquals("One-renamed", groupUpdates.get(1).getName());
        assertEquals(1000L, groupUpdates.get(1).getSortOrder());
    }

    @Test
    public void otpCodeCacheInvalidatesErrorsAndIgnoresStaleCompletions() {
        OtpCodeCache cache = new OtpCodeCache();
        UUID accountId = id(1);
        TotpCode code = new TotpCode("123456", TotpTimeStep.at(TIME, TotpParameters.DEFAULT));

        long r1 = cache.tryBeginLoad(accountId);
        assertEquals(0L, r1);
        assertEquals(-1L, cache.tryBeginLoad(accountId));
        cache.failLoad(accountId, r1, com.example.codepop.storage.secrets.SecretAccessException.Reason.MISSING_SECRET);
        assertNotNull(cache.getFailure(accountId));
        assertNull(cache.getCode(accountId));

        // Explicit invalidation clears secret failure (e.g. after replaceSecret without updatedAt change).
        cache.invalidate(accountId);
        assertNull(cache.getFailure(accountId));

        // Stale in-flight result from before an invalidation must be ignored.
        long r2 = cache.tryBeginLoad(accountId);
        cache.invalidate(accountId);
        cache.completeLoad(accountId, r2, code);
        assertNull(cache.getCode(accountId));

        long r3 = cache.tryBeginLoad(accountId);
        cache.completeLoad(accountId, r3, code);
        assertEquals(code, cache.getCode(accountId));
    }

    @Test
    public void queryPrunerRemovesDeletedCategories() {
        AccountGroup work = new AccountGroup(id(100), "Work", 0, TIME, TIME);
        AccountTag prod = new AccountTag(id(200), "Prod", TIME, TIME);
        AccountCatalog catalog = new AccountCatalog(
                Collections.emptyList(),
                Collections.singleton(work),
                Collections.singleton(prod)
        );
        Set<UUID> selected = new LinkedHashSet<>(Arrays.asList(prod.getId(), id(999)));
        AccountQuery pruned = QueryPruner.buildQuery(
                "aws",
                GroupFilter.inGroup(id(888)),
                selected,
                AccountQuery.TagMatch.ANY,
                true,
                AccountQuery.Sort.ISSUER,
                catalog
        );
        assertEquals(GroupFilter.all(), pruned.getGroup());
        assertEquals(Collections.singleton(prod.getId()), pruned.getTagIds());
        assertEquals(AccountQuery.TagMatch.ANY, pruned.getTagMatch());
        assertTrue(pruned.isPinnedOnly());
        assertEquals(AccountQuery.Sort.ISSUER, pruned.getSort());
    }
}
