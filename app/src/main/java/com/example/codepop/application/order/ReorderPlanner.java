package com.example.codepop.application.order;

import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.TotpAccount;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Computes minimal global sortOrder updates from fresh snapshots without overwriting concurrent edits. */
public final class ReorderPlanner {
    static final long STEP = 1000L;

    private ReorderPlanner() {}

    /** Moves an element by removing and reinserting it, matching RecyclerView's notifyItemMoved contract. */
    public static <T> boolean moveItem(List<T> list, int from, int to) {
        if (from == to || from < 0 || to < 0 || from >= list.size() || to >= list.size()) {
            return false;
        }
        T item = list.remove(from);
        list.add(to, item);
        return true;
    }

    public static boolean isAppendExhausted(Collection<Long> existingOrders) {
        return existingOrders.stream().anyMatch(value -> value > Long.MAX_VALUE - STEP);
    }

    /** Callers must renumber and append in one transaction when the available range is exhausted. */
    public static long nextSortOrder(Collection<Long> existingOrders) {
        if (existingOrders.isEmpty()) {
            return 0L;
        }
        long max = Long.MIN_VALUE;
        for (long value : existingOrders) {
            if (value > max) {
                max = value;
            }
        }
        if (max < 0L) {
            return 0L;
        }
        if (max > Long.MAX_VALUE - STEP) {
            throw new IllegalStateException("Sort order requires renumbering before append");
        }
        return max + STEP;
    }

    /**
     * Applies a requested group ID order onto the latest groups from storage,
     * preserving any groups not listed (appended in their current relative order).
     */
    public static List<AccountGroup> planGroupUpdatesByIds(
            List<AccountGroup> freshOrderedGroups, List<UUID> requestedIds, Instant updatedAt) {
        Map<UUID, AccountGroup> byId = new HashMap<>(freshOrderedGroups.size());
        for (AccountGroup group : freshOrderedGroups) {
            byId.put(group.getId(), group);
        }
        List<AccountGroup> merged = new ArrayList<>(freshOrderedGroups.size());
        Set<UUID> added = new HashSet<>();
        for (UUID id : requestedIds) {
            AccountGroup group = byId.get(id);
            if (group != null && added.add(id)) {
                merged.add(group);
            }
        }
        for (AccountGroup group : freshOrderedGroups) {
            if (added.add(group.getId())) {
                merged.add(group);
            }
        }
        List<AccountGroup> updates = new ArrayList<>();
        for (int i = 0; i < merged.size(); i++) {
            AccountGroup group = merged.get(i);
            long targetOrder = i * STEP;
            if (group.getSortOrder() != targetOrder) {
                updates.add(
                        new AccountGroup(group.getId(), group.getName(), targetOrder, group.getCreatedAt(), updatedAt));
            }
        }
        return updates;
    }

    /**
     * Applies a requested relative order of account IDs onto the latest global order
     * from storage. Reorders pinned and unpinned partitions independently so the
     * persisted order always matches AccountCatalog's pinned-first contract.
     */
    public static List<TotpAccount> planAccountUpdatesByIds(
            List<TotpAccount> freshGlobalOrder, List<UUID> requestedIds, Instant updatedAt) {
        List<TotpAccount> mergedPinned = mergePartition(freshGlobalOrder, requestedIds, true);
        List<TotpAccount> mergedUnpinned = mergePartition(freshGlobalOrder, requestedIds, false);

        List<TotpAccount> updates = new ArrayList<>();
        collectAccountUpdates(mergedPinned, updatedAt, updates);
        collectAccountUpdates(mergedUnpinned, updatedAt, updates);
        return updates;
    }

    private static List<TotpAccount> mergePartition(
            List<TotpAccount> freshGlobalOrder, List<UUID> requestedIds, boolean pinned) {
        Map<UUID, TotpAccount> byId = new HashMap<>();
        List<TotpAccount> partition = new ArrayList<>();
        for (TotpAccount account : freshGlobalOrder) {
            if (account.isPinned() == pinned) {
                byId.put(account.getId(), account);
                partition.add(account);
            }
        }
        List<TotpAccount> orderedSubset = new ArrayList<>();
        Set<UUID> subsetIds = new HashSet<>();
        for (UUID id : requestedIds) {
            TotpAccount account = byId.get(id);
            if (account != null && subsetIds.add(id)) {
                orderedSubset.add(account);
            }
        }
        List<TotpAccount> merged = new ArrayList<>(partition.size());
        int subsetIndex = 0;
        for (TotpAccount account : partition) {
            if (subsetIds.contains(account.getId())) {
                merged.add(orderedSubset.get(subsetIndex++));
            } else {
                merged.add(account);
            }
        }
        return merged;
    }

    private static void collectAccountUpdates(
            List<TotpAccount> orderedPartition, Instant updatedAt, List<TotpAccount> updates) {
        for (int i = 0; i < orderedPartition.size(); i++) {
            TotpAccount account = orderedPartition.get(i);
            long targetOrder = i * STEP;
            if (account.getSortOrder() != targetOrder) {
                updates.add(account.toBuilder().sortOrder(targetOrder).updatedAt(updatedAt).build());
            }
        }
    }
}
