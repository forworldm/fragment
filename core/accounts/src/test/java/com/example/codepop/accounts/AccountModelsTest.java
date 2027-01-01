package com.example.codepop.accounts;

import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.totp.TotpParameters;

import org.junit.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

import static org.junit.Assert.*;

public class AccountModelsTest {
    private static final Instant TIME = Instant.ofEpochMilli(1_234_567_890_123L);

    @Test
    public void accountCanBeReconstitutedWithoutLosingFieldsOrTimePrecision() {
        UUID id = new UUID(1, 1);
        UUID groupId = new UUID(2, 1);
        UUID tagId = new UUID(3, 1);
        TotpParameters parameters = new TotpParameters(OtpAlgorithm.SHA512, 8, 45,
                Instant.ofEpochSecond(100));
        TotpAccount account = TotpAccount.builder(id, " alice@example.com ", TIME)
                .issuer(" AWS ").note("first line\nsecond line")
                .groupId(groupId).tagIds(Arrays.asList(tagId, tagId))
                .parameters(parameters).pinned(true).sortOrder(Long.MIN_VALUE)
                .updatedAt(TIME.plusMillis(100)).build();
        TotpParameters restoredParameters = new TotpParameters(
                OtpAlgorithm.valueOf(parameters.getAlgorithm().name()), parameters.getDigits(),
                parameters.getPeriodSeconds(), Instant.ofEpochSecond(parameters.getInitialTime().getEpochSecond()));
        TotpAccount restored = TotpAccount.builder(UUID.fromString(id.toString()),
                        account.getLabel(), Instant.ofEpochMilli(account.getCreatedAt().toEpochMilli()))
                .issuer(account.getIssuer()).note(account.getNote())
                .groupId(UUID.fromString(groupId.toString())).tagIds(Collections.singleton(tagId))
                .parameters(restoredParameters).pinned(account.isPinned()).sortOrder(account.getSortOrder())
                .updatedAt(Instant.ofEpochMilli(account.getUpdatedAt().toEpochMilli())).build();
        assertEquals(account, restored);
        assertEquals(account.hashCode(), restored.hashCode());
        assertEquals("alice@example.com", account.getLabel());
        assertEquals("AWS", account.getIssuer());
        assertEquals(1, account.getTagIds().size());
        assertEquals(account, account.toBuilder().build());
    }

    @Test
    public void builderAndReturnedCollectionsCannotMutateAnExistingAccount() {
        UUID tagId = new UUID(3, 1);
        List<UUID> input = new ArrayList<>(Collections.singleton(tagId));
        TotpAccount.Builder builder = TotpAccount.builder(new UUID(1, 1), "alice", TIME).tagIds(input);
        input.clear();
        TotpAccount first = builder.build();
        builder.label("bob").tagIds(Collections.emptySet());
        assertEquals(Collections.singleton(tagId), first.getTagIds());
        assertThrows(UnsupportedOperationException.class, () -> first.getTagIds().clear());
        assertEquals("alice", first.getLabel());
        TotpAccount moved = first.toBuilder().groupId(new UUID(2, 1)).updatedAt(TIME.plusMillis(1)).build();
        assertNull(first.getGroupId());
        assertEquals(first.getId(), moved.getId());
        assertEquals(first.getParameters(), moved.getParameters());
        assertEquals(first.getTagIds(), moved.getTagIds());
        assertNotEquals(first, moved);
    }

    @Test
    public void requiresAnAccountDisplayIdentityButAllowsIssuerOnlyAccounts() {
        assertThrows(IllegalArgumentException.class,
                () -> TotpAccount.builder(new UUID(1, 1), " ", TIME).build());
        TotpAccount issuerOnly = TotpAccount.builder(new UUID(1, 1), "", TIME).issuer("AWS").build();
        assertEquals("", issuerOnly.getLabel());
        assertEquals(TotpParameters.DEFAULT, issuerOnly.getParameters());
        assertNull(issuerOnly.getGroupId());
        assertTrue(issuerOnly.getTagIds().isEmpty());
    }

    @Test
    public void metadataTimesRejectLossyPersistenceButAllowClockRollback() {
        assertThrows(IllegalArgumentException.class,
                () -> TotpAccount.builder(new UUID(1, 1), "alice", TIME.plusNanos(1)).build());
        assertThrows(IllegalArgumentException.class,
                () -> new AccountTag(new UUID(3, 1), "prod", TIME, Instant.MAX));
        assertThrows(IllegalArgumentException.class,
                () -> new AccountTag(new UUID(3, 1), "prod", TIME,
                        Instant.ofEpochSecond(Instant.MAX.getEpochSecond(), 999_000_000)));
        assertThrows(IllegalArgumentException.class,
                () -> new AccountGroup(new UUID(2, 1), "work", 0, TIME.plusNanos(1), TIME));
        TotpAccount account = TotpAccount.builder(new UUID(1, 1), "alice", TIME)
                .updatedAt(TIME.minusSeconds(1)).build();
        assertEquals(TIME.minusSeconds(1), account.getUpdatedAt());
    }

    @Test
    public void namesUseOneCanonicalRuleWithoutOverwritingDisplayNames() {
        AccountGroup group = new AccountGroup(new UUID(2, 1), "　Ｗｏｒｋ  ", 0, TIME, TIME);
        assertEquals("Ｗｏｒｋ", group.getName());
        assertEquals("work", group.getNameKey());
        assertEquals("é", SearchText.normalize("e\u0301"));
        assertEquals("aws 生产 环境", SearchText.normalize(" ＡＷＳ\t生产 　环境\n"));
        assertThrows(IllegalArgumentException.class,
                () -> new AccountTag(new UUID(3, 1), " 　\t", TIME, TIME));
        Locale previous = Locale.getDefault();
        try {
            Locale.setDefault(Locale.forLanguageTag("tr-TR"));
            assertEquals("issuer", SearchText.normalize("ISSUER"));
        } finally {
            Locale.setDefault(previous);
        }
    }

    @Test
    public void groupsTagsAndQueriesHaveValueEquality() {
        AccountGroup group = new AccountGroup(new UUID(2, 1), "work", 0, TIME, TIME);
        AccountGroup copy = new AccountGroup(new UUID(2, 1), "work", 0, TIME, TIME);
        assertEquals(group, copy);
        assertEquals(group.hashCode(), copy.hashCode());
        AccountTag tag = new AccountTag(new UUID(3, 1), "prod", TIME, TIME);
        AccountTag tagCopy = new AccountTag(new UUID(3, 1), "prod", TIME, TIME);
        assertEquals(tag, tagCopy);
        assertEquals(tag.hashCode(), tagCopy.hashCode());
        AccountQuery first = AccountQuery.builder().keyword(" AWS prod aws ")
                .group(GroupFilter.inGroup(group.getId()))
                .tags(Collections.singleton(tag.getId()), AccountQuery.TagMatch.ALL).build();
        AccountQuery second = AccountQuery.builder().keyword("prod ＡＷＳ")
                .group(GroupFilter.inGroup(group.getId()))
                .tags(Arrays.asList(tag.getId(), tag.getId()), AccountQuery.TagMatch.ALL).build();
        assertEquals(first, second);
        Set<AccountQuery> queries = new HashSet<>(Collections.singleton(first));
        assertTrue(queries.contains(second));
        assertNotEquals(GroupFilter.all(), GroupFilter.ungrouped());
        assertThrows(UnsupportedOperationException.class, () -> first.getTerms().clear());
        assertThrows(UnsupportedOperationException.class, () -> first.getTagIds().clear());
    }

    @Test
    public void rejectsNullRequiredFieldsAndReferences() {
        assertThrows(NullPointerException.class, () -> TotpAccount.builder(null, "alice", TIME).build());
        assertThrows(NullPointerException.class, () -> TotpAccount.builder(new UUID(1, 1), null, TIME).build());
        assertThrows(NullPointerException.class, () -> TotpAccount.builder(new UUID(1, 1), "alice", null).build());
        assertThrows(NullPointerException.class, () -> TotpAccount.builder(new UUID(1, 1), "alice", TIME).parameters(null).build());
        assertThrows(NullPointerException.class, () -> TotpAccount.builder(new UUID(1, 1), "alice", TIME).note(null).build());
        assertThrows(NullPointerException.class, () -> TotpAccount.builder(new UUID(1, 1), "alice", TIME).tagIds(Arrays.asList((UUID) null)));
        assertThrows(NullPointerException.class, () -> GroupFilter.inGroup(null));
        assertThrows(NullPointerException.class, () -> AccountQuery.builder().keyword(null).build());
        assertThrows(NullPointerException.class, () -> AccountQuery.builder().group(null).build());
        assertThrows(NullPointerException.class, () -> AccountQuery.builder().sort(null).build());
        assertThrows(NullPointerException.class, () -> AccountQuery.builder().tags(Collections.emptySet(), null).build());
    }

    @Test
    public void diagnosticsDoNotPrintAccountOrClassificationNames() {
        TotpAccount account = TotpAccount.builder(new UUID(1, 1), "alice@example.com", TIME)
                .issuer("PrivateIssuer").note("PrivateNote").build();
        assertFalse(account.toString().contains(account.getLabel()));
        assertFalse(account.toString().contains(account.getIssuer()));
        assertFalse(account.toString().contains(account.getNote()));
        assertFalse(new AccountTag(new UUID(3, 1), "PrivateTag", TIME, TIME).toString().contains("PrivateTag"));
        assertFalse(new AccountGroup(new UUID(2, 1), "PrivateGroup", 0, TIME, TIME).toString().contains("PrivateGroup"));
    }
}
