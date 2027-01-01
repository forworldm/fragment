package com.example.codepop.accounts;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;

/**
 * A complete immutable metadata snapshot with in-memory classification indexes.
 * Rebuild after edits; never construct it from a partial database page.
 */
public final class AccountCatalog {
    private static final Comparator<AccountGroup> GROUP_ORDER =
            Comparator.comparingLong(AccountGroup::getSortOrder)
                    .thenComparing(AccountGroup::getNameKey)
                    .thenComparing(group -> group.getId().toString());
    private static final Comparator<AccountTag> TAG_ORDER =
            Comparator.comparing(AccountTag::getNameKey)
                    .thenComparing(tag -> tag.getId().toString());

    private final Map<UUID, TotpAccount> accounts;
    private final Map<UUID, AccountGroup> groups;
    private final Map<UUID, AccountTag> tags;
    private final List<AccountGroup> orderedGroups;
    private final List<AccountTag> orderedTags;
    private final Map<UUID, Set<UUID>> groupAccounts = new HashMap<>();
    private final Map<UUID, Set<UUID>> tagAccounts = new HashMap<>();
    private final Map<UUID, List<String>> searchFields = new HashMap<>();

    public AccountCatalog(Collection<TotpAccount> accounts, Collection<AccountGroup> groups,
                          Collection<AccountTag> tags) {
        this.accounts = uniqueIds(accounts, TotpAccount::getId);
        this.groups = uniqueIds(groups, AccountGroup::getId);
        this.tags = uniqueIds(tags, AccountTag::getId);
        requireUniqueNames(this.groups.values(), AccountGroup::getNameKey);
        requireUniqueNames(this.tags.values(), AccountTag::getNameKey);
        orderedGroups = sortedCopy(this.groups.values(), GROUP_ORDER);
        orderedTags = sortedCopy(this.tags.values(), TAG_ORDER);
        for (TotpAccount account : this.accounts.values()) {
            UUID groupId = account.getGroupId();
            if (groupId != null && !this.groups.containsKey(groupId)) {
                throw new IllegalArgumentException("Account references an unknown group");
            }
            List<String> fields = new ArrayList<>();
            fields.add(SearchText.normalize(account.getIssuer()));
            fields.add(SearchText.normalize(account.getLabel()));
            fields.add(SearchText.normalize(account.getNote()));
            if (groupId != null) {
                fields.add(this.groups.get(groupId).getNameKey());
            }
            groupAccounts.computeIfAbsent(groupId, ignored -> new HashSet<>()).add(account.getId());
            for (UUID tagId : account.getTagIds()) {
                AccountTag tag = this.tags.get(tagId);
                if (tag == null) {
                    throw new IllegalArgumentException("Account references an unknown tag");
                }
                fields.add(tag.getNameKey());
                tagAccounts.computeIfAbsent(tagId, ignored -> new HashSet<>()).add(account.getId());
            }
            searchFields.put(account.getId(), fields);
        }
    }

    public Map<UUID, TotpAccount> getAccounts() { return accounts; }
    /** ID lookup only; iteration order is not a display-order contract. */
    public Map<UUID, AccountGroup> getGroups() { return groups; }
    /** ID lookup only; iteration order is not a display-order contract. */
    public Map<UUID, AccountTag> getTags() { return tags; }

    /** Immutable groups ordered by sortOrder, normalized name, and canonical UUID text. */
    public List<AccountGroup> getOrderedGroups() { return orderedGroups; }

    /** Immutable tags ordered by normalized name and canonical UUID text. */
    public List<AccountTag> getOrderedTags() { return orderedTags; }

    /**
     * Resolves an account's tags using the same order as getOrderedTags(),
     * independently of the tag ID collection's iteration order.
     *
     * @throws IllegalArgumentException if the account ID is unknown
     */
    public List<AccountTag> getAccountTags(UUID accountId) {
        TotpAccount account = accounts.get(Objects.requireNonNull(accountId, "accountId"));
        if (account == null) {
            throw new IllegalArgumentException("Unknown account ID");
        }
        List<AccountTag> result = new ArrayList<>();
        for (UUID tagId : account.getTagIds()) {
            result.add(tags.get(tagId));
        }
        result.sort(TAG_ORDER);
        return Collections.unmodifiableList(result);
    }

    /** Counts the full snapshot, independent of any search; unknown groups have zero accounts. */
    public int countAccounts(GroupFilter group) {
        Objects.requireNonNull(group, "group");
        if (group.getKind() == GroupFilter.Kind.ALL) {
            return accounts.size();
        }
        return groupAccounts.getOrDefault(group.getGroupId(), Collections.emptySet()).size();
    }

    /** Counts the full snapshot, independent of any search; unknown tags have zero accounts. */
    public int countAccountsWithTag(UUID tagId) {
        Objects.requireNonNull(tagId, "tagId");
        return tagAccounts.getOrDefault(tagId, Collections.emptySet()).size();
    }

    /**
     * All terms must match, each within at least one searchable field. Empty
     * tag selection is unrestricted in both modes. Unknown filter IDs match no
     * accounts for that ID. Results always have a deterministic total order.
     */
    public List<TotpAccount> search(AccountQuery query) {
        Objects.requireNonNull(query, "query");
        Set<UUID> candidates = new HashSet<>(accounts.keySet());
        GroupFilter group = query.getGroup();
        if (group.getKind() != GroupFilter.Kind.ALL) {
            candidates.retainAll(groupAccounts.getOrDefault(group.getGroupId(), Collections.emptySet()));
        }
        if (!query.getTagIds().isEmpty()) {
            if (query.getTagMatch() == AccountQuery.TagMatch.ALL) {
                for (UUID tagId : query.getTagIds()) {
                    candidates.retainAll(tagAccounts.getOrDefault(tagId, Collections.emptySet()));
                }
            } else {
                Set<UUID> union = new HashSet<>();
                for (UUID tagId : query.getTagIds()) {
                    union.addAll(tagAccounts.getOrDefault(tagId, Collections.emptySet()));
                }
                candidates.retainAll(union);
            }
        }
        List<TotpAccount> result = new ArrayList<>();
        for (UUID id : candidates) {
            TotpAccount account = accounts.get(id);
            if ((!query.isPinnedOnly() || account.isPinned()) && matches(id, query.getTerms())) {
                result.add(account);
            }
        }
        result.sort(comparator(query.getSort()));
        return Collections.unmodifiableList(result);
    }

    private boolean matches(UUID id, Set<String> terms) {
        for (String term : terms) {
            boolean found = false;
            for (String field : searchFields.get(id)) {
                if (field.contains(term)) {
                    found = true;
                    break;
                }
            }
            if (!found) {
                return false;
            }
        }
        return true;
    }

    private Comparator<TotpAccount> comparator(AccountQuery.Sort sort) {
        Comparator<TotpAccount> byIssuer = Comparator.comparing(a -> searchFields.get(a.getId()).get(0));
        Comparator<TotpAccount> byLabel = Comparator.comparing(a -> searchFields.get(a.getId()).get(1));
        Comparator<TotpAccount> primary;
        switch (sort) {
            case MANUAL: primary = Comparator.comparingLong(TotpAccount::getSortOrder); break;
            case ISSUER: primary = byIssuer; break;
            case LABEL: primary = byLabel; break;
            case NEWEST: primary = Comparator.comparing(TotpAccount::getCreatedAt).reversed(); break;
            default: throw new IllegalArgumentException("Unknown sort");
        }
        return Comparator.comparing(TotpAccount::isPinned).reversed()
                .thenComparing(primary).thenComparing(byIssuer).thenComparing(byLabel)
                .thenComparing(a -> a.getId().toString());
    }

    private static <T> List<T> sortedCopy(Collection<T> values, Comparator<? super T> comparator) {
        List<T> result = new ArrayList<>(values);
        result.sort(comparator);
        return Collections.unmodifiableList(result);
    }

    private static <T> Map<UUID, T> uniqueIds(Collection<T> values, Function<T, UUID> id) {
        Objects.requireNonNull(values, "values");
        Map<UUID, T> result = new LinkedHashMap<>();
        for (T value : values) {
            Objects.requireNonNull(value, "value");
            if (result.putIfAbsent(id.apply(value), value) != null) {
                throw new IllegalArgumentException("Duplicate entity ID");
            }
        }
        return Collections.unmodifiableMap(result);
    }

    private static <T> void requireUniqueNames(Collection<T> values, Function<T, String> nameKey) {
        Set<String> keys = new HashSet<>();
        for (T value : values) {
            if (!keys.add(nameKey.apply(value))) {
                throw new IllegalArgumentException("Duplicate normalized name");
            }
        }
    }
}
