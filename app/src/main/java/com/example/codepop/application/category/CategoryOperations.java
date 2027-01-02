package com.example.codepop.application.category;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.application.order.ReorderPlanner;
import com.example.codepop.storage.SqliteAccountStore;
import com.example.codepop.storage.StorageException;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Category commands executed on the application's serialized storage worker. */
public final class CategoryOperations {
    private CategoryOperations() {}

    public static AccountCatalog saveGroup(SqliteAccountStore store, UUID id, String name, Instant now) {
        AccountCatalog latest = store.loadCatalog();
        if (id != null) {
            AccountGroup group = latest.getGroups().get(id);
            if (group == null) {
                throw new StorageException(StorageException.Reason.NOT_FOUND, "Group no longer exists");
            }
            AccountGroup renamed = new AccountGroup(id, name, group.getSortOrder(), group.getCreatedAt(), now);
            store.write(writer -> writer.updateGroup(renamed));
        } else {
            List<AccountGroup> ordered = latest.getOrderedGroups();
            List<Long> orders = new ArrayList<>();
            ordered.forEach(group -> orders.add(group.getSortOrder()));
            boolean exhausted = ReorderPlanner.isAppendExhausted(orders);
            long nextOrder = exhausted ? ordered.size() * 1000L : ReorderPlanner.nextSortOrder(orders);
            AccountGroup created = new AccountGroup(UUID.randomUUID(), name, nextOrder, now, now);

            store.write(writer -> {
                if (exhausted) {
                    for (int i = 0; i < ordered.size(); i++) {
                        AccountGroup group = ordered.get(i);
                        writer.updateGroup(
                                new AccountGroup(group.getId(), group.getName(), i * 1000L, group.getCreatedAt(), now));
                    }
                }
                writer.createGroup(created);
            });
        }
        return store.loadCatalog();
    }

    public static AccountCatalog saveTag(SqliteAccountStore store, UUID id, String name, Instant now) {
        if (id == null) {
            AccountTag created = new AccountTag(UUID.randomUUID(), name, now, now);
            store.write(writer -> writer.createTag(created));
        } else {
            AccountTag latest = store.loadCatalog().getTags().get(id);
            if (latest == null) {
                throw new StorageException(StorageException.Reason.NOT_FOUND, "Tag no longer exists");
            }
            AccountTag renamed = new AccountTag(id, name, latest.getCreatedAt(), now);
            store.write(writer -> writer.updateTag(renamed));
        }
        return store.loadCatalog();
    }

    public static AccountCatalog reorderGroups(SqliteAccountStore store, List<UUID> ids, Instant now) {
        List<AccountGroup> updates =
                ReorderPlanner.planGroupUpdatesByIds(store.loadCatalog().getOrderedGroups(), ids, now);
        store.write(writer -> updates.forEach(writer::updateGroup));
        return store.loadCatalog();
    }

    public static AccountCatalog delete(SqliteAccountStore store, UUID id, boolean group) {
        store.write(writer -> {
            if (group) {
                writer.deleteGroup(id);
            } else {
                writer.deleteTag(id);
            }
        });
        return store.loadCatalog();
    }
}
