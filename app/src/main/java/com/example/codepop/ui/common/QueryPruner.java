package com.example.codepop.ui.common;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountQuery;
import com.example.codepop.accounts.GroupFilter;

import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;

/** Removes deleted group or tag references from active UI query state. */
public final class QueryPruner {
    private QueryPruner() {
    }

    public static GroupFilter pruneGroup(GroupFilter current, AccountCatalog catalog) {
        if (current.getKind() == GroupFilter.Kind.GROUP
                && !catalog.getGroups().containsKey(current.getGroupId())) {
            return GroupFilter.all();
        }
        return current;
    }

    public static Set<UUID> pruneTags(Set<UUID> current, AccountCatalog catalog) {
        Set<UUID> remaining = new LinkedHashSet<>();
        for (UUID id : current) {
            if (catalog.getTags().containsKey(id)) {
                remaining.add(id);
            }
        }
        return remaining;
    }

    public static AccountQuery buildQuery(
            String keyword,
            GroupFilter group,
            Set<UUID> tagIds,
            AccountQuery.TagMatch tagMatch,
            boolean pinnedOnly,
            AccountQuery.Sort sort,
            AccountCatalog catalog
    ) {
        return AccountQuery.builder()
                .keyword(keyword == null ? "" : keyword)
                .group(pruneGroup(group, catalog))
                .tags(pruneTags(tagIds, catalog), tagMatch)
                .pinnedOnly(pinnedOnly)
                .sort(sort)
                .build();
    }
}
